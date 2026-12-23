"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, type ContextoLab } from "./lab-shell";

/**
 * Reportes contables configurables (MIL-ACEL-CIERRE-02 B1, N09, SOLO laboratorio): fuente, filtros, columnas, agrupación, orden, totales, vista previa, Excel y plantillas por ámbito.
 * La configuración es declarativa y se valida en el servidor contra un catálogo cerrado: no existe SQL del usuario. No reproduce reportes reales de Milenium.
 */
type Fuente = { etiqueta: string; columnas: Record<string, string>; parametros: string[] };
type Plantilla = { id: number; nombre: string; fuente: string; estado: string; version: number; configuracion: Config };
type Config = { fuente: string; parametros: Record<string, unknown>; columnas: string[]; orden?: { columna: string; direccion: string }; filtros?: { columna: string; op: string; valor: string }[]; agruparPor?: string; totales?: boolean };
type Vista = { fuente: string; columnas: { clave: string; etiqueta: string; tipo: string }[]; filas: Record<string, string | number | null>[]; grupos?: { clave: string | number | null; filas: number; sumas: Record<string, string> }[]; totales: Record<string, string>; filasFuente: number; filasMostradas: number; totalesFuente: Record<string, unknown>; aviso: string };
const msg = (x: unknown) => (x as Error).message;
const OPS_TEXTO = ["EQ", "CONTIENE"], OPS_ORD = ["EQ", "GT", "GTE", "LT", "LTE"];

