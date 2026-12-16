"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, fmtMonto } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

type Centro = { id: number; codigo: string; nombre: string; padreId: number | null; nivel: number; activo: boolean; rrhhCentroId: number | null };
type Dist = { id: number; codigo: string; nombre: string; activa: boolean; lineas: { centroId: number; codigo: string; porcentaje: string }[] };
const TABS = ["Catálogo", "Distribuciones", "Asignación", "Reporte"] as const;
const hoy = () => new Date().toISOString().slice(0, 10);

export function CentrosCostoPantalla({ slug }: { slug: string }) {
  return <LabShell slug={slug} titulo="Centros de costo" tabs={TABS} descripcion="Catálogo jerárquico, distribuciones y asignación de ingresos y gastos por centro. Laboratorio: las distribuciones y criterios no son una política empresarial aprobada. No modifica Recursos Humanos.">
    {(ctx, tab) => tab === "Catálogo" ? <Catalogo ctx={ctx} /> : tab === "Distribuciones" ? <Distribuciones ctx={ctx} /> : tab === "Asignación" ? <Asignacion ctx={ctx} /> : <Reporte ctx={ctx} />}
  </LabShell>;
}

function useCentros(ctx: ContextoLab) {
  const base = `${ctx.raiz}/centros-costo`, [centros, setCentros] = useState<Centro[] | null>(null), [error, setError] = useState("");
  const cargar = useCallback(() => api(`${base}/centros?${ctx.q}`).then(d => setCentros(d.centros)).catch(e => { setCentros([]); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  return { base, centros, cargar, error };
}

function Catalogo({ ctx }: { ctx: ContextoLab }) {
  const { base, centros, cargar, error: errCarga } = useCentros(ctx);
  const [f, setF] = useState({ codigo: "", nombre: "", padreId: "" }), [error, setError] = useState(""), [ok, setOk] = useState("");
  const crear = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk("");
    try { await api(`${base}/centros?${ctx.q}`, { method: "POST", body: { codigo: f.codigo, nombre: f.nombre, padreId: f.padreId ? Number(f.padreId) : undefined } }); await cargar(); setOk(`Centro ${f.codigo.trim().toUpperCase()} creado.`); setF({ codigo: "", nombre: "", padreId: "" }); } catch (x) { setError((x as Error).message); } };
  const alternar = async (c: Centro) => { setError(""); setOk("");
    try { await api(`${base}/centros/${c.id}?${ctx.q}`, { method: "PUT", body: { activo: !c.activo } }); await cargar(); setOk(`Centro ${c.codigo} ${c.activo ? "desactivado" : "activado"}.`); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error || errCarga} ok={ok} />
    <form className="grid max-w-2xl gap-2 print:hidden" onSubmit={crear} aria-label="Crear centro de costo">
      <label>Código <input className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required maxLength={30} /></label>
      <label>Nombre <input className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required maxLength={150} /></label>
      <label>Centro padre <select className={CLASE_CAMPO} value={f.padreId} onChange={e => setF({ ...f, padreId: e.target.value })}><option value="">(raíz)</option>{(centros ?? []).filter(c => c.activo && c.nivel < 6).map(c => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}</select></label>
      <button className={CLASE_BOTON} type="submit">Crear centro</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Catálogo de centros de costo</caption>
      <thead><tr>{["Código", "Nombre", "Nivel", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(centros ?? []).map(c => <tr key={c.id} className="border-t border-[var(--border)]"><td className="p-2" style={{ paddingLeft: `${c.nivel * 12}px` }}>{c.codigo}</td><td className="p-2">{c.nombre}</td><td className="p-2">{c.nivel}</td><td className="p-2">{c.activo ? "Activo" : "Inactivo"}</td>
        <td className="p-2"><button className={CLASE_BOTON} onClick={() => alternar(c)} aria-label={`${c.activo ? "Desactivar" : "Activar"} ${c.codigo}`}>{c.activo ? "Desactivar" : "Activar"}</button></td></tr>)}
        {centros && !centros.length && <tr><td className="p-2" colSpan={5}>Sin centros de costo.</td></tr>}</tbody></table></div>
  </div>;
}

function Distribuciones({ ctx }: { ctx: ContextoLab }) {
  const { base, centros } = useCentros(ctx), [ds, setDs] = useState<Dist[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [f, setF] = useState({ codigo: "", nombre: "" }), [lineas, setLineas] = useState<{ centroId: string; porcentaje: string }[]>([{ centroId: "", porcentaje: "" }, { centroId: "", porcentaje: "" }]);
  const cargar = useCallback(() => api(`${base}/distribuciones?${ctx.q}`).then(d => setDs(d.distribuciones)).catch(e => { setDs([]); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { cargar(); }, [cargar]);
  const suma = lineas.reduce((s, l) => s + Math.round((Number(l.porcentaje) || 0) * 10000), 0);
  const definir = async (e: React.FormEvent) => { e.preventDefault(); setError(""); setOk("");
    try { await api(`${base}/distribuciones?${ctx.q}`, { method: "POST", body: { codigo: f.codigo, nombre: f.nombre, lineas: lineas.map(l => ({ centroId: Number(l.centroId), porcentaje: l.porcentaje })) } }); await cargar(); setOk(`Distribución ${f.codigo.trim().toUpperCase()} definida.`); setF({ codigo: "", nombre: "" }); setLineas([{ centroId: "", porcentaje: "" }, { centroId: "", porcentaje: "" }]); } catch (x) { setError((x as Error).message); } };
  const alternar = async (d: Dist) => { setError(""); setOk(""); try { await api(`${base}/distribuciones/${d.id}/activa?${ctx.q}`, { method: "PUT", body: { activa: !d.activa } }); await cargar(); setOk(`Distribución ${d.codigo} ${d.activa ? "desactivada" : "activada"}.`); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="grid max-w-2xl gap-2 print:hidden" onSubmit={definir} aria-label="Definir distribución">
      <label>Código de distribución <input className={CLASE_CAMPO} value={f.codigo} onChange={e => setF({ ...f, codigo: e.target.value })} required maxLength={30} /></label>
      <label>Nombre de distribución <input className={CLASE_CAMPO} value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required maxLength={150} /></label>
      {lineas.map((l, i) => <div key={i} className="flex gap-2">
        <label className="flex-1">Centro {i + 1} <select className={`${CLASE_CAMPO} w-full`} value={l.centroId} onChange={e => setLineas(lineas.map((x, j) => j === i ? { ...x, centroId: e.target.value } : x))} required><option value="">Seleccionar</option>{(centros ?? []).filter(c => c.activo).map(c => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}</select></label>
        <label>Porcentaje {i + 1} <input className={CLASE_CAMPO} inputMode="decimal" value={l.porcentaje} onChange={e => setLineas(lineas.map((x, j) => j === i ? { ...x, porcentaje: e.target.value } : x))} required /></label></div>)}
      <div className="flex items-center gap-2"><button type="button" className={CLASE_BOTON} onClick={() => setLineas([...lineas, { centroId: "", porcentaje: "" }])}>Agregar línea</button>
        <span role="status" aria-label="Suma de porcentajes">Suma: {(suma / 10000).toFixed(4)} % {suma === 1_000_000 ? "✔" : "(debe ser 100)"}</span></div>
      <button className={CLASE_BOTON} type="submit" disabled={suma !== 1_000_000}>Definir distribución</button>
    </form>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Distribuciones configuradas</caption>
      <thead><tr>{["Código", "Nombre", "Reparto", "Estado", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(ds ?? []).map(d => <tr key={d.id} className="border-t border-[var(--border)]"><td className="p-2">{d.codigo}</td><td className="p-2">{d.nombre}</td><td className="p-2">{d.lineas.map(l => `${l.codigo} ${l.porcentaje}%`).join(" · ")}</td><td className="p-2">{d.activa ? "Activa" : "Inactiva"}</td>
        <td className="p-2"><button className={CLASE_BOTON} onClick={() => alternar(d)} aria-label={`${d.activa ? "Desactivar" : "Activar"} distribución ${d.codigo}`}>{d.activa ? "Desactivar" : "Activar"}</button></td></tr>)}
        {ds && !ds.length && <tr><td className="p-2" colSpan={5}>Sin distribuciones.</td></tr>}</tbody></table></div>
  </div>;
}

type Linea = { detalleId: number; asiento: string; fecha: string; cuenta: string; grupo: string; lado: string; importe: string; asignado: string; completa: boolean };
function Asignacion({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/centros-costo`, { centros } = useCentros(ctx);
  const [rango, setRango] = useState({ desde: `${hoy().slice(0, 7)}-01`, hasta: hoy() }), [lineas, setLineas] = useState<Linea[] | null>(null), [ds, setDs] = useState<Dist[]>([]), [sel, setSel] = useState<Record<number, string>>({});
  const [error, setError] = useState(""), [ok, setOk] = useState("");
  const buscar = useCallback(async () => { setError(""); try { const [l, d] = await Promise.all([api(`${base}/lineas?${ctx.q}&desde=${rango.desde}&hasta=${rango.hasta}`), api(`${base}/distribuciones?${ctx.q}`)]); setLineas(l.lineas); setDs(d.distribuciones.filter((x: Dist) => x.activa)); } catch (x) { setError((x as Error).message); } }, [base, ctx.q, rango]);
  const asignar = async (l: Linea) => { setError(""); setOk(""); const v = sel[l.detalleId] ?? "";
    if (!v) { setError("Selecciona una distribución o un centro."); return; }
    try { await api(`${base}/lineas/${l.detalleId}?${ctx.q}`, { method: "PUT", body: v.startsWith("c") ? { asignaciones: [{ centroId: Number(v.slice(1)), monto: l.importe }] } : { distribucionId: Number(v) } }); await buscar(); setOk(`Línea ${l.asiento} asignada.`); } catch (x) { setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error} ok={ok} />
    <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={e => { e.preventDefault(); buscar(); }} aria-label="Buscar líneas">
      <label>Desde <input type="date" className={CLASE_CAMPO} value={rango.desde} onChange={e => setRango({ ...rango, desde: e.target.value })} required /></label>
      <label>Hasta <input type="date" className={CLASE_CAMPO} value={rango.hasta} onChange={e => setRango({ ...rango, hasta: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Buscar líneas</button>
    </form>
    {lineas && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Líneas de ingresos y gastos del período</caption>
      <thead><tr>{["Fecha", "Partida", "Cuenta", "Lado", "Importe", "Asignado", "Asignar a", ""].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{lineas.map(l => <tr key={l.detalleId} className="border-t border-[var(--border)]"><td className="p-2">{l.fecha}</td><td className="p-2">{l.asiento}</td><td className="p-2">{l.cuenta}</td><td className="p-2">{l.lado}</td><td className={CLASE_NUM}>{fmtMonto(l.importe)}</td><td className={CLASE_NUM}>{fmtMonto(l.asignado)}{l.completa ? " ✔" : ""}</td>
        <td className="p-2 print:hidden"><select aria-label={`Destino de ${l.asiento}`} className={CLASE_CAMPO} value={sel[l.detalleId] ?? ""} onChange={e => setSel({ ...sel, [l.detalleId]: e.target.value })}><option value="">Seleccionar</option>
          {ds.map(d => <option key={d.id} value={d.id}>Distribución {d.codigo}</option>)}{(centros ?? []).filter(c => c.activo).map(c => <option key={`c${c.id}`} value={`c${c.id}`}>100 % a {c.codigo}</option>)}</select></td>
        <td className="p-2 print:hidden"><button className={CLASE_BOTON} onClick={() => asignar(l)} aria-label={`Asignar ${l.asiento}`}>Asignar</button></td></tr>)}
        {!lineas.length && <tr><td className="p-2" colSpan={8}>No hay líneas de ingresos o gastos registradas en el período.</td></tr>}</tbody></table></div>}
  </div>;
}

type Rep = { desde: string; hasta: string; centros: { centroId: number; codigo: string; nombre: string; propio: { ingresos: string; gastos: string; resultado: string }; acumulado: { ingresos: string; gastos: string; resultado: string } }[]; sinAsignar: { ingresos: string; gastos: string; resultado: string }; totalReporte: string; resultadoEstado: string; conciliado: boolean; etiqueta: string };
function Reporte({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/centros-costo`, [rango, setRango] = useState({ desde: `${hoy().slice(0, 7)}-01`, hasta: hoy() }), [r, setR] = useState<Rep | null>(null), [error, setError] = useState("");
  const generar = async (e: React.FormEvent) => { e.preventDefault(); setError(""); try { setR((await api(`${base}/reporte?${ctx.q}&desde=${rango.desde}&hasta=${rango.hasta}`)).reporte); } catch (x) { setR(null); setError((x as Error).message); } };
  return <div className="space-y-4">
    <Aviso error={error} ok="" />
    <form className="flex flex-wrap items-end gap-2 print:hidden" onSubmit={generar} aria-label="Reporte por centro">
      <label>Desde <input type="date" className={CLASE_CAMPO} value={rango.desde} onChange={e => setRango({ ...rango, desde: e.target.value })} required /></label>
      <label>Hasta <input type="date" className={CLASE_CAMPO} value={rango.hasta} onChange={e => setRango({ ...rango, hasta: e.target.value })} required /></label>
      <button className={CLASE_BOTON} type="submit">Generar reporte</button>
    </form>
    {r && <>
      <div className="flex gap-2 print:hidden"><a className={CLASE_BOTON} href={`${base}/reporte?${ctx.q}&desde=${r.desde}&hasta=${r.hasta}&formato=csv`}>Exportar CSV</a><a className={CLASE_BOTON} href={`${base}/reporte?${ctx.q}&desde=${r.desde}&hasta=${r.hasta}&formato=xlsx`}>Exportar Excel</a><button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button></div>
      <p role="status">{r.conciliado ? "Conciliado con el Estado de Resultados" : "NO concilia con el Estado de Resultados"}: total del reporte {fmtMonto(r.totalReporte)} · resultado del estado {fmtMonto(r.resultadoEstado)}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Resultado por centro de costo del {r.desde} al {r.hasta}</caption>
        <thead><tr>{["Centro", "Ingresos", "Gastos", "Resultado", "Resultado acumulado"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{r.centros.map(c => <tr key={c.centroId} className="border-t border-[var(--border)]"><td className="p-2">{c.codigo} — {c.nombre}</td><td className={CLASE_NUM}>{fmtMonto(c.propio.ingresos)}</td><td className={CLASE_NUM}>{fmtMonto(c.propio.gastos)}</td><td className={CLASE_NUM}>{fmtMonto(c.propio.resultado)}</td><td className={CLASE_NUM}>{fmtMonto(c.acumulado.resultado)}</td></tr>)}
          <tr className="border-t border-[var(--border)]"><td className="p-2">(sin asignar)</td><td className={CLASE_NUM}>{fmtMonto(r.sinAsignar.ingresos)}</td><td className={CLASE_NUM}>{fmtMonto(r.sinAsignar.gastos)}</td><td className={CLASE_NUM}>{fmtMonto(r.sinAsignar.resultado)}</td><td className="p-2" /></tr></tbody></table></div>
      <p className="text-sm">{r.etiqueta}</p>
    </>}
  </div>;
}
