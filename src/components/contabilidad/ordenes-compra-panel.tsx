"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Órdenes de compra (MIL-CONSOL-13 C02, SOLO laboratorio): la OC no crea gasto, obligación ni asiento. La autoriza OTRA persona (pestaña «Autorizaciones», operación C02_OC_AUTORIZAR),
 * se recibe parcial o totalmente y la factura del proveedor (obligación CxP) se vincula hasta el valor recibido.
 */
type Linea = { n: number; descripcion: string; cantidad: string; precioUnitario: string; recibido: string };
type Pendiente = { ocId: number; referencia: string; version: number; proveedor: string | null; proveedorId: number; preparador: string | null; preparadoPor: number; moneda: string; total: string; lineas: { n: number; descripcion: string; cantidad: string; precioUnitario: string }[]; huellaCorta: string; firmas: { autorizacionId: number; autorizadoPor: number; nombre: string | null; esMia: boolean }[]; puedeFirmar: boolean };
type Oc = { id: number; proveedorId: number; referencia: string; estado: string; version: number; creadoPor: number; autorizadoPor: number | null; lineas: Linea[]; total: string; valorRecibido: string; facturas: { facturaId: number; base: string }[] };
type Datos = { ordenes: Oc[]; historial: { ocId: number; accion: string; usuarioId: number; usuario?: string | null; motivo: string | null }[] };
const msg = (x: unknown) => (x as Error).message;
const clave = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function OrdenesCompraPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/ordenes-compra`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [ed, setEd] = useState<{ ocId: number; version: number; lineas: { descripcion: string; cantidad: string; precioUnitario: string }[] } | null>(null);
  const [f, setF] = useState({ proveedorId: "", referencia: "", descripcion: "", cantidad: "", precio: "" }), [aut, setAut] = useState(""), [motivo, setMotivo] = useState(""), [rec, setRec] = useState({ linea: "1", cantidad: "" }), [fact, setFact] = useState("");
  const [pend, setPend] = useState<Pendiente[]>([]), [yo, setYo] = useState<number | null>(null);
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); const b = await api(`${base}/bandeja?${ctx.q}`); setPend(b.pendientes); setYo(b.usuarioActual); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); api(`${base}/bandeja?${ctx.q}`).then(b => { setPend(b.pendientes); setYo(b.usuarioActual); }).catch(() => setPend([])); }, [base, ctx.q]);
  const firmaDe = (id: number) => pend.find(p => p.ocId === id)?.firmas[0]?.autorizacionId;
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="oc-aviso" className="font-semibold">La orden de compra no crea gasto, obligación ni asiento. La autoriza otra persona sobre su contenido; la factura del proveedor se vincula hasta el valor recibido.</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva orden de compra" onSubmit={e => { e.preventDefault(); run(() => post("", { proveedorId: Number(f.proveedorId), referencia: f.referencia, lineas: [{ descripcion: f.descripcion, cantidad: f.cantidad, precioUnitario: f.precio }] }), "Orden creada.")(); }}>
      <h2 className="text-lg font-semibold">Nueva orden de compra</h2>
      <label>Id del proveedor <input data-testid="oc-prov" inputMode="numeric" className={CLASE_CAMPO} value={f.proveedorId} onChange={e => setF({ ...f, proveedorId: e.target.value })} required /></label>
      <label>Referencia <input data-testid="oc-ref" className={CLASE_CAMPO} value={f.referencia} onChange={e => setF({ ...f, referencia: e.target.value })} required /></label>
      <label>Descripción de la línea <input data-testid="oc-desc" className={CLASE_CAMPO} value={f.descripcion} onChange={e => setF({ ...f, descripcion: e.target.value })} required /></label>
      <label>Cantidad <input data-testid="oc-cant" inputMode="decimal" className={CLASE_CAMPO} value={f.cantidad} onChange={e => setF({ ...f, cantidad: e.target.value })} required /></label>
      <label>Precio unitario <input data-testid="oc-precio" inputMode="decimal" className={CLASE_CAMPO} value={f.precio} onChange={e => setF({ ...f, precio: e.target.value })} required /></label>
      <button data-testid="oc-crear" className={CLASE_BOTON} type="submit">Crear orden</button></form>
    <section aria-label="Pendientes de autorizar" data-testid="oc-bandeja" className="space-y-2 print:hidden"><h3 className="font-semibold">Pendientes de autorizar</h3>
      <p role="note" className="text-sm">La orden no tiene moneda en su modelo: el total se muestra sin moneda. Quien preparó la orden no puede firmarla.</p>
      {!pend.length && <p data-testid="oc-bandeja-vacia">No hay órdenes pendientes de autorizar.</p>}
      {pend.map(p => <article key={p.ocId} data-testid={`oc-pend-${p.ocId}`} className="rounded border border-[var(--border)] p-2 text-sm">
        <p><strong>{p.referencia}</strong> · Proveedor: {p.proveedor ?? `#${p.proveedorId}`} · Total {p.total} ({p.moneda}) · Preparó: {p.preparador ?? "—"} <span className="opacity-70">(usuario #{p.preparadoPor})</span> · Huella {p.huellaCorta}</p>
        <ul>{p.lineas.map(l => <li key={l.n}>{l.descripcion}: {l.cantidad} × {l.precioUnitario}</li>)}</ul>
        <p>Firmas vigentes: {p.firmas.length ? p.firmas.map(f => `${f.nombre ?? "usuario"} (#${f.autorizadoPor})${f.esMia ? " — tú" : ""}`).join(", ") : "ninguna"}</p>
        {p.puedeFirmar && yo !== null && !p.firmas.some(f => f.esMia) && <button data-testid={`oc-firmar-${p.ocId}`} className={CLASE_BOTON} onClick={run(() => post("/firmar", { ocId: p.ocId }), "Autorización firmada sobre el contenido actual.")}>Firmar autorización</button>}
        {!p.puedeFirmar && <span>Preparaste esta orden: debe firmarla otra persona.</span>}</article>)}
    </section>
    <div className="grid max-w-xl gap-2 print:hidden">
      <label>Id de la autorización (opcional: si la firmó otra persona desde «Pendientes de autorizar» se usa sola) <input data-testid="oc-aut" inputMode="numeric" className={CLASE_CAMPO} value={aut} onChange={e => setAut(e.target.value)} /></label>
      <label>Motivo (cancelar) <input data-testid="oc-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
      <label>Línea a recibir <input data-testid="oc-rec-linea" inputMode="numeric" className={CLASE_CAMPO} value={rec.linea} onChange={e => setRec({ ...rec, linea: e.target.value })} /></label>
      <label>Cantidad recibida <input data-testid="oc-rec-cant" inputMode="decimal" className={CLASE_CAMPO} value={rec.cantidad} onChange={e => setRec({ ...rec, cantidad: e.target.value })} /></label>
      <label>Id de la factura CxP a vincular <input data-testid="oc-fact" inputMode="numeric" className={CLASE_CAMPO} value={fact} onChange={e => setFact(e.target.value)} /></label></div>
    {ed && <section aria-label="Editar líneas de la orden" data-testid="oc-editor" className="max-w-2xl space-y-2 rounded border border-[var(--border)] p-3 print:hidden">
      <p>Editas el contenido de la orden #{ed.ocId} (versión {ed.version}). Al guardar, cualquier autorización emitida sobre el contenido anterior deja de servir: la segunda persona debe autorizar el contenido nuevo.</p>
      {ed.lineas.map((l, i) => <div key={i} className="grid grid-cols-[2fr_1fr_1fr_auto] gap-2">
        <input aria-label={`Descripción de la línea ${i + 1}`} data-testid={`oc-ed-desc-${i}`} className={CLASE_CAMPO} value={l.descripcion} onChange={e => setEd({ ...ed, lineas: ed.lineas.map((x, j) => j === i ? { ...x, descripcion: e.target.value } : x) })} />
        <input aria-label={`Cantidad de la línea ${i + 1}`} data-testid={`oc-ed-cant-${i}`} inputMode="decimal" className={CLASE_CAMPO} value={l.cantidad} onChange={e => setEd({ ...ed, lineas: ed.lineas.map((x, j) => j === i ? { ...x, cantidad: e.target.value } : x) })} />
        <input aria-label={`Precio unitario de la línea ${i + 1}`} data-testid={`oc-ed-precio-${i}`} inputMode="decimal" className={CLASE_CAMPO} value={l.precioUnitario} onChange={e => setEd({ ...ed, lineas: ed.lineas.map((x, j) => j === i ? { ...x, precioUnitario: e.target.value } : x) })} />
        <button type="button" data-testid={`oc-ed-quitar-${i}`} className={CLASE_BOTON} disabled={ed.lineas.length <= 1} onClick={() => setEd({ ...ed, lineas: ed.lineas.filter((_, j) => j !== i) })}>Quitar</button></div>)}
      <div className="flex gap-2"><button type="button" data-testid="oc-ed-add" className={CLASE_BOTON} onClick={() => setEd({ ...ed, lineas: [...ed.lineas, { descripcion: "", cantidad: "", precioUnitario: "" }] })}>Agregar línea</button>
        <button type="button" data-testid="oc-ed-guardar" className={CLASE_BOTON} onClick={run(async () => { await post("/modificar", { ocId: ed.ocId, version: ed.version, lineas: ed.lineas }); setEd(null); }, "Contenido modificado: las autorizaciones anteriores quedaron sin efecto.")}>Guardar cambios</button>
        <button type="button" className={CLASE_BOTON} onClick={() => setEd(null)}>Cancelar edición</button></div></section>}
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Órdenes de compra</caption>
      <thead><tr>{["Id", "Referencia", "Proveedor", "Estado", "Total", "Recibido", "Facturas", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.ordenes.map(o => <tr key={o.id} data-testid={`oc-fila-${o.id}`} className="border-t border-[var(--border)]"><td className="p-2">{o.id}</td><td className="p-2">{o.referencia}</td><td className="p-2">{o.proveedorId}</td><td className="p-2">{o.estado}</td><td className="p-2">{o.total}</td><td className="p-2">{o.valorRecibido}</td><td className="p-2">{o.facturas.map(x => `#${x.facturaId} (${x.base})`).join(", ")}</td>
        <td className="space-x-1 p-2 print:hidden">{o.estado === "BORRADOR" && <button data-testid={`oc-editar-${o.id}`} className={CLASE_BOTON} onClick={() => setEd({ ocId: o.id, version: o.version, lineas: o.lineas.map(l => ({ descripcion: l.descripcion, cantidad: l.cantidad, precioUnitario: l.precioUnitario })) })}>Editar líneas</button>}
          {o.estado === "BORRADOR" && <button data-testid={`oc-autorizar-${o.id}`} className={CLASE_BOTON} onClick={run(() => post("/transicion", { ocId: o.id, accion: "autorizar", version: o.version, autorizacionId: aut.trim() ? Number(aut) : firmaDe(o.id) }), "Orden autorizada.")}>Autorizar</button>}
          {(o.estado === "BORRADOR" || o.estado === "AUTORIZADA") && <button data-testid={`oc-cancelar-${o.id}`} className={CLASE_BOTON} onClick={run(() => post("/transicion", { ocId: o.id, accion: "cancelar", version: o.version, motivo }), "Orden cancelada.")}>Cancelar</button>}
          {(o.estado === "AUTORIZADA" || o.estado === "PARCIAL") && <button data-testid={`oc-recibir-${o.id}`} className={CLASE_BOTON} onClick={run(() => post("/recibir", { ocId: o.id, lineaN: Number(rec.linea), cantidad: rec.cantidad, clave: clave() }), "Recepción registrada.")}>Recibir</button>}
          {(o.estado === "PARCIAL" || o.estado === "RECIBIDA") && <button data-testid={`oc-vincular-${o.id}`} className={CLASE_BOTON} onClick={run(() => post("/vincular-factura", { ocId: o.id, facturaId: Number(fact) }), "Factura vinculada.")}>Vincular factura</button>}</td></tr>)}
        {d && !d.ordenes.length && <tr><td className="p-2" colSpan={8}>Sin órdenes.</td></tr>}</tbody></table></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption>
      <thead><tr>{["Orden", "Acción", "Usuario", "Detalle"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody data-testid="oc-historial">{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.ocId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuario ? `${h.usuario} (#${h.usuarioId})` : `#${h.usuarioId}`}</td><td className="p-2">{h.motivo ?? ""}</td></tr>)}</tbody></table></div>
  </div>;
}
