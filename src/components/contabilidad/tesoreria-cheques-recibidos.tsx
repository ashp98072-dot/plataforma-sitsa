"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type Ch = { id: number; terceroNombre: string; bancoEmisor: string; numeroCheque: string; monto: string; fechaCheque: string; fechaVence: string | null; posfechado: boolean; vencido: boolean; estado: string; custodio: string | null; ubicacion: string | null; version: number; solicitadoPor: number | null; cobroRef: string | null };
type Ev = { id: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; usuario?: string | null; motivo: string | null; en: string };
const nuevaClave = () => `chr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** MIL-CONSOL-06 C — E11/H13: cheques RECIBIDOS y posfechados (laboratorio). Separados de los cheques emitidos. No mueven disponibilidad bancaria ni cancelan cartera: CxC consume el contrato publicado. */
export function PanelChequesRecibidos({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [filas, setFilas] = useState<Ch[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [dato, setDato] = useState(""), [cuenta, setCuenta] = useState(""), [fechaCons, setFechaCons] = useState("");
  const [hist, setHist] = useState<{ id: number; ev: Ev[] } | null>(null);
  const [f, setF] = useState({ terceroNombre: "", bancoEmisor: "", numeroCheque: "", cuentaEmisora: "", monto: "", fechaRecepcion: "", fechaCheque: "", clave: nuevaClave() });
  const [vig, setVig] = useState(""), [cliente, setCliente] = useState("");
  const url = `${base}/cheques-recibidos${q}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.cheques); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const verHistorial = (id: number) => fetch(`${base}/cheques-recibidos/historial/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setHist({ id, ev: d.historial })).catch(e => setError(e.message));
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, id?: number) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/cheques-recibidos${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); setDato(""); await cargar(); if (id) verHistorial(id); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const B = (x: Ch, ruta: string, texto: string, cuerpo: Record<string, unknown>, msg: string, deshabilitar = false) => <button key={ruta} disabled={ocupado || deshabilitar} className={CLASE_BOTON} onClick={() => enviar(`/${ruta}/${x.id}`, { version: x.version, ...cuerpo }, msg, x.id)}>{texto} {x.id}</button>;
  const corto = dato.trim().length < 5;
  const acciones = (x: Ch) => <div className="flex flex-wrap gap-1">
    {(x.estado === "REGISTRADO" || x.estado === "EN_CUSTODIA") && B(x, "custodiar", "Poner en custodia", { custodio: "Tesorería", ubicacion: dato || "Caja fuerte" }, "Cheque en custodia.")}
    {x.estado === "EN_CUSTODIA" && B(x, "consignar", "Solicitar consignación", { cuentaBancariaId: Number(cuenta), fechaConsignacion: fechaCons, boleta: dato }, "Consignación solicitada.", !cuenta || !fechaCons || corto)}
    {x.estado === "POR_CONSIGNAR" && B(x, "confirmar", "Confirmar consignación", {}, "Consignación confirmada.")}
    {x.estado === "CONSIGNADO" && B(x, "acreditar", "Acreditar cheque", { evidencia: dato }, "Cheque acreditado.", corto)}
    {(x.estado === "POR_CONSIGNAR" || x.estado === "CONSIGNADO") && B(x, "rechazar", "Rechazar cheque", { motivo: dato, evidencia: dato }, "Cheque rechazado.", corto)}
    {["REGISTRADO", "EN_CUSTODIA", "POR_CONSIGNAR"].includes(x.estado) && B(x, "cancelar", "Cancelar cheque", { motivo: dato }, "Cheque cancelado.", corto)}
    <button className={CLASE_BOTON} onClick={() => verHistorial(x.id)}>Historial cheque {x.id}</button></div>;
  return <div className="space-y-4">
    <p>Cheques <strong>recibidos</strong> (de clientes u otros terceros), incluidos posfechados. Ciclo: registro → custodia → consignación (confirma otra persona) → acreditación con evidencia bancaria; rechazo y cancelación con motivo. <strong>No mueve la disponibilidad bancaria, el Mayor ni la cartera</strong>: la aplicación a cobros la hace CxC con el contrato publicado, solo sobre cheques ACREDITADOS.</p>
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><a className={CLASE_BOTON} href={`${url}${q.includes("?") ? "&" : "?"}formato=csv`}>Exportar cheques recibidos (CSV)</a>
      <label>Dato de la acción <input aria-label="Dato de la acción del cheque recibido" className={CLASE_CAMPO} value={dato} placeholder="boleta, evidencia, motivo o ubicación" onChange={e => setDato(e.target.value)} /></label>
      <label>Cuenta de consignación <select aria-label="Cuenta de consignación" className={CLASE_CAMPO} value={cuenta} onChange={e => setCuenta(e.target.value)}><option value="">Selecciona</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias}</option>)}</select></label>
      <label>Fecha de consignación <input aria-label="Fecha de consignación" type="date" className={CLASE_CAMPO} value={fechaCons} onChange={e => setFechaCons(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Cheques recibidos</caption><thead><tr>{["Id", "Tercero", "Banco / número", "Monto", "Fecha del cheque", "Vence", "Estado", "Custodia", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.terceroNombre}</td><td className="p-2">{x.bancoEmisor} · {x.numeroCheque}</td><td className="p-2">{x.monto}</td><td className="p-2">{x.fechaCheque}{x.posfechado ? " (posfechado)" : ""}</td><td className="p-2">{x.fechaVence ?? "sin política"}{x.vencido ? " · VENCIDO" : ""}</td><td className="p-2">{x.estado}{x.cobroRef ? ` → ${x.cobroRef}` : ""}</td><td className="p-2">{x.custodio ? `${x.custodio} · ${x.ubicacion}` : "—"}</td><td className="p-2">{acciones(x)}</td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={9}>No hay cheques recibidos.</td></tr>}</tbody></table></div>
    {hist && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial del cheque recibido {hist.id}</caption><thead><tr>{["Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.ev.map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">{e.usuario ? `${e.usuario} (u${e.usuarioId})` : `u${e.usuarioId}`}</td><td className="p-2">{e.motivo ?? ""}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => { e.preventDefault(); enviar("/politica", { vigenciaDias: vig === "" ? null : Number(vig) }, "Vigencia configurada."); }}>
      <label>Vigencia en días desde la fecha del cheque <input aria-label="Vigencia del cheque recibido" className={CLASE_CAMPO} value={vig} placeholder="vacío = sin vencimiento" onChange={e => setVig(e.target.value)} /></label><button disabled={ocupado} className={CLASE_BOTON} type="submit">Configurar vigencia</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar("", { ...f, terceroRef: /^\d{1,10}$/.test(cliente.trim()) ? `CXC-CLIENTE:${cliente.trim()}` : "" }, "Cheque recibido registrado.").then(() => setF({ ...f, numeroCheque: "", monto: "", clave: nuevaClave() })); }}>
      <h2 className="font-semibold">Registrar cheque recibido</h2>
      {([["terceroNombre", "Tercero que entrega el cheque"], ["bancoEmisor", "Banco emisor"], ["numeroCheque", "Número del cheque recibido"], ["cuentaEmisora", "Cuenta emisora"], ["monto", "Monto del cheque recibido"]] as const).map(([k, et]) => <label key={k}>{et} <input aria-label={et} className={CLASE_CAMPO} required value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>)}
      <label>ID del cliente de cartera (opcional; necesario para aplicarlo a un cobro) <input aria-label="ID del cliente de cartera del cheque" inputMode="numeric" className={CLASE_CAMPO} value={cliente} onChange={e => setCliente(e.target.value)} /></label>
      <label>Fecha de recepción <input aria-label="Fecha de recepción" type="date" className={CLASE_CAMPO} required value={f.fechaRecepcion} onChange={e => setF({ ...f, fechaRecepcion: e.target.value })} /></label>
      <label>Fecha del cheque <input aria-label="Fecha del cheque recibido" type="date" className={CLASE_CAMPO} required value={f.fechaCheque} onChange={e => setF({ ...f, fechaCheque: e.target.value })} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Registrar cheque recibido</button>
    </form>
  </div>;
}
