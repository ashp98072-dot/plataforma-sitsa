import { NextResponse } from "next/server";
import type { requireRepSem, AccionRepSem } from "./autorizacion";
import { origenPermitido } from "./http-borradores";
import * as servicio from "./tarifas";
import type { ActorTarifas, FalloTarifa, ResultadoTarifa } from "./tarifas";
import type { PoolInfra } from "./infra-servicio";

/**
 * REP-SEM-06 (F4b) — respuestas HTTP del catálogo de tarifas. Cada acción exige SU permiso (`ver_tarifas`, `gestionar_tarifas`, `adoptar_tarifas`); la empresa y el actor salen de la
 * SESIÓN, nunca del cuerpo. Los montos solo viajan en respuestas que pasaron por `ver_tarifas` como mínimo. Sin guardado en caché.
 */
export type DepsTarifas = {
  guard: typeof requireRepSem;
  pool: () => PoolInfra;
  servicio: Pick<typeof servicio, "listarTarifas" | "obtenerTarifa" | "historialTarifa" | "crearTarifa" | "reemplazarTarifa" | "cerrarTarifa" | "previaAdopcion" | "adoptarTarifas">;
};
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const MAX_CUERPO = 64 * 1024;
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const enteroOpc = (s: string | null) => (s === null || s === "" ? undefined : /^(0|[1-9]\d{0,9})$/.test(s) ? Number(s) : NaN);
const responderFallo = (f: FalloTarifa) => json({ error: f.mensaje, codigo: f.codigo, ...(f.rechazos ? { rechazos: f.rechazos } : {}) }, f.status);
const error500 = (etiqueta: string, e: unknown) => { console.error(`[reportes-semanales/tarifas] ${etiqueta}:`, e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); };

async function leerCuerpo(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_CUERPO) return null;
  try {
    const t = await req.text();
    if (t.length > MAX_CUERPO) return null;
    const v = JSON.parse(t) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

async function actorDe(slug: string, accion: AccionRepSem, deps: DepsTarifas): Promise<{ actor: ActorTarifas } | { error: Response }> {
  const g = await deps.guard(slug, accion);
  if (g.error) return { error: g.error };
  return { actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds } };
}
async function actorEscritura(slug: string, accion: AccionRepSem, req: Request, deps: DepsTarifas): Promise<{ actor: ActorTarifas; cuerpo: Record<string, unknown> } | { error: Response }> {
  if (!origenPermitido(req)) return { error: json({ error: "Origen no permitido." }, 403) };
  const a = await actorDe(slug, accion, deps); if ("error" in a) return a;
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return { error: json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400) };
  return { actor: a.actor, cuerpo };
}
async function puede(slug: string, accion: AccionRepSem, guard: DepsTarifas["guard"]): Promise<boolean> {
  try { const g = await guard(slug, accion); return !g.error && g.entidadIds.length > 0; } catch { return false; }
}
type Ok<T> = Extract<ResultadoTarifa<T>, { ok: true }>;
async function responder<T>(etiqueta: string, f: () => Promise<ResultadoTarifa<T>>, exito: (r: Ok<T>) => Response): Promise<Response> {
  try { const r = await f(); return r.ok ? exito(r as Ok<T>) : responderFallo(r); } catch (e) { return error500(etiqueta, e); }
}

export async function responderLista(slug: string, url: URL, deps: DepsTarifas): Promise<Response> {
  const a = await actorDe(slug, "ver_tarifas", deps); if ("error" in a) return a.error;
  const clienteId = enteroOpc(url.searchParams.get("clienteId")), rutaId = enteroOpc(url.searchParams.get("rutaId"));
  const fecha = url.searchParams.get("fecha") || undefined;
  if (!clienteId || Number.isNaN(rutaId as number)) return json({ error: "Parámetros no válidos.", codigo: "VALIDACION" }, 400);
  const permisos = { gestionar: await puede(slug, "gestionar_tarifas", deps.guard), adoptar: await puede(slug, "adoptar_tarifas", deps.guard) };
  return responder("lista", () => deps.servicio.listarTarifas(deps.pool(), a.actor, { clienteId, rutaId, fecha }), (r) => json({ tarifas: r.tarifas, permisos }));
}

