"use client";
import { useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Series", "Nueva serie", "Usos"] as const;
type Serie = { id: number; codigo: string; nombre: string; prefijo: string; relleno: number; siguiente: string; activa: boolean; version: number; ejemplo: string };
type Uso = { numero: string; texto: string; referencia: string; usuarioId: number; creado: string };

/**
 * Numeraciones configurables (MIL-ACEL-20 P3). Conecta con el servicio existente `numeraciones` (sin duplicar lógica).
 * Contabilidad confirmó que las pólizas de diario siguen un correlativo (D-06); el reinicio, el alcance y la reutilización de números anulados están PENDIENTES
 * y no se asumen. La referencia bancaria del estado de cuenta (D-07) es un dato aparte y NO es el correlativo de la póliza.
 */
export function NumeracionesPantalla({ slug }: { slug: string }) {
  const [uso, setUso] = useState<Serie | null>(null);
  return <LabShell slug={slug} titulo="Numeraciones configurables" tabs={TABS} descripcion="Series con prefijo, relleno y siguiente número por entidad. Laboratorio: las reglas legales de numeración (reinicio, alcance, reutilización de anulados) siguen pendientes de Contabilidad.">
    {(ctx, tab, irA) => tab === TABS[0] ? <Lista ctx={ctx} ver={s => { setUso(s); irA(TABS[2]); }} /> : tab === TABS[1] ? <Nueva ctx={ctx} listo={() => irA(TABS[0])} /> : <Usos ctx={ctx} serie={uso} />}
  </LabShell>;
}

function Lista({ ctx, ver }: { ctx: ContextoLab; ver: (s: Serie) => void }) {
  const base = `${ctx.raiz}/numeraciones/series`, [series, setSeries] = useState<Serie[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [edit, setEdit] = useState<number | null>(null);
  const [f, setF] = useState({ nombre: "", prefijo: "", relleno: "", siguiente: "" });
  const [n, setN] = useState(0), cargar = async () => { setN(x => x + 1); };
  useEffect(() => { let vivo = true; api(`${base}?${ctx.q}`).then(d => { if (vivo) setSeries(d.series); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [base, ctx.q, n]);
  const guardar = async (s: Serie, extra: Record<string, unknown> = {}) => {
    setError(""); setOk("");
    try { await api(`${base}/${s.id}?${ctx.q}`, { method: "PUT", body: { ...extra, version: s.version } }); setOk(`Serie ${s.codigo} actualizada.`); setEdit(null); await cargar(); } catch (e) { setError((e as Error).message); }
  };
  return <div className="space-y-3"><Aviso error={error} ok={ok} />
    {series === null ? <p role="status">Cargando…</p> : !series.length ? <p>No hay series configuradas en esta entidad.</p> :
      <div className={CLASE_TABLA}><table aria-label="Series de numeración" className="w-full text-left text-sm"><thead><tr><th className={CLASE_TH}>Código</th><th className={CLASE_TH}>Nombre</th><th className={CLASE_TH}>Prefijo</th><th className={CLASE_TH}>Relleno</th><th className={CLASE_TH}>Siguiente</th><th className={CLASE_TH}>Ejemplo</th><th className={CLASE_TH}>Estado</th><th className={`${CLASE_TH} print:hidden`}>Acciones</th></tr></thead>
        <tbody>{series.map(s => <tr key={s.id} className="border-t border-[var(--border)]">
          <td className="p-2">{s.codigo}</td><td className="p-2">{s.nombre}</td><td className="p-2">{s.prefijo}</td><td className={CLASE_NUM}>{s.relleno}</td><td className={CLASE_NUM}>{s.siguiente}</td><td className="p-2">{s.ejemplo}</td><td className="p-2">{s.activa ? "Activa" : "Inactiva"}</td>
          <td className="space-x-2 p-2 print:hidden"><button className={CLASE_BOTON} onClick={() => ver(s)}>Ver usos</button>
            <button className={CLASE_BOTON} onClick={() => { setEdit(edit === s.id ? null : s.id); setF({ nombre: s.nombre, prefijo: s.prefijo, relleno: String(s.relleno), siguiente: s.siguiente }); }}>Editar</button>
            <button className={CLASE_BOTON} onClick={() => guardar(s, { activa: !s.activa })}>{s.activa ? "Desactivar" : "Activar"}</button></td></tr>)}</tbody></table></div>}
    {edit !== null && series?.find(s => s.id === edit) && <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={ev => { ev.preventDefault(); const s = series.find(x => x.id === edit)!; void guardar(s, { nombre: f.nombre, prefijo: f.prefijo, relleno: Number(f.relleno), siguiente: f.siguiente }); }}>
      <label>Nombre <input aria-label="Nombre de la serie" className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} /></label>
      <label>Prefijo <input aria-label="Prefijo" className={CLASE_CAMPO} value={f.prefijo} onChange={e => setF({ ...f, prefijo: e.target.value })} /></label>
      <label>Relleno <input aria-label="Relleno" className={CLASE_CAMPO} inputMode="numeric" value={f.relleno} onChange={e => setF({ ...f, relleno: e.target.value })} /></label>
      <label>Siguiente <input aria-label="Siguiente número" className={CLASE_CAMPO} inputMode="numeric" value={f.siguiente} onChange={e => setF({ ...f, siguiente: e.target.value })} /></label>
      <button className={CLASE_BOTON} type="submit">Guardar cambios</button></form>}
    <p className="text-sm" role="note">El servidor rechaza bajar el siguiente número por debajo de lo ya usado. La referencia bancaria original de cada movimiento se conserva aparte y no sustituye al correlativo de la póliza.</p>
  </div>;
}

function Nueva({ ctx, listo }: { ctx: ContextoLab; listo: () => void }) {
  const [f, setF] = useState({ codigo: "", nombre: "", prefijo: "", relleno: "6", siguiente: "1" }), [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  const crear = async () => {
    setError(""); setOk(""); setOcupado(true);
    try { await api(`${ctx.raiz}/numeraciones/series?${ctx.q}`, { method: "POST", body: { codigo: f.codigo, nombre: f.nombre, prefijo: f.prefijo, relleno: Number(f.relleno), siguiente: f.siguiente } }); setOk("Serie creada."); listo(); } catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  return <form className="space-y-3" onSubmit={e => { e.preventDefault(); void crear(); }}><Aviso error={error} ok={ok} />
    <div className="flex flex-wrap items-end gap-2">
      <label>Código <input aria-label="Código de la serie" className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} /></label>
      <label>Nombre <input aria-label="Nombre de la nueva serie" className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} /></label>
      <label>Prefijo <input aria-label="Prefijo de la nueva serie" className={CLASE_CAMPO} value={f.prefijo} onChange={e => setF({ ...f, prefijo: e.target.value })} /></label>
      <label>Relleno <input aria-label="Relleno de la nueva serie" className={CLASE_CAMPO} inputMode="numeric" value={f.relleno} onChange={e => setF({ ...f, relleno: e.target.value })} /></label>
      <label>Siguiente <input aria-label="Siguiente de la nueva serie" className={CLASE_CAMPO} inputMode="numeric" value={f.siguiente} onChange={e => setF({ ...f, siguiente: e.target.value })} /></label>
      <button className={CLASE_BOTON} type="submit" disabled={ocupado || !f.codigo || !f.nombre}>Crear serie</button></div>
    <p className="text-sm" role="note">No se asume reinicio anual ni alcance por empresa: son decisiones de Contabilidad todavía pendientes.</p></form>;
}

function Usos({ ctx, serie }: { ctx: ContextoLab; serie: Serie | null }) {
  const [usos, setUsos] = useState<Uso[] | null>(null), [error, setError] = useState("");
  useEffect(() => { if (!serie) return; let vivo = true; api(`${ctx.raiz}/numeraciones/series/${serie.id}/usos?${ctx.q}`).then(d => { if (vivo) setUsos(d.usos); }).catch(e => { if (vivo) setError((e as Error).message); }); return () => { vivo = false; }; }, [ctx.raiz, ctx.q, serie]);
  if (!serie) return <p>Elige «Ver usos» en una serie para consultar su historial.</p>;
  return <div className="space-y-2"><Aviso error={error} ok="" /><h2 className="text-lg font-semibold">Historial de {serie.codigo}</h2>
    {usos === null ? <p role="status">Cargando…</p> : !usos.length ? <p>Esta serie no tiene números usados.</p> :
      <div className={CLASE_TABLA}><table aria-label="Usos de la serie" className="w-full text-left text-sm"><thead><tr><th className={CLASE_TH}>Número</th><th className={CLASE_TH}>Texto</th><th className={CLASE_TH}>Referencia</th><th className={CLASE_TH}>Usuario</th><th className={CLASE_TH}>Fecha</th></tr></thead>
        <tbody>{usos.map(u => <tr key={u.numero} className="border-t border-[var(--border)]"><td className={CLASE_NUM}>{u.numero}</td><td className="p-2">{u.texto}</td><td className="p-2">{u.referencia}</td><td className={CLASE_NUM}>{u.usuarioId}</td><td className="p-2">{u.creado}</td></tr>)}</tbody></table></div>}</div>;
}