export function ReportesConfigurablesPanel({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/operaciones/reportes-configurables`, [fuentes, setFuentes] = useState<Record<string, Fuente>>({}), [plantillas, setPlantillas] = useState<Plantilla[]>([]), [error, setError] = useState(""), [ok, setOk] = useState("");
  const [fuente, setFuente] = useState("BALANCE"), [par, setPar] = useState<Record<string, string>>({}), [cols, setCols] = useState<string[]>([]), [orden, setOrden] = useState(""), [dir, setDir] = useState("ASC"), [grupo, setGrupo] = useState(""), [totales, setTotales] = useState(true);
  const [filtros, setFiltros] = useState<{ columna: string; op: string; valor: string }[]>([]), [nombre, setNombre] = useState(""), [editando, setEditando] = useState<Plantilla | null>(null), [vista, setVista] = useState<Vista | null>(null);
  const cargar = useCallback(async () => { const r = await api(`${base}?${ctx.q}`) as { fuentes: Record<string, Fuente>; plantillas: Plantilla[] }; setFuentes(r.fuentes); setPlantillas(r.plantillas); }, [base, ctx.q]);
  useEffect(() => { api(`${base}?${ctx.q}`).then((r: { fuentes: Record<string, Fuente>; plantillas: Plantilla[] }) => { setFuentes(r.fuentes); setPlantillas(r.plantillas); }).catch(e => setError(msg(e))); }, [base, ctx.q]);
  const def = fuentes[fuente], tipoOps = (c: string) => (/(debe|haber|debito|credito|saldo|monto|total|pagado|pagadero|cobrad|ajuste|anticipo|compensado|nivel|dias|id$|asientoId)/i.test(c) ? OPS_ORD : OPS_TEXTO);
  const config = (): Config => { const p: Record<string, unknown> = {}; for (const k of def?.parametros ?? []) { const v = par[k]; if (v === undefined || v === "") continue; p[k] = k === "incluirSinMovimiento" ? v === "true" : /Id$/.test(k) ? Number(v) : v; }
    return { fuente, parametros: p, columnas: cols, ...(orden ? { orden: { columna: orden, direccion: dir } } : {}), ...(filtros.length ? { filtros } : {}), ...(grupo ? { agruparPor: grupo } : {}), totales }; };
  const run = (fn: () => Promise<unknown>, texto = "") => async () => { setError(""); setOk(""); try { await fn(); if (texto) setOk(texto); } catch (e) { setError(msg(e)); } };
  const post = (ruta: string, body: unknown) => api(`${base}${ruta}?${ctx.q}`, { method: "POST", body });
  function cargarPlantilla(p: Plantilla) { const c = p.configuracion; setFuente(c.fuente); setPar(Object.fromEntries(Object.entries(c.parametros ?? {}).map(([k, v]) => [k, String(v)]))); setCols(c.columnas); setOrden(c.orden?.columna ?? ""); setDir(c.orden?.direccion ?? "ASC"); setGrupo(c.agruparPor ?? ""); setTotales(c.totales === true); setFiltros(c.filtros ?? []); setNombre(p.nombre); setEditando(p); setVista(null); }
  async function descargar() { const r = await post("/excel", { configuracion: config() }) as { nombre: string; base64: string }; const bin = atob(r.base64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([u], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })); a.download = r.nombre; a.click(); URL.revokeObjectURL(a.href); }
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p role="note" data-testid="rc-aviso" className="font-semibold">Reporte SINTÉTICO de laboratorio sobre fuentes existentes. Sin SQL del usuario; no reproduce reportes reales de Milenium.</p>
    <div className="grid max-w-3xl gap-2 print:hidden">
      <label>Fuente <select data-testid="rc-fuente" className={CLASE_CAMPO} value={fuente} onChange={e => { setFuente(e.target.value); setCols([]); setOrden(""); setGrupo(""); setFiltros([]); setPar({}); setVista(null); setEditando(null); }}>{Object.entries(fuentes).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}</select></label>
      <fieldset className="grid gap-2"><legend>Parámetros</legend>{(def?.parametros ?? []).map(k => <label key={k}>{k} <input data-testid={`rc-par-${k}`} className={CLASE_CAMPO} value={par[k] ?? ""} onChange={e => setPar({ ...par, [k]: e.target.value })} placeholder={/desde|hasta/.test(k) ? "AAAA-MM-DD" : k === "moneda" ? "GTQ" : k === "incluirSinMovimiento" ? "true/false" : ""} /></label>)}</fieldset>
      <fieldset><legend>Columnas</legend>{Object.entries(def?.columnas ?? {}).map(([k, t]) => <label key={k} className="mr-3"><input type="checkbox" data-testid={`rc-col-${k}`} checked={cols.includes(k)} onChange={e => setCols(e.target.checked ? [...cols, k] : cols.filter(x => x !== k))} /> {t}</label>)}</fieldset>
      <div className="flex flex-wrap gap-2"><label>Ordenar por <select data-testid="rc-orden" className={CLASE_CAMPO} value={orden} onChange={e => setOrden(e.target.value)}><option value="">Sin orden</option>{Object.entries(def?.columnas ?? {}).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
        <label>Dirección <select data-testid="rc-dir" className={CLASE_CAMPO} value={dir} onChange={e => setDir(e.target.value)}><option>ASC</option><option>DESC</option></select></label>
        <label>Agrupar por <select data-testid="rc-grupo" className={CLASE_CAMPO} value={grupo} onChange={e => setGrupo(e.target.value)}><option value="">Sin agrupar</option>{cols.filter(c => !/(debe|haber|debito|credito|monto|total|saldo|pagado|pagadero)/i.test(c)).map(k => <option key={k} value={k}>{def?.columnas[k]}</option>)}</select></label>
        <label><input type="checkbox" data-testid="rc-totales" checked={totales} onChange={e => setTotales(e.target.checked)} /> Totales de lo mostrado</label></div>
      <fieldset className="grid gap-1"><legend>Filtros (hasta 8)</legend>{filtros.map((f, i) => <div key={i} className="flex flex-wrap gap-1"><select aria-label={`Columna del filtro ${i + 1}`} data-testid={`rc-fcol-${i}`} className={CLASE_CAMPO} value={f.columna} onChange={e => setFiltros(filtros.map((x, j) => j === i ? { ...x, columna: e.target.value, op: "EQ" } : x))}>{Object.entries(def?.columnas ?? {}).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
        <select aria-label={`Operador del filtro ${i + 1}`} data-testid={`rc-fop-${i}`} className={CLASE_CAMPO} value={f.op} onChange={e => setFiltros(filtros.map((x, j) => j === i ? { ...x, op: e.target.value } : x))}>{tipoOps(f.columna).map(o => <option key={o}>{o}</option>)}</select>
        <input aria-label={`Valor del filtro ${i + 1}`} data-testid={`rc-fval-${i}`} className={CLASE_CAMPO} value={f.valor} onChange={e => setFiltros(filtros.map((x, j) => j === i ? { ...x, valor: e.target.value } : x))} /><button type="button" className={CLASE_BOTON} onClick={() => setFiltros(filtros.filter((_, j) => j !== i))}>Quitar</button></div>)}
        <button type="button" data-testid="rc-add-filtro" className={CLASE_BOTON} disabled={filtros.length >= 8 || !cols.length} onClick={() => setFiltros([...filtros, { columna: cols[0], op: "EQ", valor: "" }])}>Agregar filtro</button></fieldset>
      <div className="flex flex-wrap gap-2"><button data-testid="rc-vista" className={CLASE_BOTON} disabled={!cols.length} onClick={run(async () => setVista(await post("/ejecutar", { configuracion: config() }) as Vista))}>Vista previa</button>
        <button data-testid="rc-excel" className={CLASE_BOTON} disabled={!cols.length} onClick={run(descargar, "Excel generado.")}>Exportar Excel</button></div>
      <div className="grid gap-2 border-t border-[var(--border)] pt-2"><label>Nombre de la plantilla <input data-testid="rc-nombre" className={CLASE_CAMPO} value={nombre} onChange={e => setNombre(e.target.value)} /></label>
        <div className="flex gap-2"><button data-testid="rc-guardar" className={CLASE_BOTON} disabled={!cols.length || !nombre} onClick={run(async () => { await post("/plantilla", { nombre, configuracion: config() }); await cargar(); }, "Plantilla guardada.")}>Guardar como nueva</button>
          <button data-testid="rc-editar" className={CLASE_BOTON} disabled={!editando || !cols.length} onClick={run(async () => { await post("/editar", { plantillaId: editando!.id, version: editando!.version, nombre, configuracion: config() }); await cargar(); setEditando(null); }, "Plantilla actualizada.")}>Guardar cambios de la plantilla cargada</button></div></div></div>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Plantillas de esta entidad</caption>
      <thead><tr>{["Nombre", "Fuente", "Estado", "Versión", "Acciones"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{plantillas.map(p => <tr key={p.id} data-testid={`rc-pl-${p.id}`} className="border-t border-[var(--border)]"><td className="p-2">{p.nombre}</td><td className="p-2">{p.fuente}</td><td className="p-2">{p.estado}</td><td className="p-2">{p.version}</td>
        <td className="space-x-1 p-2 print:hidden">{p.estado === "ACTIVA" && <><button data-testid={`rc-cargar-${p.id}`} className={CLASE_BOTON} onClick={() => cargarPlantilla(p)}>Cargar</button>
          <button data-testid={`rc-ejecutar-${p.id}`} className={CLASE_BOTON} onClick={run(async () => setVista(await post("/ejecutar", { plantillaId: p.id }) as Vista))}>Ejecutar</button>
          <button data-testid={`rc-archivar-${p.id}`} className={CLASE_BOTON} onClick={run(async () => { await post("/archivar", { plantillaId: p.id }); await cargar(); }, "Plantilla archivada.")}>Archivar</button></>}</td></tr>)}</tbody></table></div>
    {vista && <div className={CLASE_TABLA} data-testid="rc-resultado"><p>{vista.fuente} · {vista.filasMostradas} de {vista.filasFuente} filas · {vista.aviso}</p>
      <table className="w-full text-left text-sm"><thead><tr>{vista.columnas.map(c => <th key={c.clave} scope="col" className={CLASE_TH}>{c.etiqueta}</th>)}</tr></thead>
        <tbody>{vista.filas.slice(0, 500).map((f, i) => <tr key={i} className="border-t border-[var(--border)]">{vista.columnas.map(c => <td key={c.clave} className="p-2">{f[c.clave] ?? ""}</td>)}</tr>)}</tbody>
        {Object.keys(vista.totales).length > 0 && <tfoot><tr>{vista.columnas.map((c, i) => <th key={c.clave} data-testid={`rc-tot-${c.clave}`}>{i === 0 ? "Total mostrado" : vista.totales[c.clave] ?? ""}</th>)}</tr></tfoot>}</table>
      {vista.grupos && <table className="mt-2 w-full text-left text-sm" data-testid="rc-grupos"><caption>Grupos</caption><tbody>{vista.grupos.map((g, i) => <tr key={i}><td className="p-2">{String(g.clave ?? "(vacío)")}</td><td className="p-2">{g.filas}</td><td className="p-2">{Object.entries(g.sumas).map(([k, v]) => `${k}: ${v}`).join(" · ")}</td></tr>)}</tbody></table>}
      <p>Totales de la fuente (sin cambios): {Object.entries(vista.totalesFuente).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")}</p></div>}
  </div>;
}