export async function responderDetalle(slug: string, idTxt: string, deps: DepsTarifas): Promise<Response> {
  const a = await actorDe(slug, "ver_tarifas", deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  return responder("detalle", () => deps.servicio.obtenerTarifa(deps.pool(), a.actor, id), (r) => json({ tarifa: r.tarifa }));
}

export async function responderHistorial(slug: string, idTxt: string, deps: DepsTarifas): Promise<Response> {
  const a = await actorDe(slug, "ver_tarifas", deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  return responder("historial", () => deps.servicio.historialTarifa(deps.pool(), a.actor, id), (r) => json({ eventos: r.eventos }));
}

export async function responderCrear(slug: string, req: Request, deps: DepsTarifas): Promise<Response> {
  const a = await actorEscritura(slug, "gestionar_tarifas", req, deps); if ("error" in a) return a.error;
  const b = a.cuerpo;
  return responder("crear", () => deps.servicio.crearTarifa(deps.pool(), a.actor, { clienteId: b.clienteId, rutaId: b.rutaId ?? 0, tamano: b.tamano ?? "", modo: b.modo, monto: b.monto, moneda: b.moneda ?? "GTQ", vigenteDesde: b.vigenteDesde, vigenteHastaExcl: b.vigenteHastaExcl, motivo: b.motivo, clave: b.clave } as never),
    (r) => json({ tarifa: r.tarifa, repetido: r.repetido }, r.repetido ? 200 : 201));
}

export async function responderReemplazar(slug: string, idTxt: string, req: Request, deps: DepsTarifas): Promise<Response> {
  const a = await actorEscritura(slug, "gestionar_tarifas", req, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  const b = a.cuerpo;
  return responder("reemplazar", () => deps.servicio.reemplazarTarifa(deps.pool(), a.actor, id, { monto: b.monto, vigenteDesde: b.vigenteDesde, motivo: b.motivo, clave: b.clave } as never),
    (r) => json({ anterior: r.anterior, nueva: r.nueva, repetido: r.repetido }, r.repetido ? 200 : 201));
}

export async function responderCerrar(slug: string, idTxt: string, req: Request, deps: DepsTarifas): Promise<Response> {
  const a = await actorEscritura(slug, "gestionar_tarifas", req, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Tarifa no encontrada.", codigo: "NO_ENCONTRADO" }, 404);
  const b = a.cuerpo;
  return responder("cerrar", () => deps.servicio.cerrarTarifa(deps.pool(), a.actor, id, { vigenteHastaExcl: b.vigenteHastaExcl, motivo: b.motivo, clave: b.clave } as never), (r) => json({ tarifa: r.tarifa, repetido: r.repetido }));
}

/** Vista previa de adopción: solo lectura (GET), pero exige el permiso de ADOPTAR porque muestra montos de Programación. */
export async function responderPreviaAdopcion(slug: string, url: URL, deps: DepsTarifas): Promise<Response> {
  const a = await actorDe(slug, "adoptar_tarifas", deps); if ("error" in a) return a.error;
  const clienteId = enteroOpc(url.searchParams.get("clienteId"));
  if (!clienteId) return json({ error: "Cliente no válido.", codigo: "VALIDACION" }, 400);
  return responder("previa", () => deps.servicio.previaAdopcion(deps.pool(), a.actor, clienteId), (r) => json({ items: r.items, truncado: r.truncado }));
}

export async function responderAdoptar(slug: string, req: Request, deps: DepsTarifas): Promise<Response> {
  const a = await actorEscritura(slug, "adoptar_tarifas", req, deps); if ("error" in a) return a.error;
  const b = a.cuerpo;
  return responder("adoptar", () => deps.servicio.adoptarTarifas(deps.pool(), a.actor, { clienteId: b.clienteId, items: b.items, motivo: b.motivo, clave: b.clave } as never),
    (r) => json({ adoptadas: r.adoptadas, repetido: r.repetido }, r.repetido ? 200 : 201));
}
