"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type T = { id: number; cuentaOrigenId: number; cuentaDestinoId: number; monto: string; moneda: string; fecha: string; referencia: string; estado: string; asientoId: number | null; asientoReversoId: number | null; lineaOrigenId: number | null; lineaDestinoId: number | null; conciliacion: string };
type Saldo = { cuentaBancariaId: number; banco: string; alias: string; moneda: string; saldoContable: string };
type Ev = { id: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; en: string };
const nuevaClave = () => `trf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** MIL-CONSOL-03 G07 — Transferencias entre cuentas propias (laboratorio, GTQ): solicitar → autorizar (otra persona) → ejecutar (una partida atómica) → conciliar origen y destino → revertir. No es ingreso ni egreso. */
export function PanelTransferencias({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [filas, setFilas] = useState<T[]>([]), [saldos, setSaldos] = useState<Saldo[]>([]), [total, setTotal] = useState(""), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [dato, setDato] = useState("");
  const [sel, setSel] = useState<number | null>(null), [hist, setHist] = useState<Ev[]>([]);
  const [f, setF] = useState({ cuentaOrigenId: "", cuentaDestinoId: "", fecha: "", monto: "", referencia: "", clave: nuevaClave() });
  const url = `${base}/transferencias${q}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.transferencias); setSaldos(d.saldos.cuentas); setTotal(String(d.saldos.total)); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const verHistorial = (id: number) => { setSel(id); fetch(`${base}/transferencias/historial/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setHist(d.historial)).catch(e => setError(e.message)); };
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, id?: number) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/transferencias${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); setDato(""); await cargar(); if (id) verHistorial(id); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const nom = (id: number) => { const c = cuentas.find(x => x.id === id); return c ? `${c.banco} · ${c.alias}` : `#${id}`; };
  const acciones = (t: T) => <div className="flex flex-wrap gap-1">
    {t.estado === "SOLICITADA" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/autorizar/${t.id}`, {}, "Transferencia autorizada.", t.id)}>Autorizar {t.id}</button>}
    {t.estado === "AUTORIZADA" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/ejecutar/${t.id}`, {}, "Transferencia ejecutada.", t.id)}>Ejecutar {t.id}</button>}
    {t.estado === "EJECUTADA" && t.lineaOrigenId === null && <button disabled={ocupado || !/^[1-9]\d*$/.test(dato.trim())} className={CLASE_BOTON} onClick={() => enviar(`/conciliar/${t.id}`, { extremo: "ORIGEN", lineaId: Number(dato) }, "Extremo origen conciliado.", t.id)}>Conciliar origen {t.id}</button>}
    {t.estado === "EJECUTADA" && t.lineaDestinoId === null && <button disabled={ocupado || !/^[1-9]\d*$/.test(dato.trim())} className={CLASE_BOTON} onClick={() => enviar(`/conciliar/${t.id}`, { extremo: "DESTINO", lineaId: Number(dato) }, "Extremo destino conciliado.", t.id)}>Conciliar destino {t.id}</button>}
    {t.estado === "EJECUTADA" && t.lineaOrigenId !== null && <button disabled={ocupado || dato.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/desconciliar/${t.id}`, { extremo: "ORIGEN", motivo: dato }, "Extremo origen desconciliado.", t.id)}>Desconciliar origen {t.id}</button>}
    {t.estado === "EJECUTADA" && t.lineaDestinoId !== null && <button disabled={ocupado || dato.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/desconciliar/${t.id}`, { extremo: "DESTINO", motivo: dato }, "Extremo destino desconciliado.", t.id)}>Desconciliar destino {t.id}</button>}
    {t.estado === "EJECUTADA" && <button disabled={ocupado || dato.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/revertir/${t.id}`, { motivo: dato }, "Transferencia revertida.", t.id)}>Revertir transferencia {t.id}</button>}
    <button className={CLASE_BOTON} onClick={() => verHistorial(t.id)}>Historial transferencia {t.id}</button>
  </div>;
  return <div className="space-y-4">
    <p>Mueve fondos entre dos cuentas bancarias propias (GTQ, misma entidad) con <strong>una sola partida</strong>. <strong>No es ingreso ni egreso</strong>. Laboratorio: la política contable definitiva está pendiente de Contabilidad.</p>
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar transferencias (CSV)</a>
      <label>Dato de la acción <input aria-label="Dato de la acción de transferencia" className={CLASE_CAMPO} value={dato} placeholder="id de línea del extracto o motivo" onChange={e => setDato(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Saldo contable por cuenta bancaria (total GTQ: <span data-testid="total-cuentas-propias">{total}</span>)</caption><thead><tr>{["Cuenta", "Moneda", "Saldo contable"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{saldos.map(s => <tr key={s.cuentaBancariaId} className="border-t border-[var(--border)]"><td className="p-2">{s.banco} · {s.alias}</td><td className="p-2">{s.moneda}</td><td className={CLASE_NUM}>{s.saldoContable}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Transferencias entre cuentas propias</caption><thead><tr>{["Id", "Origen", "Destino", "Fecha", "Monto", "Referencia", "Estado", "Conciliación", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(t => <tr key={t.id} className="border-t border-[var(--border)]"><td className="p-2">{t.id}</td><td className="p-2">{nom(t.cuentaOrigenId)}</td><td className="p-2">{nom(t.cuentaDestinoId)}</td><td className="p-2">{t.fecha}</td><td className={CLASE_NUM}>{t.monto} {t.moneda}</td><td className="p-2">{t.referencia}</td><td className="p-2">{t.estado}</td><td className="p-2">{t.conciliacion}</td><td className="p-2">{acciones(t)}</td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={9}>No hay transferencias registradas.</td></tr>}</tbody></table></div>
    {sel !== null && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de la transferencia {sel}</caption><thead><tr>{["Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">u{e.usuarioId}</td><td className="p-2">{e.motivo ?? "—"}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar("", { cuentaOrigenId: Number(f.cuentaOrigenId), cuentaDestinoId: Number(f.cuentaDestinoId), fecha: f.fecha, monto: f.monto, moneda: "GTQ", referencia: f.referencia, claveIdempotencia: f.clave }, "Transferencia solicitada.").then(() => setF(x => ({ ...x, clave: nuevaClave() }))); }}>
      <h2 className="font-semibold">Solicitar transferencia</h2>
      <label>Cuenta origen <select aria-label="Cuenta origen de la transferencia" className={CLASE_CAMPO} required value={f.cuentaOrigenId} onChange={e => setF({ ...f, cuentaOrigenId: e.target.value })}><option value="">Selecciona</option>{cuentas.filter(c => c.moneda === "GTQ").map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias}</option>)}</select></label>
      <label>Cuenta destino <select aria-label="Cuenta destino de la transferencia" className={CLASE_CAMPO} required value={f.cuentaDestinoId} onChange={e => setF({ ...f, cuentaDestinoId: e.target.value })}><option value="">Selecciona</option>{cuentas.filter(c => c.moneda === "GTQ").map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias}</option>)}</select></label>
      <label>Fecha <input aria-label="Fecha de la transferencia" type="date" className={CLASE_CAMPO} required value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></label>
      <label>Monto <input aria-label="Monto de la transferencia" className={CLASE_CAMPO} inputMode="decimal" required pattern="\d{1,12}\.\d{2}" placeholder="1250.00" value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} /></label>
      <label>Referencia <input aria-label="Referencia de la transferencia" className={CLASE_CAMPO} required minLength={3} maxLength={120} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Solicitar transferencia</button>
    </form>
  </div>;
}
