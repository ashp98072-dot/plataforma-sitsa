import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import type { seguimientoClientes, serviciosSeguimiento, PoolSeg, FiltrosSeg } from "./seguimiento";
import type { centroControl } from "./centro-control";
import { csvSeguimiento, csvServicios } from "./seguimiento-csv";

/**
 * NOVALVION 2027 — HTTP de solo lectura del seguimiento por cliente y de las excepciones operativas.
 * `vista`: clientes (por defecto) | servicios | excepciones; `formato=csv` exige `exportar_reportes`. Empresa, usuario y entidades salen de la SESIÓN.
 */
export type DepsSeg = { guard: typeof requireRepSem; pool: () => PoolSeg; servicio: { seguimientoClientes: typeof seguimientoClientes; serviciosSeguimiento: typeof serviciosSeguimiento; centroControl?: typeof centroControl } };
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (c: unknown, status = 200) => NextResponse.json(c, { status, headers: NO_STORE });
const entero = (t: string | null) => (t !== null && /^[1-9][0-9]{0,9}$/.test(t) ? Number(t) : null);
const MAX_PAGINAS = 50, MAX_FILAS = 100;

export async function responderSeguimiento(slug: string, url: string, deps: DepsSeg): Promise<Response> {
  const q = new URL(url, "http://x").searchParams;
  const csv = q.get("formato") === "csv"; const vista = q.get("vista") ?? "clientes";
  if (!["clientes", "servicios", "excepciones", "control"].includes(vista)) return json({ error: "Vista no válida.", codigo: "VALIDACION" }, 400);
  const g = await deps.guard(slug, csv ? "exportar_reportes" : "ver_reportes"); if (g.error) return g.error;
  const opt = (k: string) => q.get(k) || undefined;
  const cid = opt("clienteId") ? entero(q.get("clienteId")) : undefined, eid = opt("entidadId") ? entero(q.get("entidadId")) : undefined;
  const page = opt("page") ? entero(q.get("page")) : 1, ps = opt("pageSize") ? entero(q.get("pageSize")) : undefined;
  if (cid === null || eid === null || page === null || ps === null) return json({ error: "Filtro no válido.", codigo: "VALIDACION" }, 400);
  const base: FiltrosSeg = { entidadId: eid, clienteId: cid, desde: q.get("desde") ?? "", hasta: q.get("hasta") ?? "", moneda: opt("moneda")?.toUpperCase(), estado: opt("estado"), etapa: opt("etapa"), corte: opt("corte") };
  // Importes: solo de las entidades donde la persona acredita `ver_tarifas` (defensa en profundidad; el servicio vuelve a aplicarlo).
  const gm = await deps.guard(slug, "ver_tarifas").catch(() => ({ error: true }) as never);
  const actor = { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, entidadMontosIds: gm.error ? [] : gm.entidadIds.filter((e: number) => g.entidadIds.includes(e)) };
  const st = (c: string) => (c === "VALIDACION" ? 400 : 503);
  try {
    if (vista === "control") {
      if (csv || !deps.servicio.centroControl) return json({ error: "Vista no válida.", codigo: "VALIDACION" }, 400);
      const r = await deps.servicio.centroControl(deps.pool(), actor, { ...base, page: undefined, pageSize: undefined, etapa: undefined });
      if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, st(r.codigo));
      const { ok: _ok, ...resto } = r; void _ok; return json(resto);
    }
    if (!csv) {
      const f = { ...base, page, pageSize: ps };
      const r = vista === "clientes" ? await deps.servicio.seguimientoClientes(deps.pool(), actor, f) : await deps.servicio.serviciosSeguimiento(deps.pool(), actor, f, { soloExcepciones: vista === "excepciones" });
      if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, st(r.codigo));
      const { ok: _ok, ...resto } = r; void _ok; return json(resto);
    }
    const todas: unknown[] = []; let truncado = false; let corte = base.corte ?? ""; 
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const f = { ...base, page: p, pageSize: MAX_FILAS };
      const r = vista === "clientes" ? await deps.servicio.seguimientoClientes(deps.pool(), actor, f) : await deps.servicio.serviciosSeguimiento(deps.pool(), actor, f, { soloExcepciones: vista === "excepciones" });
      if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, st(r.codigo));
      todas.push(...("filas" in r ? r.filas : r.servicios)); corte = r.corte;
      if (p >= r.totalPaginas) break; if (p === MAX_PAGINAS) truncado = true;
    }
    const cuerpo = vista === "clientes" ? csvSeguimiento(todas as never, { desde: base.desde, hasta: base.hasta, corte }) : csvServicios(todas as never);
    return new NextResponse(cuerpo, { status: 200, headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="seguimiento-${vista}.csv"`, ...(truncado ? { "X-Exportacion-Truncada": "1" } : {}) } });
  } catch (e) { console.error("[rep-sem] seguimiento", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo consultar el seguimiento.", codigo: "ERROR_INTERNO" }, 500); }
}
