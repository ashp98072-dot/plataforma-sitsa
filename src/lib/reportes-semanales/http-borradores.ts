import { resolverProveedorFiscal } from "./fiscal-tx";
import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import * as servicio from "./borradores";
import type { Actor, Fallo, PoolBorradores } from "./borradores";

/** REP-SEM-05 (F3) — respuestas HTTP de los borradores. Autorización y conexión inyectables para probar sin sesión ni base. */
export type DepsBorradores = {
  guard: typeof requireRepSem;
  pool: () => PoolBorradores;
  servicio: Pick<typeof servicio, "contextoCliente" | "crearBorrador" | "incorporarViajes" | "retirarLineas" | "editarPeriodo" | "listarReportes" | "obtenerReporte" | "historialReporte">;
};

const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (cuerpo: unknown, status = 200) => NextResponse.json(cuerpo, { status, headers: NO_STORE });
const MAX_CUERPO = 64 * 1024;

const responderFallo = (f: Fallo) => json({ error: f.mensaje, codigo: f.codigo, ...(f.rechazos ? { rechazos: f.rechazos } : {}), ...(f.versionActual !== undefined ? { versionActual: f.versionActual } : {}) }, f.status);
const error500 = (etiqueta: string, e: unknown) => { console.error(`[reportes-semanales] ${etiqueta}:`, e instanceof Error ? e.message : "error"); return json({ error: "No se pudo completar la operación." }, 500); };
const idRuta = (s: string) => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);
const enteroOpc = (s: string | null) => (s === null || s === "" ? undefined : /^[1-9]\d{0,9}$/.test(s) ? Number(s) : NaN);

/** Defensa de origen para las escrituras (además de la cookie de sesión): rechaza peticiones de otro sitio. */
export function origenPermitido(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origen = req.headers.get("origin");
  if (!origen) return true;
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return host !== null && new URL(origen).host === host;
  } catch { return false; }
}

async function leerCuerpo(req: Request): Promise<Record<string, unknown> | null> {
  const largo = Number(req.headers.get("content-length") ?? 0);
  if (largo > MAX_CUERPO) return null;
  try {
    const t = await req.text();
    if (t.length > MAX_CUERPO) return null;
    const v = JSON.parse(t) as unknown;
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
}

/** ¿Puede ESTE usuario gestionar borradores (y, si se indica, sobre esa entidad)? Solo informa a la interfaz qué mostrar: el servidor vuelve a exigirlo en cada escritura. */
export async function puedeGestionarBorradores(slug: string, guard: DepsBorradores["guard"], entidadId?: number | null): Promise<boolean> {
  try {
    const g = await guard(slug, "gestionar_borradores", entidadId ?? null);
    if (g.error) return false;
    return entidadId ? g.entidadIds.includes(entidadId) : g.entidadIds.length > 0;
  } catch { return false; }
}

/** Entidades sobre las que el usuario puede VER montos (`ver_tarifas`); vacío si no tiene el permiso o el proveedor lo deniega. */
async function entidadesConMontos(slug: string, guard: DepsBorradores["guard"]): Promise<number[]> {
  try { const g = await guard(slug, "ver_tarifas"); return g.error ? [] : g.entidadIds; } catch { return []; }
}

async function actorLectura(slug: string, deps: DepsBorradores): Promise<{ actor: Actor } | { error: Response }> {
  const g = await deps.guard(slug, "ver_reportes");
  if (g.error) return { error: g.error };
  return { actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds } };
}
async function actorEscritura(slug: string, req: Request, deps: DepsBorradores): Promise<{ actor: Actor; cuerpo: Record<string, unknown> } | { error: Response }> {
  if (!origenPermitido(req)) return { error: json({ error: "Origen no permitido." }, 403) };
  const g = await deps.guard(slug, "gestionar_borradores");
  if (g.error) return { error: g.error };
  const cuerpo = await leerCuerpo(req);
  if (!cuerpo) return { error: json({ error: "Cuerpo de la petición no válido.", codigo: "VALIDACION" }, 400) };
  // Protocolo común con Milenium: la atribución fiscal de los viajes se valida bajo su bloqueo con el puerto fiscal (producción: bloqueado ⇒ ningún viaje es elegible hasta la integración real).
  return { actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, fiscal: await resolverProveedorFiscal() }, cuerpo };
}

export async function responderContexto(slug: string, url: URL, deps: DepsBorradores): Promise<Response> {
  // El contexto solo sirve para CREAR un borrador: lo ve quien puede gestionarlos (un usuario de solo lectura recibe 403 SOLO_LECTURA).
  const g = await deps.guard(slug, "gestionar_borradores");
  if (g.error) return g.error;
  const a = { actor: { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds } };
  const clienteId = enteroOpc(url.searchParams.get("clienteId"));
  if (clienteId === undefined || Number.isNaN(clienteId)) return json({ error: "Cliente no válido.", codigo: "VALIDACION" }, 400);
  try { const r = await deps.servicio.contextoCliente(deps.pool(), a.actor, clienteId); return r.ok ? json({ contexto: r.contexto }) : responderFallo(r); } catch (e) { return error500("contexto", e); }
}

