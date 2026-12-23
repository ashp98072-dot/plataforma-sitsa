"use client";
import { useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Rentabilidad (MIL-ACEL-CIERRE-02 B3, M02, SOLO laboratorio): indicadores sintéticos por entidad / centro / departamento / proyecto; lo no atribuido se muestra aparte y NO se reparte. */
type Fila = { ingresos: string; costos: string; gastos: string; resultado: string; margenPct: string | null };
type Grupo = Fila & { clave: string; codigo: string; nombre: string };
type Periodo = { periodo: { desde: string; hasta: string }; total: Fila; grupos: Grupo[]; sinAtribuir: Fila | null; conciliacion: { resultadoEstadoResultados: string; resultadoReporte: string; conciliado: boolean } };
type Datos = { aviso: string; agrupar: string; periodos: Periodo[]; comparacion: { ingresos: string; costos: string; gastos: string; resultado: string; margenPuntos: string | null } | null };
const msg = (x: unknown) => (x as Error).message;
const descargar = (nombre: string, tipo: string, datos: BlobPart) => { const a = document.createElement("a"), u = URL.createObjectURL(new Blob([datos], { type: tipo })); a.href = u; a.download = nombre; a.click(); URL.revokeObjectURL(u); };

export function RentabilidadPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/rentabilidad`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ agrupar: "ENTIDAD", desde: "", hasta: "", cDesde: "", cHasta: "", costos: "" });
  const cuerpo = () => ({ agrupar: f.agrupar, periodo: { desde: f.desde, hasta: f.hasta }, ...(f.cDesde && f.cHasta ? { comparar: { desde: f.cDesde, hasta: f.cHasta } } : {}), costoSecciones: f.costos.split(",").map(s => s.trim()).filter(Boolean) });
  const run = (fn: () => Promise<unknown>) => async () => { setError(""); setOk(""); try { await fn(); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="rt-aviso" className="font-semibold">{d?.aviso ?? "Indicadores sintéticos de laboratorio: lo no atribuido se muestra aparte y no se reparte; no hay política de distribución de costos aprobada."}</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Configuración de rentabilidad" onSubmit={e => { e.preventDefault(); run(async () => setD(await api(`${base}?${ctx.q}`, { method: "POST", body: cuerpo() })))(); }}>
      <label>Agrupar por <select data-testid="rt-agrupar" className={CLASE_CAMPO} value={f.agrupar} onChange={e => setF({ ...f, agrupar: e.target.value })}><option value="ENTIDAD">Entidad</option><option value="CENTRO">Centro de costo</option><option value="DEPARTAMENTO">Departamento</option><option value="PROYECTO">Proyecto</option></select></label>
      <label>Desde <input data-testid="rt-desde" type="date" className={CLASE_CAMPO} value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} required /></label>
      <label>Hasta <input data-testid="rt-hasta" type="date" className={CLASE_CAMPO} value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} required /></label>
      <label>Comparar desde <input data-testid="rt-cdesde" type="date" className={CLASE_CAMPO} value={f.cDesde} onChange={e => setF({ ...f, cDesde: e.target.value })} /></label>
      <label>Comparar hasta <input data-testid="rt-chasta" type="date" className={CLASE_CAMPO} value={f.cHasta} onChange={e => setF({ ...f, cHasta: e.target.value })} /></label>
      <label>Secciones que cuentan como costo (separadas por coma) <input data-testid="rt-costos" className={CLASE_CAMPO} value={f.costos} onChange={e => setF({ ...f, costos: e.target.value })} /></label>
      <div className="flex gap-2"><button data-testid="rt-ejecutar" className={CLASE_BOTON} type="submit">Calcular</button>
        <button type="button" data-testid="rt-csv" className={CLASE_BOTON} onClick={run(async () => { const r = await api(`${base}/csv?${ctx.q}`, { method: "POST", body: cuerpo() }) as { nombre: string; contenido: string }; descargar(r.nombre, "text/csv;charset=utf-8", r.contenido); setOk("CSV generado."); })}>Exportar CSV</button>
        <button type="button" data-testid="rt-excel" className={CLASE_BOTON} onClick={run(async () => { const r = await api(`${base}/excel?${ctx.q}`, { method: "POST", body: cuerpo() }) as { nombre: string; base64: string }; descargar(r.nombre, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Uint8Array.from(atob(r.base64), c => c.charCodeAt(0))); setOk("Excel generado."); })}>Exportar Excel</button></div></form>
    {d?.periodos.map((p, i) => <div key={i} className={CLASE_TABLA} data-testid={`rt-periodo-${i}`}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Periodo {p.periodo.desde} a {p.periodo.hasta} — {p.conciliacion.conciliado ? "conciliado con el Estado de Resultados" : "NO concilia con el Estado de Resultados"}</caption>
      <thead><tr>{["Grupo", "Código", "Ingresos", "Costos", "Gastos", "Resultado", "Margen %"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{p.grupos.map(g => <tr key={g.clave} className="border-t border-[var(--border)]"><td className="p-2">{g.nombre}</td><td className="p-2">{g.codigo}</td><td className="p-2">{g.ingresos}</td><td className="p-2">{g.costos}</td><td className="p-2">{g.gastos}</td><td className="p-2">{g.resultado}</td><td className="p-2">{g.margenPct ?? "—"}</td></tr>)}
        {p.sinAtribuir ? <tr data-testid={`rt-sin-${i}`} className="border-t border-[var(--border)]"><td className="p-2">No atribuido</td><td className="p-2">SIN_ATRIBUIR</td><td className="p-2">{p.sinAtribuir.ingresos}</td><td className="p-2">{p.sinAtribuir.costos}</td><td className="p-2">{p.sinAtribuir.gastos}</td><td className="p-2">{p.sinAtribuir.resultado}</td><td className="p-2">{p.sinAtribuir.margenPct ?? "—"}</td></tr> : null}
        <tr className="border-t border-[var(--border)] font-semibold" data-testid={`rt-total-${i}`}><td className="p-2">Total de la entidad</td><td className="p-2" /><td className="p-2">{p.total.ingresos}</td><td className="p-2">{p.total.costos}</td><td className="p-2">{p.total.gastos}</td><td className="p-2">{p.total.resultado}</td><td className="p-2">{p.total.margenPct ?? "—"}</td></tr></tbody></table></div>)}
    {d?.comparacion ? <p data-testid="rt-comparacion">Diferencia entre periodos (primero − segundo): ingresos {d.comparacion.ingresos}, costos {d.comparacion.costos}, gastos {d.comparacion.gastos}, resultado {d.comparacion.resultado}{d.comparacion.margenPuntos ? `, margen ${d.comparacion.margenPuntos} puntos` : ""}.</p> : null}
  </div>;
}
