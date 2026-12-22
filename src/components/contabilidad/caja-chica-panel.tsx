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
