"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type R = { cuentaBancariaId: number; empresaId: number; entidadId: number; banco: string; alias: string; moneda: string; saldoContable: string; contableCompartido: boolean; extracto: { periodoHasta: string } | null; saldoBancarioAcreditado: string | null;
  ingresosEnTransito: string; egresosEnTransito: string; chequesPendientes: string; compromisosAutorizados: string; diferenciaConciliacion: string | null; lineasSinConciliar: string | null; residuoSinExplicar: string | null; disponibilidadEstimada: string | null; estado: string };
type Tot = { moneda: string; saldoContable: string; saldoBancarioAcreditado: string | null; disponibilidadEstimada: string | null; cuentasSinExtracto: number };

/** MIL-CONSOL-03 G13 — Disponibilidad bancaria (solo lectura): separa saldo contable, saldo bancario acreditado, tránsitos, cheques pendientes, compromisos y diferencias de conciliación. */
export function PanelDisponibilidad({ base, q }: { base: string; q: string }) {
  const [filas, setFilas] = useState<R[]>([]), [tot, setTot] = useState<Tot[]>([]), [aviso, setAviso] = useState(""), [banco, setBanco] = useState(""), [moneda, setMoneda] = useState(""), [error, setError] = useState("");
  const url = `${base}/disponibilidad${q}${banco ? `&banco=${encodeURIComponent(banco)}` : ""}${moneda ? `&moneda=${moneda}` : ""}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.reporte.filas); setTot(d.reporte.totales); setAviso(d.reporte.advertencia); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const v = (x: string | null) => x ?? "SIN EXTRACTO";
  return <div className="space-y-4">
    <p role="note">{aviso || "El saldo contable no es disponibilidad bancaria real."}</p>
    <Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label>Banco <input aria-label="Filtrar por banco" className={CLASE_CAMPO} value={banco} onChange={e => setBanco(e.target.value)} placeholder="nombre exacto" /></label>
      <label>Moneda <select aria-label="Filtrar por moneda" className={CLASE_CAMPO} value={moneda} onChange={e => setMoneda(e.target.value)}><option value="">Todas</option><option>GTQ</option><option>USD</option></select></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar disponibilidad (CSV)</a>
    </div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Disponibilidad bancaria por cuenta</caption>
      <thead><tr>{["Banco · cuenta", "Empresa/Entidad", "Moneda", "Saldo contable", "Saldo bancario acreditado", "Ingresos en tránsito", "Egresos en tránsito", "Cheques pendientes", "Compromisos autorizados", "Diferencia de conciliación", "Sin conciliar", "Residuo", "Disponibilidad estimada"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(r => <tr key={r.cuentaBancariaId} className="border-t border-[var(--border)]"><td className="p-2">{r.banco} · {r.alias}{r.contableCompartido ? " (cuenta contable compartida)" : ""}</td><td className="p-2">{r.empresaId}/{r.entidadId}</td><td className="p-2">{r.moneda}</td>
        <td className={CLASE_NUM}>{r.saldoContable}</td><td className={CLASE_NUM}>{v(r.saldoBancarioAcreditado)}{r.extracto ? ` (al ${r.extracto.periodoHasta})` : ""}</td><td className={CLASE_NUM}>{r.ingresosEnTransito}</td><td className={CLASE_NUM}>{r.egresosEnTransito}</td><td className={CLASE_NUM}>{r.chequesPendientes}</td><td className={CLASE_NUM}>{r.compromisosAutorizados}</td>
        <td className={CLASE_NUM}>{r.diferenciaConciliacion ?? "—"}</td><td className={CLASE_NUM}>{r.lineasSinConciliar ?? "—"}</td><td className={CLASE_NUM}>{r.residuoSinExplicar ?? "—"}</td><td className={CLASE_NUM}>{v(r.disponibilidadEstimada)}</td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={13}>No hay cuentas bancarias para los filtros elegidos.</td></tr>}</tbody>
      <tfoot>{tot.map(t => <tr key={t.moneda} className="border-t font-semibold"><td className="p-2" colSpan={3}>Total {t.moneda} ({t.cuentasSinExtracto} sin extracto)</td><td className={CLASE_NUM}>{t.saldoContable}</td><td className={CLASE_NUM}>{v(t.saldoBancarioAcreditado)}</td><td colSpan={7} /><td className={CLASE_NUM}>{v(t.disponibilidadEstimada)}</td></tr>)}</tfoot></table></div>
  </div>;
}
