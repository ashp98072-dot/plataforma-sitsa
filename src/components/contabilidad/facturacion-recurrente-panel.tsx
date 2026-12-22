"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Facturación recurrente (MIL-CONSOL-13 D04, SOLO laboratorio): la recurrencia solo crea BORRADORES por período con los viajes pendientes del cliente.
 * Nunca emite, certifica, contabiliza ni cobra. Un período genera como máximo un borrador; se puede pausar o cancelar.
 */
type Def = { id: number; clienteId: number; nombre: string; periodicidad: string; precioIncluyeIva: boolean; vigenteDesde: string; vigenteHasta: string | null; proximoDesde: string; proximoHasta: string; estado: string };
type Datos = { recurrencias: Def[]; periodos: { recurrenciaId: number; desde: string; hasta: string; estado: string; facturaId: number | null; viajes: number; detalle: string | null }[]; historial: { recurrenciaId: number; accion: string; usuarioId: number; motivo: string | null; en: string }[] };
type Plan = { planificadorAutomatico: string; ejecucionEnCurso: boolean; aviso: string; plan: { recurrenciaId: number; nombre: string; estado: string; periodicidad: string; proximoDesde: string; proximoHasta: string; ejecutableDesde: string; pendientesCerrados: number; recuperacion: string; ultimaAccion: string | null }[] };
type Prev = { periodo: { desde: string; hasta: string }; viajes: { planId: number; codigo: string; fecha: string; tarifa: number | null; moneda: string }[]; totalTarifas: string; yaGenerado: { estado: string; facturaId: number | null } | null; aviso: string };
const msg = (x: unknown) => (x as Error).message;

