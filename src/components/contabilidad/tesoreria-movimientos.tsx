"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Cuenta = { id: number; banco: string; alias: string; moneda: string };
type M = { id: number; cuentaBancariaId: number; tipo: string; sentido: string; monto: string; fecha: string; motivo: string; evidencia: string; estado: string; asientoId: number | null; lineaId: number | null };
type Ev = { id: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; en: string };
const TIPOS = ["INGRESO_VARIO", "EGRESO_VARIO", "COMISION", "INTERES", "NOTA_BANCARIA", "AJUSTE"], ROLES = ["GASTOS_OPERATIVOS", "PROVEEDORES", "OBLIGACIONES_OPERATIVAS", "ANTICIPOS_PROVEEDORES", "VENTAS_SERVICIOS", "CLIENTES"];
const FIJO: Record<string, string> = { INGRESO_VARIO: "ENTRADA", INTERES: "ENTRADA", EGRESO_VARIO: "SALIDA", COMISION: "SALIDA" };
const nuevaClave = () => `mov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** MIL-CONSOL-03 G06/G08 — Movimientos bancarios configurables (laboratorio): la regla contable se CONFIGURA explícitamente; sin regla vigente no se contabiliza. Motivo, evidencia, autorización independiente, conciliación y reverso vinculado. */
export function PanelMovimientos({ base, q, cuentas }: { base: string; q: string; cuentas: Cuenta[] }) {
  const [filas, setFilas] = useState<M[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [dato, setDato] = useState(""), [sel, setSel] = useState<number | null>(null), [hist, setHist] = useState<Ev[]>([]);
  const [f, setF] = useState({ tipo: "COMISION", sentido: "SALIDA", cuentaBancariaId: "", fecha: "", monto: "", motivo: "", evidencia: "", clave: nuevaClave() });
  const [r, setR] = useState({ tipo: "COMISION", sentido: "SALIDA", rolContra: "GASTOS_OPERATIVOS" });
  const url = `${base}/movimientos${q}`;
  const cargar = useCallback(() => fetch(url, { cache: "no-store" }).then(leer).then(d => { setFilas(d.movimientos); setError(""); }).catch(e => setError(e.message)), [url]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const verHistorial = (id: number) => { setSel(id); fetch(`${base}/movimientos/historial/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setHist(d.historial)).catch(e => setError(e.message)); };
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, id?: number) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/movimientos${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); setDato(""); await cargar(); if (id) verHistorial(id); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const B = (m: M, ruta: string, texto: string, cuerpo: unknown, msg: string, deshabilitar = false) => <button key={ruta} disabled={ocupado || deshabilitar} className={CLASE_BOTON} onClick={() => enviar(`/${ruta}/${m.id}`, cuerpo, msg, m.id)}>{texto} {m.id}</button>;
  const motivo = dato.trim().length < 5;
  const acciones = (m: M) => <div className="flex flex-wrap gap-1">
    {m.estado === "SOLICITADO" && B(m, "autorizar", "Autorizar movimiento", {}, "Movimiento autorizado.")}
    {m.estado === "AUTORIZADO" && B(m, "contabilizar", "Contabilizar movimiento", {}, "Movimiento contabilizado.")}
    {(m.estado === "SOLICITADO" || m.estado === "AUTORIZADO") && B(m, "rechazar", "Rechazar movimiento", { motivo: dato }, "Movimiento rechazado.", motivo)}
    {m.estado === "CONTABILIZADO" && m.lineaId === null && B(m, "conciliar", "Conciliar movimiento", { lineaId: Number(dato) }, "Movimiento conciliado.", !/^[1-9]\d*$/.test(dato.trim()))}
    {m.estado === "CONTABILIZADO" && m.lineaId !== null && B(m, "desconciliar", "Desconciliar movimiento", { motivo: dato }, "Movimiento desconciliado.", motivo)}
    {m.estado === "CONTABILIZADO" && B(m, "revertir", "Revertir movimiento", { motivo: dato }, "Movimiento revertido.", motivo)}
    <button className={CLASE_BOTON} onClick={() => verHistorial(m.id)}>Historial movimiento {m.id}</button>
  </div>;
  const nom = (id: number) => { const c = cuentas.find(x => x.id === id); return c ? `${c.banco} · ${c.alias}` : `#${id}`; };
  return <div className="space-y-4">
    <p>Ingresos varios, egresos varios, comisiones, intereses, notas bancarias y ajustes. <strong>No hay cuentas definitivas</strong>: la regla contable se configura aquí (laboratorio, SINTÉTICA) y, sin regla vigente, el movimiento no se contabiliza.</p>
    <Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-3 print:hidden"><a className={CLASE_BOTON} href={`${url}&formato=csv`}>Exportar movimientos (CSV)</a>
      <label>Dato de la acción <input aria-label="Dato de la acción de movimiento" className={CLASE_CAMPO} value={dato} placeholder="id de línea del extracto o motivo" onChange={e => setDato(e.target.value)} /></label></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Movimientos bancarios</caption><thead><tr>{["Id", "Cuenta", "Tipo", "Sentido", "Fecha", "Monto", "Motivo", "Evidencia", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(m => <tr key={m.id} className="border-t border-[var(--border)]"><td className="p-2">{m.id}</td><td className="p-2">{nom(m.cuentaBancariaId)}</td><td className="p-2">{m.tipo}</td><td className="p-2">{m.sentido}</td><td className="p-2">{m.fecha}</td><td className={CLASE_NUM}>{m.monto}</td><td className="p-2">{m.motivo}</td><td className="p-2">{m.evidencia}</td><td className="p-2">{m.estado}</td><td className="p-2">{acciones(m)}</td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={10}>No hay movimientos registrados.</td></tr>}</tbody></table></div>
    {sel !== null && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial del movimiento {sel}</caption><thead><tr>{["Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">u{e.usuarioId}</td><td className="p-2">{e.motivo ?? "—"}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar("/regla", r, "Regla configurada."); }}>
      <h2 className="font-semibold">Configurar regla contable (laboratorio)</h2>
      <label>Tipo de la regla <select aria-label="Tipo de la regla" className={CLASE_CAMPO} value={r.tipo} onChange={e => setR({ ...r, tipo: e.target.value, sentido: FIJO[e.target.value] ?? r.sentido })}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Sentido de la regla <select aria-label="Sentido de la regla" className={CLASE_CAMPO} disabled={!!FIJO[r.tipo]} value={r.sentido} onChange={e => setR({ ...r, sentido: e.target.value })}><option>ENTRADA</option><option>SALIDA</option></select></label>
      <label>Rol de contrapartida <select aria-label="Rol de contrapartida" className={CLASE_CAMPO} value={r.rolContra} onChange={e => setR({ ...r, rolContra: e.target.value })}>{ROLES.map(t => <option key={t}>{t}</option>)}</select></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Configurar regla</button>
    </form>
    <form className="grid max-w-xl gap-2 print:hidden" onSubmit={e => { e.preventDefault(); enviar("", { tipo: f.tipo, sentido: FIJO[f.tipo] ? undefined : f.sentido, cuentaBancariaId: Number(f.cuentaBancariaId), fecha: f.fecha, monto: f.monto, moneda: "GTQ", motivo: f.motivo, evidencia: f.evidencia, claveIdempotencia: f.clave }, "Movimiento solicitado.").then(() => setF(x => ({ ...x, clave: nuevaClave() }))); }}>
      <h2 className="font-semibold">Solicitar movimiento</h2>
      <label>Tipo de movimiento <select aria-label="Tipo de movimiento" className={CLASE_CAMPO} value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value, sentido: FIJO[e.target.value] ?? f.sentido })}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Sentido del movimiento <select aria-label="Sentido del movimiento" className={CLASE_CAMPO} disabled={!!FIJO[f.tipo]} value={f.sentido} onChange={e => setF({ ...f, sentido: e.target.value })}><option>ENTRADA</option><option>SALIDA</option></select></label>
      <label>Cuenta bancaria <select aria-label="Cuenta bancaria del movimiento" className={CLASE_CAMPO} required value={f.cuentaBancariaId} onChange={e => setF({ ...f, cuentaBancariaId: e.target.value })}><option value="">Selecciona</option>{cuentas.filter(c => c.moneda === "GTQ").map(c => <option key={c.id} value={c.id}>{c.banco} · {c.alias}</option>)}</select></label>
      <label>Fecha <input aria-label="Fecha del movimiento" type="date" className={CLASE_CAMPO} required value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></label>
      <label>Monto <input aria-label="Monto del movimiento" className={CLASE_CAMPO} inputMode="decimal" required pattern="\d{1,12}\.\d{2}" placeholder="35.00" value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} /></label>
      <label>Motivo <input aria-label="Motivo del movimiento" className={CLASE_CAMPO} required minLength={10} maxLength={300} value={f.motivo} onChange={e => setF({ ...f, motivo: e.target.value })} /></label>
      <label>Evidencia <input aria-label="Evidencia del movimiento" className={CLASE_CAMPO} required minLength={5} maxLength={200} value={f.evidencia} onChange={e => setF({ ...f, evidencia: e.target.value })} /></label>
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Solicitar movimiento</button>
    </form>
  </div>;
}
