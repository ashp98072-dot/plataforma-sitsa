"use client";
import { useCallback, useEffect, useState } from "react";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH } from "./tesoreria-comun";
import { api, LabShell, type ContextoLab } from "./lab-shell";

const TABS = ["Cargar y validar", "Historial de lotes", "Preparados y promoción", "Conciliación con la apertura", "Auditoría de lotes"] as const;
type Def = { id: string; titulo: string; destino: "REAL" | "PREPARADO"; dependeDe: string[]; nota: string; campos: { nombre: string; obligatorio: boolean; descripcion: string }[] };
type Formatos = { formatos: Def[]; noPromovibles: Record<string, string>; aviso: string };
type Inv = { columnas: string[]; filas: number; huella: string; muestra: string[][]; anchosIrregulares: number[] };
type Manif = { loteId: number; formato: string; estado: string; conteos: { total: number; aceptados: number; rechazados: number; duplicados: number }; control: { esperado: { registros: number; monto: string; debe: string; haber: string }; enDestino: { registros: number } | null; conciliado: boolean }; trazabilidad: { creadoPor: number; creadoEn: string; importadoPor: number | null; importadoEn: string | null; revertidoPor: number | null; revertidoEn: string | null }; fuente: { huella: string }; huellaContenido: string };
type LoteFila = { loteId: number; formato: string; estado: string; totalFilas: number; aceptados: number; rechazados: number; duplicados: number; nombreOrigen: string | null; creadoPor: number; creadoEn: string };
type Rechazo = { clave: string; filas: string; estado: string; motivo: string };
type Prep = { id: number; loteId: number; clase: string; clave: string; monto: string; promovido: boolean; promovible: boolean; motivoNoPromovible: string | null };
type Conc = { corte: string; aviso: string; aperturaDisponible: boolean; bancos: { cuenta: string; auxiliar: string; apertura: string | null; diferencia: string | null; cuadra: boolean }[]; cxp: { cuentaRol: string | null; auxiliar: string; apertura: string | null; diferencia: string | null; cuadra: boolean }; cuadra: boolean };

const b64 = (buf: ArrayBuffer) => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** Migración NEUTRAL (MIL-ACEL-18 A): plantillas → carga CSV/Excel → inventario → mapeo → vista previa → autorización → importación → historial/manifiesto → promoción → conciliación. Formatos SINTÉTICOS y provisionales. */
export function MigracionNeutralPantalla({ slug }: { slug: string }) {
  const [abrir, setAbrir] = useState<number | null>(null);
  return <LabShell slug={slug} titulo="Migración operativa (formatos neutrales)" tabs={TABS} descripcion="Plantilla → archivo CSV o Excel → inventario → mapeo → validación → vista previa → autorización → importación → conciliación → promoción por los escritores propietarios → reversión controlada. Formatos NEUTRALES, sintéticos y provisionales: no son formatos reales de Milenium y no se importan datos productivos. Preparar exige autorización fiscal de gestión; importar, revertir y promover exigen la de aprobación. Nada se contabiliza automáticamente.">
    {(ctx, tab, irA) => tab === TABS[0] ? <Cargar ctx={ctx} abrir={abrir} /> : tab === TABS[1] ? <Historial ctx={ctx} abrir={n => { setAbrir(n); irA(TABS[0]); }} /> : tab === TABS[2] ? <Preparados ctx={ctx} /> : tab === TABS[3] ? <Apertura ctx={ctx} /> : <Auditoria ctx={ctx} />}
  </LabShell>;
}

