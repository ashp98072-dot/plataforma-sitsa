import { NextResponse } from "next/server";
import type { requireRepSem, AccionRepSem } from "./autorizacion";
import { origenPermitido } from "./http-borradores";
import { actorInterseccion, puedeEnEntidad } from "./http-actor";
import * as servicio from "./exportacion";
import type { FalloExp } from "./exportacion";
import { CATALOGO, CLAVES_COLUMNA, FORMATOS, PRESETS } from "./exportacion-config";
import type { PoolInfra } from "./infra-servicio";

/**
 * REP-SEM-06 (F5) — respuestas HTTP de exportaciones y configuración por cliente. Empresa y actor salen de la SESIÓN; el alcance de entidades es la INTERSECCIÓN de los permisos exigidos.
 *   - exportar para el CLIENTE:  `ver_reportes` + `exportar_reportes` + `ver_tarifas`   (el archivo contiene importes);
 *   - exportar de USO INTERNO:   lo anterior + `ajustar_montos`                         (añade la hoja de conciliación: calculado, ajustado, final);
 *   - ver el historial:          `ver_reportes` + `exportar_reportes` + `ver_tarifas`;
 *   - ver/cambiar la configuración de columnas y formato por cliente:  `configurar_plantillas` + `ver_tarifas`.
 * Un permiso sin los otros ⇒ 403 y el servicio NO se invoca. La descarga nunca se cachea.
 */
export type DepsExportacion = {
  guard: typeof requireRepSem;
  pool: () => PoolInfra;
  servicio: Pick<typeof servicio, "exportarReporte" | "historialExportaciones" | "listarPlantillasCliente" | "configurarPlantilla">;
};
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const MAX_CUERPO = 64 * 1024;
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const responderFallo = (f: FalloExp) => json({ error: f.mensaje, codigo: f.codigo, ...(f.versionActual !== undefined ? { versionActual: f.versionActual } : {}) }, f.status);
const error500 = (etiqueta: string, e: unknown) => { console.error(`[reportes-semanales/exportacion] ${etiqueta}:`, e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); };
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const ACCIONES_EXPORTAR_CLIENTE: AccionRepSem[] = ["ver_reportes", "exportar_reportes", "ver_tarifas"];
export const ACCIONES_EXPORTAR_INTERNO: AccionRepSem[] = ["ver_reportes", "exportar_reportes", "ver_tarifas", "ajustar_montos"];
export const ACCIONES_CONFIGURAR: AccionRepSem[] = ["configurar_plantillas", "ver_tarifas"];

export async function leerCuerpo(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_CUERPO) return null;
  try {
    const t = await req.text(); if (t.length > MAX_CUERPO) return null;
    const v = JSON.parse(t) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

export async function responderExportar(slug: string, idTxt: string, req: Request, deps: DepsExportacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  if (cuerpo.audiencia !== "CLIENTE" && cuerpo.audiencia !== "INTERNO") return json({ error: "La audiencia debe ser CLIENTE o INTERNO.", codigo: "VALIDACION" }, 400);
  const a = await actorInterseccion(slug, cuerpo.audiencia === "INTERNO" ? ACCIONES_EXPORTAR_INTERNO : ACCIONES_EXPORTAR_CLIENTE, deps.guard); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.exportarReporte(deps.pool(), a.actor, id, { audiencia: cuerpo.audiencia });
    if (!r.ok) return responderFallo(r);
    const x = r.resultado;
    return new Response(new Uint8Array(x.buffer), { status: 200, headers: {
      ...NO_STORE, "Content-Type": XLSX, "Content-Length": String(x.buffer.length), "Content-Disposition": `attachment; filename="${x.nombreArchivo}"`, "X-Content-Type-Options": "nosniff",
      "X-Exportacion-Codigo": x.exportacion.codigo, "X-Exportacion-Huella": x.exportacion.huellaArchivo, "X-Exportacion-Preliminar": x.resumen.preliminar ? "1" : "0", "Access-Control-Expose-Headers": "Content-Disposition, X-Exportacion-Codigo, X-Exportacion-Huella, X-Exportacion-Preliminar",
    } });
  } catch (e) { return error500("exportar", e); }
}

export async function responderHistorialExportaciones(slug: string, idTxt: string, deps: DepsExportacion): Promise<Response> {
  const a = await actorInterseccion(slug, ACCIONES_EXPORTAR_CLIENTE, deps.guard); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.historialExportaciones(deps.pool(), a.actor, id); if (!r.ok) return responderFallo(r);
    // Indicadores sobre la entidad CONCRETA del reporte.
    const permisos = { cliente: await puedeEnEntidad(slug, ACCIONES_EXPORTAR_CLIENTE, r.entidadId, deps.guard), interno: await puedeEnEntidad(slug, ACCIONES_EXPORTAR_INTERNO, r.entidadId, deps.guard) };
    return json({ exportaciones: r.exportaciones, permisos });
  } catch (e) { return error500("historial", e); }
}

export async function responderPlantillasCliente(slug: string, clienteTxt: string | null, deps: DepsExportacion): Promise<Response> {
  const a = await actorInterseccion(slug, ACCIONES_CONFIGURAR, deps.guard); if ("error" in a) return a.error;
  const id = clienteTxt === null ? null : idRuta(clienteTxt); if (id === null) return json({ error: "Cliente no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.listarPlantillasCliente(deps.pool(), a.actor, id); if (!r.ok) return responderFallo(r);
    return json({ plantillas: r.plantillas, formatos: FORMATOS, presets: PRESETS, columnas: CLAVES_COLUMNA.map((k) => ({ clave: k, titulo: CATALOGO[k].titulo, soloInterna: CATALOGO[k].soloInterna })) });
  } catch (e) { return error500("plantillas", e); }
}

export async function responderConfigurar(slug: string, idTxt: string, req: Request, deps: DepsExportacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const a = await actorInterseccion(slug, ACCIONES_CONFIGURAR, deps.guard); if ("error" in a) return a.error;
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  const id = idRuta(idTxt); if (id === null) return json({ error: "Plantilla no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.configurarPlantilla(deps.pool(), a.actor, id, { formato: cuerpo.formato, config: cuerpo.config, motivo: cuerpo.motivo, huellaEsperada: cuerpo.huella } as never);
    return r.ok ? json({ plantilla: r.plantilla }) : responderFallo(r);
  } catch (e) { return error500("configurar", e); }
}
