"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Inventario inicial (MIL-ACEL-CIERRE-02 B4, L01, SOLO laboratorio, datos SINTÉTICOS): artículos, ubicaciones, entradas, salidas, traslados, existencias, kárdex y reverso.
 * Método de valoración configurable (PROMEDIO | PEPS), bloqueado con movimientos. No es una política de costeo corporativa ni genera partidas contables.
 */
type Cat = { metodo: string; configVersion: number; metodoBloqueado: boolean; items: { id: number; codigo: string; descripcion: string; unidad: string; estado: string }[]; ubicaciones: { id: number; codigo: string; descripcion: string; estado: string }[] };
type Ex = { aviso: string; metodo: string; totalValor: string; existencias: { itemId: number; itemCodigo: string; ubicacionId: number; ubicacionCodigo: string; cantidad: string; valor: string; costoPromedio: string; conciliadoConLibro: boolean }[] };
type Kx = { total: number; page: number; pageSize: number; movimientos: { id: number; tipo: string; sentido: string; ubicacionId: number; cantidad: string; costoUnitario: string; valor: string; fecha: string; referencia: string | null; reversoDe: number | null; saldoCantidad: string; saldoValor: string }[] };
const msg = (x: unknown) => (x as Error).message;
const clave = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function InventarioPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/inventario`, [cat, setCat] = useState<Cat | null>(null), [ex, setEx] = useState<Ex | null>(null), [kx, setKx] = useState<Kx | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [item, setItem] = useState({ codigo: "", descripcion: "", unidad: "UN" }), [ub, setUb] = useState({ codigo: "", descripcion: "" });
  const [m, setM] = useState({ tipo: "entrada", itemId: "", ubicacionId: "", destinoId: "", cantidad: "", costoUnitario: "", fecha: "", referencia: "" }), [rv, setRv] = useState({ movimientoId: "", motivo: "" }), [kItem, setKItem] = useState(""), [kPage, setKPage] = useState(1);
  const recargar = async () => { const [c, e] = await Promise.all([api(`${base}?${ctx.q}`), api(`${base}/existencias?${ctx.q}`)]); setCat(c as Cat); setEx(e as Ex); };
  useEffect(() => { Promise.all([api(`${base}?${ctx.q}`), api(`${base}/existencias?${ctx.q}`)]).then(([c, e]) => { setCat(c as Cat); setEx(e as Ex); }).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await recargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const verKardex = (pagina: number) => async () => { setError(""); try { setKx(await api(`${base}/kardex?${ctx.q}&itemId=${kItem}&page=${pagina}`) as Kx); setKPage(pagina); } catch (e) { setError(msg(e)); } };
  const mover = () => { const cuerpo = { itemId: Number(m.itemId), cantidad: m.cantidad, fecha: m.fecha, referencia: m.referencia, clave: clave(m.tipo) };
    return m.tipo === "entrada" ? post("/entrada", { ...cuerpo, ubicacionId: Number(m.ubicacionId), costoUnitario: m.costoUnitario }) : m.tipo === "salida" ? post("/salida", { ...cuerpo, ubicacionId: Number(m.ubicacionId) }) : post("/traslado", { ...cuerpo, origenId: Number(m.ubicacionId), destinoId: Number(m.destinoId) }); };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="iv-aviso" className="font-semibold">{ex?.aviso ?? "Inventario inicial de laboratorio con datos sintéticos: no es una política de costeo corporativa ni genera partidas contables."}</p>
    <div className="flex flex-wrap items-end gap-2 print:hidden"><label>Método de valoración <select data-testid="iv-metodo" className={CLASE_CAMPO} value={cat?.metodo ?? "PROMEDIO"} disabled={cat?.metodoBloqueado} onChange={e => run(() => post("/metodo", { metodo: e.target.value, version: cat?.configVersion || undefined }), "Método actualizado.")()}><option value="PROMEDIO">Promedio ponderado</option><option value="PEPS">PEPS (primeras entradas, primeras salidas)</option></select></label>
      {cat?.metodoBloqueado ? <span data-testid="iv-metodo-bloqueado">El método está bloqueado porque ya hay movimientos.</span> : null}</div>
    <div className="grid gap-4 md:grid-cols-2 print:hidden">
      <form className="grid gap-2" aria-label="Nuevo artículo" onSubmit={e => { e.preventDefault(); run(() => post("/item", item).then(() => setItem({ codigo: "", descripcion: "", unidad: "UN" })), "Artículo creado.")(); }}><h2 className="text-lg font-semibold">Nuevo artículo</h2>
        <label>Código <input data-testid="iv-item-codigo" className={CLASE_CAMPO} value={item.codigo} onChange={e => setItem({ ...item, codigo: e.target.value })} required /></label>
        <label>Descripción <input data-testid="iv-item-desc" className={CLASE_CAMPO} value={item.descripcion} onChange={e => setItem({ ...item, descripcion: e.target.value })} required /></label>
        <label>Unidad <input data-testid="iv-item-unidad" className={CLASE_CAMPO} value={item.unidad} onChange={e => setItem({ ...item, unidad: e.target.value })} required /></label>
        <button data-testid="iv-item-crear" className={CLASE_BOTON} type="submit">Crear artículo</button></form>
      <form className="grid gap-2" aria-label="Nueva ubicación" onSubmit={e => { e.preventDefault(); run(() => post("/ubicacion", ub).then(() => setUb({ codigo: "", descripcion: "" })), "Ubicación creada.")(); }}><h2 className="text-lg font-semibold">Nueva ubicación</h2>
        <label>Código <input data-testid="iv-ub-codigo" className={CLASE_CAMPO} value={ub.codigo} onChange={e => setUb({ ...ub, codigo: e.target.value })} required /></label>
        <label>Descripción <input data-testid="iv-ub-desc" className={CLASE_CAMPO} value={ub.descripcion} onChange={e => setUb({ ...ub, descripcion: e.target.value })} required /></label>
        <button data-testid="iv-ub-crear" className={CLASE_BOTON} type="submit">Crear ubicación</button></form></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Movimiento de inventario" onSubmit={e => { e.preventDefault(); run(mover, "Movimiento registrado.")(); }}><h2 className="text-lg font-semibold">Registrar movimiento</h2>
      <label>Tipo <select data-testid="iv-mov-tipo" className={CLASE_CAMPO} value={m.tipo} onChange={e => setM({ ...m, tipo: e.target.value })}><option value="entrada">Entrada</option><option value="salida">Salida</option><option value="traslado">Traslado</option></select></label>
      <label>Artículo <select data-testid="iv-mov-item" className={CLASE_CAMPO} value={m.itemId} onChange={e => setM({ ...m, itemId: e.target.value })} required><option value="">Elige…</option>{cat?.items.filter(i => i.estado === "ACTIVO").map(i => <option key={i.id} value={i.id}>{i.codigo} — {i.descripcion}</option>)}</select></label>
      <label>{m.tipo === "traslado" ? "Ubicación de origen" : "Ubicación"} <select data-testid="iv-mov-ub" className={CLASE_CAMPO} value={m.ubicacionId} onChange={e => setM({ ...m, ubicacionId: e.target.value })} required><option value="">Elige…</option>{cat?.ubicaciones.filter(u => u.estado === "ACTIVA").map(u => <option key={u.id} value={u.id}>{u.codigo}</option>)}</select></label>
      {m.tipo === "traslado" ? <label>Ubicación de destino <select data-testid="iv-mov-destino" className={CLASE_CAMPO} value={m.destinoId} onChange={e => setM({ ...m, destinoId: e.target.value })} required><option value="">Elige…</option>{cat?.ubicaciones.filter(u => u.estado === "ACTIVA").map(u => <option key={u.id} value={u.id}>{u.codigo}</option>)}</select></label> : null}
      <label>Cantidad <input data-testid="iv-mov-cant" inputMode="decimal" className={CLASE_CAMPO} value={m.cantidad} onChange={e => setM({ ...m, cantidad: e.target.value })} required /></label>
      {m.tipo === "entrada" ? <label>Costo unitario <input data-testid="iv-mov-costo" inputMode="decimal" className={CLASE_CAMPO} value={m.costoUnitario} onChange={e => setM({ ...m, costoUnitario: e.target.value })} required /></label> : null}
      <label>Fecha <input data-testid="iv-mov-fecha" type="date" className={CLASE_CAMPO} value={m.fecha} onChange={e => setM({ ...m, fecha: e.target.value })} required /></label>
      <label>Referencia <input data-testid="iv-mov-ref" className={CLASE_CAMPO} value={m.referencia} onChange={e => setM({ ...m, referencia: e.target.value })} /></label>
      <button data-testid="iv-mov-registrar" className={CLASE_BOTON} type="submit">Registrar</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Existencias — valor total {ex?.totalValor ?? "0.00"} ({ex?.metodo ?? ""})</caption>
      <thead><tr>{["Artículo", "Ubicación", "Cantidad", "Valor", "Costo promedio", "Concilia con el libro"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{ex?.existencias.map(x => <tr key={`${x.itemId}-${x.ubicacionId}`} className="border-t border-[var(--border)]" data-testid={`iv-ex-${x.itemId}-${x.ubicacionId}`}><td className="p-2">{x.itemCodigo}</td><td className="p-2">{x.ubicacionCodigo}</td><td className="p-2">{x.cantidad}</td><td className="p-2">{x.valor}</td><td className="p-2">{x.costoPromedio}</td><td className="p-2">{x.conciliadoConLibro ? "Sí" : "NO"}</td></tr>)}</tbody></table></div>
    <div className="flex flex-wrap items-end gap-2 print:hidden"><label>Kárdex del artículo <select data-testid="iv-kx-item" className={CLASE_CAMPO} value={kItem} onChange={e => setKItem(e.target.value)}><option value="">Elige…</option>{cat?.items.map(i => <option key={i.id} value={i.id}>{i.codigo}</option>)}</select></label>
      <button data-testid="iv-kx-ver" className={CLASE_BOTON} disabled={!kItem} onClick={verKardex(1)}>Ver kárdex</button>
      <button className={CLASE_BOTON} disabled={!kx || kPage <= 1} onClick={verKardex(kPage - 1)}>Anterior</button><button className={CLASE_BOTON} disabled={!kx || kPage * kx.pageSize >= kx.total} onClick={verKardex(kPage + 1)}>Siguiente</button></div>
    {kx ? <div className={CLASE_TABLA} data-testid="iv-kx"><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Kárdex — {kx.total} movimiento(s), página {kx.page}</caption>
      <thead><tr>{["Id", "Tipo", "E/S", "Ubicación", "Cantidad", "Valor", "Fecha", "Reversa a", "Saldo cant.", "Saldo valor"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{kx.movimientos.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.tipo}</td><td className="p-2">{x.sentido}</td><td className="p-2">{x.ubicacionId}</td><td className="p-2">{x.cantidad}</td><td className="p-2">{x.valor}</td><td className="p-2">{x.fecha}</td><td className="p-2">{x.reversoDe ?? ""}</td><td className="p-2">{x.saldoCantidad}</td><td className="p-2">{x.saldoValor}</td></tr>)}</tbody></table></div> : null}
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Reversar movimiento" onSubmit={e => { e.preventDefault(); run(() => post("/reverso", { movimientoId: Number(rv.movimientoId), motivo: rv.motivo, clave: clave("rev") }).then(() => setRv({ movimientoId: "", motivo: "" })), "Movimiento reversado.")(); }}><h2 className="text-lg font-semibold">Reversar un movimiento</h2>
      <label>Id del movimiento <input data-testid="iv-rv-id" inputMode="numeric" className={CLASE_CAMPO} value={rv.movimientoId} onChange={e => setRv({ ...rv, movimientoId: e.target.value })} required /></label>
      <label>Motivo <input data-testid="iv-rv-motivo" className={CLASE_CAMPO} value={rv.motivo} onChange={e => setRv({ ...rv, motivo: e.target.value })} required /></label>
      <button data-testid="iv-rv" className={CLASE_BOTON} type="submit">Reversar</button></form>
  </div>;
}
