"use client";
import { useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Reportes de CxP (MIL-ACEL-12, laboratorio). Antigüedad y estado de cuenta siguen en sus pantallas propias; aquí cartera, anticipos, notas, pagos, programación y conciliación. */
type Reporte = { titulo: string; columnas: string[]; filas: string[][]; totales: { moneda: string; concepto: string; total: string }[]; notas: string[] };
const TIPOS: [string, string][] = [["cartera", "Cartera de proveedores"], ["anticipos", "Anticipos"], ["notas-credito", "Notas de crédito"], ["pagos", "Pagos realizados"], ["programacion", "Programación de pagos"], ["conciliacion", "Conciliación contable"]];

export function CxpReportesPanel({ ctx }: { ctx: ContextoLab }) {
  const [tipo, setTipo] = useState("cartera"), [fl, setFl] = useState({ proveedor: "", desde: "", hasta: "", corte: "", moneda: "" }), [r, setR] = useState<Reporte | null>(null), [error, setError] = useState("");
  const qs = (extra = "") => { const p = new URLSearchParams(ctx.q); p.set("tipo", tipo); for (const [k, v] of Object.entries(fl)) if (v) p.set(k, v); return `${p.toString()}${extra}`; };
  const generar = async () => { setError(""); try { setR((await api(`${ctx.raiz}/operaciones/cxp/reporte?${qs()}`)) as Reporte); } catch (e) { setError((e as Error).message); } };
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p role="note">Laboratorio con datos sintéticos. El saldo actual es lo vigente hoy; el saldo al corte es el histórico acreditado con la fecha de cada movimiento. No se mezclan monedas ni se convierten.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Filtros del reporte de CxP" onSubmit={e => { e.preventDefault(); void generar(); }}>
      <label>Reporte <select className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{TIPOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      <label>Proveedor (id) <input className={CLASE_CAMPO} value={fl.proveedor} onChange={e => setFl({ ...fl, proveedor: e.target.value })} /></label>
      <label>Desde <input type="date" className={CLASE_CAMPO} value={fl.desde} onChange={e => setFl({ ...fl, desde: e.target.value })} /></label>
      <label>Hasta <input type="date" className={CLASE_CAMPO} value={fl.hasta} onChange={e => setFl({ ...fl, hasta: e.target.value })} /></label>
      <label>Corte histórico (cartera) <input type="date" className={CLASE_CAMPO} value={fl.corte} onChange={e => setFl({ ...fl, corte: e.target.value })} /></label>
      <label>Moneda <select className={CLASE_CAMPO} value={fl.moneda} onChange={e => setFl({ ...fl, moneda: e.target.value })}><option value="">Todas</option><option value="GTQ">GTQ</option><option value="USD">USD</option></select></label>
      <div className="flex gap-2"><button className={CLASE_BOTON} type="submit">Generar reporte</button>
        <a className={CLASE_BOTON} href={`${ctx.raiz}/operaciones/cxp/reporte?${qs("&formato=xlsx")}`} aria-label="Exportar reporte a Excel">Exportar a Excel</a>
        <button type="button" className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div></form>
    {r && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">{r.titulo}</caption>
      <thead><tr>{r.columnas.map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{r.filas.map((f, i) => <tr key={i} className="border-t border-[var(--border)]">{f.map((v, j) => <td key={j} className="p-2">{v}</td>)}</tr>)}{!r.filas.length && <tr><td className="p-2" colSpan={Math.max(r.columnas.length, 1)}>Sin datos para los filtros elegidos.</td></tr>}</tbody>
      <tfoot>{r.totales.map((t, i) => <tr key={i} className="border-t border-[var(--border)] font-semibold"><td className="p-2" colSpan={Math.max(r.columnas.length - 1, 1)}>{t.concepto} ({t.moneda})</td><td className="p-2">{t.total}</td></tr>)}</tfoot></table>
      {r.notas.map((n, i) => <p key={i} role="note">{n}</p>)}</div>}</div>;
}