export function FacturacionRecurrentePanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/recurrentes`, [d, setD] = useState<Datos | null>(null), [pv, setPv] = useState<Prev | null>(null), [pl, setPl] = useState<Plan | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ nombre: "", clienteId: "", periodicidad: "MENSUAL", iva: "", vigenteDesde: "", vigenteHasta: "" }), [motivo, setMotivo] = useState("");
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setPl(await api(`${base}/planificacion?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); api(`${base}/planificacion?${ctx.q}`).then(setPl).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="rc-aviso" className="font-semibold">La recurrencia solo crea BORRADORES con los viajes pendientes del período: no emite, no certifica, no contabiliza ni cobra automáticamente.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva recurrencia" onSubmit={e => { e.preventDefault(); run(() => post("", { nombre: f.nombre, clienteId: Number(f.clienteId), periodicidad: f.periodicidad, precioIncluyeIva: f.iva === "SI", vigenteDesde: f.vigenteDesde, vigenteHasta: f.vigenteHasta || null }), "Recurrencia creada.")(); }}>
      <h2 className="text-lg font-semibold">Nueva recurrencia</h2>
      <label>Nombre <input data-testid="rc-nombre" className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Id del cliente <input data-testid="rc-cliente" inputMode="numeric" className={CLASE_CAMPO} value={f.clienteId} onChange={e => setF({ ...f, clienteId: e.target.value })} required /></label>
      <label>Periodicidad <select data-testid="rc-per" className={CLASE_CAMPO} value={f.periodicidad} onChange={e => setF({ ...f, periodicidad: e.target.value })}><option>SEMANAL</option><option>QUINCENAL</option><option>MENSUAL</option></select></label>
      <label>¿El precio de los viajes incluye IVA? <select data-testid="rc-iva" className={CLASE_CAMPO} value={f.iva} onChange={e => setF({ ...f, iva: e.target.value })} required><option value="">Elige…</option><option value="SI">Sí, incluido</option><option value="NO">No, se agrega</option></select></label>
      <label>Vigente desde <input data-testid="rc-desde" type="date" className={CLASE_CAMPO} value={f.vigenteDesde} onChange={e => setF({ ...f, vigenteDesde: e.target.value })} required /></label>
      <label>Vigente hasta (opcional) <input data-testid="rc-hasta" type="date" className={CLASE_CAMPO} value={f.vigenteHasta} onChange={e => setF({ ...f, vigenteHasta: e.target.value })} /></label>
      <button data-testid="rc-crear" className={CLASE_BOTON} type="submit">Crear recurrencia</button></form>
    {pv && <section data-testid="rc-vista" aria-label="Vista previa del período" className="space-y-1 rounded border border-[var(--border)] p-2"><p>Período {pv.periodo.desde} a {pv.periodo.hasta} · {pv.viajes.length} viaje(s) · total de tarifas {pv.totalTarifas}{pv.yaGenerado ? ` · ya generado (#${pv.yaGenerado.facturaId ?? "—"})` : ""}</p><p>{pv.aviso}</p></section>}
    <div className="print:hidden"><button data-testid="rc-ejecutar" className={CLASE_BOTON} onClick={async () => { setError(""); setOk(""); try { const r = await post("/ejecutar", {}) as { generados: unknown[]; omitidas: { recurrenciaId: number; codigo: string }[] }; await cargar(); setOk(`Ejecución controlada: ${r.generados.length} borrador(es) generado(s), ${r.omitidas.length} omitida(s)${r.omitidas.length ? ` (${r.omitidas.map(o => `#${o.recurrenciaId} ${o.codigo}`).join(", ")})` : ""}. No se emitió, certificó ni contabilizó nada.`); } catch (e) { setError(msg(e)); } }}>Ejecutar períodos vencidos (controlado)</button></div>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (pausar o cancelar) <input data-testid="rc-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Recurrencias</caption>
      <thead><tr>{["Id", "Nombre", "Cliente", "Periodicidad", "Próximo período", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.recurrencias.map(x => <tr key={x.id} data-testid={`rc-fila-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.nombre}</td><td className="p-2">{x.clienteId}</td><td className="p-2">{x.periodicidad}</td><td className="p-2">{x.proximoDesde} a {x.proximoHasta}</td><td className="p-2">{x.estado}</td>
        <td className="space-x-1 p-2 print:hidden">{x.estado !== "CANCELADA" && <button data-testid={`rc-prev-${x.id}`} className={CLASE_BOTON} onClick={async () => { setError(""); setOk(""); try { setPv(await post("/previsualizar", { recurrenciaId: x.id })); } catch (e) { setError(msg(e)); } }}>Vista previa</button>}
          {x.estado === "ACTIVA" && <button data-testid={`rc-generar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/generar", { recurrenciaId: x.id }), "Borrador generado.")}>Generar borrador</button>}
          {x.estado === "ACTIVA" && <button data-testid={`rc-pausar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { recurrenciaId: x.id, accion: "pausar", motivo }), "Recurrencia pausada.")}>Pausar</button>}
          {x.estado === "PAUSADA" && <button data-testid={`rc-reanudar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { recurrenciaId: x.id, accion: "reanudar" }), "Recurrencia reanudada.")}>Reanudar</button>}
          {x.estado !== "CANCELADA" && <button data-testid={`rc-cancelar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { recurrenciaId: x.id, accion: "cancelar", motivo }), "Recurrencia cancelada.")}>Cancelar</button>}</td></tr>)}
        {d && !d.recurrencias.length && <tr><td className="p-2" colSpan={7}>Sin recurrencias.</td></tr>}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left" data-testid="rc-plan-resumen">Planificación controlada — planificador automático: {pl?.planificadorAutomatico ?? "—"}; ejecución en curso: {pl ? (pl.ejecucionEnCurso ? "sí" : "no") : "—"}. {pl?.aviso}</caption>
      <thead><tr>{["Recurrencia", "Estado", "Periodicidad", "Próximo período", "Ejecutable desde", "Pendientes cerrados", "Recuperación", "Última acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="rc-plan">{pl?.plan.map(x => <tr key={x.recurrenciaId} className="border-t border-[var(--border)]"><td className="p-2">{x.recurrenciaId} · {x.nombre}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.periodicidad}</td><td className="p-2">{x.proximoDesde} a {x.proximoHasta}</td><td className="p-2">{x.ejecutableDesde}</td><td className="p-2">{x.pendientesCerrados}</td><td className="p-2">{x.recuperacion}</td><td className="p-2">{x.ultimaAccion ?? "—"}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Períodos generados</caption>
      <thead><tr>{["Recurrencia", "Período", "Estado", "Borrador", "Viajes", "Detalle"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="rc-periodos">{d?.periodos.map((p, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{p.recurrenciaId}</td><td className="p-2">{p.desde} a {p.hasta}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.facturaId ?? "—"}</td><td className="p-2">{p.viajes}</td><td className="p-2">{p.detalle ?? ""}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption>
      <thead><tr>{["Recurrencia", "Acción", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="rc-historial">{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.recurrenciaId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.motivo ?? ""}</td><td className="p-2">{h.en}</td></tr>)}</tbody></table></div>
  </div>;
}
