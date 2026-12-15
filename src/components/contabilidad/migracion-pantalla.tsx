"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Nueva migración", "Historial de lotes"] as const;
type Formatos = { formatos: { formato: string; obligatorios: string[]; opcionales: string[] }[]; tiposCuenta: string[]; aviso: string };
type Inv = { columnas: string[]; filas: number; huella: string; muestra: string[][]; anchosIrregulares: number[] };
type Lote = { loteId: number; formato: string; estado: string; totalFilas: number; aceptados: number; rechazados: number; duplicados: number; repetido?: boolean };
type Detalle = Lote & { nombreOrigen: string | null; control: { registros: number; debe: string; haber: string }; conciliacion: { conciliado: boolean; esperado: { registros: number; debe: string; haber: string }; enDestino: { registros: number; debe: string; haber: string } | null } | null; origen: { columnas: string[]; filas: number; huellaFuente: string }; trazabilidad: { creadoPor: number; creadoEn: string; importadoPor: number | null; importadoEn: string | null; revertidoPor: number | null; revertidoEn: string | null } };
type Rechazo = { clave: string; filas: string; estado: string; motivo: string };

export function MigracionPantalla({ slug }: { slug: string }) {
  const [abrir, setAbrir] = useState<number | null>(null);
  return <LabShell slug={slug} titulo="Herramientas de migración" tabs={TABS} descripcion="Archivo de origen → inventario → mapeo → validación → vista previa → autorización → importación → conciliación → reversión. Solo formatos SINTÉTICOS de laboratorio: no se conocen ni se inventan formatos reales de Milenium y no se importan datos productivos. Preparar exige autorización fiscal de gestión; importar y revertir exigen la de aprobación.">
    {(ctx, tab, irA) => tab === "Nueva migración" ? <Nueva ctx={ctx} abrir={abrir} /> : <Historial ctx={ctx} abrir={n => { setAbrir(n); irA("Nueva migración"); }} />}
  </LabShell>;
}

