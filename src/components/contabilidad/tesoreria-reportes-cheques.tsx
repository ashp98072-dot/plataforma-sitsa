"use client";
import { useCallback, useEffect, useState } from "react";
import { CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string; activa: boolean };
type Fila = { id: number; serie: string; numero: number; estado: string; fechaCheque: string; fechaVence: string | null; diasDesdeCheque: number; vencido: boolean; beneficiario: string; moneda: string; monto: string };
type Pendientes = { corte: string; filas: Fila[]; porEstado: Record<"EMITIDO" | "ENTREGADO", { cantidad: number; total: string }>; aviso: string };
type Correlativos = { filas: { chequeraId: number; serie: string; numeroInicial: number; numeroFinal: number; siguiente: number; estado: string; total: number; consumidos: number; anulados: number; disponibles: number; huecos: number; cuadra: boolean }[]; cuadra: boolean; aviso: string };

/** Reportes de cheques (laboratorio): pendientes de entrega y de cobro, y control de correlativos. Solo lectura; exportan CSV desde la misma API. */
export function PanelReportesCheques({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [cuenta, setCuenta] = useState(""), [corte, setCorte] = useState("");
  const [pend, setPend] = useState<Pendientes | null>(null), [corr, setCorr] = useState<Correlativos | null>(null), [error, setError] = useState("");
  const filtro = `${q}${cuenta ? `&cuenta=${cuenta}` : ""}`;
  const cargar = useCallback(async () => {
    setError("");
    try {
      const [p, c] = await Promise.all([
        fetch(`${base}/cheques-pendientes${filtro}${corte ? `&corte=${corte}` : ""}`, { cache: "no-store" }).then(leer),
        fetch(`${base}/control-correlativos${filtro}`, { cache: "no-store" }).then(leer),
      ]);
      setPend(p.reporte); setCorr(c.reporte);
    } catch (e) { setError((e as Error).message); }
  }, [base, filtro, corte]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <section className="space-y-4" aria-label="Reportes de cheques">
    <h2 className="font-semibold">Reportes de cheques (laboratorio)</h2>
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label>Cuenta bancaria <select aria-label="Cuenta del reporte" className={CLASE_CAMPO} value={cuenta} onChange={e => setCuenta(e.target.value)}><option value="">Todas</option>
        {cuentas.filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select></label>
      <label>Fecha de corte <input aria-label="Fecha de corte" type="date" className={CLASE_CAMPO} value={corte} onChange={e => setCorte(e.target.value)} /></label>
      <a className={CLASE_BOTON} href={`${base}/cheques-pendientes${filtro}${corte ? `&corte=${corte}` : ""}&formato=csv`}>Exportar pendientes (CSV)</a>
      <a className={CLASE_BOTON} href={`${base}/control-correlativos${filtro}&formato=csv`}>Exportar correlativos (CSV)</a>
      <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {pend && <div className={CLASE_TABLA}>
      <table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cheques pendientes de entrega y de cobro al {pend.corte}</caption>
        <thead><tr>{["Serie", "Número", "Estado", "Fecha", "Vence", "Días", "Beneficiario", "Monto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{pend.filas.length === 0 && <tr><td colSpan={8} className="p-2">No hay cheques pendientes.</td></tr>}
          {pend.filas.map(f => <tr key={f.id} className="border-t border-[var(--border)]"><td className="p-2">{f.serie || "—"}</td><td className="p-2">{f.numero}</td><td className="p-2">{f.estado === "EMITIDO" ? "Pendiente de entrega" : "Pendiente de cobro"}</td>
            <td className="p-2">{f.fechaCheque}</td><td className="p-2">{f.fechaVence ?? "—"}{f.vencido ? " (vencido)" : ""}</td><td className="p-2 tabular-nums">{f.diasDesdeCheque}</td><td className="p-2">{f.beneficiario}</td><td className="p-2 text-right tabular-nums">{f.moneda} {f.monto}</td></tr>)}</tbody></table>
      <p role="status" aria-label="Totales de pendientes">Pendientes de entrega: {pend.porEstado.EMITIDO.cantidad} por {pend.porEstado.EMITIDO.total} · pendientes de cobro: {pend.porEstado.ENTREGADO.cantidad} por {pend.porEstado.ENTREGADO.total}</p>
      <p className="text-sm">{pend.aviso}</p>
    </div>}
    {corr && <div className={CLASE_TABLA}>
      <table className="w-full text-left text-sm"><caption className="pb-2 text-left">Control de correlativos por chequera</caption>
        <thead><tr>{["Serie", "Rango", "Siguiente", "Consumidos", "Anulados", "Disponibles", "Huecos", "Cuadra"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{corr.filas.length === 0 && <tr><td colSpan={8} className="p-2">No hay chequeras.</td></tr>}
          {corr.filas.map(x => <tr key={x.chequeraId} className="border-t border-[var(--border)]"><td className="p-2">{x.serie || "—"}</td><td className="p-2">{x.numeroInicial}–{x.numeroFinal}</td><td className="p-2 tabular-nums">{x.siguiente}</td><td className="p-2 tabular-nums">{x.consumidos}</td>
            <td className="p-2 tabular-nums">{x.anulados}</td><td className="p-2 tabular-nums">{x.disponibles}</td><td className="p-2 tabular-nums">{x.huecos}</td><td className="p-2">{x.cuadra ? "Sí" : "NO CUADRA"}</td></tr>)}</tbody></table>
      <p role="status" aria-label="Resultado del control de correlativos">{corr.cuadra ? "Todos los correlativos cuadran." : "Hay chequeras cuyos correlativos NO cuadran."}</p>
    </div>}
  </section>;
}
