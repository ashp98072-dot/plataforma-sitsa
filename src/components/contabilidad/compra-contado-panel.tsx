"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Compra al contado (MIL-ACEL-CIERRE-02 B1, C05, SOLO laboratorio): configuración sintética, preparación (factura NUEVA o existente), autorización independiente, ejecución atómica, conciliación y reversión.
 * Preparar y autorizar no mueven dinero ni asientan; la ejecución crea factura, obligación, transferencia y pago en una sola transacción.
 */
type Cfg = { id: number; estado: string; cuentaBancariaId: number; montoMaximo: string | null; creadoPor: number; autorizadoPor: number | null };
type Op = { id: number; facturaId: number | null; modo: string; desembolsoId: number; pagoId: number | null; monto: string; estado: string };
type Datos = { configuraciones: Cfg[]; operaciones: Op[] };
const msg = (x: unknown) => (x as Error).message;
const FACT = { proveedorId: "", serie: "", numero: "", fechaDocumento: "", fechaVencimiento: "", baseNeto: "", ivaMonto: "" };
const clave = () => `ct${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export function CompraContadoPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/compra-contado`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [res, setRes] = useState<unknown>(null);
  const [cfg, setCfg] = useState({ cuentaBancariaId: "", montoMaximo: "" }), [fx, setFx] = useState(FACT), [existente, setExistente] = useState(""), [ref, setRef] = useState<Record<number, string>>({}), [motivo, setMotivo] = useState("");
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { setRes(await fn()); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="cc-aviso" className="font-semibold">Laboratorio: configuración SINTÉTICA. Preparar y autorizar no mueven dinero; ejecutar crea factura, obligación, transferencia y pago en una sola transacción.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Proponer configuración" onSubmit={e => { e.preventDefault(); run(() => post("/config", { metodo: "TRANSFERENCIA", cuentaBancariaId: Number(cfg.cuentaBancariaId), montoMaximo: cfg.montoMaximo || undefined, motivo: "Configuración desde pantalla" }), "Configuración propuesta.")(); }}>
      <h2 className="text-lg font-semibold">Configuración (transferencia)</h2>
      <label>Cuenta bancaria (id) <input data-testid="cc-cuenta" inputMode="numeric" className={CLASE_CAMPO} value={cfg.cuentaBancariaId} onChange={e => setCfg({ ...cfg, cuentaBancariaId: e.target.value })} required /></label>
      <label>Tope por operación (opcional) <input data-testid="cc-tope" className={CLASE_CAMPO} value={cfg.montoMaximo} onChange={e => setCfg({ ...cfg, montoMaximo: e.target.value })} /></label>
      <button data-testid="cc-proponer" className={CLASE_BOTON} type="submit">Proponer configuración</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Configuraciones</caption>
      <thead><tr>{["Id", "Estado", "Cuenta", "Tope", "Propuso", "Activó", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.configuraciones.map(x => <tr key={x.id} data-testid={`cc-cfg-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.cuentaBancariaId}</td><td className="p-2">{x.montoMaximo ?? "—"}</td><td className="p-2">{x.creadoPor}</td><td className="p-2">{x.autorizadoPor ?? "—"}</td>
        <td className="p-2 print:hidden">{x.estado === "PROPUESTA" && <button data-testid={`cc-activar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/config-activar", { configId: x.id }), "Configuración activada.")}>Activar (otra persona)</button>}
          {x.estado === "VIGENTE" && <button data-testid={`cc-revocar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/config-revocar", { configId: x.id, motivo: motivo || "Revocada desde pantalla" }), "Configuración revocada.")}>Revocar</button>}</td></tr>)}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Preparar compra con factura nueva" onSubmit={e => { e.preventDefault(); run(() => post("/preparar-nueva", { clave: clave(), factura: { ...fx, proveedorId: Number(fx.proveedorId) } }), "Compra preparada (aún sin factura ni asientos).")(); }}>
      <h2 className="text-lg font-semibold">Preparar compra al contado con factura NUEVA</h2>
      {(["proveedorId", "serie", "numero", "fechaDocumento", "fechaVencimiento", "baseNeto", "ivaMonto"] as const).map(k => <label key={k}>{k} <input data-testid={`cc-f-${k}`} className={CLASE_CAMPO} value={fx[k]} onChange={e => setFx({ ...fx, [k]: e.target.value })} placeholder={k.startsWith("fecha") ? "AAAA-MM-DD" : ""} required={k !== "serie" && k !== "fechaVencimiento"} /></label>)}
      <button data-testid="cc-preparar-nueva" className={CLASE_BOTON} type="submit">Preparar</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Preparar compra con factura existente" onSubmit={e => { e.preventDefault(); run(() => post("/preparar", { clave: clave(), facturaId: Number(existente) }), "Compra preparada.")(); }}>
      <h2 className="text-lg font-semibold">Preparar con factura ya registrada y contabilizada</h2>
      <label>Id de factura existente <input data-testid="cc-existente" inputMode="numeric" className={CLASE_CAMPO} value={existente} onChange={e => setExistente(e.target.value)} required /></label>
      <button data-testid="cc-preparar" className={CLASE_BOTON} type="submit">Preparar</button></form>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (revertir/revocar) <input data-testid="cc-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Operaciones</caption>
      <thead><tr>{["Id", "Modo", "Factura", "Desembolso", "Pago", "Monto", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.operaciones.map(x => <tr key={x.id} data-testid={`cc-op-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.modo}</td><td className="p-2">{x.facturaId ?? "—"}</td><td className="p-2">{x.desembolsoId}</td><td className="p-2">{x.pagoId ?? "—"}</td><td className="p-2">{x.monto}</td><td className="p-2" data-testid={`cc-estado-${x.id}`}>{x.estado}</td>
        <td className="space-x-1 p-2 print:hidden">
          {x.estado === "PREPARADA" && <button data-testid={`cc-autorizar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/autorizar", { operacionId: x.id }), "Operación autorizada (sin movimiento de dinero).")}>Autorizar (otra persona)</button>}
          {x.estado === "AUTORIZADA" && <><input aria-label={`Referencia de la transferencia ${x.id}`} data-testid={`cc-ref-${x.id}`} className={CLASE_CAMPO} value={ref[x.id] ?? ""} onChange={e => setRef({ ...ref, [x.id]: e.target.value })} placeholder="Referencia de la transferencia" />
            <button data-testid={`cc-ejecutar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/ejecutar", { operacionId: x.id, referenciaPago: ref[x.id] ?? "" }), "Compra ejecutada.")}>Ejecutar</button></>}
          {x.estado === "EJECUTADA" && <button data-testid={`cc-revertir-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/revertir", { operacionId: x.id, motivo }), "Operación revertida.")}>Revertir (otra persona)</button>}
          <button data-testid={`cc-conciliar-${x.id}`} className={CLASE_BOTON} onClick={run(() => api(`${base}/conciliar?${ctx.q}&operacionId=${x.id}`), "Conciliación consultada.")}>Conciliar</button></td></tr>)}</tbody></table></div>
    {res != null && <pre data-testid="cc-resultado" className="overflow-x-auto rounded border border-[var(--border)] p-2 text-xs">{JSON.stringify(res, null, 2)}</pre>}
  </div>;
}
