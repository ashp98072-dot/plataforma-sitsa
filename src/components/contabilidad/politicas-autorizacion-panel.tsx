"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/** Políticas SINTÉTICAS versionadas de autorización por importe (MIL-CONSOL-15 A14/A15/R03, SOLO laboratorio). Solo añaden autorizaciones: nunca reducen el mínimo ni conceden permisos. */
type Pol = { id: number; operacion: string; desde: string; hasta: string | null; requeridas: number; version: number; estado: string; creadoPor: number; autorizadoPor: number | null; autorizadoresDisponibles: number; diagnostico: string };
type Datos = { politicas: Pol[]; historial: { politicaId: number; accion: string; usuarioId: number; motivo: string | null; en: string }[]; operaciones: string[]; aprobadoresB1: number; aviso: string };
const msg = (x: unknown) => (x as Error).message;

export function PoliticasAutorizacionPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/politicas-autorizacion`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ operacion: "B14_AJUSTE", desde: "", hasta: "", n: "2" }), [aut, setAut] = useState({ politicaId: "", autorizacionId: "" }), [rev, setRev] = useState({ politicaId: "", motivo: "" });
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="pa-aviso" className="font-semibold">{d?.aviso ?? "Propuesta de laboratorio, pendiente de ratificación empresarial. Una política solo añade autorizaciones adicionales: no reduce el mínimo ni concede permisos."}</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva política" onSubmit={e => { e.preventDefault(); run(() => post("", { operacion: f.operacion, montoDesde: f.desde, montoHasta: f.hasta || null, autorizacionesRequeridas: Number(f.n) }), "Política creada en BORRADOR.")(); }}>
      <h2 className="text-lg font-semibold">Nueva política (versión nueva)</h2>
      <label>Operación <select data-testid="pa-op" className={CLASE_CAMPO} value={f.operacion} onChange={e => setF({ ...f, operacion: e.target.value })}>{(d?.operaciones ?? ["B14_AJUSTE", "F06_PAGO_AUTORIZAR", "C02_OC_AUTORIZAR"]).map(o => <option key={o}>{o}</option>)}</select></label>
      <label>Importe desde <input data-testid="pa-desde" inputMode="decimal" className={CLASE_CAMPO} value={f.desde} onChange={e => setF({ ...f, desde: e.target.value })} required /></label>
      <label>Importe hasta (vacío = sin tope) <input data-testid="pa-hasta" inputMode="decimal" className={CLASE_CAMPO} value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></label>
      <label>Autorizaciones requeridas (2 o 3) <input data-testid="pa-n" inputMode="numeric" className={CLASE_CAMPO} value={f.n} onChange={e => setF({ ...f, n: e.target.value })} required /></label>
      <button data-testid="pa-crear" className={CLASE_BOTON} type="submit">Crear política</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Activar política" onSubmit={e => { e.preventDefault(); run(() => post("/activar", { politicaId: Number(aut.politicaId), autorizacionId: Number(aut.autorizacionId) }), "Política activada.")(); }}>
      <h2 className="text-lg font-semibold">Activar con la autorización de otra persona (pestaña Autorizaciones, A14_POLITICA_AUTORIZAR)</h2>
      <label>Id de la política <input data-testid="pa-a-id" inputMode="numeric" className={CLASE_CAMPO} value={aut.politicaId} onChange={e => setAut({ ...aut, politicaId: e.target.value })} required /></label>
      <label>Id de la autorización <input data-testid="pa-a-aut" inputMode="numeric" className={CLASE_CAMPO} value={aut.autorizacionId} onChange={e => setAut({ ...aut, autorizacionId: e.target.value })} required /></label>
      <button data-testid="pa-activar" className={CLASE_BOTON} type="submit">Activar política</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Revocar o anular política" onSubmit={e => { e.preventDefault(); run(() => post("/revocar", { politicaId: Number(rev.politicaId), motivo: rev.motivo }), "Política revocada o anulada.")(); }}>
      <h2 className="text-lg font-semibold">Revocar (vigente) o anular (borrador)</h2>
      <label>Id de la política <input data-testid="pa-r-id" inputMode="numeric" className={CLASE_CAMPO} value={rev.politicaId} onChange={e => setRev({ ...rev, politicaId: e.target.value })} required /></label>
      <label>Motivo <input data-testid="pa-r-motivo" className={CLASE_CAMPO} value={rev.motivo} onChange={e => setRev({ ...rev, motivo: e.target.value })} required /></label>
      <button data-testid="pa-revocar" className={CLASE_BOTON} type="submit">Revocar o anular</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Políticas (aprobadores B1 en la entidad: {d?.aprobadoresB1 ?? "—"})</caption>
      <thead><tr>{["Id", "Operación", "Rango", "Autorizaciones", "Versión", "Estado", "Diagnóstico"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.politicas.map(p => <tr key={p.id} data-testid={`pa-fila-${p.id}`} className="border-t border-[var(--border)]"><td className="p-2">{p.id}</td><td className="p-2">{p.operacion}</td><td className="p-2">Q{p.desde} → {p.hasta ? `Q${p.hasta}` : "sin tope"}</td><td className="p-2">{p.requeridas}</td><td className="p-2">v{p.version}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.estado === "VIGENTE" ? p.diagnostico : ""}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de cambios</caption>
      <thead><tr>{["Política", "Acción", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.politicaId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.motivo ?? ""}</td><td className="p-2">{h.en}</td></tr>)}</tbody></table></div></div>;
}
