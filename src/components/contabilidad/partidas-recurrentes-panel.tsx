"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Partidas contables recurrentes (MIL-CONSOL-14 B05, SOLO laboratorio): la plantilla genera BORRADORES; el asiento solo se registra cuando OTRA persona aprueba el borrador. */
type Datos = { plantillas: { id: number; nombre: string; glosa: string; estado: string; desde: string; hasta: string | null }[]; borradores: { id: number; plantillaId: number; periodo: string; estado: string; asientoId: number | null; preparadoPor: number }[]; aviso: string };
const msg = (x: unknown) => (x as Error).message;

export function PartidasRecurrentesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/partidas-recurrentes`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ nombre: "", glosa: "", desde: "", cuentaDebe: "", cuentaHaber: "", monto: "" }), [per, setPer] = useState({ plantillaId: "", periodo: "" }), [motivo, setMotivo] = useState("");
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="pr-aviso" className="font-semibold">Generar un borrador NO asienta. El asiento se registra solo cuando otra persona (no quien preparó el borrador) lo aprueba.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva plantilla" onSubmit={e => { e.preventDefault(); run(() => post("", { nombre: f.nombre, glosa: f.glosa, vigenteDesde: f.desde, lineas: [{ cuentaId: Number(f.cuentaDebe), debe: f.monto, haber: "0" }, { cuentaId: Number(f.cuentaHaber), debe: "0", haber: f.monto }] }), "Plantilla creada.")(); }}>
      <h2 className="text-lg font-semibold">Nueva plantilla recurrente</h2>
      <label>Nombre <input data-testid="pr-nombre" className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Glosa <input data-testid="pr-glosa" className={CLASE_CAMPO} value={f.glosa} onChange={e => setF({ ...f, glosa: e.target.value })} required /></label>
      <label>Vigente desde <input data-testid="pr-desde" type="date" className={CLASE_CAMPO} value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} required /></label>
      <label>Id de cuenta al debe <input data-testid="pr-debe" inputMode="numeric" className={CLASE_CAMPO} value={f.cuentaDebe} onChange={e => setF({ ...f, cuentaDebe: e.target.value })} required /></label>
      <label>Id de cuenta al haber <input data-testid="pr-haber" inputMode="numeric" className={CLASE_CAMPO} value={f.cuentaHaber} onChange={e => setF({ ...f, cuentaHaber: e.target.value })} required /></label>
      <label>Monto <input data-testid="pr-monto" inputMode="decimal" className={CLASE_CAMPO} value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} required /></label>
      <button data-testid="pr-crear" className={CLASE_BOTON} type="submit">Crear plantilla</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Generar borrador" onSubmit={e => { e.preventDefault(); run(() => post("/generar", { plantillaId: Number(per.plantillaId), periodo: per.periodo }), "Borrador generado: no se registró ningún asiento.")(); }}>
      <h2 className="text-lg font-semibold">Generar borrador del período</h2>
      <label>Id de la plantilla <input data-testid="pr-g-id" inputMode="numeric" className={CLASE_CAMPO} value={per.plantillaId} onChange={e => setPer({ ...per, plantillaId: e.target.value })} required /></label>
      <label>Período (AAAA-MM) <input data-testid="pr-g-per" className={CLASE_CAMPO} value={per.periodo} onChange={e => setPer({ ...per, periodo: e.target.value })} required /></label>
      <button data-testid="pr-generar" className={CLASE_BOTON} type="submit">Generar borrador</button></form>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (descartar) <input data-testid="pr-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Plantillas</caption>
      <thead><tr>{["Id", "Nombre", "Vigencia", "Estado"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.plantillas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.nombre}</td><td className="p-2">{x.desde} → {x.hasta ?? "abierta"}</td><td className="p-2">{x.estado}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Borradores</caption>
      <thead><tr>{["Id", "Plantilla", "Período", "Estado", "Asiento", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.borradores.map(x => <tr key={x.id} data-testid={`pr-bor-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.plantillaId}</td><td className="p-2">{x.periodo}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.asientoId ?? ""}</td>
        <td className="space-x-1 p-2 print:hidden">{x.estado === "BORRADOR" && <><button data-testid={`pr-aprobar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/aprobar", { borradorId: x.id }), "Borrador aprobado: asiento registrado.")}>Aprobar y registrar</button>
          <button data-testid={`pr-descartar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/descartar", { borradorId: x.id, motivo }), "Borrador descartado.")}>Descartar</button></>}</td></tr>)}
        {d && !d.borradores.length && <tr><td className="p-2" colSpan={6}>Sin borradores.</td></tr>}</tbody></table></div></div>;
}
