import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import type { controlesConsistencia, trazabilidadServicio, PoolTraza } from "./trazabilidad";
import type { listarReportes, ReporteResumen } from "./borradores";
import { csvDeReportes } from "./lista-csv";

/** NOVALVION 2027 — HTTP de solo lectura de trazabilidad y consistencia. Empresa, usuario y entidades salen de la SESIÓN (permiso `ver_reportes`). */
export type DepsTraza = { guard: typeof requireRepSem; pool: () => PoolTraza; servicio: { controlesConsistencia: typeof controlesConsistencia; trazabilidadServicio: typeof trazabilidadServicio } };
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (c: unknown, status = 200) => NextResponse.json(c, { status, headers: NO_STORE });
const entero = (t: string | null) => (t !== null && /^[1-9][0-9]{0,9}$/.test(t) ? Number(t) : null);
const STATUS = { NO_ENCONTRADO: 404, VALIDACION: 400 } as const;
/** Entidades donde la persona acredita `ver_tarifas` (⊆ las del guard); sin el permiso, ninguna. Los importes solo salen de ellas. */
async function entidadesMontos(guard: typeof requireRepSem, slug: string, entidadIds: number[]): Promise<number[]> {
  try { const g = await guard(slug, "ver_tarifas"); return g.error ? [] : g.entidadIds.filter((e: number) => entidadIds.includes(e)); } catch { return []; }
}

export async function responderConsistencia(slug: string, url: string, deps: DepsTraza): Promise<Response> {
  const g = await deps.guard(slug, "ver_reportes"); if (g.error) return g.error;
  const rt = new URL(url, "http://x").searchParams.get("reporteId");
  const reporteId = rt === null || rt === "" ? undefined : entero(rt);
  if (reporteId === null) return json({ error: "Reporte no válido.", codigo: "VALIDACION" }, 400);
  try {
    const r = await deps.servicio.controlesConsistencia(deps.pool(), { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, entidadMontosIds: await entidadesMontos(deps.guard, slug, g.entidadIds) }, { reporteId });
    return r.ok ? json({ hallazgos: r.hallazgos, revisados: r.revisados, generado: r.generado }) : json({ error: r.mensaje, codigo: r.codigo }, STATUS[r.codigo]);
  } catch (e) { console.error("[rep-sem] consistencia", e instanceof Error ? e.message : "error"); return json({ error: "No se pudieron ejecutar los controles.", codigo: "ERROR_INTERNO" }, 500); }
}

export async function responderTrazabilidad(slug: string, idTxt: string, deps: DepsTraza): Promise<Response> {
  const g = await deps.guard(slug, "ver_reportes"); if (g.error) return g.error;
  const id = entero(idTxt); if (id === null) return json({ error: "Viaje no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.trazabilidadServicio(deps.pool(), { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds, entidadMontosIds: await entidadesMontos(deps.guard, slug, g.entidadIds) }, id);
    if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, STATUS[r.codigo]);
    const { ok: _ok, ...resto } = r; void _ok; return json(resto);
  } catch (e) { console.error("[rep-sem] trazabilidad", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo consultar la trazabilidad.", codigo: "ERROR_INTERNO" }, 500); }
}

const MAX_PAGINAS = 50;   // 50 × 100 = 5 000 reportes por exportación; si hay más se avisa en la cabecera
export type DepsListaCsv = { guard: typeof requireRepSem; pool: () => PoolTraza; servicio: { listarReportes: typeof listarReportes } };
/** CSV de la lista filtrada (permiso `exportar_reportes`). Los filtros se validan en el servicio; el actor sale de la sesión. */
export async function responderListaCsv(slug: string, url: string, deps: DepsListaCsv): Promise<Response> {
  const g = await deps.guard(slug, "exportar_reportes"); if (g.error) return g.error;
  const q = new URL(url, "http://x").searchParams;
  const clienteId = q.get("clienteId") ? entero(q.get("clienteId")) : undefined, entidadId = q.get("entidadId") ? entero(q.get("entidadId")) : undefined;
  if (clienteId === null || entidadId === null) return json({ error: "Filtro no válido.", codigo: "VALIDACION" }, 400);
  const actor = { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds };
  try {
    const montosIds = await entidadesMontos(deps.guard, slug, g.entidadIds);
    const todos: ReporteResumen[] = [];
    let truncado = false;
    for (let page = 1; page <= MAX_PAGINAS; page++) {
      const r = await deps.servicio.listarReportes(deps.pool() as never, actor, { clienteId, entidadId, estado: q.get("estado") || undefined, desde: q.get("desde") || undefined, hasta: q.get("hasta") || undefined, facturacion: q.get("facturacion") || undefined, page, pageSize: 100 });
      if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, r.codigo === "VALIDACION" ? 400 : r.codigo === "NO_ENCONTRADO" ? 404 : 503);
      todos.push(...r.reportes.map((x) => (x.entidadId !== null && montosIds.includes(x.entidadId) ? x : { ...x, importeAprobado: null, importeFacturado: null })));
      if (page >= r.totalPaginas) break; if (page === MAX_PAGINAS) truncado = true;
    }
    return new NextResponse(csvDeReportes(todos), { status: 200, headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="reportes-semanales.csv"', ...(truncado ? { "X-Exportacion-Truncada": "1" } : {}) } });
  } catch (e) { console.error("[rep-sem] lista-csv", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo generar la exportación.", codigo: "ERROR_INTERNO" }, 500); }
}
