"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Expediente de cierre (MIL-ACEL-CIERRE-02 B1, B12, SOLO laboratorio): lista de verificación, diferencias, responsables, evidencia, revisión independiente, cierre y reapertura.
 * El cierre y la reapertura los ejecutan los escritores existentes (con su precierre y sus bloqueos); esta pantalla no los evade. La lista es SINTÉTICA.
 */
type Exp = { id: number; tipo: string; desde: string; hasta: string; estado: string; cierre_id: number | null };
type Item = { tipo: string; codigo: string; descripcion: string; responsable_id: number | null; estado: string; monto: string | null; evidencia: string | null; auto: number };
type Detalle = { expediente: { id: number; tipo: string; estado: string; enviadoPor: number | null; aprobadoPor: number | null; cierreId: number | null }; items: Item[]; historial: { accion: string; usuario_id: number; estado_nuevo: string | null; detalle: string | null; creado_en: string }[] };
const msg = (x: unknown) => (x as Error).message;

export function ExpedienteCierrePanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/expediente-cierre`, [lista, setLista] = useState<Exp[]>([]), [sel, setSel] = useState<number | null>(null), [det, setDet] = useState<Detalle | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [nuevo, setNuevo] = useState({ tipo: "MENSUAL", desde: "", hasta: "" }), [ev, setEv] = useState<Record<string, string>>({}), [resp, setResp] = useState<Record<string, string>>({}), [dif, setDif] = useState({ codigo: "", descripcion: "", monto: "", responsableId: "" }), [motivo, setMotivo] = useState("");
  const cargarLista = useCallback(async () => { setLista(((await api(`${base}?${ctx.q}`)) as { expedientes: Exp[] }).expedientes); }, [base, ctx.q]);
  const cargarDet = useCallback(async (id: number) => { setDet((await api(`${base}?${ctx.q}&expedienteId=${id}`)) as Detalle); }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then((r: { expedientes: Exp[] }) => setLista(r.expedientes)).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargarLista(); if (sel) await cargarDet(sel); setOk(texto); } catch (e) { setError(msg(e)); if (sel) await cargarDet(sel).catch(() => undefined); await cargarLista().catch(() => undefined); } };
  const e = det?.expediente, id = sel ?? 0, borrador = e?.estado === "BORRADOR";
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="ex-aviso" className="font-semibold">Laboratorio: lista de verificación SINTÉTICA. El cierre y la reapertura los ejecuta el escritor existente y sus bloqueos siguen vigentes.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Abrir expediente" onSubmit={ev2 => { ev2.preventDefault(); run(async () => { const r = await post("", nuevo) as { expedienteId: number }; setSel(r.expedienteId); await cargarDet(r.expedienteId); }, "Expediente abierto.")(); }}>
      <h2 className="text-lg font-semibold">Abrir expediente</h2>
      <label>Tipo <select data-testid="ex-tipo" className={CLASE_CAMPO} value={nuevo.tipo} onChange={x => setNuevo({ ...nuevo, tipo: x.target.value })}><option>MENSUAL</option><option>ANUAL</option></select></label>
      <label>Desde <input data-testid="ex-desde" className={CLASE_CAMPO} placeholder="AAAA-MM-DD" value={nuevo.desde} onChange={x => setNuevo({ ...nuevo, desde: x.target.value })} required /></label>
      <label>Hasta <input data-testid="ex-hasta" className={CLASE_CAMPO} placeholder="AAAA-MM-DD" value={nuevo.hasta} onChange={x => setNuevo({ ...nuevo, hasta: x.target.value })} required /></label>
      <button data-testid="ex-abrir" className={CLASE_BOTON} type="submit">Abrir</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Expedientes</caption>
      <thead><tr>{["Id", "Tipo", "Periodo", "Estado", "Cierre", ""].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{lista.map(x => <tr key={x.id} data-testid={`ex-fila-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.tipo}</td><td className="p-2">{String(x.desde).slice(0, 10)} a {String(x.hasta).slice(0, 10)}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.cierre_id ?? "—"}</td>
        <td className="p-2"><button data-testid={`ex-ver-${x.id}`} className={CLASE_BOTON} onClick={run(async () => { setSel(x.id); await cargarDet(x.id); }, "Expediente cargado.")}>Ver</button></td></tr>)}</tbody></table></div>
    {e && <section aria-label="Detalle del expediente" className="space-y-3" data-testid="ex-detalle"><h2 className="text-lg font-semibold">Expediente #{e.id} — <span data-testid="ex-estado">{e.estado}</span></h2>
      <p>Envió: {e.enviadoPor ?? "—"} · Aprobó: {e.aprobadoPor ?? "—"} · Cierre: {e.cierreId ?? "—"}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Lista de verificación y diferencias</caption>
        <thead><tr>{["Tipo", "Código", "Descripción", "Responsable", "Estado", "Evidencia", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{det.items.map(i => <tr key={i.codigo} data-testid={`ex-item-${i.codigo}`} className="border-t border-[var(--border)]"><td className="p-2">{i.tipo}</td><td className="p-2">{i.codigo}</td><td className="p-2">{i.descripcion}{i.monto ? ` (${i.monto})` : ""}</td><td className="p-2">{i.responsable_id ?? "—"}</td><td className="p-2" data-testid={`ex-ist-${i.codigo}`}>{i.estado}</td><td className="p-2">{i.evidencia ?? ""}</td>
          <td className="space-y-1 p-2 print:hidden">{borrador && i.tipo === "CHECKLIST" && <><input aria-label={`Evidencia ${i.codigo}`} data-testid={`ex-ev-${i.codigo}`} className={CLASE_CAMPO} value={ev[i.codigo] ?? ""} onChange={x => setEv({ ...ev, [i.codigo]: x.target.value })} placeholder="Evidencia" />
            <button data-testid={`ex-cumplir-${i.codigo}`} className={CLASE_BOTON} onClick={run(() => post("/item", { expedienteId: id, codigo: i.codigo, estado: "CUMPLIDO", evidencia: ev[i.codigo] }), "Ítem cumplido.")}>Cumplido</button>
            <button data-testid={`ex-noaplica-${i.codigo}`} className={CLASE_BOTON} onClick={run(() => post("/item", { expedienteId: id, codigo: i.codigo, estado: "NO_APLICA", evidencia: ev[i.codigo] }), "Ítem marcado como no aplica.")}>No aplica</button>
            <input aria-label={`Responsable ${i.codigo}`} data-testid={`ex-resp-${i.codigo}`} className={CLASE_CAMPO} inputMode="numeric" value={resp[i.codigo] ?? ""} onChange={x => setResp({ ...resp, [i.codigo]: x.target.value })} placeholder="Responsable (id)" />
            <button data-testid={`ex-asignar-${i.codigo}`} className={CLASE_BOTON} onClick={run(() => post("/item", { expedienteId: id, codigo: i.codigo, estado: "PENDIENTE", responsableId: Number(resp[i.codigo]) }), "Responsable asignado.")}>Asignar</button></>}
            {borrador && i.tipo === "DIFERENCIA" && i.estado === "ABIERTA" && !i.auto && <><input aria-label={`Evidencia ${i.codigo}`} data-testid={`ex-ev-${i.codigo}`} className={CLASE_CAMPO} value={ev[i.codigo] ?? ""} onChange={x => setEv({ ...ev, [i.codigo]: x.target.value })} placeholder="Evidencia" />
              <button data-testid={`ex-resolver-${i.codigo}`} className={CLASE_BOTON} onClick={run(() => post("/resolver", { expedienteId: id, codigo: i.codigo, evidencia: ev[i.codigo] }), "Diferencia resuelta.")}>Resolver</button></>}</td></tr>)}</tbody></table></div>
      {borrador && <form className="grid max-w-xl gap-2 print:hidden" aria-label="Registrar diferencia" onSubmit={x => { x.preventDefault(); run(() => post("/diferencia", { expedienteId: id, codigo: dif.codigo, descripcion: dif.descripcion, monto: dif.monto || undefined, responsableId: Number(dif.responsableId) }), "Diferencia registrada.")(); }}>
        <h3 className="font-semibold">Registrar diferencia manual</h3>
        {(["codigo", "descripcion", "monto", "responsableId"] as const).map(k => <label key={k}>{k} <input data-testid={`ex-dif-${k}`} className={CLASE_CAMPO} value={dif[k]} onChange={x => setDif({ ...dif, [k]: x.target.value })} required={k !== "monto"} /></label>)}
        <button data-testid="ex-dif-crear" className={CLASE_BOTON} type="submit">Registrar</button></form>}
      <label className="grid max-w-xl gap-1 print:hidden">Motivo (rechazar/reabrir) <input data-testid="ex-motivo" className={CLASE_CAMPO} value={motivo} onChange={x => setMotivo(x.target.value)} /></label>
      <div className="flex flex-wrap gap-2 print:hidden">
        {borrador && <><button data-testid="ex-capturar" className={CLASE_BOTON} onClick={run(() => post("/capturar", { expedienteId: id }), "Conciliaciones del sistema capturadas.")}>Capturar conciliaciones del sistema</button>
          <button data-testid="ex-enviar" className={CLASE_BOTON} onClick={run(() => post("/enviar", { expedienteId: id }), "Enviado a revisión.")}>Enviar a revisión</button></>}
        {e.estado === "EN_REVISION" && <><button data-testid="ex-aprobar" className={CLASE_BOTON} onClick={run(() => post("/revisar", { expedienteId: id, decision: "APROBAR" }), "Expediente aprobado.")}>Aprobar (otra persona)</button>
          <button data-testid="ex-rechazar" className={CLASE_BOTON} onClick={run(() => post("/revisar", { expedienteId: id, decision: "RECHAZAR", motivo }), "Expediente devuelto a borrador.")}>Rechazar</button></>}
        {(e.estado === "APROBADO" || e.estado === "CERRANDO") && <button data-testid="ex-cerrar" className={CLASE_BOTON} onClick={run(() => post("/cerrar", { expedienteId: id }), "Cierre ejecutado por el escritor existente.")}>Cerrar el periodo</button>}
        {e.estado === "CERRADO" && <button data-testid="ex-reabrir" className={CLASE_BOTON} onClick={run(() => post("/reabrir", { expedienteId: id, motivo }), "Periodo reabierto.")}>Reabrir</button>}</div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption><thead><tr>{["Acción", "Usuario", "Estado", "Detalle", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{det.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.accion}</td><td className="p-2">{h.usuario_id}</td><td className="p-2">{h.estado_nuevo ?? ""}</td><td className="p-2">{h.detalle ?? ""}</td><td className="p-2">{String(h.creado_en)}</td></tr>)}</tbody></table></div></section>}
  </div>;
}
