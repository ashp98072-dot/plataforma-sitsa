"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Constancias INTERNAS de retención de ISR a proveedores (MIL-CONSOL-13 O05, SOLO laboratorio). DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL.
 * Se emiten solo desde retenciones ya registradas por Cuentas por pagar; no recalculan ni generan otra retención ni asientos.
 */
type Con = { id: number; numero: string; facturaId: number; proveedorId: number; documento: string; fechaDocumento: string; base: string; porcentaje: string; monto: string; estado: string; emitidaPor: number; motivoAnulacion: string | null; descargas: number; origenEstado: string | null; revision: string | null };
type Datos = { leyenda: string; constancias: Con[]; historial: { constanciaId: number; accion: string; usuarioId: number; motivo: string | null; en: string }[] };
type Conc = { retencionesRegistradas: string; constanciasEmitidas: string; diferencia: string; sinConstancia: { facturaId: number; documento: string; retenido: string }[]; conRevision: { numero: string; revision: string }[]; conciliado: boolean };
const msg = (x: unknown) => (x as Error).message;

export function ConstanciasRetencionPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/constancias-retencion`, [d, setD] = useState<Datos | null>(null), [conc, setConc] = useState<Conc | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [factura, setFactura] = useState(""), [motivo, setMotivo] = useState(""), [fl, setFl] = useState({ desde: "", hasta: "", proveedor: "", estado: "" });
  const qs = () => { const u = new URLSearchParams(ctx.q); for (const [k, v] of Object.entries(fl)) if (v) u.set(k, v); return u.toString(); };
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${qs()}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q, fl]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const leyenda = d?.leyenda ?? "DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL — constancia interna de laboratorio; no es el formato oficial de la SAT.";
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="co-leyenda" className="font-semibold">{leyenda}</p>
    <p role="note">Solo nacen de una retención de ISR ya registrada por Cuentas por pagar (el importe se copia de esa fila). No se recalcula la retención, no se genera una segunda retención ni asientos contables.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Emitir constancia" onSubmit={e => { e.preventDefault(); run(() => api(`${base}?${ctx.q}`, { method: "POST", body: { facturaId: Number(factura) } }), "Constancia emitida.")(); }}>
      <h2 className="text-lg font-semibold">Emitir una constancia (factura de proveedor con retención registrada)</h2>
      <label>Id de la factura de proveedor <input data-testid="co-factura" inputMode="numeric" className={CLASE_CAMPO} value={factura} onChange={e => setFactura(e.target.value)} required /></label>
      <button data-testid="co-emitir" className={CLASE_BOTON} type="submit">Emitir constancia</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Filtros de constancias" onSubmit={e => { e.preventDefault(); void cargar(); }}>
      <h2 className="text-lg font-semibold">Consulta</h2>
      <label>Desde <input data-testid="co-f-desde" type="date" className={CLASE_CAMPO} value={fl.desde} onChange={e => setFl({ ...fl, desde: e.target.value })} /></label>
      <label>Hasta <input data-testid="co-f-hasta" type="date" className={CLASE_CAMPO} value={fl.hasta} onChange={e => setFl({ ...fl, hasta: e.target.value })} /></label>
      <label>Proveedor (id) <input data-testid="co-f-proveedor" inputMode="numeric" className={CLASE_CAMPO} value={fl.proveedor} onChange={e => setFl({ ...fl, proveedor: e.target.value })} /></label>
      <label>Estado <select data-testid="co-f-estado" className={CLASE_CAMPO} value={fl.estado} onChange={e => setFl({ ...fl, estado: e.target.value })}><option value="">Todos</option><option>EMITIDA</option><option>ANULADA</option></select></label>
      <button data-testid="co-consultar" className={CLASE_BOTON} type="submit">Consultar</button></form>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (anular) <input data-testid="co-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Constancias internas (sintéticas)</caption>
      <thead><tr>{["Número", "Documento", "Proveedor", "Fecha", "Base", "%", "Retenido", "Estado", "Revisión", "Descargas", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.constancias.map(c => <tr key={c.id} data-testid={`co-fila-${c.id}`} className="border-t border-[var(--border)]"><td className="p-2">{c.numero}</td><td className="p-2">{c.documento}</td><td className="p-2">{c.proveedorId}</td><td className="p-2">{c.fechaDocumento}</td><td className="p-2">{c.base}</td><td className="p-2">{c.porcentaje}</td><td className="p-2">{c.monto}</td><td className="p-2">{c.estado}{c.motivoAnulacion ? ` (${c.motivoAnulacion})` : ""}</td><td className="p-2">{c.revision ?? "—"}</td><td className="p-2">{c.descargas}</td>
        <td className="space-x-2 p-2 print:hidden"><a data-testid={`co-descargar-${c.id}`} href={`${base}/descargar?${ctx.q}&id=${c.id}`} download className="underline">Descargar</a>{c.estado === "EMITIDA" && <button data-testid={`co-anular-${c.id}`} className={CLASE_BOTON} onClick={run(() => api(`${base}/anular?${ctx.q}`, { method: "POST", body: { constanciaId: c.id, motivo } }), `Constancia ${c.numero} anulada.`)}>Anular</button>}</td></tr>)}
        {d && !d.constancias.length && <tr><td className="p-2" colSpan={11}>Sin constancias.</td></tr>}</tbody></table></div>
    <div className="space-y-2 print:hidden"><button data-testid="co-conciliar" className={CLASE_BOTON} onClick={async () => { setError(""); try { setConc(await api(`${base}/conciliacion?${qs()}`)); } catch (e) { setError(msg(e)); } }}>Conciliar con lo retenido</button>
      {conc && <p data-testid="co-conciliacion" role="status">Retenciones registradas {conc.retencionesRegistradas} · Constancias emitidas {conc.constanciasEmitidas} · Diferencia {conc.diferencia} · {conc.conciliado ? "CONCILIADO" : "NO CONCILIADO"}{conc.sinConstancia.length ? ` · Sin constancia: ${conc.sinConstancia.map(x => `${x.documento} (${x.retenido})`).join(", ")}` : ""}{conc.conRevision.length ? ` · Requieren revisión: ${conc.conRevision.map(x => `${x.numero} ${x.revision}`).join(", ")}` : ""}</p>}</div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption>
      <thead><tr>{["Constancia", "Acción", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="co-historial">{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.constanciaId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.motivo ?? ""}</td><td className="p-2">{h.en}</td></tr>)}</tbody></table></div>
  </div>;
}
