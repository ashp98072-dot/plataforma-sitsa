"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type T = { id: number; cuentaBancariaId: number; origenTipo: string; origenId: number; origenDetalle: string; fechaRecepcion: string; monto: string; moneda: string; boleta: string | null; estado: string; recibidoPor: number; preparadoPor: number | null; confirmadoPor: number | null; lineaId: number | null };
type Res = { cuentaBancariaId: number; moneda: string; enTransito: string; cantidadEnTransito: number; liquidado: string; revertido: string };
type Ev = { id: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; en: string };
const ORIGENES = [["CXP_DEVOLUCION_ANTICIPO", "Devolución de anticipo de proveedor"], ["CXC_COBRO", "Cobro de cliente"], ["CXC_ANTICIPO_CLIENTE", "Anticipo de cliente"]] as const;

/** MIL-CONSOL-03 G04 — Depósitos y traslados en tránsito (laboratorio, política contable pendiente): recibir → preparar → confirmar (otra persona) → liquidar contra el extracto; desconciliar y revertir. */
export function PanelTransitos({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [filas, setFilas] = useState<T[]>([]), [resumen, setResumen] = useState<Res[]>([]), [estado, setEstado] = useState(""), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const [sel, setSel] = useState<number | null>(null), [hist, setHist] = useState<Ev[]>([]), [dato, setDato] = useState("");
  const [f, setF] = useState({ origenTipo: ORIGENES[0][0] as string, origenId: "", origenDetalle: "", cuentaBancariaId: "", fecha: "", monto: "", moneda: "GTQ", referencia: "" });
  const url = `${base}/transitos${q}${estado ? `&estado=${estado}` : ""}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.transitos); setResumen(d.resumen); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const verHistorial = useCallback((id: number) => { setSel(id); fetch(`${base}/transitos/historial/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setHist(d.historial)).catch(e => setError(e.message)); }, [base, q]);
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, id?: number) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/transitos${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); setDato(""); await cargar(); if (id) verHistorial(id); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const acciones = (t: T) => <div className="flex flex-wrap gap-1">
    {t.estado === "RECIBIDO" && <button disabled={ocupado || !dato.trim()} className={CLASE_BOTON} onClick={() => enviar(`/preparar/${t.id}`, { boleta: dato }, "Depósito preparado.", t.id)}>Preparar {t.id}</button>}
    {t.estado === "PREPARADO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/confirmar/${t.id}`, {}, "Depósito confirmado.", t.id)}>Confirmar {t.id}</button>}
    {t.estado === "CONFIRMADO" && <button disabled={ocupado || !/^[1-9]\d*$/.test(dato.trim())} className={CLASE_BOTON} onClick={() => enviar(`/liquidar/${t.id}`, { lineaId: Number(dato) }, "Tránsito liquidado.", t.id)}>Liquidar {t.id}</button>}
    {t.estado === "LIQUIDADO" && <button disabled={ocupado || dato.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/desconciliar/${t.id}`, { motivo: dato }, "Liquidación revertida.", t.id)}>Desconciliar {t.id}</button>}
    {["RECIBIDO", "PREPARADO", "CONFIRMADO"].includes(t.estado) && <button disabled={ocupado || dato.trim().length < 5} className={CLASE_BOTON} onClick={() => enviar(`/revertir/${t.id}`, { motivo: dato }, "Tránsito revertido.", t.id)}>Revertir {t.id}</button>}
    <button className={CLASE_BOTON} onClick={() => verHistorial(t.id)}>Historial {t.id}</button>
  </div>;
  return <div className="space-y-4">
    <p>Fondos recibidos que aún no están respaldados por el banco. <strong>No es un ingreso</strong>: no se duplica un origen ya registrado. Reglas contables SINTÉTICAS de laboratorio; la política definitiva está pendiente de Contabilidad.</p>
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Estado <select aria-label="Filtrar tránsitos por estado" className={CLASE_CAMPO} value={estado} onChange={e => setEstado(e.target.value)}><option value="">Todos</option>{["RECIBIDO", "PREPARADO", "CONFIRMADO", "LIQUIDADO", "REVERTIDO"].map(x => <option key={x}>{x}</option>)}</select></label>
      <a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar tránsitos (CSV)</a>
      <label>Dato de la acción <input aria-label="Dato de la acción" className={CLASE_CAMPO} value={dato} placeholder="boleta, id de línea o motivo" onChange={e => setDato(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Resumen de tránsitos por cuenta</caption><thead><tr>{["Cuenta", "Moneda", "En tránsito", "Cantidad", "Liquidado", "Revertido"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{resumen.map(r => <tr key={`${r.cuentaBancariaId}${r.moneda}`} className="border-t border-[var(--border)]"><td className="p-2">{cuentas.find(c => c.id === r.cuentaBancariaId)?.alias ?? `#${r.cuentaBancariaId}`}</td><td className="p-2">{r.moneda}</td><td className={CLASE_NUM}>{r.enTransito}</td><td className={CLASE_NUM}>{r.cantidadEnTransito}</td><td className={CLASE_NUM}>{r.liquidado}</td><td className={CLASE_NUM}>{r.revertido}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Depósitos y traslados en tránsito</caption><thead><tr>{["Id", "Origen", "Identificación", "Fecha", "Monto", "Estado", "Boleta", "Línea", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(t => <tr key={t.id} className="border-t border-[var(--border)]"><td className="p-2">{t.id}</td><td className="p-2">{t.origenTipo}#{t.origenId}</td><td className="p-2">{t.origenDetalle}</td><td className="p-2">{t.fechaRecepcion}</td><td className={CLASE_NUM}>{t.monto} {t.moneda}</td><td className="p-2">{t.estado}</td><td className="p-2">{t.boleta ?? "—"}</td><td className="p-2">{t.lineaId ?? "—"}</td><td className="p-2">{acciones(t)}</td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={9}>No hay tránsitos registrados.</td></tr>}</tbody></table></div>
    {sel !== null && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial del tránsito {sel}</caption><thead><tr>{["Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">u{e.usuarioId}</td><td className="p-2">{e.motivo ?? "—"}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar("", { ...f, origenId: Number(f.origenId), cuentaBancariaId: Number(f.cuentaBancariaId) }, "Fondos registrados en tránsito."); }}>
      <h2 className="font-semibold">Recibir fondos</h2>
      <label>Origen <select aria-label="Origen de los fondos" className={CLASE_CAMPO} value={f.origenTipo} onChange={e => setF({ ...f, origenTipo: e.target.value })}>{ORIGENES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      <label>Id del origen <input aria-label="Id del origen" className={CLASE_CAMPO} inputMode="numeric" required value={f.origenId} onChange={e => setF({ ...f, origenId: e.target.value })} /></label>
      <label>Identificación del origen <input aria-label="Identificación del origen" className={CLASE_CAMPO} required minLength={5} maxLength={200} value={f.origenDetalle} onChange={e => setF({ ...f, origenDetalle: e.target.value })} /></label>
      <label>Cuenta bancaria <select aria-label="Cuenta bancaria del tránsito" className={CLASE_CAMPO} required value={f.cuentaBancariaId} onChange={e => { const c = cuentas.find(x => String(x.id) === e.target.value); setF({ ...f, cuentaBancariaId: e.target.value, moneda: c?.moneda ?? f.moneda }); }}><option value="">Seleccionar</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select></label>
      <label>Fecha de recepción <input aria-label="Fecha de recepción" type="date" className={CLASE_CAMPO} required value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></label>
      <label>Monto <input aria-label="Monto en tránsito" className={CLASE_CAMPO} inputMode="decimal" required pattern="\d{1,12}\.\d{2}" placeholder="1000.00" value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} /></label>
      <label>Referencia <input aria-label="Referencia del tránsito" className={CLASE_CAMPO} maxLength={120} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Registrar en tránsito</button>
    </form>
  </div>;
}
