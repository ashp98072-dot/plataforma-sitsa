"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Caja chica, arqueos y anticipos (MIL-CONSOL-14 J01/J05/J04, SOLO laboratorio). Subauxiliar de control: no genera asientos y un arqueo con diferencia SE REGISTRA, no se ajusta.
 */
type Fondo = { id: number; codigo: string; nombre: string; custodio: string; autorizado: string; estado: string; saldo: string;
  movimientos: { id: number; tipo: string; monto: string; descripcion: string; referencia: string | null; anticipoId: number | null; reversoDe: number | null }[];
  anticipos: { id: number; colaborador: string; motivo: string; monto: string; estado: string; comprobado: string; devuelto: string }[];
  arqueos: { id: number; saldoSistema: string; contado: string; diferencia: string; resultado: string; observacion: string | null }[] };
const msg = (x: unknown) => (x as Error).message;

export function CajaChicaPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/caja`, [d, setD] = useState<{ fondos: Fondo[]; aviso: string } | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ codigo: "", nombre: "", custodio: "", monto: "" }), [m, setM] = useState({ fondoId: "", tipo: "GASTO", monto: "", descripcion: "", referencia: "" });
  const [a, setA] = useState({ fondoId: "", colaborador: "", motivo: "", monto: "" }), [l, setL] = useState({ anticipoId: "", descripcion: "", referencia: "", monto: "", devuelto: "0" }), [q, setQ] = useState({ fondoId: "", contado: "", observacion: "" });
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const run = (fn: () => Promise<unknown>, texto: (r: never) => string) => async () => { setError(""); setOk(""); try { const r = await fn(); await cargar(); setOk(texto(r as never)); } catch (e) { setError(msg(e)); } };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <CajaFinancieraSeccion base={base} q={ctx.q} />
    <p role="note" data-testid="cj-aviso" className="font-semibold">Subauxiliar de control de laboratorio: no genera asientos. Un arqueo con faltante o sobrante se registra con su observación y NO se ajusta automáticamente.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nuevo fondo" onSubmit={e => { e.preventDefault(); run(() => post("/fondo", { codigo: f.codigo, nombre: f.nombre, custodio: f.custodio, montoAutorizado: f.monto }), (r: { saldo: string }) => `Fondo abierto con saldo Q${r.saldo}.`)(); }}>
      <h2 className="text-lg font-semibold">Nuevo fondo de caja chica</h2>
      <label>Código <input data-testid="cj-codigo" className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required /></label>
      <label>Nombre <input data-testid="cj-nombre" className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required /></label>
      <label>Custodio <input data-testid="cj-custodio" className={CLASE_CAMPO} value={f.custodio} onChange={e => setF({ ...f, custodio: e.target.value })} required /></label>
      <label>Monto autorizado <input data-testid="cj-monto" inputMode="decimal" className={CLASE_CAMPO} value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} required /></label>
      <button data-testid="cj-crear" className={CLASE_BOTON} type="submit">Abrir fondo</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Movimiento" onSubmit={e => { e.preventDefault(); run(() => post("/movimiento", { fondoId: Number(m.fondoId), tipo: m.tipo, monto: m.monto, descripcion: m.descripcion, referencia: m.referencia }), (r: { saldo: string }) => `Movimiento registrado. Saldo Q${r.saldo}.`)(); }}>
      <h2 className="text-lg font-semibold">Gasto o reposición</h2>
      <label>Id del fondo <input data-testid="cj-m-fondo" inputMode="numeric" className={CLASE_CAMPO} value={m.fondoId} onChange={e => setM({ ...m, fondoId: e.target.value })} required /></label>
      <label>Tipo <select data-testid="cj-m-tipo" className={CLASE_CAMPO} value={m.tipo} onChange={e => setM({ ...m, tipo: e.target.value })}><option>GASTO</option><option>REPOSICION</option></select></label>
      <label>Monto <input data-testid="cj-m-monto" inputMode="decimal" className={CLASE_CAMPO} value={m.monto} onChange={e => setM({ ...m, monto: e.target.value })} required /></label>
      <label>Descripción <input data-testid="cj-m-desc" className={CLASE_CAMPO} value={m.descripcion} onChange={e => setM({ ...m, descripcion: e.target.value })} required /></label>
      <label>Comprobante (obligatorio en gastos) <input data-testid="cj-m-ref" className={CLASE_CAMPO} value={m.referencia} onChange={e => setM({ ...m, referencia: e.target.value })} /></label>
      <button data-testid="cj-m-registrar" className={CLASE_BOTON} type="submit">Registrar movimiento</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Anticipo" onSubmit={e => { e.preventDefault(); run(() => post("/anticipo", { fondoId: Number(a.fondoId), colaborador: a.colaborador, motivo: a.motivo, monto: a.monto }), (r: { saldo: string }) => `Anticipo entregado. Saldo Q${r.saldo}.`)(); }}>
      <h2 className="text-lg font-semibold">Anticipo a colaborador</h2>
      <label>Id del fondo <input data-testid="cj-a-fondo" inputMode="numeric" className={CLASE_CAMPO} value={a.fondoId} onChange={e => setA({ ...a, fondoId: e.target.value })} required /></label>
      <label>Colaborador <input data-testid="cj-a-colab" className={CLASE_CAMPO} value={a.colaborador} onChange={e => setA({ ...a, colaborador: e.target.value })} required /></label>
      <label>Motivo <input data-testid="cj-a-motivo" className={CLASE_CAMPO} value={a.motivo} onChange={e => setA({ ...a, motivo: e.target.value })} required /></label>
      <label>Monto <input data-testid="cj-a-monto" inputMode="decimal" className={CLASE_CAMPO} value={a.monto} onChange={e => setA({ ...a, monto: e.target.value })} required /></label>
      <button data-testid="cj-a-entregar" className={CLASE_BOTON} type="submit">Entregar anticipo</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Liquidación" onSubmit={e => { e.preventDefault(); run(() => post("/liquidar", { anticipoId: Number(l.anticipoId), gastos: l.monto ? [{ descripcion: l.descripcion, referencia: l.referencia, monto: l.monto }] : [], devuelto: l.devuelto }), (r: { saldo: string }) => `Anticipo liquidado. Saldo Q${r.saldo}.`)(); }}>
      <h2 className="text-lg font-semibold">Liquidar anticipo (comprobado + devuelto = entregado)</h2>
      <label>Id del anticipo <input data-testid="cj-l-id" inputMode="numeric" className={CLASE_CAMPO} value={l.anticipoId} onChange={e => setL({ ...l, anticipoId: e.target.value })} required /></label>
      <label>Gasto comprobado: descripción <input data-testid="cj-l-desc" className={CLASE_CAMPO} value={l.descripcion} onChange={e => setL({ ...l, descripcion: e.target.value })} /></label>
      <label>Comprobante <input data-testid="cj-l-ref" className={CLASE_CAMPO} value={l.referencia} onChange={e => setL({ ...l, referencia: e.target.value })} /></label>
      <label>Monto comprobado <input data-testid="cj-l-monto" inputMode="decimal" className={CLASE_CAMPO} value={l.monto} onChange={e => setL({ ...l, monto: e.target.value })} /></label>
      <label>Efectivo devuelto <input data-testid="cj-l-dev" inputMode="decimal" className={CLASE_CAMPO} value={l.devuelto} onChange={e => setL({ ...l, devuelto: e.target.value })} /></label>
      <button data-testid="cj-l-liquidar" className={CLASE_BOTON} type="submit">Liquidar</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Arqueo" onSubmit={e => { e.preventDefault(); run(() => post("/arqueo", { fondoId: Number(q.fondoId), contado: q.contado, observacion: q.observacion }), (r: { resultado: string; diferencia: string }) => `Arqueo registrado: ${r.resultado} (diferencia Q${r.diferencia}). No se ajustó nada.`)(); }}>
      <h2 className="text-lg font-semibold">Arqueo de caja</h2>
      <label>Id del fondo <input data-testid="cj-q-fondo" inputMode="numeric" className={CLASE_CAMPO} value={q.fondoId} onChange={e => setQ({ ...q, fondoId: e.target.value })} required /></label>
      <label>Efectivo contado <input data-testid="cj-q-contado" inputMode="decimal" className={CLASE_CAMPO} value={q.contado} onChange={e => setQ({ ...q, contado: e.target.value })} required /></label>
      <label>Observación (obligatoria si hay diferencia) <input data-testid="cj-q-obs" className={CLASE_CAMPO} value={q.observacion} onChange={e => setQ({ ...q, observacion: e.target.value })} /></label>
      <button data-testid="cj-q-registrar" className={CLASE_BOTON} type="submit">Registrar arqueo</button></form>
    {d?.fondos.map(x => <section key={x.id} data-testid={`cj-fondo-${x.id}`} aria-label={`Fondo ${x.codigo}`} className="space-y-2 rounded border border-[var(--border)] p-2">
      <h3 className="font-semibold">Fondo #{x.id} {x.codigo} — {x.nombre} ({x.custodio}) · {x.estado} · autorizado Q{x.autorizado} · saldo <span data-testid={`cj-saldo-${x.id}`}>Q{x.saldo}</span></h3>
      <div className="print:hidden">{x.estado === "ABIERTO" && <button data-testid={`cj-cerrar-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/cerrar", { fondoId: x.id }), () => "Fondo cerrado.")}>Cerrar fondo</button>}</div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Movimientos</caption>
        <thead><tr>{["Id", "Tipo", "Monto", "Descripción", "Comprobante"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{x.movimientos.map(v => <tr key={v.id} className="border-t border-[var(--border)]"><td className="p-2">{v.id}</td><td className="p-2">{v.tipo}</td><td className="p-2">{v.monto}</td><td className="p-2">{v.descripcion}</td><td className="p-2">{v.referencia ?? ""}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Anticipos</caption>
        <thead><tr>{["Id", "Colaborador", "Monto", "Estado", "Comprobado", "Devuelto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{x.anticipos.map(v => <tr key={v.id} className="border-t border-[var(--border)]"><td className="p-2">{v.id}</td><td className="p-2">{v.colaborador}</td><td className="p-2">{v.monto}</td><td className="p-2">{v.estado}</td><td className="p-2">{v.comprobado}</td><td className="p-2">{v.devuelto}</td></tr>)}</tbody></table></div>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Arqueos</caption>
        <thead><tr>{["Id", "Sistema", "Contado", "Diferencia", "Resultado", "Observación"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{x.arqueos.map(v => <tr key={v.id} className="border-t border-[var(--border)]"><td className="p-2">{v.id}</td><td className="p-2">{v.saldoSistema}</td><td className="p-2">{v.contado}</td><td className="p-2">{v.diferencia}</td><td className="p-2">{v.resultado}</td><td className="p-2">{v.observacion ?? ""}</td></tr>)}</tbody></table></div></section>)}
    {d && !d.fondos.length && <p>Sin fondos.</p>}</div>;
}

type Fin = { fondos: { id: number; codigo: string; autorizado: string; entregado: string; utilizado: string; anticipado: string; liquidado: string; respaldado: string; diferenciaInformativa: string; correspondencia: string; origenes: { id: number; tipo: string; origenId: number; monto: string }[]; diferenciasArqueo: { id: number; diferencia: string; resultado: string; observacion: string | null }[] }[]; sinCorrespondencia: number[]; aviso: string };
/** MIL-CONSOL-15B D: vínculo referencial con solicitudes de fondos/desembolsos de Tesorería y consulta financiera informativa (sin asientos ni desembolsos). */
function CajaFinancieraSeccion({ base, q }: { base: string; q: string }) {
  const [d, setD] = useState<Fin | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [v, setV] = useState({ fondoId: "", tipo: "SOLICITUD_FONDO", origenId: "", nota: "" }), [des, setDes] = useState({ vinculoId: "", motivo: "" });
  const cargar = useCallback(async () => { try { setD(await api(`${base}/financiero?${q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, q]);
  useEffect(() => { api(`${base}/financiero?${q}`).then(setD).catch(e => setError(msg(e))); }, [base, q]);
  const run = (fn: () => Promise<unknown>, t: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(t); } catch (e) { setError(msg(e)); } };
  return <section className="space-y-3" aria-label="Origen financiero de los fondos"><Aviso error={error} ok={ok} />
    <h2 className="text-lg font-semibold">Origen financiero y consulta informativa</h2>
    <p role="note" data-testid="cj-fin-aviso">{d?.aviso ?? "Consulta informativa."}</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Vincular origen" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/vincular?${q}`, { method: "POST", body: { fondoId: Number(v.fondoId), tipo: v.tipo, origenId: Number(v.origenId), nota: v.nota || null, clave: `vinc-${v.fondoId}-${v.tipo}-${v.origenId}`.padEnd(8, "0") } }), "Origen vinculado (referencia, sin movimiento de dinero).")(); }}>
      <label>Id del fondo <input data-testid="cj-v-fondo" inputMode="numeric" className={CLASE_CAMPO} value={v.fondoId} onChange={e => setV({ ...v, fondoId: e.target.value })} required /></label>
      <label>Tipo de origen <select data-testid="cj-v-tipo" className={CLASE_CAMPO} value={v.tipo} onChange={e => setV({ ...v, tipo: e.target.value })}><option value="SOLICITUD_FONDO">Solicitud de fondos (TMS)</option><option value="DESEMBOLSO_TESORERIA">Desembolso de Tesorería</option></select></label>
      <label>Id del origen <input data-testid="cj-v-origen" inputMode="numeric" className={CLASE_CAMPO} value={v.origenId} onChange={e => setV({ ...v, origenId: e.target.value })} required /></label>
      <label>Nota <input data-testid="cj-v-nota" className={CLASE_CAMPO} value={v.nota} onChange={e => setV({ ...v, nota: e.target.value })} /></label>
      <button data-testid="cj-v-vincular" className={CLASE_BOTON} type="submit">Vincular origen</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Desvincular origen" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/desvincular?${q}`, { method: "POST", body: { vinculoId: Number(des.vinculoId), motivo: des.motivo } }), "Vínculo anulado.")(); }}>
      <label>Id del vínculo <input data-testid="cj-d-id" inputMode="numeric" className={CLASE_CAMPO} value={des.vinculoId} onChange={e => setDes({ ...des, vinculoId: e.target.value })} required /></label>
      <label>Motivo <input data-testid="cj-d-motivo" className={CLASE_CAMPO} value={des.motivo} onChange={e => setDes({ ...des, motivo: e.target.value })} required /></label>
      <button data-testid="cj-d-btn" className={CLASE_BOTON} type="submit">Anular vínculo</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left" data-testid="cj-fin-resumen">Fondos sin correspondencia financiera: {d ? d.sinCorrespondencia.length : "—"}</caption>
      <thead><tr>{["Fondo", "Autorizado", "Entregado", "Utilizado", "Anticipado", "Liquidado", "Respaldado", "Diferencia informativa", "Correspondencia", "Orígenes", "Diferencias de arqueo"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.fondos.map(f => <tr key={f.id} data-testid={`cj-fin-${f.id}`} className="border-t border-[var(--border)]"><td className="p-2">{f.id} · {f.codigo}</td><td className="p-2">{f.autorizado}</td><td className="p-2">{f.entregado}</td><td className="p-2">{f.utilizado}</td><td className="p-2">{f.anticipado}</td><td className="p-2">{f.liquidado}</td><td className="p-2">{f.respaldado}</td><td className="p-2">{f.diferenciaInformativa}</td><td className="p-2">{f.correspondencia}</td><td className="p-2">{f.origenes.map(o => `#${o.id} ${o.tipo} ${o.origenId} (${o.monto})`).join("; ") || "—"}</td><td className="p-2">{f.diferenciasArqueo.map(a => `${a.resultado} ${a.diferencia}`).join("; ") || "—"}</td></tr>)}</tbody></table></div></section>;
}
