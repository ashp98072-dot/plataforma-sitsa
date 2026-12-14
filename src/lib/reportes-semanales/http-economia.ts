import { NextResponse } from "next/server";
import type { requireRepSem, AccionRepSem } from "./autorizacion";
import { origenPermitido } from "./http-borradores";
import { actorInterseccion, puedeEnEntidad } from "./http-actor";
import * as servicio from "./economia";
import type { ActorEco, FalloEco } from "./economia";
import type { PoolInfra } from "./infra-servicio";

/**
 * REP-SEM-06 (F4c) — respuestas HTTP de la economía de las líneas. La empresa y el actor salen de la SESIÓN. Cada operación exige DOS permisos (el del reporte y el económico):
 *   - leer economía / historial:  `ver_reportes` + `ver_tarifas`  (contienen MONTOS);
 *   - calcular:                   `gestionar_borradores` + `gestionar_tarifas`  (la respuesta solo trae conteos, nunca montos);
 *   - ajustar / cortesía / corregir km, tamaño o moneda:  `gestionar_borradores` + `ajustar_montos` (conteos, sin montos).
 * Un permiso sin el otro ⇒ 403 y el servicio NO se invoca. Sin caché.
 */
export type DepsEconomia = {
  guard: typeof requireRepSem;
  pool: () => PoolInfra;
  servicio: Pick<typeof servicio, "calcularReporte" | "corregirLinea" | "obtenerEconomia" | "historialEconomico">;
};
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const MAX_CUERPO = 64 * 1024;
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const responderFallo = (f: FalloEco) => json({ error: f.mensaje, codigo: f.codigo, ...(f.versionActual !== undefined ? { versionActual: f.versionActual } : {}) }, f.status);
const error500 = (etiqueta: string, e: unknown) => { console.error(`[reportes-semanales/economia] ${etiqueta}:`, e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); };

async function leerCuerpo(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_CUERPO) return null;
  try {
    const t = await req.text();
    if (t.length > MAX_CUERPO) return null;
    const v = JSON.parse(t) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

/** Exige TODAS las acciones; el alcance de entidades es la INTERSECCIÓN de las de cada permiso (ver http-actor.ts). */
async function actorCon(slug: string, acciones: AccionRepSem[], deps: DepsEconomia): Promise<{ actor: ActorEco } | { error: Response }> {
  return actorInterseccion(slug, acciones, deps.guard);
}
async function escritura(slug: string, acciones: AccionRepSem[], req: Request, deps: DepsEconomia): Promise<{ actor: ActorEco; cuerpo: Record<string, unknown> } | { error: Response }> {
  if (!origenPermitido(req)) return { error: json({ error: "Origen no permitido." }, 403) };
  const a = await actorCon(slug, acciones, deps); if ("error" in a) return a;
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return { error: json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400) };
  return { actor: a.actor, cuerpo };
}
export async function responderEconomia(slug: string, idTxt: string, deps: DepsEconomia): Promise<Response> {
  const a = await actorCon(slug, ["ver_reportes", "ver_tarifas"], deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.obtenerEconomia(deps.pool(), a.actor, id);
    if (!r.ok) return responderFallo(r);
    // Indicadores sobre la entidad CONCRETA del reporte (no sobre «alguna» entidad del usuario).
    const ent = r.economia.entidadId;
    const permisos = { calcular: await puedeEnEntidad(slug, ["gestionar_borradores", "gestionar_tarifas"], ent, deps.guard), ajustar: await puedeEnEntidad(slug, ["gestionar_borradores", "ajustar_montos"], ent, deps.guard) };
    return json({ economia: r.economia, permisos });
  } catch (e) { return error500("economia", e); }
}

export async function responderHistorialEco(slug: string, idTxt: string, lineaTxt: string, deps: DepsEconomia): Promise<Response> {
  const a = await actorCon(slug, ["ver_reportes", "ver_tarifas"], deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt), lineaId = idRuta(lineaTxt);
  if (id === null || lineaId === null) return json({ error: "Línea no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  try { const r = await deps.servicio.historialEconomico(deps.pool(), a.actor, id, lineaId); return r.ok ? json({ eventos: r.eventos }) : responderFallo(r); } catch (e) { return error500("historial", e); }
}

export async function responderCalcular(slug: string, idTxt: string, req: Request, deps: DepsEconomia): Promise<Response> {
  const a = await escritura(slug, ["gestionar_borradores", "gestionar_tarifas"], req, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  const b = a.cuerpo;
  try { const r = await deps.servicio.calcularReporte(deps.pool(), a.actor, id, { clave: b.clave, versionEsperada: b.version, lineaIds: b.lineaIds } as never); return r.ok ? json({ resumen: r.resumen }, r.resumen.repetido ? 200 : 201) : responderFallo(r); } catch (e) { return error500("calcular", e); }
}

export async function responderCorregir(slug: string, idTxt: string, lineaTxt: string, req: Request, deps: DepsEconomia): Promise<Response> {
  const a = await escritura(slug, ["gestionar_borradores", "ajustar_montos"], req, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt), lineaId = idRuta(lineaTxt);
  if (id === null || lineaId === null) return json({ error: "Línea no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  const b = a.cuerpo;
  try { const r = await deps.servicio.corregirLinea(deps.pool(), a.actor, id, lineaId, { tipo: b.tipo, valor: b.valor, motivo: b.motivo, clave: b.clave, versionEsperada: b.version } as never); return r.ok ? json({ resumen: r.resumen }, r.resumen.repetido ? 200 : 201) : responderFallo(r); } catch (e) { return error500("corregir", e); }
}
