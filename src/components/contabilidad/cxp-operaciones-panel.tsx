"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Cuentas por pagar → Contabilidad (MIL-ACEL-11, laboratorio). Obligaciones (un evento por factura), notas de crédito del proveedor (reducen la factura vinculada)
 * y pagos aplicados desde desembolsos de Tesorería (CxP no duplica cheques ni vouchers). Reglas SINTÉTICAS; las decisiones de negocio pendientes bloquean el caso.
 */
type Ob = { id: number; documento: string; proveedorId: number; estado: string; total: string; fecha: string; situacion: string; tipoEvento: string | null };
type Nota = { id: number; facturaId: number; factura: string; fecha: string; monto: string; documento: string; motivo: string; reversada: boolean };
const msg = (x: unknown) => (x as Error).message;
const hoy = () => new Date().toISOString().slice(0, 10);
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function CxpOperacionesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones`, [obs, setObs] = useState<Ob[]>([]), [notas, setNotas] = useState<Nota[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [sinRecepcion, setSinRecepcion] = useState(false), [centro, setCentro] = useState(""), [fecha, setFecha] = useState(hoy()), [motivo, setMotivo] = useState("");
  const [nc, setNc] = useState({ facturaId: "", monto: "", serie: "", numero: "", motivo: "" });
  const [pg, setPg] = useState({ desembolsoId: "", lineas: [{ facturaId: "", monto: "" }] });
  const cargar = useCallback(async () => {
    try { const [a, b] = await Promise.all([api(`${base}/cxp/obligaciones?${ctx.q}`), api(`${base}/cxp/notas-credito?${ctx.q}`)]); setObs(a.obligaciones); setNotas(b.notas); setError(""); }
    catch (e) { setError(msg(e)); }
  }, [base, ctx.q]);
  useEffect(() => { Promise.all([api(`${base}/cxp/obligaciones?${ctx.q}`), api(`${base}/cxp/notas-credito?${ctx.q}`)]).then(([a, b]) => { setObs(a.obligaciones); setNotas(b.notas); setError(""); }).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const contabilizar = (o: Ob) => run(() => api(`${base}/cxp/obligacion?${ctx.q}`, { method: "POST", body: { facturaId: o.id, centroId: centro ? Number(centro) : undefined, sinRecepcion } }), `Obligación de ${o.documento} contabilizada.`);
  const reversarObl = (o: Ob) => run(() => api(`${base}/reversar?${ctx.q}`, { method: "POST", body: { tipoEvento: o.tipoEvento, origenId: o.id, fecha, motivo } }), `Obligación de ${o.documento} reversada.`);
  const reversarNota = (n: Nota) => run(() => api(`${base}/reversar?${ctx.q}`, { method: "POST", body: { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: n.id, fecha, motivo } }), `Nota ${n.documento} reversada.`);
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note">Laboratorio con reglas SINTÉTICAS. La obligación con retención, la nota de crédito y cualquier diferencia con la recepción requieren la habilitación de Contabilidad; lo no aprobado se bloquea.</p>
    <div className="grid max-w-xl gap-2 print:hidden">
      <label className="flex items-center gap-2"><input type="checkbox" checked={sinRecepcion} onChange={e => setSinRecepcion(e.target.checked)} /> Confirmo que la factura es un gasto o servicio sin recepción</label>
      <label>Centro de costo (id, opcional) <input className={CLASE_CAMPO} value={centro} onChange={e => setCentro(e.target.value)} /></label>
      <label>Fecha del reverso <input type="date" className={CLASE_CAMPO} value={fecha} onChange={e => setFecha(e.target.value)} /></label>
      <label>Motivo del reverso <input className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    </div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Obligaciones de CxP</caption>
      <thead><tr>{["Factura", "Proveedor", "Fecha", "Total", "Estado", "Contabilidad", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{obs.map(o => <tr key={o.id} className="border-t border-[var(--border)]"><td className="p-2">{o.documento}</td><td className="p-2">{o.proveedorId}</td><td className="p-2">{o.fecha}</td><td className={`p-2 ${CLASE_NUM}`}>{o.total}</td><td className="p-2">{o.estado}</td><td className="p-2">{o.situacion}</td>
        <td className="p-2">{o.situacion !== "CONTABILIZADO" && o.estado === "REGISTRADA" && <button type="button" className={CLASE_BOTON} aria-label={`Contabilizar obligación ${o.documento}`} onClick={contabilizar(o)}>Contabilizar</button>}{o.situacion === "CONTABILIZADO" && <button type="button" className={CLASE_BOTON} aria-label={`Reversar obligación ${o.documento}`} onClick={reversarObl(o)}>Reversar</button>}</td></tr>)}
        {!obs.length && <tr><td className="p-2" colSpan={7}>Sin facturas de proveedores en esta entidad.</td></tr>}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Registrar nota de crédito del proveedor" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/cxp/nota-credito?${ctx.q}`, { method: "POST", body: { facturaId: Number(nc.facturaId), fecha, monto: nc.monto, serie: nc.serie, numero: nc.numero, motivo: nc.motivo, centroId: centro ? Number(centro) : undefined, claveIdempotencia: clave() } }), "Nota de crédito registrada y contabilizada.")(); }}>
      <h2 className="text-lg font-semibold">Nota de crédito del proveedor (reduce la factura vinculada)</h2>
      <label>Id de la factura <input className={CLASE_CAMPO} value={nc.facturaId} onChange={e => setNc({ ...nc, facturaId: e.target.value })} required /></label>
      <label>Monto de la nota <input className={CLASE_CAMPO} value={nc.monto} onChange={e => setNc({ ...nc, monto: e.target.value })} required /></label>
      <label>Serie de la nota <input className={CLASE_CAMPO} value={nc.serie} onChange={e => setNc({ ...nc, serie: e.target.value })} /></label>
      <label>Número de la nota <input className={CLASE_CAMPO} value={nc.numero} onChange={e => setNc({ ...nc, numero: e.target.value })} required /></label>
      <label>Motivo de la nota <input className={CLASE_CAMPO} value={nc.motivo} onChange={e => setNc({ ...nc, motivo: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Registrar nota de crédito</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Notas de crédito de proveedores</caption>
      <thead><tr>{["Nota", "Factura", "Fecha", "Monto", "Estado", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{notas.map(n => <tr key={n.id} className="border-t border-[var(--border)]"><td className="p-2">{n.documento}</td><td className="p-2">{n.factura}</td><td className="p-2">{n.fecha}</td><td className={`p-2 ${CLASE_NUM}`}>{n.monto}</td><td className="p-2">{n.reversada ? "REVERSADA" : "VIGENTE"}</td>
        <td className="p-2">{!n.reversada && <button type="button" className={CLASE_BOTON} aria-label={`Reversar nota ${n.documento}`} onClick={reversarNota(n)}>Reversar</button>}</td></tr>)}
        {!notas.length && <tr><td className="p-2" colSpan={6}>Sin notas de crédito.</td></tr>}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Aplicar desembolso de Tesorería a facturas" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/cxp/pago-desembolso?${ctx.q}`, { method: "POST", body: { desembolsoId: Number(pg.desembolsoId), aplicaciones: pg.lineas.map(l => ({ facturaId: Number(l.facturaId), monto: l.monto })), claveIdempotencia: clave() } }), "Desembolso aplicado a las facturas.")(); }}>
      <h2 className="text-lg font-semibold">Pago a proveedor: aplicar un desembolso EMITIDO de Tesorería</h2>
      <p>La suma de lo aplicado debe igualar el monto del desembolso. Tesorería ya contabilizó la salida; esta aplicación no crea asientos.</p>
      <label>Id del desembolso <input className={CLASE_CAMPO} value={pg.desembolsoId} onChange={e => setPg({ ...pg, desembolsoId: e.target.value })} required /></label>
      {pg.lineas.map((l, i) => <div key={i} className="flex gap-2"><label>Factura {i + 1} (id) <input className={CLASE_CAMPO} value={l.facturaId} onChange={e => setPg({ ...pg, lineas: pg.lineas.map((x, j) => j === i ? { ...x, facturaId: e.target.value } : x) })} required /></label>
        <label>Monto {i + 1} <input className={CLASE_CAMPO} value={l.monto} onChange={e => setPg({ ...pg, lineas: pg.lineas.map((x, j) => j === i ? { ...x, monto: e.target.value } : x) })} required /></label></div>)}
      <button type="button" className={CLASE_BOTON} onClick={() => setPg({ ...pg, lineas: [...pg.lineas, { facturaId: "", monto: "" }] })}>Agregar factura</button>
      <button className={CLASE_BOTON} type="submit">Aplicar desembolso</button></form>
  </div>;
}