export async function responderLista(slug: string, url: URL, deps: DepsBorradores): Promise<Response> {
  const a = await actorLectura(slug, deps); if ("error" in a) return a.error;
  const q = url.searchParams;
  const clienteId = enteroOpc(q.get("clienteId")), entidadId = enteroOpc(q.get("entidadId")), page = enteroOpc(q.get("page")) ?? 1, pageSize = enteroOpc(q.get("pageSize")) ?? 25;
  if ([clienteId, entidadId, page, pageSize].some((n) => n !== undefined && Number.isNaN(n))) return json({ error: "Parámetros no válidos.", codigo: "VALIDACION" }, 400);
  try {
    const r = await deps.servicio.listarReportes(deps.pool(), a.actor, { clienteId, entidadId, estado: q.get("estado") || undefined, desde: q.get("desde") || undefined, hasta: q.get("hasta") || undefined, facturacion: q.get("facturacion") || undefined, page, pageSize });
    // Importes de la lista = información económica: solo de las entidades donde `ver_tarifas` aplica.
    const conMontos = r.ok ? await entidadesConMontos(slug, deps.guard) : [];
    if (r.ok) r.reportes = r.reportes.map((x) => (x.entidadId !== null && conMontos.includes(x.entidadId) ? x : { ...x, importeAprobado: null, importeFacturado: null }));
    return r.ok ? json({ reportes: r.reportes, total: r.total, page: r.page, pageSize: r.pageSize, totalPaginas: r.totalPaginas, permisos: { gestionar: await puedeGestionarBorradores(slug, deps.guard) } }) : responderFallo(r);
  } catch (e) { return error500("lista", e); }
}

export async function responderDetalle(slug: string, idTxt: string, deps: DepsBorradores): Promise<Response> {
  const a = await actorLectura(slug, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const conMontos = await entidadesConMontos(slug, deps.guard);
    const r = await deps.servicio.obtenerReporte(deps.pool(), a.actor, id, { incluirMontos: conMontos.length > 0 });
    // Defensa en profundidad: los montos solo salen si `ver_tarifas` cubre la entidad CONCRETA del reporte.
    if (r.ok && !(r.reporte.entidadId !== null && conMontos.includes(r.reporte.entidadId))) r.reporte.lineas = r.reporte.lineas.map((l) => ({ ...l, monto: null }));
    // Permiso de gestión sobre la entidad CONCRETA del reporte (la interfaz oculta las acciones si es falso).
    return r.ok ? json({ reporte: r.reporte, permisos: { gestionar: await puedeGestionarBorradores(slug, deps.guard, r.reporte.entidadId) } }) : responderFallo(r);
  } catch (e) { return error500("detalle", e); }
}

export async function responderHistorial(slug: string, idTxt: string, deps: DepsBorradores): Promise<Response> {
  const a = await actorLectura(slug, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try { const r = await deps.servicio.historialReporte(deps.pool(), a.actor, id); return r.ok ? json({ eventos: r.eventos }) : responderFallo(r); } catch (e) { return error500("historial", e); }
}

export async function responderCrear(slug: string, req: Request, deps: DepsBorradores): Promise<Response> {
  const a = await actorEscritura(slug, req, deps); if ("error" in a) return a.error;
  const b = a.cuerpo;
  try {
    // El actor sale de la SESIÓN; del cuerpo solo se toman los datos del reporte.
    const r = await deps.servicio.crearBorrador(deps.pool(), a.actor, { clienteId: b.clienteId, entidadId: b.entidadId, periodoDesde: b.periodoDesde, periodoHasta: b.periodoHasta, planIds: b.planIds, clave: b.clave, motivo: b.motivo } as never);
    return r.ok ? json({ reporte: r.reporte }, r.reporte.repetido ? 200 : 201) : responderFallo(r);
  } catch (e) { return error500("crear", e); }
}

type Op = "incorporar" | "retirar" | "editar";
export async function responderModificar(op: Op, slug: string, idTxt: string, req: Request, deps: DepsBorradores): Promise<Response> {
  const a = await actorEscritura(slug, req, deps); if ("error" in a) return a.error;
  const id = idRuta(idTxt); if (id === null) return json({ error: "Reporte no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  const b = a.cuerpo;
  try {
    const s = deps.servicio, p = deps.pool();
    const r = op === "incorporar" ? await s.incorporarViajes(p, a.actor, id, { planIds: b.planIds, clave: b.clave, versionEsperada: b.versionEsperada, motivo: b.motivo } as never)
      : op === "retirar" ? await s.retirarLineas(p, a.actor, id, { lineaIds: b.lineaIds, clave: b.clave, versionEsperada: b.versionEsperada, motivo: b.motivo } as never)
        : await s.editarPeriodo(p, a.actor, id, { periodoDesde: b.periodoDesde, periodoHasta: b.periodoHasta, clave: b.clave, versionEsperada: b.versionEsperada, motivo: b.motivo } as never);
    return r.ok ? json({ resultado: r.resultado }) : responderFallo(r);
  } catch (e) { return error500(op, e); }
}
