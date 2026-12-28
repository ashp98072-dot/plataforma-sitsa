"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Programación de pagos de CxP (MIL-ACEL-12, laboratorio): PREVISIÓN de desembolsos. No crea movimientos bancarios ni asientos; la ejecución es de Tesorería.
 * Calendario de vencimientos solo con fechas registradas (sin vencimiento se muestra como tal). Quien programa no autoriza (pregunta #14 pendiente).
 */
type Desemb = { id: number; voucher: string | null; estado: string; monto: string; moneda: string; instrumento: string; anulados: number };
type Linea = { desembolso?: Desemb | null; moneda: string; facturaId: number; factura: string; proveedorId: number; monto: string; pagoId: number | null; ejecucion: string };
type Prog = { id: number; referencia: string; fechaProgramada: string; estado: string; version: number; total: string | null; totalesPorMoneda: { moneda: string; total: string }[]; lineas: Linea[]; porProveedor: { proveedorId: number; moneda: string; total: string }[]; historial: { accion: string; de: string | null; a: string; usuarioId: number; motivo: string | null; momento: string }[] };
type Cal = { documentos: { facturaId: number; moneda: string; factura: string; proveedorId: number; vence: string | null; saldo: string; programado: string; sinProgramar: string }[]; vencimientos: { fecha: string; moneda: string; saldo: string }[]; previsionDesembolsos: { fecha: string; estado: string; moneda: string; total: string }[] };
type Pendiente = { programacionId: number; referencia: string; fechaProgramada: string; version: number; preparadoPor: number; revisadoPor: number | null; lineas: { facturaId: number; documento: string; proveedorId: number; proveedor: string | null; moneda: string; monto: string }[]; totalesPorMoneda: { moneda: string; total: string }[]; huellaCorta: string; firmas: { autorizacionId: number; autorizadoPor: number; esMia: boolean }[]; puedeFirmar: boolean; puedeAutorizar: boolean };
type CuentaB = { id: number; banco: string; alias: string; moneda: string; activa: boolean };
const msg = (x: unknown) => (x as Error).message;
const mon = (m: string) => (m === "SIN_MONEDA" ? "SIN MONEDA" : m);
const hoy = () => new Date().toISOString().slice(0, 10);
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function CxpProgramacionPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/cxp`, [progs, setProgs] = useState<Prog[]>([]), [cal, setCal] = useState<Cal | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ referencia: "", fecha: hoy(), lineas: [{ facturaId: "", monto: "" }] }), [motivo, setMotivo] = useState(""), [autId, setAutId] = useState(""), [ejec, setEjec] = useState({ programacionId: "", facturaId: "", desembolsoId: "" }), [vinc, setVinc] = useState({ programacionId: "", facturaId: "", pagoId: "" });
  const cargar = useCallback(async () => { try { const [a, b] = await Promise.all([api(`${base}/programaciones?${ctx.q}`), api(`${base}/calendario?${ctx.q}`)]); setProgs(a.programaciones); setCal(b); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { Promise.all([api(`${base}/programaciones?${ctx.q}`), api(`${base}/calendario?${ctx.q}`)]).then(([a, b]) => { setProgs(a.programaciones); setCal(b); setError(""); }).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const [pend, setPend] = useState<Pendiente[]>([]), [yo, setYo] = useState<number | null>(null), [confirmar, setConfirmar] = useState<{ texto: string; ejecutar: () => Promise<void> } | null>(null);
  const cargarBandeja = useCallback(async () => { try { const d = await api(`${base}/programacion/bandeja?${ctx.q}`); setPend(d.pendientes); setYo(d.usuarioActual); } catch { setPend([]); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}/programacion/bandeja?${ctx.q}`).then(d => { setPend(d.pendientes); setYo(d.usuarioActual); }).catch(() => setPend([])); }, [base, ctx.q]);
  const [cuentas, setCuentas] = useState<CuentaB[]>([]), [selLinea, setSelLinea] = useState<Record<string, { cuenta: string; instrumento: string }>>({});
  useEffect(() => { api(`${ctx.raiz}/tesoreria/cuentas?${ctx.q}`).then(d => setCuentas((d.cuentas as CuentaB[]).filter(c => c.activa))).catch(() => setCuentas([])); }, [ctx.raiz, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); await cargarBandeja(); setOk(texto); } catch (e) { setError(msg(e)); } };
  // Confirmación en la propia pantalla (sin cuadros emergentes del navegador): las acciones que cambian el estado de una programación piden confirmar.
  const mover = (p: Prog, accion: string) => run(() => api(`${base}/programacion/transicion?${ctx.q}`, { method: "POST", body: { programacionId: p.id, accion, version: p.version, motivo: motivo || undefined, autorizacionId: accion === "autorizar" && autId ? Number(autId) : undefined, vincularAutorizacion: accion === "autorizar" && !autId ? true : undefined } }), `Programación ${p.referencia}: ${accion}.`);
  const CON_CONFIRMACION = ["autorizar", "rechazar", "revocar", "cancelar"];
  const accionar = (p: Prog, a: string) => CON_CONFIRMACION.includes(a) ? () => { setError(""); setOk(""); setConfirmar({ texto: `¿Confirmas «${a}» en la programación ${p.referencia}?${a === "autorizar" ? " Se consumirá la firma independiente vigente sobre este contenido (una sola vez)." : ""}`, ejecutar: mover(p, a) }); } : mover(p, a);
  const acciones = (p: Prog) => p.estado === "BORRADOR" ? ["solicitar", "cancelar"] : p.estado === "SOLICITADA" ? ["revisar", "rechazar", "devolver", "cancelar"] : p.estado === "REVISADA" ? ["autorizar", "rechazar", "devolver", "cancelar"] : p.estado === "AUTORIZADA" ? ["revocar", "cancelar"] : [];
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note">Laboratorio. La programación es una PREVISIÓN: no genera movimientos bancarios ni asientos; Tesorería ejecuta el pago y aquí solo se vincula. No se inventan vencimientos ni condiciones comerciales.</p>
    {confirmar && <div role="alertdialog" aria-label="Confirmar acción" data-testid="pg-confirmar-caja" className="flex flex-wrap items-center gap-2 rounded border border-amber-500 p-3 print:hidden"><span>{confirmar.texto}</span>
      <button type="button" className={CLASE_BOTON} data-testid="pg-confirmar" onClick={() => { const f = confirmar.ejecutar; setConfirmar(null); void f(); }}>Confirmar</button>
      <button type="button" className={CLASE_BOTON} data-testid="pg-confirmar-cancelar" onClick={() => setConfirmar(null)}>Cancelar</button></div>}
    <section aria-label="Pendientes de autorizar" data-testid="pg-bandeja" className="space-y-2 print:hidden">
      <h2 className="text-lg font-semibold">Pendientes de autorizar</h2>
      <p role="note" className="text-sm">Programaciones REVISADAS. Revisa el contenido y firma tu autorización (otra persona distinta de quien prepara y revisa); después, quien ejecuta la transición pulsa «Autorizar» en la lista. La firma queda ligada a este contenido exacto y se consume una sola vez; no hay que copiar identificadores.</p>
      {!pend.length && <p data-testid="pg-bandeja-vacia">No hay programaciones pendientes de autorizar.</p>}
      {pend.map(x => <article key={x.programacionId} data-testid={`bj-fila-${x.programacionId}`} className="space-y-1 rounded border border-[var(--border)] p-3 text-sm">
        <h3 className="font-semibold">{x.referencia} · {x.fechaProgramada} · versión {x.version} <span className="font-normal text-[var(--muted)]">(contenido {x.huellaCorta}…)</span></h3>
        <ul className="list-disc pl-5">{x.lineas.map(l => <li key={l.facturaId}>{l.documento} · {l.proveedor ?? `proveedor ${l.proveedorId}`} · {mon(l.moneda)} {l.monto}</li>)}</ul>
        <p>Total: {x.totalesPorMoneda.map(t => `${mon(t.moneda)} ${t.total}`).join(" · ")}</p>
        <p data-testid={`bj-roles-${x.programacionId}`}>Preparó: usuario {x.preparadoPor}{x.preparadoPor === yo ? " (tú)" : ""} · Revisó: {x.revisadoPor == null ? "—" : `usuario ${x.revisadoPor}${x.revisadoPor === yo ? " (tú)" : ""}`} · Firmas vigentes: {x.firmas.length ? x.firmas.map(f => `usuario ${f.autorizadoPor}${f.esMia ? " (tú)" : ""}`).join(", ") : "ninguna"}</p>
        {x.puedeFirmar
          ? (x.firmas.some(f => f.esMia) ? <p data-testid={`bj-firmada-${x.programacionId}`}>Ya firmaste este contenido.</p> : <button type="button" className={CLASE_BOTON} data-testid={`bj-firmar-${x.programacionId}`} onClick={run(() => api(`${base}/programacion/firmar?${ctx.q}`, { method: "POST", body: { programacionId: x.programacionId } }), `Firma registrada para ${x.referencia}. Quien ejecuta la transición ya puede autorizarla.`)}>Firmar autorización de {x.referencia}</button>)
          : <p data-testid={`bj-sin-permiso-${x.programacionId}`} role="note">No puedes firmar: quien prepara o revisa la programación no la autoriza.</p>}
      </article>)}
    </section>
    <section aria-label="Programaciones y acciones" className="space-y-2">
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (rechazar, revocar, cancelar o devolver) <input data-testid="pg-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Programaciones de pago</caption>
      <thead><tr>{["Id", "Referencia", "Fecha", "Estado", "Total", "Documentos", "Historial", "Acción"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{progs.map(p => <tr key={p.id} data-testid={`pg-fila-${p.id}`} className="border-t border-[var(--border)] align-top"><td className="p-2">{p.id}</td><td className="p-2">{p.referencia}</td><td className="p-2">{p.fechaProgramada}</td><td className="p-2">{p.estado}</td><td className="p-2" data-testid={`pg-total-${p.id}`}>{p.totalesPorMoneda.map(t => <div key={t.moneda}>{mon(t.moneda)} {t.total}</div>)}</td>
        <td className="p-2">{p.lineas.map(l => { const k = `${p.id}-${l.facturaId}`, sel = selLinea[k] ?? { cuenta: "", instrumento: "TRANSFERENCIA" };
          return <div key={l.facturaId} data-testid={`pg-linea-${p.id}-${l.facturaId}`} className="mb-2 space-y-1 border-b border-[var(--border)] pb-2">
            <div>{l.factura}: {mon(l.moneda)} {l.monto} · {l.ejecucion}</div>
            {l.desembolso && <div data-testid={`pg-des-${p.id}-${l.facturaId}`} className="text-xs">Desembolso #{l.desembolso.id}{l.desembolso.voucher ? ` · voucher ${l.desembolso.voucher}` : ""} · {l.desembolso.estado} · {l.desembolso.moneda} {l.desembolso.monto}
              {!["EMITIDO", "LIQUIDADO"].includes(l.desembolso.estado) && l.ejecucion === "PENDIENTE" && <span className="block">Continúa en Tesorería → Desembolsos: solicitar, autorizar (otra persona) y emitir.</span>}</div>}
            {p.estado === "AUTORIZADA" && l.ejecucion === "PENDIENTE" && !l.desembolso && <div className="flex flex-wrap items-center gap-1 print:hidden">
              <select aria-label={`Cuenta bancaria para ${l.factura}`} className={CLASE_CAMPO} value={sel.cuenta} onChange={e => setSelLinea({ ...selLinea, [k]: { ...sel, cuenta: e.target.value } })}><option value="">Cuenta bancaria…</option>{cuentas.map(c => <option key={c.id} value={c.id}>{c.banco} — {c.alias} ({c.moneda})</option>)}</select>
              <select aria-label={`Instrumento para ${l.factura}`} className={CLASE_CAMPO} value={sel.instrumento} onChange={e => setSelLinea({ ...selLinea, [k]: { ...sel, instrumento: e.target.value } })}><option value="TRANSFERENCIA">Transferencia</option><option value="CHEQUE">Cheque</option></select>
              <button type="button" disabled={!sel.cuenta} className={CLASE_BOTON} data-testid={`pg-preparar-${p.id}-${l.facturaId}`} onClick={run(() => api(`${ctx.raiz}/tesoreria/desembolsos/desde-programacion?${ctx.q}`, { method: "POST", body: { programacionId: p.id, facturaId: l.facturaId, cuentaBancariaId: Number(sel.cuenta), instrumento: sel.instrumento } }), `Desembolso preparado para ${l.factura}: proveedor, moneda e importe recuperados de la programación.`)}>Preparar desembolso</button></div>}
            {p.estado === "AUTORIZADA" && l.ejecucion === "PENDIENTE" && l.desembolso && ["EMITIDO", "LIQUIDADO"].includes(l.desembolso.estado) && <button type="button" className={CLASE_BOTON} data-testid={`pg-aplicar-${p.id}-${l.facturaId}`} onClick={run(() => api(`${base}/programacion/ejecutar-linea?${ctx.q}`, { method: "POST", body: { programacionId: p.id, facturaId: l.facturaId, desembolsoId: l.desembolso!.id } }), `Pago de CxP aplicado a ${l.factura}.`)}>Aplicar pago a CxP</button>}
          </div>; })}</td>
        <td className="p-2">{p.historial.map((h, i) => <div key={i}>{h.accion} (usuario {h.usuarioId}){h.motivo ? ` — ${h.motivo}` : ""}</div>)}</td>
        <td className="p-2 print:hidden">{acciones(p).map(a => <button key={a} type="button" className={CLASE_BOTON} aria-label={`${a} programación ${p.referencia}`} data-testid={`pg-${a}-${p.id}`} onClick={accionar(p, a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}</td></tr>)}
        {!progs.length && <tr><td className="p-2" colSpan={8}>Sin programaciones.</td></tr>}</tbody></table></div>
    </section>
    <details open className="print:hidden"><summary className="cursor-pointer text-lg font-semibold">Crear una programación</summary>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva programación de pagos" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion?${ctx.q}`, { method: "POST", body: { referencia: f.referencia, fechaProgramada: f.fecha, claveIdempotencia: clave(), lineas: f.lineas.map(l => ({ facturaId: Number(l.facturaId), monto: l.monto })) } }), "Programación creada.")(); }}>
      <h2 className="text-lg font-semibold">Nueva programación (borrador)</h2>
      <label>Referencia de la programación <input className={CLASE_CAMPO} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} required /></label>
      <label>Fecha programada <input type="date" className={CLASE_CAMPO} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} required /></label>
      {f.lineas.map((l, i) => <div key={i} className="flex gap-2"><label>Documento {i + 1} (factura) <select className={CLASE_CAMPO} value={l.facturaId} onChange={e => setF({ ...f, lineas: f.lineas.map((x, j) => j === i ? { ...x, facturaId: e.target.value } : x) })} required><option value="">Seleccionar factura…</option>{cal?.documentos.map(d => <option key={d.facturaId} value={d.facturaId}>{d.factura} · proveedor {d.proveedorId} · {mon(d.moneda)} {d.sinProgramar} sin programar</option>)}</select></label>
        <label>Monto a programar {i + 1} <input className={CLASE_CAMPO} value={l.monto} onChange={e => setF({ ...f, lineas: f.lineas.map((x, j) => j === i ? { ...x, monto: e.target.value } : x) })} required /></label></div>)}
      <div className="flex gap-2"><button type="button" className={CLASE_BOTON} onClick={() => setF({ ...f, lineas: [...f.lineas, { facturaId: "", monto: "" }] })}>Agregar documento</button><button className={CLASE_BOTON} type="submit">Crear programación</button></div></form>
    </details>
    <details className="print:hidden"><summary className="cursor-pointer text-lg font-semibold">Consultas: vencimientos, documentos y previsión</summary>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Vencimientos de obligaciones pendientes</caption>
      <thead><tr>{["Fecha de vencimiento", "Moneda", "Saldo pendiente"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.vencimientos.map(v => <tr key={`${v.fecha}|${v.moneda}`} className="border-t border-[var(--border)]"><td className="p-2">{v.fecha === "SIN_VENCIMIENTO" ? "Sin vencimiento registrado" : v.fecha}</td><td className="p-2">{mon(v.moneda)}</td><td className="p-2">{v.saldo}</td></tr>)}
        {cal && !cal.vencimientos.length && <tr><td className="p-2" colSpan={3}>Sin obligaciones pendientes.</td></tr>}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Obligaciones pendientes (saldo, programado y sin programar)</caption>
      <thead><tr>{["Factura (id)", "Documento", "Proveedor", "Moneda", "Vence", "Saldo", "Programado", "Sin programar"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.documentos.map(d => <tr key={d.facturaId} className="border-t border-[var(--border)]"><td className="p-2">{d.facturaId}</td><td className="p-2">{d.factura}</td><td className="p-2">{d.proveedorId}</td><td className="p-2">{mon(d.moneda)}</td><td className="p-2">{d.vence ?? "Sin vencimiento"}</td><td className="p-2">{d.saldo}</td><td className="p-2">{d.programado}</td><td className="p-2">{d.sinProgramar}</td></tr>)}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Previsión de desembolsos (programaciones solicitadas y autorizadas)</caption>
      <thead><tr>{["Fecha", "Estado", "Moneda", "Total previsto"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{cal?.previsionDesembolsos.map((x, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{x.fecha}</td><td className="p-2">{x.estado}</td><td className="p-2">{mon(x.moneda)}</td><td className="p-2">{x.total}</td></tr>)}
        {cal && !cal.previsionDesembolsos.length && <tr><td className="p-2" colSpan={4}>Sin desembolsos previstos.</td></tr>}</tbody></table></div>
    </details>
    <details className="print:hidden" data-testid="pg-avanzado"><summary className="cursor-pointer text-lg font-semibold">Herramientas avanzadas (por identificador)</summary>
      <p role="note" className="text-sm">Solo para casos excepcionales. El flujo normal usa la bandeja, «Preparar desembolso» y «Aplicar pago a CxP» en cada línea.</p>
    <label className="grid max-w-xl gap-1 print:hidden">N.º de autorización de la segunda persona (para autorizar; ligada al contenido, de un solo uso) <input data-testid="pg-autorizacion" inputMode="numeric" className={CLASE_CAMPO} value={autId} onChange={e => setAutId(e.target.value)} /></label>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Ejecutar una línea autorizada con un desembolso de Tesorería" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion/ejecutar-linea?${ctx.q}`, { method: "POST", body: { programacionId: Number(ejec.programacionId), facturaId: Number(ejec.facturaId), desembolsoId: Number(ejec.desembolsoId) } }), "Línea ejecutada con el desembolso de Tesorería.")(); }}>
      <h2 className="text-lg font-semibold">Ejecutar una línea autorizada (desembolso ya emitido por Tesorería)</h2>
      <p role="note">Solo una programación AUTORIZADA. El monto del desembolso debe coincidir con el programado; repetir o concurrir no duplica el pago.</p>
      <label>Id de la programación <input data-testid="pg-ej-prog" className={CLASE_CAMPO} value={ejec.programacionId} onChange={e => setEjec({ ...ejec, programacionId: e.target.value })} required /></label>
      <label>Id de la factura <input data-testid="pg-ej-fact" className={CLASE_CAMPO} value={ejec.facturaId} onChange={e => setEjec({ ...ejec, facturaId: e.target.value })} required /></label>
      <label>Id del desembolso emitido <input data-testid="pg-ej-des" className={CLASE_CAMPO} value={ejec.desembolsoId} onChange={e => setEjec({ ...ejec, desembolsoId: e.target.value })} required /></label>
      <button data-testid="pg-ejecutar" className={CLASE_BOTON} type="submit">Ejecutar línea</button></form>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Vincular pago de Tesorería a la programación" onSubmit={e => { e.preventDefault(); run(() => api(`${base}/programacion/vincular-pago?${ctx.q}`, { method: "POST", body: { programacionId: Number(vinc.programacionId), facturaId: Number(vinc.facturaId), pagoId: Number(vinc.pagoId) } }), "Pago vinculado a la programación.")(); }}>
      <h2 className="text-lg font-semibold">Vincular un pago ya ejecutado por Tesorería</h2>
      <label>Id de la programación <input className={CLASE_CAMPO} value={vinc.programacionId} onChange={e => setVinc({ ...vinc, programacionId: e.target.value })} required /></label>
      <label>Id de la factura programada <input className={CLASE_CAMPO} value={vinc.facturaId} onChange={e => setVinc({ ...vinc, facturaId: e.target.value })} required /></label>
      <label>Id del pago de CxP <input className={CLASE_CAMPO} value={vinc.pagoId} onChange={e => setVinc({ ...vinc, pagoId: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Vincular pago</button></form>
    </details></div>;
}
