"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Reglas fiscales por entidad (MIL-CONSOL-13 A10/D13, SOLO laboratorio). Las tasas son SINTÉTICAS: no son tasas legales ni habilitan impuestos reales.
 * Una regla nace en BORRADOR, la autoriza otra persona (pestaña «Autorizaciones») y nunca se edita: un cambio es una versión nueva.
 */
type Regla = { id: number; tipo: string; version: number; tasa: string; redondeo: string; cuentaRol: string; cuentaId: number; vigenteDesde: string; vigenteHasta: string | null; estado: string; creadoPor: number; autorizadoPor: number | null; motivo: string | null };
type Datos = { reglas: Regla[]; historial: { reglaId: number; accion: string; usuarioId: number; motivo: string | null; en: string }[]; exigencias: { tipo: string; activa: boolean }[] };
type Pre = { fecha: string; bloqueado: boolean; tipos: { tipo: string; obligatoria: boolean; resultado: string; regla: Regla | null }[] };
const TIPOS = ["IVA_VENTAS", "IVA_COMPRAS", "RETENCION_IVA", "RETENCION_ISR", "ISR_PROVEEDOR"], REDONDEOS = ["HALF_UP", "HALF_EVEN", "DOWN", "UP"];
const msg = (x: unknown) => (x as Error).message;
const hoy = () => new Date().toISOString().slice(0, 10);