function Nueva({ ctx, abrir }: { ctx: ContextoLab; abrir: number | null }) {
  const base = `${ctx.raiz}/migracion`, [fm, setFm] = useState<Formatos | null>(null), [formato, setFormato] = useState("SINT-CUENTAS-1"), [texto, setTexto] = useState(""), [delim, setDelim] = useState(","), [nombre, setNombre] = useState("");
  const [inv, setInv] = useState<Inv | null>(null), [mapeo, setMapeo] = useState<Record<string, string>>({}), [tipos, setTipos] = useState(""), [lote, setLote] = useState<Detalle | null>(null), [rech, setRech] = useState<Rechazo[]>([]);
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  useEffect(() => { api(`${base}/formatos`).then(setFm).catch(e => setError(e.message)); }, [base]);
  const cargarLote = useCallback(async (id: number) => { const d = await api(`${base}/lotes/${id}?${ctx.q}`), r = await api(`${base}/lotes/${id}/rechazos?${ctx.q}`); setLote(d.lote); setRech(r.rechazos); }, [base, ctx.q]);
  useEffect(() => {
    if (abrir == null) return;
    const ac = new AbortController();
    Promise.all([api(`${base}/lotes/${abrir}?${ctx.q}`), api(`${base}/lotes/${abrir}/rechazos?${ctx.q}`)]).then(([d, r]) => { if (!ac.signal.aborted) { setLote(d.lote); setRech(r.rechazos); } }).catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [abrir, base, ctx.q]);
  const def = fm?.formatos.find(x => x.formato === formato), campos = def ? [...def.obligatorios, ...def.opcionales] : [];
  const correr = async (f: () => Promise<void>) => { setError(""); setOk(""); setOcupado(true); try { await f(); } catch (x) { setError((x as Error).message); } finally { setOcupado(false); } };
  const leerArchivo = async (f: File | undefined) => { if (!f) return; if (f.size > 5 * 1024 * 1024) { setError("El archivo supera 5 MB."); return; } setTexto(await f.text()); setNombre(f.name); setInv(null); setLote(null); };
  const inventariar = () => correr(async () => { const d = await api(`${base}/inventario?${ctx.q}`, { method: "POST", body: { texto, delimitador: delim } }); setInv(d.inventario); setLote(null);
    const auto: Record<string, string> = {}; for (const c of campos) { const hit = d.inventario.columnas.find((x: string) => x.toLowerCase() === c.toLowerCase()); if (hit) auto[c] = hit; } setMapeo(auto); setOk(`Inventario: ${d.inventario.filas} fila(s), ${d.inventario.columnas.length} columna(s).`); });
  const previsualizar = () => correr(async () => {
    let mapaTipos: Record<string, string> | undefined;
    if (formato === "SINT-CUENTAS-1" && tipos.trim()) { try { mapaTipos = Object.fromEntries(tipos.split(",").map(p => p.split("=").map(x => x.trim())).filter(p => p[0] && p[1])); } catch { throw new Error("Mapa de tipos inválido."); } }
    const d = await api(`${base}/previsualizar?${ctx.q}`, { method: "POST", body: { formato, texto, delimitador: delim, mapeo, mapaTipos, nombreOrigen: nombre || undefined } });
    await cargarLote(d.loteId); setOk(d.repetido ? `Esta misma fuente y mapeo ya tenían el lote ${d.loteId}: no se creó otro.` : `Vista previa creada: lote ${d.loteId}. No se escribió nada en la contabilidad.`); });
  const importar = () => correr(async () => { const d = await api(`${base}/lotes/${lote!.loteId}/importar?${ctx.q}`, { method: "POST", body: {} }); await cargarLote(lote!.loteId); setOk(d.repetido ? "El lote ya estaba importado: no se escribió nada nuevo." : "Lote importado y conciliado."); });
  const revertir = () => correr(async () => { const d = await api(`${base}/lotes/${lote!.loteId}/revertir?${ctx.q}`, { method: "POST", body: {} }); await cargarLote(lote!.loteId); setOk(d.repetido ? "El lote ya estaba revertido." : `Lote revertido (${d.eliminados} registro(s) eliminado(s)).`); });
  const conciliar = () => correr(async () => { const d = await api(`${base}/lotes/${lote!.loteId}/conciliacion?${ctx.q}`); await cargarLote(lote!.loteId); setOk(d.conciliacion.conciliado ? "Conciliación: coincide con lo esperado." : "Conciliación: NO coincide."); });
  const total = lote ? lote.totalFilas : 0;
  return <div className="space-y-6">
    <Aviso error={error} ok={ok} />
    {fm && <p className="text-sm">{fm.aviso}</p>}
    <section aria-labelledby="mig-1" className="space-y-2 print:hidden"><h2 id="mig-1" className="text-lg font-semibold">1. Archivo de origen e inventario</h2>
      <label>Formato sintético <select className={CLASE_CAMPO} value={formato} onChange={e => { setFormato(e.target.value); setInv(null); setLote(null); setMapeo({}); }}>{(fm?.formatos ?? []).map(x => <option key={x.formato}>{x.formato}</option>)}</select></label>
      <label>Delimitador <select className={CLASE_CAMPO} value={delim} onChange={e => setDelim(e.target.value)}><option value=",">coma (,)</option><option value=";">punto y coma (;)</option><option value={"\t"}>tabulador</option><option value="|">barra (|)</option></select></label>
      <label>Archivo CSV <input type="file" accept=".csv,.txt,text/csv,text/plain" className={CLASE_CAMPO} onChange={e => leerArchivo(e.target.files?.[0])} /></label>
      <label>Contenido del archivo <textarea aria-label="Contenido del archivo de origen" className={`${CLASE_CAMPO} h-40 w-full font-mono text-xs`} value={texto} onChange={e => { setTexto(e.target.value); setInv(null); setLote(null); }} /></label>
      <button className={CLASE_BOTON} onClick={inventariar} disabled={!texto.trim() || ocupado}>Inventariar archivo</button>
      {inv && <div role="status" aria-label="Inventario de la fuente"><p>Columnas: {inv.columnas.join(" · ")} — {inv.filas} fila(s) — huella {inv.huella.slice(0, 16)}{inv.anchosIrregulares.length ? ` — ${inv.anchosIrregulares.length} ancho(s) de fila irregular(es)` : ""}</p></div>}
    </section>
    {inv && <section aria-labelledby="mig-2" className="space-y-2 print:hidden"><h2 id="mig-2" className="text-lg font-semibold">2. Mapeo de campos y validación</h2>
      {campos.map(c => <label key={c} className="block">Campo «{c}»{def?.obligatorios.includes(c) ? " (obligatorio)" : ""} <select aria-label={`Mapeo del campo ${c}`} className={CLASE_CAMPO} value={mapeo[c] ?? ""} onChange={e => setMapeo({ ...mapeo, [c]: e.target.value })}><option value="">(sin mapear)</option>{inv.columnas.map(x => <option key={x}>{x}</option>)}</select></label>)}
      {formato === "SINT-CUENTAS-1" && <label className="block">Equivalencia de tipos (ej. A=Activo, P=Pasivo; destinos: {fm?.tiposCuenta.join(", ")}) <input aria-label="Equivalencia de tipos" className={`${CLASE_CAMPO} w-full`} value={tipos} onChange={e => setTipos(e.target.value)} /></label>}
      <button className={CLASE_BOTON} onClick={previsualizar} disabled={ocupado}>Validar y previsualizar</button>
    </section>}
    {lote && <section aria-labelledby="mig-3" className="space-y-3"><h2 id="mig-3" className="text-lg font-semibold">3. Vista previa del lote {lote.loteId}</h2>
      <p role="status" aria-label="Resumen del lote">Estado: <strong>{lote.estado}</strong> · Filas: {total} · Aceptados: {lote.aceptados} · Rechazados: {lote.rechazados} · Duplicados: {lote.duplicados}</p>
      <p role="status" aria-label="Totales de control">Totales de control (aceptados): {lote.control.registros} registro(s){lote.formato === "SINT-PARTIDAS-1" ? ` · debe ${lote.control.debe} · haber ${lote.control.haber}` : ""}</p>
      <p className="text-sm">Trazabilidad: preparado por usuario {lote.trazabilidad.creadoPor} el {lote.trazabilidad.creadoEn}{lote.trazabilidad.importadoPor != null ? ` · importado por ${lote.trazabilidad.importadoPor} el ${lote.trazabilidad.importadoEn}` : ""}{lote.trazabilidad.revertidoPor != null ? ` · revertido por ${lote.trazabilidad.revertidoPor} el ${lote.trazabilidad.revertidoEn}` : ""}. Huella de la fuente {lote.origen.huellaFuente}.</p>
      {!!rech.length && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Registros rechazados y duplicados</caption>
        <thead><tr>{["Clave", "Filas", "Estado", "Motivo"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{rech.map((r, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{r.clave}</td><td className="p-2">{r.filas}</td><td className="p-2">{r.estado}</td><td className="p-2">{r.motivo}</td></tr>)}</tbody></table></div>}
      <div className="flex flex-wrap gap-2 print:hidden">
        {!!rech.length && <a className={CLASE_BOTON} href={`${base}/lotes/${lote.loteId}/rechazos?${ctx.q}&formato=csv`}>Exportar errores (CSV)</a>}
        {lote.estado === "PREVISUALIZADO" && <button className={CLASE_BOTON} onClick={importar} disabled={ocupado || lote.aceptados === 0}>Autorizar e importar lote</button>}
        {lote.estado === "IMPORTADO" && <><button className={CLASE_BOTON} onClick={conciliar} disabled={ocupado}>Conciliar lote</button><button className={CLASE_BOTON} onClick={revertir} disabled={ocupado}>Revertir lote</button></>}
        <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button>
      </div>
      {lote.conciliacion && <p role="status" aria-label="Conciliación del lote">Conciliación: {lote.conciliacion.conciliado ? "COINCIDE" : "NO COINCIDE"} — esperado {lote.conciliacion.esperado.registros} registro(s){lote.formato === "SINT-PARTIDAS-1" ? ` (debe ${lote.conciliacion.esperado.debe}, haber ${lote.conciliacion.esperado.haber})` : ""}; en destino {lote.conciliacion.enDestino?.registros ?? 0}. Las partidas se importan en Borrador (no se contabilizan).</p>}
    </section>}
  </div>;
}

function Historial({ ctx, abrir }: { ctx: ContextoLab; abrir: (n: number) => void }) {
  const base = `${ctx.raiz}/migracion`, [l, setL] = useState<(Lote & { nombreOrigen: string | null; creadoPor: number; creadoEn: string })[] | null>(null), [error, setError] = useState("");
  useEffect(() => { api(`${base}/lotes?${ctx.q}`).then(d => setL(d.lotes)).catch(e => { setL([]); setError(e.message); }); }, [base, ctx.q]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de lotes de la entidad</caption>
      <thead><tr>{["Lote", "Formato", "Origen", "Estado", "Filas", "Aceptados", "Rechazados", "Duplicados", "Preparó", "Fecha", ""].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(l ?? []).map(x => <tr key={x.loteId} className="border-t border-[var(--border)]"><td className="p-2">{x.loteId}</td><td className="p-2">{x.formato}</td><td className="p-2">{x.nombreOrigen ?? ""}</td><td className="p-2">{x.estado}</td><td className={CLASE_NUM}>{x.totalFilas}</td><td className={CLASE_NUM}>{x.aceptados}</td><td className={CLASE_NUM}>{x.rechazados}</td><td className={CLASE_NUM}>{x.duplicados}</td><td className="p-2">{x.creadoPor}</td><td className="p-2">{x.creadoEn}</td>
        <td className="p-2 print:hidden"><button className={CLASE_BOTON} aria-label={`Abrir lote ${x.loteId}`} onClick={() => abrir(x.loteId)}>Abrir</button></td></tr>)}
        {l && !l.length && <tr><td className="p-2" colSpan={11}>Sin lotes.</td></tr>}</tbody></table></div></div>;
}
