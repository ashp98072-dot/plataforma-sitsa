"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Departamentos y proyectos (MIL-ACEL-CIERRE-02 B2, A07, SOLO laboratorio): código, descripción, vigencia, responsable, estado, centro de costo opcional e historial.
 * Las asociaciones a asientos / facturas son ETIQUETAS analíticas: no generan partidas. No representan la estructura organizacional real.
 */
type Dim = { id: number; tipo: string; codigo: string; descripcion: string; responsableId: number | null; vigenteDesde: string | null; vigenteHasta: string | null; estado: string; centroId: number | null; version: number; asientos: number; facturasCxc: number; facturasCxp: number; totalDebeAsociado: string };
type Datos = { aviso: string; dimensiones: Dim[]; historial: { dimensionId: number; accion: string; usuarioId: number; detalle: string | null; creadoEn: string }[] };
const msg = (x: unknown) => (x as Error).message;
const VACIO = { tipo: "DEPARTAMENTO", codigo: "", descripcion: "", vigenteDesde: "", vigenteHasta: "", responsableId: "", centroId: "" };

export function DimensionesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/dimensiones`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState(VACIO), [motivo, setMotivo] = useState(""), [filtro, setFiltro] = useState({ tipo: "", estado: "", q: "" }), [aso, setAso] = useState({ dimensionId: "", origenTipo: "ASIENTO", origenId: "" });
  const qs = `${ctx.q}${filtro.tipo ? `&tipo=${filtro.tipo}` : ""}${filtro.estado ? `&estado=${filtro.estado}` : ""}${filtro.q ? `&q=${encodeURIComponent(filtro.q)}` : ""}`;
  useEffect(() => { api(`${base}?${qs}`).then(setD).catch(e => setError(msg(e))); }, [base, qs]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); setD(await api(`${base}?${qs}`)); setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  const num = (v: string) => (v === "" ? null : Number(v));
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="dm-aviso" className="font-semibold">{d?.aviso ?? "Departamentos y proyectos de laboratorio: no representan la estructura organizacional real."}</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nueva dimensión" onSubmit={e => { e.preventDefault(); run(() => post("", { ...f, responsableId: num(f.responsableId), centroId: num(f.centroId), vigenteDesde: f.vigenteDesde || null, vigenteHasta: f.vigenteHasta || null }).then(() => setF(VACIO)), "Dimensión creada.")(); }}>
      <h2 className="text-lg font-semibold">Nuevo departamento o proyecto</h2>
      <label>Tipo <select data-testid="dm-tipo" className={CLASE_CAMPO} value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value })}><option value="DEPARTAMENTO">Departamento</option><option value="PROYECTO">Proyecto</option></select></label>
      <label>Código <input data-testid="dm-codigo" className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required /></label>
      <label>Descripción <input data-testid="dm-desc" className={CLASE_CAMPO} value={f.descripcion} onChange={e => setF({ ...f, descripcion: e.target.value })} required /></label>
      <label>Vigente desde <input data-testid="dm-desde" type="date" className={CLASE_CAMPO} value={f.vigenteDesde} onChange={e => setF({ ...f, vigenteDesde: e.target.value })} /></label>
      <label>Vigente hasta <input data-testid="dm-hasta" type="date" className={CLASE_CAMPO} value={f.vigenteHasta} onChange={e => setF({ ...f, vigenteHasta: e.target.value })} /></label>
      <label>Responsable (id de usuario) <input data-testid="dm-resp" inputMode="numeric" className={CLASE_CAMPO} value={f.responsableId} onChange={e => setF({ ...f, responsableId: e.target.value })} /></label>
      <label>Centro de costo (id, opcional) <input data-testid="dm-centro" inputMode="numeric" className={CLASE_CAMPO} value={f.centroId} onChange={e => setF({ ...f, centroId: e.target.value })} /></label>
      <button data-testid="dm-crear" className={CLASE_BOTON} type="submit">Crear dimensión</button></form>
    <div className="flex flex-wrap gap-2 print:hidden" role="search" aria-label="Filtros de dimensiones">
      <label>Tipo <select data-testid="dm-f-tipo" className={CLASE_CAMPO} value={filtro.tipo} onChange={e => setFiltro({ ...filtro, tipo: e.target.value })}><option value="">Todos</option><option value="DEPARTAMENTO">Departamento</option><option value="PROYECTO">Proyecto</option></select></label>
      <label>Estado <select data-testid="dm-f-estado" className={CLASE_CAMPO} value={filtro.estado} onChange={e => setFiltro({ ...filtro, estado: e.target.value })}><option value="">Todos</option><option value="ACTIVA">Activa</option><option value="INACTIVA">Inactiva</option></select></label>
      <label>Buscar <input data-testid="dm-f-q" className={CLASE_CAMPO} value={filtro.q} onChange={e => setFiltro({ ...filtro, q: e.target.value })} /></label></div>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (inactivar) <input data-testid="dm-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Departamentos y proyectos de la entidad</caption>
      <thead><tr>{["Id", "Tipo", "Código", "Descripción", "Vigencia", "Estado", "Asientos", "CxC", "CxP", "Debe asociado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.dimensiones.map(x => <tr key={x.id} data-testid={`dm-fila-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.tipo}</td><td className="p-2">{x.codigo}</td><td className="p-2">{x.descripcion}</td><td className="p-2">{x.vigenteDesde ?? "…"} → {x.vigenteHasta ?? "…"}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.asientos}</td><td className="p-2">{x.facturasCxc}</td><td className="p-2">{x.facturasCxp}</td><td className="p-2">{x.totalDebeAsociado}</td>
        <td className="p-2 print:hidden">{x.estado === "ACTIVA"
          ? <button data-testid={`dm-ina-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { dimensionId: x.id, accion: "INACTIVAR", motivo, version: x.version }), "Dimensión inactivada.")}>Inactivar</button>
          : <button data-testid={`dm-act-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { dimensionId: x.id, accion: "ACTIVAR", version: x.version }), "Dimensión activada.")}>Activar</button>}</td></tr>)}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Asociar origen" onSubmit={e => { e.preventDefault(); run(() => post("/asociar", { dimensionId: Number(aso.dimensionId), origenTipo: aso.origenTipo, origenId: Number(aso.origenId) }), "Origen asociado (sin generar partidas).")(); }}>
      <h2 className="text-lg font-semibold">Asociar un asiento o factura</h2>
      <label>Dimensión <select data-testid="dm-aso-dim" className={CLASE_CAMPO} value={aso.dimensionId} onChange={e => setAso({ ...aso, dimensionId: e.target.value })} required><option value="">Elige…</option>{d?.dimensiones.filter(x => x.estado === "ACTIVA").map(x => <option key={x.id} value={x.id}>{x.tipo} {x.codigo}</option>)}</select></label>
      <label>Origen <select data-testid="dm-aso-tipo" className={CLASE_CAMPO} value={aso.origenTipo} onChange={e => setAso({ ...aso, origenTipo: e.target.value })}><option value="ASIENTO">Asiento</option><option value="FACTURA_CXC">Factura CxC</option><option value="FACTURA_CXP">Factura CxP</option></select></label>
      <label>Id del origen <input data-testid="dm-aso-id" inputMode="numeric" className={CLASE_CAMPO} value={aso.origenId} onChange={e => setAso({ ...aso, origenId: e.target.value })} required /></label>
      <button data-testid="dm-asociar" className={CLASE_BOTON} type="submit">Asociar</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption>
      <thead><tr>{["Dimensión", "Acción", "Usuario", "Detalle", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.dimensionId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.detalle}</td><td className="p-2">{h.creadoEn}</td></tr>)}</tbody></table></div>
  </div>;
}