export function ReglasFiscalesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/reglas-fiscales`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ tipo: "IVA_COMPRAS", tasa: "", redondeo: "HALF_UP", cuentaRol: "", cuentaId: "", vigenteDesde: hoy(), vigenteHasta: "", motivo: "" });
  const [motivo, setMotivo] = useState(""), [autId, setAutId] = useState(""), [pre, setPre] = useState<Pre | null>(null), [pf, setPf] = useState({ tipo: "IVA_COMPRAS", fecha: hoy() }), [ex, setEx] = useState({ tipo: "IVA_COMPRAS", activa: "true" });
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const accion = (r: Regla, a: "autorizar" | "anular" | "revocar") => run(() => api(`${base}/${a}?${ctx.q}`, { method: "POST", body: a === "autorizar" ? { reglaId: r.id, autorizacionId: Number(autId) } : { reglaId: r.id, motivo } }), `Regla ${r.tipo} v${r.version}: ${a}.`);
  const acciones = (r: Regla) => r.estado === "BORRADOR" ? ["autorizar", "anular"] as const : r.estado === "VIGENTE" ? ["revocar"] as const : [] as const;
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note">Laboratorio. Reglas SINTÉTICAS: no son tasas legales ni se habilitan impuestos o retenciones reales. Una regla no se edita (un cambio es una versión nueva); la autoriza otra persona; si la entidad declara un tipo como obligatorio y no hay regla vigente a la fecha del documento, el documento se bloquea.</p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Reglas por tipo y versión</caption>
      <thead><tr>{["Id", "Tipo", "Versión", "Tasa %", "Redondeo", "Cuenta (rol)", "Desde", "Hasta", "Estado", "Prepara", "Autoriza", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.reglas.map(r => <tr key={r.id} data-testid={`rf-fila-${r.id}`} className="border-t border-[var(--border)]"><td className="p-2">{r.id}</td><td className="p-2">{r.tipo}</td><td className="p-2">{r.version}</td><td className="p-2">{r.tasa}</td><td className="p-2">{r.redondeo}</td><td className="p-2">{r.cuentaRol} ({r.cuentaId})</td><td className="p-2">{r.vigenteDesde}</td><td className="p-2">{r.vigenteHasta ?? "abierta"}</td><td className="p-2">{r.estado}</td><td className="p-2">{r.creadoPor}</td><td className="p-2">{r.autorizadoPor ?? "—"}</td>
        <td className="space-x-1 p-2 print:hidden">{acciones(r).map(a => <button key={a} className={CLASE_BOTON} data-testid={`rf-${a}-${r.id}`} onClick={accion(r, a)}>{a}</button>)}</td></tr>)}
        {d && !d.reglas.length && <tr><td className="p-2" colSpan={12}>Sin reglas configuradas.</td></tr>}</tbody></table></div>
    <label className="grid max-w-xl gap-1 print:hidden">N.º de autorización de la segunda persona (para autorizar; ligada al contenido, de un solo uso) <input data-testid="rf-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={autId} onChange={e => setAutId(e.target.value)} /></label>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (anular o revocar) <input data-testid="rf-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva regla fiscal (borrador)" onSubmit={e => { e.preventDefault(); run(() => api(`${base}?${ctx.q}`, { method: "POST", body: { ...f, vigenteHasta: f.vigenteHasta || undefined } }), "Regla creada en BORRADOR.")(); }}>
      <h2 className="text-lg font-semibold">Nueva regla (versión nueva, en borrador)</h2>
      <label>Tipo <select data-testid="rf-tipo" className={CLASE_CAMPO} value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Tasa sintética (%) <input data-testid="rf-tasa" className={CLASE_CAMPO} value={f.tasa} onChange={e => setF({ ...f, tasa: e.target.value })} required /></label>
      <label>Método de redondeo <select data-testid="rf-redondeo" className={CLASE_CAMPO} value={f.redondeo} onChange={e => setF({ ...f, redondeo: e.target.value })}>{REDONDEOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Rol de la cuenta <input data-testid="rf-rol" className={CLASE_CAMPO} value={f.cuentaRol} onChange={e => setF({ ...f, cuentaRol: e.target.value })} required /></label>
      <label>Id de la cuenta de la entidad <input data-testid="rf-cuenta" inputMode="numeric" className={CLASE_CAMPO} value={f.cuentaId} onChange={e => setF({ ...f, cuentaId: e.target.value })} required /></label>
      <label>Vigente desde <input data-testid="rf-desde" type="date" className={CLASE_CAMPO} value={f.vigenteDesde} onChange={e => setF({ ...f, vigenteDesde: e.target.value })} required /></label>
      <label>Vigente hasta (opcional) <input data-testid="rf-hasta" type="date" className={CLASE_CAMPO} value={f.vigenteHasta} onChange={e => setF({ ...f, vigenteHasta: e.target.value })} /></label>
      <label>Motivo del cambio <input data-testid="rf-motivo-nueva" className={CLASE_CAMPO} value={f.motivo} onChange={e => setF({ ...f, motivo: e.target.value })} required /></label>
      <button data-testid="rf-crear" className={CLASE_BOTON} type="submit">Crear regla en borrador</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Exigencia de la regla por tipo" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/exigencia?${ctx.q}`, { method: "PUT", body: { tipo: ex.tipo, activa: ex.activa === "true" } }), "Exigencia actualizada.")(); }}>
      <h2 className="text-lg font-semibold">Regla obligatoria por tipo (requiere aprobación fiscal)</h2>
      <p>Exigencias vigentes: {d?.exigencias.length ? d.exigencias.map(x => `${x.tipo}=${x.activa ? "obligatoria" : "no"}`).join(", ") : "ninguna"}</p>
      <label>Tipo <select data-testid="rf-ex-tipo" className={CLASE_CAMPO} value={ex.tipo} onChange={e => setEx({ ...ex, tipo: e.target.value })}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Obligatoria <select data-testid="rf-ex-activa" className={CLASE_CAMPO} value={ex.activa} onChange={e => setEx({ ...ex, activa: e.target.value })}><option value="true">Sí</option><option value="false">No</option></select></label>
      <button data-testid="rf-ex-guardar" className={CLASE_BOTON} type="submit">Guardar exigencia</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Prevalidar un documento" onSubmit={async e => { e.preventDefault(); setError(""); setOk(""); try { setPre(await api(`${base}/prevalidar?${ctx.q}`, { method: "POST", body: { tipos: [pf.tipo], fecha: pf.fecha } })); } catch (x) { setError(msg(x)); } }}>
      <h2 className="text-lg font-semibold">Prevalidar (solo lectura; no crea nada)</h2>
      <label>Tipo <select data-testid="rf-pre-tipo" className={CLASE_CAMPO} value={pf.tipo} onChange={e => setPf({ ...pf, tipo: e.target.value })}>{TIPOS.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Fecha del documento <input data-testid="rf-pre-fecha" type="date" className={CLASE_CAMPO} value={pf.fecha} onChange={e => setPf({ ...pf, fecha: e.target.value })} required /></label>
      <button data-testid="rf-pre-ejecutar" className={CLASE_BOTON} type="submit">Prevalidar</button>
      {pre && <p data-testid="rf-pre-resultado" role="status">{pre.tipos.map(t => `${t.tipo}: ${t.resultado}${t.regla ? ` (versión ${t.regla.version}, ${t.regla.tasa} %)` : ""}`).join(" · ")}{pre.bloqueado ? " — el documento se bloquearía." : ""}</p>}</form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de cambios</caption>
      <thead><tr>{["Regla", "Acción", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="rf-historial">{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.reglaId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.motivo ?? ""}</td><td className="p-2">{h.en}</td></tr>)}</tbody></table></div>
  </div>;
}
