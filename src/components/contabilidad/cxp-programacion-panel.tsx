"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Programación de pagos de CxP (MIL-ACEL-12, laboratorio): PREVISIÓN de desembolsos. No crea movimientos bancarios ni asientos; la ejecución es de Tesorería.
 * Calendario de vencimientos solo con fechas registradas (sin vencimiento se muestra como tal). Quien programa no autoriza (pregunta #14 pendiente).
 */
type Linea = { facturaId: number; factura: string; proveedorId: number; monto: string; pagoId: number | null; ejecucion: string };
type Prog = { id: number; referencia: string; fechaProgramada: string; estado: string; version: number; total: string; lineas: Linea[]; porProveedor: { proveedorId: number; total: string }[]; historial: { accion: string; de: string | null; a: string; usuarioId: number; motivo: string | null; momento: string }[] };
type Cal = { documentos: { facturaId: number; factura: string; proveedorId: number; vence: string | null; saldo: string; programado: string; sinProgramar: string }[]; vencimientos: { fecha: string; saldo: string }[]; previsionDesembolsos: { fecha: string; estado: string; total: string }[] };
const msg = (x: unknown) => (x as Error).message;
const hoy = () => new Date().toISOString().slice(0, 10);
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function CxpProgramacionPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/cxp`, [progs, setProgs] = useState<Prog[]>([]), [cal, setCal] = useState<Cal | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ referencia: "", fecha: hoy(), lineas: [{ facturaId: "", monto: "" }] }), [motivo, setMotivo] = useState(""), [autId, setAutId] = useState(""), [ejec, setEjec] = useState({ programacionId: "", facturaId: "", desembolsoId: "" }), [vinc, setVinc] = useState({ programacionId: "", facturaId: "", pagoId: "" });
  const cargar = useCallback(async () => { try { const [a, b] = await Promise.all([api(`${base}/programaciones?${ctx.q}`), api(`${base}/calendario?${ctx.q}`)]); setProgs(a.programaciones); setCal(b); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { Promise.all([api(`${base}/programaciones?${ctx.q}`), api(`${base}/calendario?${ctx.q}`)]).then(([a, b]) => { setProgs(a.programaciones); setCal(b); setError(""); }).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const mover = (p: Prog, accion: string) => run(() => api(`${base}/programacion/transicion?${ctx.q}`, { method: "POST", body: { programacionId: p.id, accion, version: p.version, motivo: motivo || undefined, autorizacionId: accion === "autorizar" && autId ? Number(autId) : undefined } }), `Programación ${p.referencia}: ${accion}.`);
  const acciones = (p: Prog) => p.estado === "BORRADOR" ? ["solicitar", "cancelar"] : p.estado === "SOLICITADA" ? ["revisar", "rechazar", "devolver", "cancelar"] : p.estado === "REVISADA" ? ["autorizar", "rechazar", "devolver", "cancelar"] : p.estado === "AUTORIZADA" ? ["revocar", "cancelar"] : [];
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note">Laboratorio. La programación es una PREVISIÓN: no genera movimientos bancarios ni asientos; Tesorería ejecuta el pago y aquí solo se vincula. No se inventan vencimientos ni condiciones comerciales.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Vencimientos de obligaciones pendientes</caption>
      <thead><tr>{["Fecha de vencimiento", "Saldo pendiente"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.vencimientos.map(v => <tr key={v.fecha} className="border-t border-[var(--border)]"><td className="p-2">{v.fecha === "SIN_VENCIMIENTO" ? "Sin vencimiento registrado" : v.fecha}</td><td className="p-2">{v.saldo}</td></tr>)}
        {cal && !cal.vencimientos.length && <tr><td className="p-2" colSpan={2}>Sin obligaciones pendientes.</td></tr>}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Obligaciones pendientes (saldo, programado y sin programar)</caption>
      <thead><tr>{["Factura (id)", "Documento", "Proveedor", "Vence", "Saldo", "Programado", "Sin programar"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.documentos.map(d => <tr key={d.facturaId} className="border-t border-[var(--border)]"><td className="p-2">{d.facturaId}</td><td className="p-2">{d.factura}</td><td className="p-2">{d.proveedorId}</td><td className="p-2">{d.vence ?? "Sin vencimiento"}</td><td className="p-2">{d.saldo}</td><td className="p-2">{d.programado}</td><td className="p-2">{d.sinProgramar}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Previsión de desembolsos (programaciones solicitadas y autorizadas)</caption>
      <thead><tr>{["Fecha", "Estado", "Total previsto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.previsionDesembolsos.map((x, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{x.fecha}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.total}</td></tr>)}
        {cal && !cal.previsionDesembolsos.length && <tr><td className="p-2" colSpan={3}>Sin desembolsos previstos.</td></tr>}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva programación de pagos" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion?${ctx.q}`, { method: "POST", body: { referencia: f.referencia, fechaProgramada: f.fecha, claveIdempotencia: clave(), lineas: f.lineas.map(l => ({ facturaId: Number(l.facturaId), monto: l.monto })) } }), "Programación creada.")(); }}>
      <h2 className="text-lg font-semibold">Nueva programación (borrador)</h2>
      <label>Referencia de la programación <input className={CLASE_CAMPO} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} required /></label>
      <label>Fecha programada <input type="date" className={CLASE_CAMPO} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></label>
      {f.lineas.map((l, i) => <div key={i} className="flex gap-2"><label>Documento {i + 1} (id de factura) <input className={CLASE_CAMPO} value={l.facturaId} onChange={e => setF({ ...f, lineas: f.lineas.map((x, j) => j === i ? { ...x, facturaId: e.target.value } : x) })} required /></label>
        <label>Monto a programar {i + 1} <input className={CLASE_CAMPO} value={l.monto} onChange={e => setF({ ...f, lineas: f.lineas.map((x, j) => j === i ? { ...x, monto: e.target.value } : x) })} required /></label></div>)}
      <div className="flex gap-2"><button type="button" className={CLASE_BOTON} onClick={() => setF({ ...f, lineas: [...f.lineas, { facturaId: "", monto: "" }] })}>Agregar documento</button><button className={CLASE_BOTON} type="submit">Crear programación</button></div></form>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (rechazar, revocar, cancelar o devolver) <input data-testid="pg-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <label className="grid max-w-xl gap-1 print:hidden">N.º de autorización de la segunda persona (para autorizar; ligada al contenido, de un solo uso) <input data-testid="pg-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={autId} onChange={e => setAutId(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Programaciones de pago</caption>
      <thead><tr>{["Id", "Referencia", "Fecha", "Estado", "Total", "Documentos", "Historial", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{progs.map(p => <tr key={p.id} data-testid={`pg-fila-${p.id}`} className="border-t border-[var(--border)] align-top"><td className="p-2">{p.id}</td><td className="p-2">{p.referencia}</td><td className="p-2">{p.fechaProgramada}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.total}</td>
        <td className="p-2">{p.lineas.map(l => <div key={l.facturaId}>{l.factura}: {l.monto} · {l.ejecucion}</div>)}</td>
        <td className="p-2">{p.historial.map((h, i) => <div key={i}>{h.accion} (usuario {h.usuarioId}){h.motivo ? ` — ${h.motivo}` : ""}</div>)}</td>
        <td className="p-2 print:hidden">{acciones(p).map(a => <button key={a} type="button" className={CLASE_BOTON} aria-label={`${a} programación ${p.referencia}`} data-testid={`pg-${a}-${p.id}`} onClick={mover(p, a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}</td></tr>)}
        {!progs.length && <tr><td className="p-2" colSpan={8}>Sin programaciones.</td></tr>}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Ejecutar una línea autorizada con un desembolso de Tesorería" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion/ejecutar-linea?${ctx.q}`, { method: "POST", body: { programacionId: Number(ejec.programacionId), facturaId: Number(ejec.facturaId), desembolsoId: Number(ejec.desembolsoId) } }), "Línea ejecutada con el desembolso de Tesorería.")(); }}>
      <h2 className="text-lg font-semibold">Ejecutar una línea autorizada (desembolso ya emitido por Tesorería)</h2>
      <p role="note">Solo una programación AUTORIZADA. El monto del desembolso debe coincidir con el programado; repetir o concurrir no duplica el pago.</p>
      <label>Id de la programación <input data-testid="pg-ej-prog" className={CLASE_CAMPO} value={ejec.programacionId} onChange={e => setEjec({ ...ejec, programacionId: e.target.value })} required /></label>
      <label>Id de la factura <input data-testid="pg-ej-fact" className={CLASE_CAMPO} value={ejec.facturaId} onChange={e => setEjec({ ...ejec, facturaId: e.target.value })} required /></label>
      <label>Id del desembolso emitido <input data-testid="pg-ej-des" className={CLASE_CAMPO} value={ejec.desembolsoId} onChange={e => setEjec({ ...ejec, desembolsoId: e.target.value })} required /></label>
      <button data-testid="pg-ejecutar" className={CLASE_BOTON} type="submit">Ejecutar línea</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Vincular pago de Tesorería a la programación" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion/vincular-pago?${ctx.q}`, { method: "POST", body: { programacionId: Number(vinc.programacionId), facturaId: Number(vinc.facturaId), pagoId: Number(vinc.pagoId) } }), "Pago vinculado a la programación.")(); }}>
      <h2 className="text-lg font-semibold">Vincular un pago ya ejecutado por Tesorería</h2>
      <label>Id de la programación <input className={CLASE_CAMPO} value={vinc.programacionId} onChange={e => setVinc({ ...vinc, programacionId: e.target.value })} required /></label>
      <label>Id de la factura programada <input className={CLASE_CAMPO} value={vinc.facturaId} onChange={e => setVinc({ ...vinc, facturaId: e.target.value })} required /></label>
      <label>Id del pago de CxP <input className={CLASE_CAMPO} value={vinc.pagoId} onChange={e => setVinc({ ...vinc, pagoId: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Vincular pago</button></form></div>;
}
