import { NextResponse } from "next/server";
import type { requireRepSem } from "./autorizacion";
import type { controlesConsistencia, trazabilidadServicio, PoolTraza } from "./trazabilidad";

/** NOVALVION 2027 — HTTP de solo lectura de trazabilidad y consistencia. Empresa, usuario y entidades salen de la SESIÓN (permiso `ver_reportes`). */
export type DepsTraza = { guard: typeof requireRepSem; pool: () => PoolTraza; servicio: { controlesConsistencia: typeof controlesConsistencia; trazabilidadServicio: typeof trazabilidadServicio } };
const NO_STORE = { "Cache-Control": "private, no-store" };
const json = (c: unknown, status = 200) => NextResponse.json(c, { status, headers: NO_STORE });
const entero = (t: string | null) => (t !== null && /^[1-9][0-9]{0,9}$/.test(t) ? Number(t) : null);
const STATUS = { NO_ENCONTRADO: 404, VALIDACION: 400 } as const;

export async function responderConsistencia(slug: string, url: string, deps: DepsTraza): Promise<Response> {
  const g = await deps.guard(slug, "ver_reportes"); if (g.error) return g.error;
  const rt = new URL(url, "http://x").searchParams.get("reporteId");
  const reporteId = rt === null || rt === "" ? undefined : entero(rt);
  if (reporteId === null) return json({ error: "Reporte no válido.", codigo: "VALIDACION" }, 400);
  try {
    const r = await deps.servicio.controlesConsistencia(deps.pool(), { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds }, { reporteId });
    return r.ok ? json({ hallazgos: r.hallazgos, revisados: r.revisados, generado: r.generado }) : json({ error: r.mensaje, codigo: r.codigo }, STATUS[r.codigo]);
  } catch (e) { console.error("[rep-sem] consistencia", e instanceof Error ? e.message : "error"); return json({ error: "No se pudieron ejecutar los controles.", codigo: "ERROR_INTERNO" }, 500); }
}

export async function responderTrazabilidad(slug: string, idTxt: string, deps: DepsTraza): Promise<Response> {
  const g = await deps.guard(slug, "ver_reportes"); if (g.error) return g.error;
  const id = entero(idTxt); if (id === null) return json({ error: "Viaje no encontrado.", codigo: "NO_ENCONTRADO" }, 404);
  try {
    const r = await deps.servicio.trazabilidadServicio(deps.pool(), { usuarioId: g.session.id, empresaId: g.empresa.id, entidadIds: g.entidadIds }, id);
    if (!r.ok) return json({ error: r.mensaje, codigo: r.codigo }, STATUS[r.codigo]);
    const { ok: _ok, ...resto } = r; void _ok; return json(resto);
  } catch (e) { console.error("[rep-sem] trazabilidad", e instanceof Error ? e.message : "error"); return json({ error: "No se pudo consultar la trazabilidad.", codigo: "ERROR_INTERNO" }, 500); }
}
