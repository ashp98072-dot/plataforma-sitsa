"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, fmtMonto, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string; activa: boolean };
type Linea = { fecha: string; clave: string; tipotr: string; documento: string | null; referencia: string | null; tercero: string | null; debe: string; haber: string; acumulado: string; estadoBanco: string };
type Libro = { lineas: Linea[]; totales: { ingresos: string; egresos: string; neto: string }; saldoFinalCalculado: string; saldoInicial: { valor: string; origen: string }; sinClasificar: number; excluidos: { desembolsosAnulados: { cantidad: number }; ingresosRevertidos: { cantidad: number } }; aviso: string };
type Tipotr = { claves: string[]; vigentes: { clave: string; tipotr: string | null }[] };
type Doc = { tipo: "egreso" | "ingreso"; id: number; etiqueta: string; estado: string; monto: string; moneda: string };
type Reimp = { secuencia: number; motivo: string; usuarioId: number; en: string };

/** Libro de bancos neutral (TIPOTR configurable), cheques anulados y reimpresión CONTROLADA de comprobantes (laboratorio). Reimprimir no crea ningún movimiento: solo deja un registro con motivo. */
export function PanelLibroComprobantes({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const hoy = new Date().toISOString().slice(0, 10);
  const [cuenta, setCuenta] = useState(""), [desde, setDesde] = useState(`${hoy.slice(0, 8)}01`), [hasta, setHasta] = useState(hoy), [saldo, setSaldo] = useState("");
  const [libro, setLibro] = useState<Libro | null>(null), [tipotr, setTipotr] = useState<Tipotr | null>(null), [docs, setDocs] = useState<Doc[]>([]);
  const [sel, setSel] = useState<Doc | null>(null), [motivo, setMotivo] = useState(""), [hist, setHist] = useState<Reimp[]>([]);
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [errReimp, setErrReimp] = useState(""), [sinPermisoReimp, setSinPermisoReimp] = useState<Record<string, boolean>>({});
  const rutaDoc = (d: Doc) => d.tipo === "egreso" ? `${base}/desembolsos/${d.id}` : `${base}/ingresos/${d.id}`;
  const cargarDocs = useCallback(async () => {
    try {
      const [e, i, t] = await Promise.all([fetch(`${base}/desembolsos${q}`, { cache: "no-store" }).then(leer).catch(() => ({ desembolsos: [] })), fetch(`${base}/ingresos${q}`, { cache: "no-store" }).then(leer).catch(() => ({ ingresos: [] })), fetch(`${base}/tipotr${q}`, { cache: "no-store" }).then(leer).catch(() => null)]);
      setDocs([
        ...e.desembolsos.filter((d: { numeroVoucher: string | null }) => d.numeroVoucher).map((d: { id: number; numeroVoucher: string; estado: string; monto: string; moneda: string }) => ({ tipo: "egreso" as const, id: d.id, etiqueta: `Egreso ${d.numeroVoucher}`, estado: d.estado, monto: d.monto, moneda: d.moneda })),
        ...i.ingresos.map((d: { id: number; estado: string; monto: string; moneda: string }) => ({ tipo: "ingreso" as const, id: d.id, etiqueta: `Ingreso ING-${d.id}`, estado: d.estado, monto: d.monto, moneda: d.moneda })),
      ]);
      setTipotr(t);
    } catch (e) { setError((e as Error).message); }
  }, [base, q]);
  useEffect(() => { Promise.resolve().then(cargarDocs); }, [cargarDocs]);
  const cargarHist = useCallback(async (d: Doc) => { try { setHist((await fetch(`${rutaDoc(d)}/reimpresion${q}`, { cache: "no-store" }).then(leer)).reimpresiones); } catch (e) { setError((e as Error).message); } }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const consultar = async () => {
    setError(""); setOk(""); setLibro(null);
    try { setLibro((await fetch(`${base}/libro-bancos${q}&cuenta=${cuenta}&desde=${desde}&hasta=${hasta}${saldo ? `&saldoInicial=${encodeURIComponent(saldo)}` : ""}`, { cache: "no-store" }).then(leer)).reporte); } catch (e) { setError((e as Error).message); }
  };
  const guardarTipotr = async (clave: string, valor: string) => {
    setError(""); setOk("");
    try { await fetch(`${base}/tipotr${q}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clave, tipotr: valor.trim() || null }) }).then(leer); setOk(`Clasificación de ${clave} guardada.`); await cargarDocs(); } catch (e) { setError((e as Error).message); }
  };
  const reimprimir = async () => {
    if (!sel) return; setOcupado(true); setError(""); setOk(""); setErrReimp("");
    try { const r = await fetch(`${rutaDoc(sel)}/reimpresion${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ motivo }) }).then(leer); setOk(`Reimpresión ${r.reimpresion.secuencia} registrada para ${sel.etiqueta}. No se creó ningún movimiento.`); setMotivo(""); await cargarHist(sel); }
    catch (e) {
      // UAT-02 P1-6: el mensaje se muestra JUNTO a la acción y, ante 403, el botón queda bloqueado para ese comprobante (el servidor sigue siendo quien decide).
      if ((e as { status?: number }).status === 403) { setSinPermisoReimp(p => ({ ...p, [`${sel.tipo}`]: true })); setErrReimp(`No tienes permiso para reimprimir este comprobante (${sel.tipo === "ingreso" ? "se requiere edición en Conciliación bancaria" : "se requiere edición en Desembolsos"}). No se registró ninguna reimpresión. Pide el acceso a quien administra los permisos o solicita la reimpresión a otra persona autorizada. Puedes seguir consultando el PDF.`); }
      else setErrReimp((e as Error).message);
    } finally { setOcupado(false); }
  };
  const rango = `${q}&cuenta=${cuenta}&desde=${desde}&hasta=${hasta}${saldo ? `&saldoInicial=${encodeURIComponent(saldo)}` : ""}`;
  return <section className="space-y-6" aria-label="Libro de bancos y comprobantes">
    <h2 className="font-semibold">Libro de bancos y comprobantes (laboratorio)</h2>
    <Aviso error={error} ok={ok} />
    <div className="space-y-3">
      <h3 className="font-medium">Libro de bancos (vista neutral)</h3>
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <label>Cuenta bancaria <select aria-label="Cuenta del libro" className={CLASE_CAMPO} value={cuenta} onChange={e => setCuenta(e.target.value)}><option value="">Elegir…</option>{cuentas.filter(c => c.activa).map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select></label>
        <label>Desde <input aria-label="Desde" type="date" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
        <label>Hasta <input aria-label="Hasta" type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
        <label>Saldo inicial declarado (opcional) <input aria-label="Saldo inicial declarado" className={CLASE_CAMPO} inputMode="decimal" placeholder="0.00" value={saldo} onChange={e => setSaldo(e.target.value)} /></label>
        <button className={CLASE_BOTON} disabled={!cuenta} onClick={consultar}>Consultar libro</button>
        <a className={CLASE_BOTON} aria-disabled={!cuenta} href={cuenta ? `${base}/libro-bancos${rango}&formato=csv` : undefined}>Exportar CSV</a>
        <a className={CLASE_BOTON} aria-disabled={!cuenta} href={cuenta ? `${base}/libro-bancos${rango}&formato=xlsx` : undefined}>Exportar Excel</a>
      </div>
      {libro && <div className={CLASE_TABLA}>
        <table className="w-full text-left text-sm"><caption className="pb-2 text-left">Movimientos acreditados de Tesorería · saldo inicial {libro.saldoInicial.valor} ({libro.saldoInicial.origen})</caption>
          <thead><tr>{["Fecha", "Clave", "TIPOTR", "Documento", "Tercero", "Debe", "Haber", "Acumulado", "Estado banco"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
          <tbody>{libro.lineas.length === 0 && <tr><td colSpan={9} className="p-2">Sin movimientos en el rango.</td></tr>}
            {libro.lineas.map((l, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{l.fecha}</td><td className="p-2">{l.clave}</td><td className="p-2">{l.tipotr}</td><td className="p-2">{l.documento ?? "—"}</td><td className="p-2">{l.tercero ?? "—"}</td>
              <td className={CLASE_NUM}>{fmtMonto(l.debe)}</td><td className={CLASE_NUM}>{fmtMonto(l.haber)}</td><td className={CLASE_NUM}>{fmtMonto(l.acumulado)}</td><td className="p-2">{l.estadoBanco}</td></tr>)}</tbody></table>
        <p role="status" aria-label="Totales del libro">Ingresos {fmtMonto(libro.totales.ingresos)} · egresos {fmtMonto(libro.totales.egresos)} · saldo calculado {fmtMonto(libro.saldoFinalCalculado)} · sin clasificar: {libro.sinClasificar} · excluidos: {libro.excluidos.desembolsosAnulados.cantidad} egresos anulados y {libro.excluidos.ingresosRevertidos.cantidad} ingresos revertidos.</p>
        <p className="text-sm">{libro.aviso}</p>
      </div>}
    </div>
    {tipotr && <div className="space-y-2">
      <h3 className="font-medium">Clasificación TIPOTR (configurable por entidad)</h3>
      <p className="text-sm">No se asume ninguna equivalencia con Milenium: sin código configurado el movimiento aparece como «SIN CLASIFICAR».</p>
      <ul className="space-y-2">{tipotr.claves.map(k => { const v = tipotr.vigentes.find(x => x.clave === k)?.tipotr ?? ""; return <li key={k + v} className="flex flex-wrap items-center gap-2"><span className="w-80">{k}</span>
        <input aria-label={`TIPOTR de ${k}`} className={CLASE_CAMPO} defaultValue={v} maxLength={20} onBlur={e => { if (e.target.value.trim().toUpperCase() !== v) guardarTipotr(k, e.target.value); }} /></li>; })}</ul>
    </div>}
    <div className="space-y-3">
      <h3 className="font-medium">Reimpresión controlada de comprobantes</h3>
      <p className="text-sm">Reimprimir conserva el número original y registra usuario, fecha y motivo. <strong>No crea ningún movimiento financiero.</strong></p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Comprobantes disponibles</caption>
        <thead><tr>{["Documento", "Estado", "Monto", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{docs.length === 0 && <tr><td colSpan={4} className="p-2">No hay comprobantes.</td></tr>}
          {docs.map(d => <tr key={`${d.tipo}-${d.id}`} className="border-t border-[var(--border)]"><td className="p-2">{d.etiqueta}</td><td className="p-2">{d.estado}</td><td className={CLASE_NUM}>{d.moneda} {fmtMonto(d.monto)}</td>
            <td className="flex flex-wrap gap-2 p-2"><a className={CLASE_BOTON} target="_blank" rel="noopener" href={`${rutaDoc(d)}/comprobante${q}&formato=pdf`}>Ver PDF</a>
              <button className={CLASE_BOTON} aria-label={`Reimprimir ${d.etiqueta}`} onClick={() => { setSel(d); setHist([]); setOk(""); setError(""); setErrReimp(""); cargarHist(d); }}>Reimprimir…</button></td></tr>)}</tbody></table></div>
      {sel && <div className="space-y-2 rounded border border-[var(--border)] p-3 print:hidden" role="group" aria-label={`Reimpresión de ${sel.etiqueta}`}>
        <p className="font-medium">Reimprimir {sel.etiqueta}</p>
        <label className="block">Motivo (obligatorio, mínimo 5 caracteres) <input aria-label="Motivo de la reimpresión" className={`${CLASE_CAMPO} w-full`} value={motivo} maxLength={300} onChange={e => setMotivo(e.target.value)} /></label>
        <button className={CLASE_BOTON} disabled={ocupado || motivo.trim().length < 5 || !!sinPermisoReimp[sel.tipo]} onClick={reimprimir}>Registrar reimpresión</button>
        {errReimp && <p role="alert" data-testid="reimp-error" className="text-sm text-red-500">{errReimp}</p>}
        <ol className="list-decimal pl-5 text-sm" aria-label="Historial de reimpresiones">{hist.length === 0 && <li className="list-none">Sin reimpresiones.</li>}{hist.map(h => <li key={h.secuencia} data-testid={`reimp-${h.secuencia}`}>Reimpresión {h.secuencia} — usuario {h.usuarioId} — {h.en} — {h.motivo} · <a className="underline" target="_blank" rel="noopener" href={`${rutaDoc(sel)}/comprobante${q}&formato=pdf&reimpresion=${h.secuencia}`}>Abrir reimpresión {h.secuencia} (PDF)</a></li>)}</ol>
      </div>}
    </div>
    <div className="flex flex-wrap gap-3 print:hidden">
      <a className={CLASE_BOTON} href={`${base}/cheques-anulados${q}&formato=csv`}>Cheques anulados (CSV)</a>
      <a className={CLASE_BOTON} href={`${base}/cheques-anulados${q}&formato=xlsx`}>Cheques anulados (Excel)</a>
    </div>
  </section>;
}