function Cargar({ ctx, abrir }: { ctx: ContextoLab; abrir: number | null }) {
  const base = `${ctx.raiz}/migracion-neutra`, [fm, setFm] = useState<Formatos | null>(null), [formato, setFormato] = useState("NEUTRO-CUENTAS-1"), [texto, setTexto] = useState(""), [xlsx, setXlsx] = useState(""), [nombre, setNombre] = useState("");
  const [inv, setInv] = useState<Inv | null>(null), [mapeo, setMapeo] = useState<Record<string, string>>({}), [tipos, setTipos] = useState(""), [m, setM] = useState<Manif | null>(null), [rech, setRech] = useState<Rechazo[]>([]);
  const [error, setError] = useState(""), [ok, setOk] = useState(""), [ocupado, setOcupado] = useState(false);
  useEffect(() => { api(`${base}/formatos`).then(setFm).catch(e => setError(e.message)); }, [base]);
  const cargarLote = useCallback(async (id: number) => { const [d, r] = await Promise.all([api(`${base}/lotes/${id}?${ctx.q}`), api(`${base}/lotes/${id}/rechazos?${ctx.q}`)]); setM(d.manifiesto); setRech(r.rechazos); }, [base, ctx.q]);
  useEffect(() => { if (abrir != null) Promise.resolve().then(() => cargarLote(abrir)).catch(e => setError(e.message)); }, [abrir, cargarLote]);
  const def = fm?.formatos.find(x => x.id === formato), campos = def?.campos ?? [];
  const cuerpo = () => (xlsx ? { tipo: "xlsx", base64: xlsx } : { tipo: "csv", texto });
  const correr = async (f: () => Promise<void>) => { setError(""); setOk(""); setOcupado(true); try { await f(); } catch (x) { setError((x as Error).message); } finally { setOcupado(false); } };
  const leerArchivo = async (f: File | undefined) => {
    if (!f) return; if (f.size > 3 * 1024 * 1024) { setError("El archivo supera 3 MB."); return; }
    setInv(null); setM(null); setNombre(f.name);
    if (/\.xlsx$/i.test(f.name)) { setXlsx(b64(await f.arrayBuffer())); setTexto(""); } else { setTexto(await f.text()); setXlsx(""); }
  };
  const inventariar = () => correr(async () => {
    const d = await api(`${base}/inventario?${ctx.q}`, { method: "POST", body: cuerpo() }); setInv(d.inventario); setM(null);
    const auto: Record<string, string> = {}; for (const c of campos) { const hit = d.inventario.columnas.find((x: string) => x.toLowerCase() === c.nombre.toLowerCase()); if (hit) auto[c.nombre] = hit; } setMapeo(auto); setOk(`Inventario: ${d.inventario.filas} fila(s), ${d.inventario.columnas.length} columna(s).`);
  });
  const previsualizar = () => correr(async () => {
    let mapaTipos: Record<string, string> | undefined;
    if (formato === "NEUTRO-CUENTAS-1" && tipos.trim()) mapaTipos = Object.fromEntries(tipos.split(",").map(p => p.split("=").map(x => x.trim())).filter(p => p[0] && p[1]));
    const d = await api(`${base}/previsualizar?${ctx.q}`, { method: "POST", body: { formato, ...cuerpo(), mapeo, mapaTipos, nombreOrigen: nombre || undefined } });
    await cargarLote(d.loteId); setOk(d.repetido ? `Esta misma fuente y mapeo ya tenían el lote ${d.loteId}: no se creó otro.` : `Vista previa creada: lote ${d.loteId}. No se escribió nada en la contabilidad.`);
  });
  const accion = (ruta: string, msg: (d: { repetido?: boolean; eliminados?: number }) => string) => correr(async () => { const d = await api(`${base}/lotes/${m!.loteId}/${ruta}?${ctx.q}`, { method: ruta === "conciliacion" ? "GET" : "POST", body: ruta === "conciliacion" ? undefined : {} }); await cargarLote(m!.loteId); setOk(msg(d)); });
  return <div className="space-y-6">
    <Aviso error={error} ok={ok} />
    {fm && <p className="text-sm">{fm.aviso}</p>}
    <section aria-labelledby="mn-1" className="space-y-2 print:hidden"><h2 id="mn-1" className="text-lg font-semibold">1. Formato, plantilla y archivo</h2>
      <label>Formato neutral <select aria-label="Formato neutral" className={CLASE_CAMPO} value={formato} onChange={e => { setFormato(e.target.value); setInv(null); setM(null); setMapeo({}); }}>{(fm?.formatos ?? []).map(x => <option key={x.id} value={x.id}>{x.id}</option>)}</select></label>
      {def && <p className="text-sm">{def.titulo} — {def.destino === "REAL" ? "se escribe en la contabilidad" : "queda PREPARADO (no es contabilidad)"}. {def.nota}{def.dependeDe.length ? ` Depende de: ${def.dependeDe.join(", ")}.` : ""}</p>}
      <p className="flex flex-wrap gap-2"><a className={CLASE_BOTON} href={`${base}/plantillas/${formato}?${ctx.q}&tipo=csv`}>Plantilla CSV</a><a className={CLASE_BOTON} href={`${base}/plantillas/${formato}?${ctx.q}&tipo=xlsx`}>Plantilla Excel</a></p>
      <label>Archivo CSV o Excel <input aria-label="Archivo de origen" type="file" accept=".csv,.txt,.xlsx" className={CLASE_CAMPO} onChange={e => leerArchivo(e.target.files?.[0])} /></label>
      <label>Contenido CSV (alternativa a subir archivo) <textarea aria-label="Contenido del archivo de origen" className={`${CLASE_CAMPO} h-32 w-full font-mono text-xs`} value={texto} onChange={e => { setTexto(e.target.value); setXlsx(""); setInv(null); setM(null); }} /></label>
      <button className={CLASE_BOTON} onClick={inventariar} disabled={ocupado || (!texto.trim() && !xlsx)}>Inventariar archivo</button>
      {inv && <p role="status" aria-label="Inventario de la fuente">Columnas: {inv.columnas.join(" · ")} — {inv.filas} fila(s) — huella {inv.huella.slice(0, 16)}{inv.anchosIrregulares.length ? ` — ${inv.anchosIrregulares.length} fila(s) de ancho irregular` : ""}</p>}
    </section>
    {inv && <section aria-labelledby="mn-2" className="space-y-2 print:hidden"><h2 id="mn-2" className="text-lg font-semibold">2. Mapeo de campos y validación</h2>
      {campos.map(c => <label key={c.nombre} className="block">Campo «{c.nombre}»{c.obligatorio ? " (obligatorio)" : ""} — {c.descripcion} <select aria-label={`Mapeo del campo ${c.nombre}`} className={CLASE_CAMPO} value={mapeo[c.nombre] ?? ""} onChange={e => setMapeo({ ...mapeo, [c.nombre]: e.target.value })}><option value="">(sin mapear)</option>{inv.columnas.map(x => <option key={x}>{x}</option>)}</select></label>)}
      {formato === "NEUTRO-CUENTAS-1" && <label className="block">Equivalencia de tipos (ej. A=Activo, P=Pasivo) <input aria-label="Equivalencia de tipos" className={`${CLASE_CAMPO} w-full`} value={tipos} onChange={e => setTipos(e.target.value)} /></label>}
      <button className={CLASE_BOTON} onClick={previsualizar} disabled={ocupado}>Validar y previsualizar</button>
    </section>}
    {m && <section aria-labelledby="mn-3" className="space-y-3"><h2 id="mn-3" className="text-lg font-semibold">3. Lote {m.loteId} — {m.formato}</h2>
      <p role="status" aria-label="Resumen del lote">Estado: <strong>{m.estado}</strong> · Filas: {m.conteos.total} · Aceptados: {m.conteos.aceptados} · Rechazados: {m.conteos.rechazados} · Duplicados: {m.conteos.duplicados}</p>
      <p role="status" aria-label="Totales de control">Control esperado: {m.control.esperado.registros} registro(s) · monto {m.control.esperado.monto} · debe {m.control.esperado.debe} · haber {m.control.esperado.haber} · {m.control.enDestino ? `en destino ${m.control.enDestino.registros} — ${m.control.conciliado ? "COINCIDE" : "NO COINCIDE"}` : "aún no importado"}</p>
      <p className="text-sm">Trazabilidad: preparado por usuario {m.trazabilidad.creadoPor} el {m.trazabilidad.creadoEn}{m.trazabilidad.importadoPor != null ? ` · importado por ${m.trazabilidad.importadoPor} el ${m.trazabilidad.importadoEn}` : ""}{m.trazabilidad.revertidoPor != null ? ` · revertido por ${m.trazabilidad.revertidoPor} el ${m.trazabilidad.revertidoEn}` : ""}. Huella de contenido {m.huellaContenido.slice(0, 16)}.</p>
      {!!rech.length && <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Registros rechazados y duplicados</caption>
        <thead><tr>{["Clave", "Filas", "Estado", "Motivo"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{rech.map((r, i) => <tr key={i} className="border-t border-[var(--border)]"><td className="p-2">{r.clave}</td><td className="p-2">{r.filas}</td><td className="p-2">{r.estado}</td><td className="p-2">{r.motivo}</td></tr>)}</tbody></table></div>}
      <div className="flex flex-wrap gap-2 print:hidden">
        {!!rech.length && <a className={CLASE_BOTON} href={`${base}/lotes/${m.loteId}/rechazos?${ctx.q}&formato=csv`}>Informe de errores (CSV)</a>}
        <a className={CLASE_BOTON} href={`${base}/lotes/${m.loteId}/manifiesto?${ctx.q}`}>Manifiesto (JSON)</a>
        {m.estado === "PREVISUALIZADO" && <button className={CLASE_BOTON} onClick={() => accion("importar", d => (d.repetido ? "El lote ya estaba importado." : "Lote importado y conciliado."))} disabled={ocupado || m.conteos.aceptados === 0}>Autorizar e importar lote</button>}
        {m.estado === "IMPORTADO" && <><button className={CLASE_BOTON} onClick={() => accion("conciliacion", () => "Conciliación consultada.")} disabled={ocupado}>Conciliar lote</button><button className={CLASE_BOTON} onClick={() => accion("revertir", d => (d.repetido ? "El lote ya estaba revertido." : `Lote revertido (${d.eliminados} registro(s)).`))} disabled={ocupado}>Revertir lote</button></>}
        <button className={CLASE_BOTON} onClick={() => window.print()}>Imprimir</button>
      </div>
    </section>}
  </div>;
}

function Historial({ ctx, abrir }: { ctx: ContextoLab; abrir: (n: number) => void }) {
  const base = `${ctx.raiz}/migracion-neutra`, [l, setL] = useState<LoteFila[] | null>(null), [error, setError] = useState("");
  useEffect(() => { api(`${base}/lotes?${ctx.q}`).then(d => setL(d.lotes)).catch(e => { setL([]); setError(e.message); }); }, [base, ctx.q]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Historial de lotes neutrales de la entidad</caption>
      <thead><tr>{["Lote", "Formato", "Origen", "Estado", "Filas", "Aceptados", "Rechazados", "Duplicados", "Preparó", "Fecha", ""].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(l ?? []).map(x => <tr key={x.loteId} className="border-t border-[var(--border)]"><td className="p-2">{x.loteId}</td><td className="p-2">{x.formato}</td><td className="p-2">{x.nombreOrigen ?? ""}</td><td className="p-2">{x.estado}</td><td className={CLASE_NUM}>{x.totalFilas}</td><td className={CLASE_NUM}>{x.aceptados}</td><td className={CLASE_NUM}>{x.rechazados}</td><td className={CLASE_NUM}>{x.duplicados}</td><td className="p-2">{x.creadoPor}</td><td className="p-2">{x.creadoEn}</td>
        <td className="p-2 print:hidden"><button className={CLASE_BOTON} aria-label={`Abrir lote ${x.loteId}`} onClick={() => abrir(x.loteId)}>Abrir</button></td></tr>)}
        {l && !l.length && <tr><td className="p-2" colSpan={11}>Sin lotes.</td></tr>}</tbody></table></div></div>;
}

function Preparados({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/migracion-neutra`, [p, setP] = useState<Prep[] | null>(null), [error, setError] = useState(""), [ok, setOk] = useState(""), [aut, setAut] = useState(false), [motivo, setMotivo] = useState(""), [bancos, setBancos] = useState<Record<string, { banco: string; alias: string }>>({}), [ocupado, setOcupado] = useState(false);
  const cargar = useCallback(() => api(`${base}/preparados?${ctx.q}`).then(d => setP(d.preparados)).catch(e => { setP([]); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  const clases = [...new Set((p ?? []).map(x => x.clase))];
  const promover = async (clase: string) => {
    setError(""); setOk(""); setOcupado(true);
    try { const d = await api(`${base}/preparados/promover?${ctx.q}`, { method: "POST", body: { clase, autorizo: aut, bancos } }); setOk(d.repetido ? `${clase}: no había pendientes.` : `${clase}: ${d.promovidos} promovido(s), ${d.yaExistian} ya existía(n). ${d.detalle.join(" ")}`); await cargar(); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  const revertir = async () => {
    setError(""); setOk(""); setOcupado(true);
    try { const d = await api(`${base}/preparados/revertir-promocion?${ctx.q}`, { method: "POST", body: { clase: "CXC_ABIERTO", autorizo: aut, motivo } }); setOk(`CXC_ABIERTO: ${d.revertidos} documento(s) revertido(s) con el escritor propietario; la evidencia queda en CxC.`); await cargar(); }
    catch (e) { setError((e as Error).message); } finally { setOcupado(false); }
  };
  return <div className="space-y-4"><Aviso error={error} ok={ok} />
    <p className="text-sm">Los registros PREPARADOS no son contabilidad. Se promueven solo con el escritor propietario de cada módulo, con autorización explícita y sin crear partidas ni asientos. Las clases sin política aprobada no se promueven.</p>
    <label className="print:hidden"><input type="checkbox" aria-label="Autorizo la promoción" checked={aut} onChange={e => setAut(e.target.checked)} /> Autorizo explícitamente la promoción de los registros preparados</label>
    {clases.map(c => { const filas = (p ?? []).filter(x => x.clase === c), pend = filas.filter(x => !x.promovido).length;
      return <section key={c} className={CLASE_TABLA} aria-label={`Preparados ${c}`}><h2 className="pb-2 font-semibold">{c} — {filas.length} registro(s), {pend} pendiente(s)</h2>
        {c === "SALDO_BANCARIO" && pend > 0 && filas.filter(x => !x.promovido).map(x => { const cu = x.clave.split("|")[0]; return <p key={x.id} className="flex flex-wrap items-end gap-2 print:hidden"><span>Cuenta {cu}:</span>
          <input aria-label={`Banco de la cuenta ${cu}`} placeholder="Banco" className={CLASE_CAMPO} value={bancos[cu]?.banco ?? ""} onChange={e => setBancos({ ...bancos, [cu]: { banco: e.target.value, alias: bancos[cu]?.alias ?? "" } })} />
          <input aria-label={`Alias de la cuenta ${cu}`} placeholder="Alias" className={CLASE_CAMPO} value={bancos[cu]?.alias ?? ""} onChange={e => setBancos({ ...bancos, [cu]: { banco: bancos[cu]?.banco ?? "", alias: e.target.value } })} /></p>; })}
        <table className="w-full text-left text-sm"><thead><tr>{["Clave", "Lote", "Monto", "Promovido"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
          <tbody>{filas.map(x => <tr key={x.id} className="border-t border-[var(--border)]"><td className="p-2">{x.clave}</td><td className="p-2">{x.loteId}</td><td className={CLASE_NUM}>{x.monto}</td><td className="p-2">{x.promovido ? "Sí" : "No"}</td></tr>)}</tbody></table>
        {c === "CXC_ABIERTO" && <p className="text-sm" role="note">Los documentos abiertos se registran en el puerto de laboratorio de CxC (sin factura fiscal ni asiento). NO son cartera operativa: no aparecen en listados, ni admiten cobros o compensaciones hasta que CxC publique sus recorridos. Los clientes deben estar promovidos antes.</p>}
        {c === "CXC_ABIERTO" && filas.some(x => x.promovido) && <p className="mt-2 flex flex-wrap items-end gap-2 print:hidden"><label>Motivo de la reversión <input aria-label="Motivo de la reversión de CxC" className={CLASE_CAMPO} value={motivo} onChange={e => setMotivo(e.target.value)} /></label>
          <button className={CLASE_BOTON} disabled={!aut || ocupado || motivo.trim().length < 5} onClick={revertir}>Revertir promoción de CxC</button></p>}
        {filas[0]?.promovible ? <button className={`${CLASE_BOTON} mt-2`} disabled={!aut || ocupado || pend === 0} onClick={() => promover(c)}>Promover {c}</button> : <p className="mt-2 text-sm" role="note">No promovible todavía: {filas[0]?.motivoNoPromovible}</p>}
      </section>; })}
    {p && !p.length && <p>No hay registros preparados.</p>}
  </div>;
}

function Apertura({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/migracion-neutra`, [corte, setCorte] = useState(""), [r, setR] = useState<Conc | null>(null), [error, setError] = useState("");
  const consultar = async () => { setError(""); setR(null); try { setR((await api(`${base}/conciliacion-apertura?${ctx.q}&corte=${corte}`)).conciliacion); } catch (e) { setError((e as Error).message); } };
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p className="text-sm">Compara los auxiliares preparados (bancos y CxP) con la apertura del Mayor importada a la fecha de corte. Solo informa diferencias: no ajusta ni asienta nada.</p>
    <div className="flex flex-wrap items-end gap-3 print:hidden"><label>Fecha de corte <input aria-label="Fecha de corte de la apertura" type="date" className={CLASE_CAMPO} value={corte} onChange={e => setCorte(e.target.value)} /></label><button className={CLASE_BOTON} disabled={!corte} onClick={consultar}>Conciliar con la apertura</button></div>
    {r && <div className={CLASE_TABLA}>
      <p role="status" aria-label="Resultado de la conciliación con la apertura">{!r.aperturaDisponible ? "No hay apertura contable importada a esa fecha." : r.cuadra ? "Auxiliares y apertura CUADRAN." : "Hay diferencias pendientes de decisión de Contabilidad."}</p>
      <table className="w-full text-left text-sm"><caption className="pb-2 text-left">Diferencias por auxiliar</caption><thead><tr>{["Auxiliar", "Auxiliar preparado", "Apertura del Mayor", "Diferencia", "Cuadra"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
        <tbody>{r.bancos.map(b => <tr key={b.cuenta} className="border-t border-[var(--border)]"><td className="p-2">Banco {b.cuenta}</td><td className={CLASE_NUM}>{b.auxiliar}</td><td className={CLASE_NUM}>{b.apertura ?? "—"}</td><td className={CLASE_NUM}>{b.diferencia ?? "—"}</td><td className="p-2">{b.cuadra ? "Sí" : "No"}</td></tr>)}
          <tr className="border-t border-[var(--border)]"><td className="p-2">CxP (cuenta {r.cxp.cuentaRol ?? "sin rol PROVEEDORES"})</td><td className={CLASE_NUM}>{r.cxp.auxiliar}</td><td className={CLASE_NUM}>{r.cxp.apertura ?? "—"}</td><td className={CLASE_NUM}>{r.cxp.diferencia ?? "—"}</td><td className="p-2">{r.cxp.cuadra ? "Sí" : "No"}</td></tr></tbody></table>
      <p className="text-sm">{r.aviso}</p></div>}
  </div>;
}

type Aud = { loteId: number; formato: string; estado: string; nombreOrigen: string | null; totalFilas: number; aceptados: number; rechazados: number; duplicados: number; registros: { conDestino: number }; preparados: { total: number; promovidos: number; pendientes: number }; creadoPor: number; creadoEn: string; importadoPor: number | null; importadoEn: string | null; revertidoPor: number | null; revertidoEn: string | null; coherente: boolean; observaciones: string[] };

/** MIL-CONSOL-01 G: auditoría por lote (solo lectura) y exportación del historial completo. */
function Auditoria({ ctx }: { ctx: ContextoLab }) {
  const base = `${ctx.raiz}/migracion-neutra`, [filas, setFilas] = useState<Aud[] | null>(null), [error, setError] = useState("");
  const cargar = useCallback(() => api(`${base}/auditoria?${ctx.q}`).then(d => setFilas(d.auditoria)).catch(e => { setFilas([]); setError(e.message); }), [base, ctx.q]);
  useEffect(() => { Promise.resolve().then(cargar); }, [cargar]);
  return <div className="space-y-4"><Aviso error={error} ok="" />
    <p className="text-sm">Vista de solo lectura: estado, actores y fechas de cada lote, conteos contra sus registros y avance de promoción de los preparados. No modifica datos.</p>
    <p className="print:hidden"><a className={CLASE_BOTON} href={`${base}/auditoria?${ctx.q}&formato=csv`}>Exportar historial de lotes (CSV)</a></p>
    <div className={CLASE_TABLA}><table className="w-full text-left text-sm"><caption className="pb-2 text-left">Auditoría por lote</caption>
      <thead><tr>{["Lote", "Formato", "Estado", "Filas", "Aceptados", "Rechazados", "Duplicados", "Preparados (promovidos/total)", "Creado", "Importado", "Revertido", "Coherencia"].map(h => <th key={h} scope="col" className={CLASE_TH}>{h}</th>)}</tr></thead>
      <tbody>{(filas ?? []).map(x => <tr key={x.loteId} className="border-t border-[var(--border)]"><td className="p-2">{x.loteId}</td><td className="p-2">{x.formato}</td><td className="p-2">{x.estado}</td><td className={CLASE_NUM}>{x.totalFilas}</td><td className={CLASE_NUM}>{x.aceptados}</td><td className={CLASE_NUM}>{x.rechazados}</td><td className={CLASE_NUM}>{x.duplicados}</td>
        <td className={CLASE_NUM}>{x.preparados.promovidos}/{x.preparados.total}</td><td className="p-2">{x.creadoEn} · u{x.creadoPor}</td><td className="p-2">{x.importadoEn ? `${x.importadoEn} · u${x.importadoPor}` : "—"}</td><td className="p-2">{x.revertidoEn ? `${x.revertidoEn} · u${x.revertidoPor}` : "—"}</td>
        <td className="p-2">{x.coherente ? "Coherente" : x.observaciones.join(" ")}</td></tr>)}</tbody></table>
      {filas && !filas.length && <p>No hay lotes registrados en esta entidad.</p>}</div>
  </div>;
}
