import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import { origenPermitido } from "./http-borradores";
import { leerCuerpo } from "./http-exportacion";
import * as servicio from "./aprobacion";
import type { ActorAprob, FalloApr } from "./aprobacion";
import type { ProveedorFiscalTx } from "./fiscal-tx";
import type { PoolInfra } from "./infra-servicio";

/**
 * REP-SEM-08 (F6) — respuestas HTTP de revisión y aprobación. Empresa y usuario salen de la SESIÓN. Los permisos se evalúan UNO A UNO sobre la ENTIDAD FISCAL del reporte (no una intersección
 * ciega): cada operación exige los suyos (ver `permisosRequeridos`) y el servicio los vuelve a exigir dentro de la transacción junto con la autorización fiscal transaccional.
 * Un reporte de una entidad en la que el usuario no puede ni verlo es indistinguible de uno inexistente (404).
 */
export type DepsAprobacion = {
  guard: typeof requireRepSem;
  pool: () => PoolInfra;
  servicio: Pick<typeof servicio, "operarReporte" | "autorizarAjustes" | "estadoRevision" | "entidadDelReporte" | "crearReemplazo" | "obtenerPolitica" | "configurarPolitica">;
  fiscal: () => Promise<ProveedorFiscalTx>;
};
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const responderFallo = (f: FalloApr) => json({ error: f.mensaje, codigo: f.codigo, ...(f.versionActual !== undefined ? { versionActual: f.versionActual } : {}), ...(f.impedimentos ? { impedimentos: f.impedimentos } : {}), ...(f.roles ? { roles: f.roles } : {}) }, f.status);
const error500 = (etiqueta: string, e: unknown) => { console.error(`[reportes-semanales/aprobacion] ${etiqueta}:`, e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); };
export const ACCIONES_F6_REPORTE = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica", "facturar_reportes"] as const;

/** Acciones que el usuario tiene SOBRE ESA ENTIDAD (cada una la decide el puerto de autorización en esta petición; nunca se cachea). */
export async function permisosEnEntidad(slug: string, entidadId: number, guard: typeof requireRepSem): Promise<Set<string>> {
  const out = new Set<string>();
  for (const accion of ACCIONES_F6_REPORTE) {
    try { const g = await guard(slug, accion, entidadId); if (!g.error && g.entidadIds.includes(entidadId)) out.add(accion); } catch { /* falla cerrado */ }
  }
  return out;
}

async function actorDeReporte(slug: string, idTxt: string, deps: DepsAprobacion): Promise<{ actor: ActorAprob; id: number } | { error: Response }> {
  const base = await deps.guard(slug, "ver_reportes"); if (base.error) return { error: base.error };
  const id = idRuta(idTxt); if (id === null) return { error: json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404) };
  const entidadId = await deps.servicio.entidadDelReporte(deps.pool(), base.empresa.id, base.entidadIds, id);
  if (entidadId === null) return { error: json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404) };
  return { id, actor: { usuarioId: base.session.id, empresaId: base.empresa.id, entidadIds: [entidadId], alcanceEntidadIds: base.entidadIds, fiscal: await deps.fiscal(), permisos: await permisosEnEntidad(slug, entidadId, deps.guard) } };
}

export async function responderRevision(slug: string, idTxt: string, deps: DepsAprobacion): Promise<Response> {
  const a = await actorDeReporte(slug, idTxt, deps); if ("error" in a) return a.error;
  try {
    const r = await deps.servicio.estadoRevision(deps.pool(), a.actor, await deps.fiscal(), a.id); if (!r.ok) return responderFallo(r);
    const p = a.actor.permisos;
    return json({ revision: r.revision, permisos: { enviar: p.has("enviar_revision") && p.has("ver_tarifas"), devolver: p.has("revisar_reportes") && p.has("ver_tarifas"), aprobar: p.has("aprobar_reportes") && p.has("ver_tarifas"),
      anularBorrador: p.has("gestionar_borradores"), anularRevision: p.has("revisar_reportes") && p.has("ver_tarifas"), anularAprobado: p.has("anular_aprobados") && p.has("ver_tarifas"), autorizarAjustes: p.has("autorizar_ajustes") && p.has("ver_tarifas"),
      crearReemplazo: p.has("gestionar_borradores"), verImportes: p.has("ver_tarifas") } });
  } catch (e) { return error500("revision", e); }
}

