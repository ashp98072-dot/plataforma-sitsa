"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Establecimientos / sucursales (MIL-ACEL-CIERRE-01 P0-C, A02, SOLO laboratorio): ligados a la entidad fiscal y a su emisor FEL.
 * Los códigos son INTERNOS; el código fiscal declarado no se valida. La factura en BORRADOR elige el establecimiento; al emitirse queda congelada.
 */
type Est = { id: number; codigo: string; nombre: string; direccion: string; municipio: string | null; departamento: string | null; telefono: string | null; codigoFiscalDeclarado: string | null; estado: string; version: number; emisorId: number | null; facturas: number };
type Datos = { entidadId: number; emisorId: number | null; aviso: string; establecimientos: Est[]; historial: { establecimientoId: number; accion: string; usuarioId: number; detalle: string | null; creadoEn: string }[] };
const msg = (x: unknown) => (x as Error).message;
const VACIO = { codigo: "", nombre: "", direccion: "", municipio: "", departamento: "", telefono: "", codigoFiscalDeclarado: "" };

export function EstablecimientosPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/establecimientos`, [d, setD] = useState<Datos | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState(VACIO), [motivo, setMotivo] = useState(""), [factura, setFactura] = useState({ facturaId: "", establecimientoId: "" });
  const cargar = useCallback(async () => { try { setD(await api(`${base}?${ctx.q}`)); setError(""); } catch (e) { setError(msg(e)); } }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then(setD).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const run = (fn: () => Promise<unknown>, texto: string) => async () => { setError(""); setOk(""); try { await fn(); await cargar(); setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="es-aviso" className="font-semibold">{d?.aviso ?? "Códigos INTERNOS: no son códigos fiscales oficiales."}</p>
    <p data-testid="es-emisor">Entidad fiscal {d?.entidadId ?? ""} · emisor FEL: {d?.emisorId ?? "sin emisor configurado"}</p>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Nuevo establecimiento" onSubmit={e => { e.preventDefault(); run(() => post("", f).then(() => setF(VACIO)), "Establecimiento creado.")(); }}>
      <h2 className="text-lg font-semibold">Nuevo establecimiento</h2>
      {(["codigo", "nombre", "direccion", "municipio", "departamento", "telefono", "codigoFiscalDeclarado"] as const).map(k => <label key={k}>{k === "codigoFiscalDeclarado" ? "Código fiscal declarado (no se valida)" : k[0].toUpperCase() + k.slice(1)} <input data-testid={`es-${k}`} className={CLASE_CAMPO} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} required={k === "codigo" || k === "nombre" || k === "direccion"} /></label>)}
      <button data-testid="es-crear" className={CLASE_BOTON} type="submit">Crear establecimiento</button></form>
    <label className="grid max-w-xl gap-1 print:hidden">Motivo (desactivar) <input data-testid="es-motivo" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Establecimientos de la entidad</caption>
      <thead><tr>{["Id", "Código", "Nombre", "Dirección", "Estado", "Facturas", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.establecimientos.map(x => <tr key={x.id} data-testid={`es-fila-${x.id}`} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.codigo}</td><td className="p-2">{x.nombre}</td><td className="p-2">{x.direccion}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.facturas}</td>
        <td className="p-2 print:hidden">{x.estado === "ACTIVO"
          ? <button data-testid={`es-des-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { establecimientoId: x.id, accion: "DESACTIVAR", motivo, version: x.version }), "Establecimiento desactivado.")}>Desactivar</button>
          : <button data-testid={`es-act-${x.id}`} className={CLASE_BOTON} onClick={run(() => post("/estado", { establecimientoId: x.id, accion: "ACTIVAR", version: x.version }), "Establecimiento activado.")}>Activar</button>}</td></tr>)}</tbody></table></div>
    <form className="grid max-w-xl gap-2 print:hidden" aria-label="Asociar a factura en borrador" onSubmit={e => { e.preventDefault(); run(() => post("/factura", { facturaId: Number(factura.facturaId), establecimientoId: Number(factura.establecimientoId) }), "Establecimiento asociado a la factura.")(); }}>
      <h2 className="text-lg font-semibold">Seleccionar para una factura en borrador</h2>
      <label>Id de la factura <input data-testid="es-factura" inputMode="numeric" className={CLASE_CAMPO} value={factura.facturaId} onChange={e => setFactura({ ...factura, facturaId: e.target.value })} required /></label>
      <label>Establecimiento <select data-testid="es-sel" className={CLASE_CAMPO} value={factura.establecimientoId} onChange={e => setFactura({ ...factura, establecimientoId: e.target.value })} required><option value="">Elige…</option>{d?.establecimientos.filter(x => x.estado === "ACTIVO").map(x => <option key={x.id} value={x.id}>{x.codigo} · {x.nombre}</option>)}</select></label>
      <button data-testid="es-asociar" className={CLASE_BOTON} type="submit">Asociar</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial</caption>
      <thead><tr>{["Establecimiento", "Acción", "Usuario", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{d?.historial.map((h, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{h.establecimientoId}</td><td className="p-2">{h.accion}</td><td className="p-2">{h.usuarioId}</td><td className="p-2">{h.creadoEn}</td></tr>)}</tbody></table></div>
  </div>;
}
