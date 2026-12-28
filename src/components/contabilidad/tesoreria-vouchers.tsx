"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH, leer } from "./tesoreria-comun";

type Serie = { id: number; tipo: string; codigo: string; prefijo: string; ancho: number; siguiente: number; estado: string };
type Vo = { id: number; serieId: number; codigo: string; tipo: string; origenTipo: string; origenId: number; concepto: string; monto: string | null; estado: string; reimpresiones: number; version: number };
type Ev = { id: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; usuario?: string | null; motivo: string | null; en: string };
const nuevaClave = () => `vch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** MIL-CONSOL-07 C — I04: series y vouchers con numeración SINTÉTICA de laboratorio. No usa numeración oficial ni contabiliza. */
export function PanelVouchers({ base, q }: { base: string; q: string }) {
  const [series, setSeries] = useState<Serie[]>([]), [filas, setFilas] = useState<Vo[]>([]), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false), [motivo, setMotivo] = useState("");
  const [hist, setHist] = useState<{ id: number; ev: Ev[] } | null>(null), [num, setNum] = useState<string>("");
  const [s, setS] = useState({ tipo: "EGRESO", codigo: "", prefijo: "", ancho: "6", inicio: "1" });
  const [g, setG] = useState({ serieId: "", origenTipo: "MANUAL", origenId: "", concepto: "", monto: "", clave: nuevaClave() });
  const url = `${base}/vouchers${q}`;
  const cargar = useCallback(() => Promise.all([fetch(url, { cache: "no-store" }).then(leer), fetch(`${base}/vouchers/series${q}`, { cache: "no-store" }).then(leer)]).then(([v, ss]) => { setFilas(v.vouchers); setSeries(ss.series); }).catch(e => setError(e.message)), [url, base, q]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const verHistorial = (id: number) => fetch(`${base}/vouchers/historial/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setHist({ id, ev: d.historial })).catch(e => setError(e.message));
  const enviar = async (ruta: string, cuerpo: unknown, msg: string, id?: number) => {
    setOcupado(true); setError(""); setOk("");
    try { await fetch(`${base}/vouchers${ruta}${q}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo ?? {}) }).then(leer); setOk(msg); setMotivo(""); await cargar(); if (id) verHistorial(id); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const auditar = (id: number) => fetch(`${base}/vouchers/numeracion/${id}${q}`, { cache: "no-store" }).then(leer).then(d => setNum(`Serie ${id}: ${d.total} vouchers, ${d.anulados} anulados, huecos: ${d.huecos.length ? d.huecos.join(", ") : "ninguno"}`)).catch(e => setError(e.message));
  const corto = motivo.trim().length < 5;
  return <div className="space-y-4">
    <p>Series y vouchers con numeración <strong>sintética de laboratorio</strong>: consecutiva sin huecos por serie; la serie la activa otra persona; el voucher lo autoriza otra persona; la anulación <strong>conserva el número</strong>. No usa numeración oficial ni contabiliza.</p>
    <Aviso error={error} ok={ok} />
    {num && <p role="note">{num}</p>}
    <div className="flex flex-wrap items-end gap-3 print:hidden"><a className={CLASE_BOTON} href={`${url}${q.includes("?") ? "&" : "?"}formato=csv`}>Exportar vouchers (CSV)</a>
      <label>Motivo de la acción <input aria-label="Motivo de la acción del voucher" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label></div>
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => { e.preventDefault(); enviar("/series", { ...s, ancho: Number(s.ancho), inicio: Number(s.inicio) }, "Serie creada."); }}>
      <label>Tipo de serie <select aria-label="Tipo de serie" className={CLASE_CAMPO} value={s.tipo} onChange={e => setS({ ...s, tipo: e.target.value })}>{["EGRESO", "INGRESO", "TRASLADO", "AJUSTE"].map(t => <option key={t}>{t}</option>)}</select></label>
      {([["codigo", "Código de serie"], ["prefijo", "Prefijo de la serie"], ["ancho", "Ancho del número"], ["inicio", "Número inicial"]] as const).map(([k, et]) => <label key={k}>{et} <input aria-label={et} className={CLASE_CAMPO} value={s[k]} onChange={e => setS({ ...s, [k]: e.target.value })} /></label>)}
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Crear serie</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Series de vouchers</caption><thead><tr>{["Id", "Tipo", "Código", "Prefijo", "Siguiente", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{series.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.id}</td><td className="p-2">{x.tipo}</td><td className="p-2">{x.codigo}</td><td className="p-2">{x.prefijo}</td><td className="p-2">{x.siguiente}</td><td className="p-2">{x.estado}</td>
        <td className="p-2"><div className="flex flex-wrap gap-1">{x.estado === "BORRADOR" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/series/activar/${x.id}`, {}, "Serie activada.")}>Activar serie {x.id}</button>}
          {x.estado === "ACTIVA" && <button disabled={ocupado || corto} className={CLASE_BOTON} onClick={() => enviar(`/series/desactivar/${x.id}`, { motivo }, "Serie desactivada.")}>Desactivar serie {x.id}</button>}
          <button className={CLASE_BOTON} onClick={() => auditar(x.id)}>Auditar numeración {x.id}</button></div></td></tr>)}
        {!series.length && <tr><td className="p-2" colSpan={7}>No hay series.</td></tr>}</tbody></table></div>
    <form className="flex flex-wrap items-end gap-3 print:hidden" onSubmit={e => { e.preventDefault(); enviar("", { ...g, serieId: Number(g.serieId), origenId: Number(g.origenId) }, "Voucher generado.").then(() => setG({ ...g, origenId: "", concepto: "", monto: "", clave: nuevaClave() })); }}>
      <label>Serie del voucher <select aria-label="Serie del voucher" className={CLASE_CAMPO} value={g.serieId} onChange={e => setG({ ...g, serieId: e.target.value })}><option value="">Selecciona</option>{series.filter(x => x.estado === "ACTIVA").map(x => <option key={x.id} value={x.id}>{x.prefijo}</option>)}</select></label>
      <label>Origen <select aria-label="Tipo de origen del voucher" className={CLASE_CAMPO} value={g.origenTipo} onChange={e => setG({ ...g, origenTipo: e.target.value })}>{["MANUAL", "DESEMBOLSO", "INGRESO", "MOVIMIENTO"].map(t => <option key={t}>{t}</option>)}</select></label>
      {([["origenId", "Documento de origen"], ["concepto", "Concepto del voucher"], ["monto", "Monto del voucher"]] as const).map(([k, et]) => <label key={k}>{et} <input aria-label={et} className={CLASE_CAMPO} value={g[k]} onChange={e => setG({ ...g, [k]: e.target.value })} /></label>)}
      <button disabled={ocupado} className={CLASE_BOTON} type="submit">Generar voucher</button></form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Vouchers</caption><thead><tr>{["Código", "Tipo", "Origen", "Concepto", "Monto", "Estado", "Copias", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{filas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.codigo}</td><td className="p-2">{x.tipo}</td><td className="p-2">{x.origenTipo} {x.origenId}</td><td className="p-2">{x.concepto}</td><td className="p-2">{x.monto ?? ""}</td><td className="p-2">{x.estado}</td><td className="p-2">{x.reimpresiones}</td>
        <td className="p-2"><div className="flex flex-wrap gap-1">{x.estado === "GENERADO" && <button disabled={ocupado} className={CLASE_BOTON} onClick={() => enviar(`/autorizar/${x.id}`, { version: x.version }, "Voucher autorizado.", x.id)}>Autorizar voucher {x.id}</button>}
          {x.estado !== "ANULADO" && <button disabled={ocupado || corto} className={CLASE_BOTON} onClick={() => enviar(`/reimprimir/${x.id}`, { motivo }, "Voucher reimpreso.", x.id)}>Reimprimir voucher {x.id}</button>}
          {x.estado !== "ANULADO" && <button disabled={ocupado || corto} className={CLASE_BOTON} onClick={() => enviar(`/anular/${x.id}`, { motivo, version: x.version }, "Voucher anulado.", x.id)}>Anular voucher {x.id}</button>}
          <button className={CLASE_BOTON} onClick={() => verHistorial(x.id)}>Historial voucher {x.id}</button></div></td></tr>)}
        {!filas.length && <tr><td className="p-2" colSpan={8}>No hay vouchers.</td></tr>}</tbody></table></div>
    {hist && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial del voucher {hist.id}</caption><thead><tr>{["Acción", "De", "A", "Usuario", "Motivo", "Fecha"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{hist.ev.map(e => <tr key={e.id} className="border-t border-[var(--border)]"><td className="p-2">{e.accion}</td><td className="p-2">{e.anterior ?? "—"}</td><td className="p-2">{e.nuevo ?? "—"}</td><td className="p-2">{e.usuario ? `${e.usuario} (u${e.usuarioId})` : `u${e.usuarioId}`}</td><td className="p-2">{e.motivo ?? ""}</td><td className="p-2">{e.en}</td></tr>)}</tbody></table></div>}
  </div>;
}
