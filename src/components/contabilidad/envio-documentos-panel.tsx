"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Envío controlado de documentos (MIL-CONSOL-13 D24, SOLO laboratorio): bandeja de salida con proveedor de correo SIMULADO. No se envía correo real.
 * Destinatario explícito, vista previa con el adjunto, historial de intentos y reintento manual acotado. Enviar no crea facturas, cobros ni asientos.
 */
type Envio = { id: number; documentoTipo: string; documentoId: number; destinatario: string; asunto: string; adjunto: string; estado: string; reintentable: boolean; intentos: number; maxIntentos: number; reenvio: boolean; mensajeId: string | null; ultimoError: string | null; motivoCancelacion: string | null };
type Datos = { proveedor: string; envios: Envio[]; intentos: { envioId: number; n: number; resultado: string; detalle: string | null; usuarioId: number; en: string }[] };
type Prev = { destinatario: string; asunto: string; adjunto: string; adjuntoSha256: string; cuerpoAdjunto: string; yaEnviadoAEsteDestinatario: boolean; proveedor: string };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function EnvioDocumentosPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/envios`, [d, setD] = useState<Datos | null>(null), [pv, setPv] = useState<Prev | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ documentoTipo: "FACT_FACTURA", documentoId: "", destinatario: "", asunto: "" }), [motivo, setMotivo] = useState("");
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const refrescar = async () => { try { setD(await api(`${base}?${ctx.q}`)); } catch { /* el error mostrado es el de la acción */ } };   // tras un intento fallido la lista (intentos, reintento) debe actualizarse sin borrar la alerta
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { await refrescar(); setError(msg(e)); } };
  const cuerpo = () => ({ ...f, documentoId: Number(f.documentoId) });
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="en-aviso" className="font-semibold">Proveedor de correo SIMULADO: {d?.proveedor ?? "no se envía correo real"}. El destinatario se escribe explícitamente; no hay destinatario por omisión.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Preparar envío" onSubmit={e => { e.preventDefault(); run(() => api(`${base}?${ctx.q}`, { method: "POST", body: { ...cuerpo(), clave: clave() } }), "Envío preparado en la bandeja de salida.")(); }}>
      <h2 className="text-lg font-semibold">Nuevo envío</h2>
      <label>Documento <select data-testid="en-tipo" className={CLASE_CAMPO} value={f.documentoTipo} onChange={e => setF({ ...f, documentoTipo: e.target.value })}><option value="FACT_FACTURA">Factura emitida</option><option value="CONSTANCIA_RETENCION">Constancia interna de retención</option></select></label>
      <label>Id del documento <input data-testid="en-doc" inputMode="numeric" className={CLASE_CAMPO} value={f.documentoId} onChange={e => setF({ ...f, documentoId: e.target.value })} required /></label>
      <label>Destinatario (una dirección) <input data-testid="en-dest" className={CLASE_CAMPO} value={f.destinatario} onChange={e => setF({ ...f, destinatario: e.target.value })} required /></label>
      <label>Asunto <input data-testid="en-asunto" className={CLASE_CAMPO} value={f.asunto} onChange={e => setF({ ...f, asunto: e.target.value })} required /></label>
      <div className="flex gap-2"><button type="button" data-testid="en-previsualizar" className={CLASE_BOTON} onClick={async () => { setError(""); setOk(""); try { setPv(await api(`${base}/previsualizar?${ctx.q}`, { method: "POST", body: cuerpo() })); } catch (x) { setPv(null); setError(msg(x)); } }}>Previsualizar</button>
        <button data-testid="en-preparar" className={CLASE_BOTON} type="submit">Preparar envío</button></div></form>
    {pv && <section data-testid="en-vista" aria-label="Vista previa del envío" className="space-y-1 rounded border border-[var(--border)] p-2"><p>Para: {pv.destinatario} · Asunto: {pv.asunto} · Adjunto: {pv.adjunto} (sha256 {pv.adjuntoSha256.slice(0, 12)}…)</p>{pv.yaEnviadoAEsteDestinatario && <p role="note">Ya se envió este documento a este destinatario: se marcará como reenvío.</p>}<iframe title="Adjunto" sandbox="" srcDoc={pv.cuerpoAdjunto} className="h-32 w-full" /></section>}
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (cancelar) <input data-testid="en-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Bandeja de salida</caption>
      <thead><tr>{["Id", "Documento", "Destinatario", "Asunto", "Estado", "Intentos", "Mensaje / error", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.envios.map(x => <tr key={x.id} data-testid={`en-fila-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.documentoTipo} #{x.documentoId}{x.reenvio ? " (reenvío)" : ""}</td><td className="p-2">{x.destinatario}</td><td className="p-2">{x.asunto}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.intentos}/{x.maxIntentos}</td><td className="p-2">{x.mensajeId ?? x.ultimoError ?? x.motivoCancelacion ?? ""}</td>
        <td className="space-x-1 p-2 print:hidden">{(x.estado === "PENDIENTE" || x.reintentable) && <button data-testid={`en-enviar-${x.id}`} className={CLASE_BOTON} onClick={run(() => api(`${base}/procesar?${ctx.q}`, { method: "POST", body: { envioId: x.id } }).then(r => { if (r.estado === "FALLIDO") throw new Error(`Envío fallido: ${r.error}`); }), `Envío ${x.id} enviado con el proveedor simulado.`)}>{x.estado === "FALLIDO" ? "Reintentar" : "Enviar"}</button>}{(x.estado === "PENDIENTE" || x.estado === "FALLIDO") && <button data-testid={`en-cancelar-${x.id}`} className={CLASE_BOTON} onClick={run(() => api(`${base}/cancelar?${ctx.q}`, { method: "POST", body: { envioId: x.id, motivo } }), `Envío ${x.id} cancelado.`)}>Cancelar</button>}</td></tr>)}
        {d && !d.envios.length && <tr><td className="p-2" colSpan={8}>Sin envíos.</td></tr>}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de intentos</caption>
      <thead><tr>{["Envío", "Intento", "Resultado", "Detalle", "Usuario", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="en-intentos">{d?.intentos.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.envioId}</td><td className="p-2">{h.n}</td><td className="p-2">{h.resultado}</td><td className="p-2">{h.detalle ?? ""}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.en}</td></tr>)}</tbody></table></div>
  </div>;
}