export async function responderOperacion(slug: string, idTxt: string, req: Request, deps: DepsAprobacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  const op = cuerpo.operacion;
  if (op !== "ENVIAR" && op !== "DEVOLVER" && op !== "APROBAR" && op !== "ANULAR") return json({ error: "Operación no válida.", codigo: "VALIDACION" }, 400);
  const a = await actorDeReporte(slug, idTxt, deps); if ("error" in a) return a.error;
  try {
    const r = await deps.servicio.operarReporte(deps.pool(), a.actor, await deps.fiscal(), a.id, op, { clave: cuerpo.clave as string, versionEsperada: cuerpo.versionEsperada as number, motivo: cuerpo.motivo as string | undefined });
    return r.ok ? json({ resumen: r.resumen }) : responderFallo(r);
  } catch (e) { return error500("operacion", e); }
}

export async function responderAutorizarAjustes(slug: string, idTxt: string, req: Request, deps: DepsAprobacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  const a = await actorDeReporte(slug, idTxt, deps); if ("error" in a) return a.error;
  try {
    const r = await deps.servicio.autorizarAjustes(deps.pool(), a.actor, await deps.fiscal(), a.id, { historialIds: cuerpo.historialIds as number[], motivo: cuerpo.motivo as string });
    return r.ok ? json({ autorizados: r.autorizados, repetidos: r.repetidos }) : responderFallo(r);
  } catch (e) { return error500("autorizar-ajustes", e); }
}

export async function responderReemplazo(slug: string, idTxt: string, req: Request, deps: DepsAprobacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  const a = await actorDeReporte(slug, idTxt, deps); if ("error" in a) return a.error;
  try {
    const r = await deps.servicio.crearReemplazo(deps.pool(), a.actor, a.id, { clave: cuerpo.clave as string, motivo: typeof cuerpo.motivo === "string" ? cuerpo.motivo : undefined });
    if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo, ...("rechazos" in r && r.rechazos ? { rechazos: r.rechazos } : {}) }, r.status);
    return json({ reporte: r.reporte }, 201);
  } catch (e) { return error500("reemplazo", e); }
}

export async function responderPolitica(slug: string, deps: DepsAprobacion): Promise<Response> {
  const g = await deps.guard(slug, "ver_reportes"); if (g.error) return g.error;
  try {
    const r = await deps.servicio.obtenerPolitica(deps.pool(), { empresaId: g.empresa.id, entidadIds: g.entidadIds }); if (!r.ok) return responderFallo(r);
    const c = await deps.guard(slug, "configurar_politica");
    return json({ politica: r.politica, historial: r.historial, puedeConfigurar: !c.error });
  } catch (e) { return error500("politica", e); }
}

export async function responderConfigurarPolitica(slug: string, req: Request, deps: DepsAprobacion): Promise<Response> {
  if (!origenPermitido(req)) return json({ error: "Origen no permitido." }, 403);
  const g = await deps.guard(slug, "configurar_politica"); if (g.error) return g.error;
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400);
  try {
    const r = await deps.servicio.configurarPolitica(deps.pool(), { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, permisos: new Set(["configurar_politica"]) },
      { segregarPreparadorAprobador: cuerpo.segregarPreparadorAprobador as boolean, ajustesAutorizacionIndependiente: cuerpo.ajustesAutorizacionIndependiente as boolean, ratificar: cuerpo.ratificar as boolean, motivo: cuerpo.motivo as string, versionEsperada: cuerpo.versionEsperada as number });
    return r.ok ? json({ politica: r.politica }) : responderFallo(r);
  } catch (e) { return error500("configurar-politica", e); }
}
