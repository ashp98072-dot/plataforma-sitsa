"use client";
import { useCallback, useEffect, useState } from "react";
import { CierreAcreditablePanel } from "./cierre-acreditable-panel";

type Entidad = { id: number; codigo: string; nombre: string; activa: number };
type Linea = { codigo: string; nombre: string; importe: string };
type Sec = { seccion: string; lineas: Linea[]; total: string };
type Estado = { tipo: string; desde: string; hasta: string; entidad: { codigo: string; nombre: string }; etiqueta: string; resultado: Record<string, unknown> };
type Cuenta = { cuentaId: number; codigo: string; nombre: string; grupo: string | null; seccion: string | null; orden: number | null; esEfectivo: boolean; flujoCategoria: string | null };
const TIPOS: [string, string][] = [["BALANCE_GENERAL", "Balance general"], ["ESTADO_RESULTADOS", "Estado de resultados"], ["CAMBIOS_PATRIMONIO", "Cambios en el patrimonio"], ["FLUJO_EFECTIVO", "Flujo de efectivo"]];
const GRUPOS = ["ACTIVO", "PASIVO", "PATRIMONIO", "INGRESO", "GASTO"], FLUJOS = ["", "OPERACION", "INVERSION", "FINANCIAMIENTO"];
const mon = (v: unknown) => { const s = String(v ?? ""); const [e, d = ""] = s.replace("-", "").split("."); return (s.startsWith("-") ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + d.padEnd(2, "0"); };

function Secciones({ titulo, secs, total }: { titulo: string; secs: Sec[]; total: string }) {
  return <section><h3>{titulo}</h3>{secs.map(s => <div key={s.seccion}><h4>{s.seccion}</h4><table><tbody>{s.lineas.map(l => <tr key={l.codigo}><td>{l.codigo}</td><td>{l.nombre}</td><td className="num">{mon(l.importe)}</td></tr>)}<tr><th colSpan={2}>Total {s.seccion}</th><th className="num">{mon(s.total)}</th></tr></tbody></table></div>)}<p><strong>Total {titulo.toLowerCase()}: <span data-testid={`total-${titulo.toLowerCase()}`}>{mon(total)}</span></strong></p></section>;
}
export function VistaEstado({ e }: { e: Estado }) {
  const r = e.resultado as Record<string, never>;
  return <div data-testid="estado-vista"><p className="text-sm">{e.entidad.codigo} — {e.entidad.nombre} · {e.desde} a {e.hasta}</p><p className="text-sm">{e.etiqueta}</p>
    {e.tipo === "BALANCE_GENERAL" && <><Secciones titulo="Activo" secs={r.activo} total={r.totalActivo} /><Secciones titulo="Pasivo" secs={r.pasivo} total={r.totalPasivo} /><Secciones titulo="Patrimonio" secs={r.patrimonio} total={r.totalPatrimonio} /><p>Resultado del período no cerrado: <span data-testid="resultado-no-cerrado">{mon(r.resultadoNoCerrado)}</span></p><p><strong>Total pasivo + patrimonio: <span data-testid="total-pasivo-patrimonio">{mon(r.totalPasivoPatrimonio)}</span></strong></p></>}
    {e.tipo === "ESTADO_RESULTADOS" && <><Secciones titulo="Ingresos" secs={r.ingresos} total={r.totalIngresos} /><Secciones titulo="Gastos" secs={r.gastos} total={r.totalGastos} /><p><strong>Resultado: <span data-testid="resultado">{mon(r.resultado)}</span></strong></p></>}
    {e.tipo === "CAMBIOS_PATRIMONIO" && <><table><thead><tr><th>Cuenta</th><th>Inicial</th><th>Movimiento</th><th>Final</th></tr></thead><tbody>{(r.cuentas as unknown as { codigo: string; nombre: string; inicial: string; movimiento: string; final: string }[]).map(c => <tr key={c.codigo}><td>{c.codigo} {c.nombre}</td><td className="num">{mon(c.inicial)}</td><td className="num">{mon(c.movimiento)}</td><td className="num">{mon(c.final)}</td></tr>)}</tbody></table><p>Resultado de ejercicios anteriores no cerrado: {mon(r.resultadoEjerciciosAnterioresNoCerrado)}</p><p>Resultado del período: {mon(r.resultadoPeriodo)}</p><p><strong>Patrimonio final: <span data-testid="patrimonio-final">{mon(r.totalFinal)}</span></strong></p></>}
    {e.tipo === "FLUJO_EFECTIVO" && <table><tbody><tr><td>Efectivo inicial</td><td className="num">{mon(r.efectivoInicial)}</td></tr><tr><td>Operación</td><td className="num" data-testid="flujo-operacion">{mon(r.operacion)}</td></tr><tr><td>Inversión</td><td className="num">{mon(r.inversion)}</td></tr><tr><td>Financiamiento</td><td className="num">{mon(r.financiamiento)}</td></tr><tr><th>Variación neta</th><th className="num">{mon(r.neto)}</th></tr><tr><th>Efectivo final</th><th className="num" data-testid="efectivo-final">{mon(r.efectivoFinal)}</th></tr></tbody></table>}
  </div>;
}

export function EstadosClient({ slug }: { slug: string }) {
  const base = `/api/empresas/${encodeURIComponent(slug)}/contabilidad`;
  const [entidades, setEntidades] = useState<Entidad[]>([]), [entidad, setEntidad] = useState(""), [tab, setTab] = useState("estados");
  const [tipo, setTipo] = useState("BALANCE_GENERAL"), [desde, setDesde] = useState(""), [hasta, setHasta] = useState("");
  const [estado, setEstado] = useState<Estado | null>(null), [msg, setMsg] = useState(""), [error, setError] = useState(""), [ocupado, setOcupado] = useState(false);
  const [cmp, setCmp] = useState<{ clave: string; a: string; b: string; diferencia: string; porcentaje: string | null }[] | null>(null), [bd, setBd] = useState(""), [bh, setBh] = useState("");
  const [guardados, setGuardados] = useState<{ id: number; tipo: string; desde: string; hasta: string; huella: string }[]>([]), [verif, setVerif] = useState<Record<number, string>>({});
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  type PerCmp = { desde: string; hasta: string; acreditado: boolean; estadoId: number | null; huella: string | null; motivo: string | null };
  const [rangos, setRangos] = useState<{ desde: string; hasta: string }[]>([{ desde: "", hasta: "" }, { desde: "", hasta: "" }]);
  const [comp, setComp] = useState<{ periodos: PerCmp[]; lineas: { concepto: string; valores: (string | null)[]; variaciones: (string | null)[] }[]; acreditados: number; completo: boolean; etiqueta: string } | null>(null);
  const qPeriodos = rangos.filter(r => r.desde && r.hasta).map(r => `${r.desde}:${r.hasta}`).join(",");
  const comparativo = async () => { setError(""); setMsg(""); setOcupado(true); try { const r = await fetch(`${base}/estados/comparativo?${q(`tipo=${tipo}&periodos=${qPeriodos}`)}`, { cache: "no-store" }); const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "No se pudo generar el comparativo."); setComp(d); } catch (e) { setComp(null); setError((e as Error).message); } finally { setOcupado(false); } };
  type Hall = { codigo: string; mensaje: string };
  const [pre, setPre] = useState<{ puedeCerrar: boolean; yaCerrado: boolean; resultado: string; bloqueantes: Hall[]; advertencias: Hall[] } | null>(null), [cierres, setCierres] = useState<{ id: number; tipo: string; desde: string; hasta: string; estado: string; resultado: string | null; acreditable?: number | string }[]>([]);
  const [tipoCierre, setTipoCierre] = useState("ANUAL"), [apertura, setApertura] = useState<{ cierreId: number | null; saldos: { codigo: string; nombre: string; debe: string; haber: string }[]; totalDebe: string; totalHaber: string } | null>(null), [verifAp, setVerifAp] = useState("");
  const [archivo, setArchivo] = useState(""), [prev, setPrev] = useState<{ puedeImportar: boolean; yaImportado: boolean; rechazadas: number; aceptadas: number; totalDebe: string; totalHaber: string; bloqueantes: Hall[]; lineas: { n: number; cuenta: string; estado: string; motivo: string | null; debe: string; haber: string; nombre: string | null }[] } | null>(null), [lotes, setLotes] = useState<{ id: number; fechaCorte: string; estado: string; lineas: number; rechazadas: number; totalDebe: string }[]>([]), [conc, setConc] = useState<Record<number, string>>({});
  const [autId, setAutId] = useState(""), [autAdic, setAutAdic] = useState(""), [motivoReap, setMotivoReap] = useState("");
  const autBody = () => ({ ...(autId.trim() ? { autorizacionId: Number(autId) } : {}), ...(autAdic.trim() ? { autorizacionesAdicionales: autAdic.split(",").map(v => Number(v.trim())).filter(Number.isFinite) } : {}) });
  const q = (extra: string) => `entidad=${entidad}&${extra}`;
  const llamar = useCallback(async (url: string, init?: RequestInit) => { setError(""); setMsg(""); setOcupado(true); try { const r = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } }); const d = await r.json().catch(() => ({})); if (!r.ok) { setError(d.error ?? "No se pudo completar la operación."); return null; } return d; } catch { setError("No se pudo conectar con el servidor. Reintente la consulta."); return null; } finally { setOcupado(false); } }, []);
  useEffect(() => { fetch(`${base}/reportes/opciones`, { cache: "no-store" }).then(r => r.json()).then(d => setEntidades(d.entidades ?? [])).catch(() => setError("No se pudieron cargar las entidades.")); }, [base]);
  const consultar = async () => { setEstado(null); setCmp(null); const d = await llamar(`${base}/estados/vivo?${q(`tipo=${tipo}&desde=${desde}&hasta=${hasta}`)}`); if (d) setEstado(d); };
  const comparar = async () => { setCmp(null); const d = await llamar(`${base}/estados/comparar?${q(`tipo=${tipo}&adesde=${desde}&ahasta=${hasta}&bdesde=${bd}&bhasta=${bh}`)}`); if (d) setCmp(d.lineas); };
  const guardar = async () => { const d = await llamar(`${base}/estados/guardados?${q("")}`, { method: "POST", body: JSON.stringify({ tipo, desde, hasta }) }); if (d) setMsg(d.reutilizado ? `Ya existía el estado #${d.id} con el mismo contenido.` : `Estado #${d.id} guardado.`); };
  const listar = async () => { const d = await llamar(`${base}/estados/guardados?${q("")}`); if (d) setGuardados(d.estados); };
  const verificar = async (id: number) => { const d = await llamar(`${base}/estados/guardados/${id}?${q("verificar=1")}`); if (d) setVerif(v => ({ ...v, [id]: d.estado })); };
  const cargarClas = async () => { const d = await llamar(`${base}/estados/clasificacion?${q("")}`); if (d) setCuentas(d.cuentas); };
  const guardarClas = async () => { const items = cuentas.filter(c => c.grupo && c.seccion).map(c => ({ cuentaId: c.cuentaId, grupo: c.grupo, seccion: c.seccion, orden: c.orden ?? 0, esEfectivo: c.esEfectivo, flujoCategoria: c.flujoCategoria || null })); const d = await llamar(`${base}/estados/clasificacion?${q("")}`, { method: "PUT", body: JSON.stringify({ items }) }); if (d) setMsg(`Clasificación guardada (${d.guardadas} cuentas).`); };
  const post = (ruta: string, body: unknown) => llamar(`${base}/estados/${ruta}${ruta.includes("?") ? "&" : "?"}entidad=${entidad}`, { method: "POST", body: JSON.stringify(body) });
  const verPre = async () => { setPre(null); const d = await llamar(`${base}/estados/cierre/precierre?${q(`tipo=${tipoCierre}&desde=${desde}&hasta=${hasta}`)}`); if (d) setPre(d); };
  const listarCierres = async () => { const d = await llamar(`${base}/estados/cierre/lista?${q("")}`); if (d) setCierres(d.cierres); };
  const cerrar = async (acreditable = false) => { const d = await post(`cierre/${tipoCierre === "ANUAL" ? "anual" : "mensual"}`, { desde, hasta, ...(acreditable ? { acreditable: true } : {}), ...autBody() }); if (d) { await listarCierres(); await verPre(); setMsg(d.reutilizado ? `El cierre #${d.id} ya estaba ejecutado.` : `Cierre #${d.id} ejecutado (${acreditable ? "acreditable" : "ordinario"}). Resultado: ${mon(d.resultado)}.`); } };
  const revertir = async (id: number) => { const motivo = motivoReap.trim() || (window.prompt("Motivo de la reapertura (obligatorio):") ?? ""); const d = await post(`cierre/${id}/revertir`, { motivo, ...autBody() }); if (d) { await listarCierres(); setMsg(`Cierre #${id} revertido.`); } };
  const verApertura = async () => { const sig = new Date(Date.parse(`${hasta}T00:00:00Z`) + 86400000).toISOString().slice(0, 10); const d = await llamar(`${base}/estados/cierre/apertura?${q(`fecha=${sig}`)}`); if (d) { setApertura(d); setVerifAp(""); } };
  const verifApertura = async () => { if (!apertura?.cierreId) return; const d = await llamar(`${base}/estados/cierre/${apertura.cierreId}/verificar?${q("")}`); if (d) setVerifAp(d.coincide ? "COINCIDE" : `DIFERENCIAS (${d.diferencias.length})`); };
  const vistaPrevia = async () => { setPrev(null); const d = await post("saldos/previsualizar", { contenido: archivo }); if (d) setPrev(d); };
  const importar = async () => { const d = await post("saldos/importar", { contenido: archivo, aceptarRechazadas: (prev?.rechazadas ?? 0) > 0 }); if (d) { await listarLotes(); await vistaPrevia(); setMsg(d.reutilizado ? `El archivo ya estaba importado (lote #${d.loteId}).` : `Lote #${d.loteId} importado: ${d.aceptadas} aceptadas, ${d.rechazadas} rechazadas.`); } };
  const listarLotes = async () => { const d = await llamar(`${base}/estados/saldos/lotes?${q("")}`); if (d) setLotes(d.lotes); };
  const conciliar = async (id: number) => { const d = await llamar(`${base}/estados/saldos/lotes/${id}/conciliar?${q("")}`); if (d) setConc(x => ({ ...x, [id]: d.coincide ? "COINCIDE" : "NO COINCIDE" })); };
  const revertirLoteUi = async (id: number) => { const motivo = window.prompt("Motivo del reverso (obligatorio):") ?? ""; const d = await post(`saldos/lotes/${id}/revertir`, { motivo }); if (d) { await listarLotes(); setMsg(`Lote #${id} revertido.`); } };
  const edit = (id: number, p: Partial<Cuenta>) => setCuentas(cs => cs.map(c => c.cuentaId === id ? { ...c, ...p } : c));
  const lista = entidades.filter(e => e.activa);
  return <main className="est space-y-4 p-4" data-testid="estados-main"><style>{`
    .est table{border-collapse:collapse;width:100%;max-width:960px;font-size:.875rem}
    .est td,.est th{padding:.3rem .6rem;border-bottom:1px solid var(--border);text-align:left}
    .est thead th{background:var(--thead);color:var(--muted);font-weight:600}
    .est th[colspan]{text-align:right}
    .est .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
    .est tr:has(> th) td,.est tr > th{font-weight:700}
    .est button,.est a.btn{border:1px solid var(--border);background:var(--panel);color:var(--text);border-radius:.5rem;padding:.3rem .8rem;cursor:pointer;text-decoration:none;font-size:.875rem}
    .est button:hover:not(:disabled),.est a.btn:hover{background:var(--fila-hover)}
    .est button:disabled{opacity:.45;cursor:not-allowed}
    .est button[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#fff}
    .est button[data-primario],.est a.btn[data-primario]{background:var(--accent);border-color:var(--accent);color:#fff}
    .est button[data-peligro]{border-color:#ef4444;color:#ef4444}
    .est [role="alert"]{border:1px solid var(--danger);border-radius:.5rem;padding:.4rem .7rem}
    .est [role="status"]{border:1px solid var(--accent);border-radius:.5rem;padding:.4rem .7rem}
    .est .vacio{color:var(--muted);font-style:italic}
    .est h3{margin-top:1rem;font-weight:700} .est h4{margin-top:.5rem;color:var(--muted);font-weight:600}
    @media print{nav,header,aside,.no-imprimir{display:none!important} .est{color:#000;background:#fff} .est td,.est th{border-bottom:1px solid #999;color:#000} .est thead th{background:#eee;color:#000}}
  `}</style>
    <h1 className="text-2xl font-semibold">Estados financieros</h1>
    {!entidad && <p className="vacio">Selecciona una entidad para consultar estados, cierre y saldos iniciales.</p>}
    <p className="text-sm no-imprimir">Clasificación y presentación configurables, de laboratorio: no están homologadas con Milenium ni aprobadas por Contabilidad.</p>
    <div className="no-imprimir flex flex-wrap gap-2 items-end">
      <label>Entidad <select data-testid="entidad" value={entidad} onChange={e => { setEntidad(e.target.value); setEstado(null); setCmp(null); }}><option value="">Seleccionar</option>{lista.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}</select></label>
      {["estados", "comparar", "comparativo", "guardados", "clasificacion", "cierre", "saldos"].map(t => <button key={t} type="button" data-testid={`tab-${t}`} aria-pressed={tab === t} onClick={() => { setTab(t); setError(""); setMsg(""); if (entidad && t === "guardados") void listar(); if (entidad && t === "clasificacion") void cargarClas(); if (entidad && t === "cierre") void listarCierres(); if (entidad && t === "saldos") void listarLotes(); }}>{{ estados: "Estados", comparar: "Comparar", comparativo: "Comparativo de períodos", guardados: "Guardados", clasificacion: "Clasificación", cierre: "Cierre", saldos: "Saldos iniciales" }[t]}</button>)}
    </div>
    {error && <p role="alert" data-testid="error">{error}</p>}{msg && <p role="status" data-testid="msg">{msg}</p>}
    {entidad && (tab === "estados" || tab === "comparar") && <div className="no-imprimir flex flex-wrap gap-2 items-end">
      <label>Estado <select data-testid="tipo" value={tipo} onChange={e => { setTipo(e.target.value); setEstado(null); }}>{TIPOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      <label>Desde <input data-testid="desde" type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input data-testid="hasta" type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      {tab === "comparar" && <><label>Comparar con desde <input data-testid="bdesde" type="date" value={bd} onChange={e => setBd(e.target.value)} /></label><label>hasta <input data-testid="bhasta" type="date" value={bh} onChange={e => setBh(e.target.value)} /></label><button type="button" data-testid="comparar" data-primario="" disabled={ocupado} onClick={comparar}>Comparar</button></>}
      {tab === "estados" && <><button type="button" data-testid="consultar" data-primario="" disabled={ocupado || !desde || !hasta} onClick={consultar}>Consultar</button>
        {estado && <><a className="btn" data-testid="xlsx" href={`${base}/estados/vivo?${q(`tipo=${tipo}&desde=${desde}&hasta=${hasta}&formato=xlsx`)}`}>Excel</a><button type="button" data-testid="imprimir" onClick={() => window.print()}>Imprimir</button><button type="button" data-testid="guardar-estado" data-primario="" disabled={ocupado} onClick={guardar}>Guardar estado</button></>}</>}
    </div>}
    {tab === "estados" && estado && <VistaEstado e={estado} />}
    {tab === "comparar" && cmp && <table data-testid="comparacion"><thead><tr><th>Concepto</th><th>Período A</th><th>Período B</th><th>Diferencia</th><th>%</th></tr></thead><tbody>{cmp.map(l => <tr key={l.clave}><td>{l.clave}</td><td className="num">{mon(l.a)}</td><td className="num">{mon(l.b)}</td><td className="num">{mon(l.diferencia)}</td><td className="num">{l.porcentaje ?? "—"}</td></tr>)}</tbody></table>}
    {tab === "comparativo" && entidad && <div data-testid="panel-comparativo" className="space-y-2">
      <p className="text-sm">Compara períodos con estado guardado y vigente; los períodos sin constancia se listan sin cifras y con su motivo. No se mezclan cálculos en vivo con constancias.</p>
      <div className="no-imprimir flex flex-wrap gap-2 items-end">
        <label>Estado <select aria-label="Estado del comparativo" value={tipo} onChange={e => { setTipo(e.target.value); setComp(null); }}>{TIPOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        {rangos.map((r, i) => <span key={i} className="flex gap-1 items-end"><label>Período {i + 1} desde <input aria-label={`Período ${i + 1} desde`} type="date" value={r.desde} onChange={e => setRangos(rangos.map((x, j) => j === i ? { ...x, desde: e.target.value } : x))} /></label><label>hasta <input aria-label={`Período ${i + 1} hasta`} type="date" value={r.hasta} onChange={e => setRangos(rangos.map((x, j) => j === i ? { ...x, hasta: e.target.value } : x))} /></label></span>)}
        {rangos.length < 12 && <button type="button" onClick={() => setRangos([...rangos, { desde: "", hasta: "" }])}>Agregar período</button>}
        <button type="button" data-primario="" disabled={ocupado || qPeriodos.split(",").filter(Boolean).length < 2} onClick={comparativo}>Generar comparativo</button>
        {comp && <a className="btn" href={`${base}/estados/comparativo?${q(`tipo=${tipo}&periodos=${qPeriodos}&formato=csv`)}`}>Exportar CSV</a>}
      </div>
      {comp && <>
        <p role="status">{comp.completo ? "Todos los períodos están acreditados." : `Acreditados ${comp.acreditados} de ${comp.periodos.length}: los demás se muestran sin cifras.`} {comp.etiqueta}</p>
        <table data-testid="comparativo-tabla"><caption>Comparativo de períodos acreditados</caption><thead><tr><th scope="col">Concepto</th>{comp.periodos.map((p, i) => <th scope="col" key={i}>{p.desde} a {p.hasta}<br />{p.acreditado ? <span title={p.huella ?? ""}>Estado #{p.estadoId} · huella {String(p.huella).slice(0, 8)}</span> : <span>Sin cifras: {p.motivo}</span>}</th>)}</tr></thead>
          <tbody>{comp.lineas.map(l => <tr key={l.concepto}><td>{l.concepto}</td>{l.valores.map((v, i) => <td className="num" key={i}>{v == null ? "—" : mon(v)}{l.variaciones[i] != null && i > 0 ? <small> (Δ {mon(l.variaciones[i])})</small> : null}</td>)}</tr>)}</tbody></table>
        <p className="text-sm">Trazabilidad: cada columna cita el estado guardado y su huella; verifíquelo en la pestaña «Guardados». El detalle por centro de costo está en la pantalla de Centros de costo (concilia con el Estado de Resultados).</p>
      </>}
    </div>}
    {tab === "guardados" && entidad && guardados.length === 0 && <p className="vacio">Todavía no hay estados guardados para esta entidad.</p>}
    {tab === "guardados" && entidad && guardados.length > 0 && <table data-testid="guardados"><thead><tr><th>#</th><th>Estado</th><th>Período</th><th>Huella</th><th>Integridad</th></tr></thead><tbody>{guardados.map(g => <tr key={g.id}><td>{g.id}</td><td>{g.tipo}</td><td>{g.desde} a {g.hasta}</td><td title={g.huella}>{g.huella.slice(0, 10)}…</td><td><button type="button" data-testid={`verificar-${g.id}`} onClick={() => verificar(g.id)}>Verificar</button> <span data-testid={`integridad-${g.id}`}>{verif[g.id] ?? ""}</span></td></tr>)}</tbody></table>}

    {tab === "cierre" && entidad && <div data-testid="panel-cierre" className="space-y-2">
      <p className="text-sm">Cierre contable de laboratorio: las reglas definitivas las aprueba Contabilidad. El cierre del período (estado) lo opera el control de períodos.</p>
      <div className="flex flex-wrap gap-2 items-end"><label>Tipo <select data-testid="tipo-cierre" value={tipoCierre} onChange={e => { setTipoCierre(e.target.value); setPre(null); }}><option value="ANUAL">Anual</option><option value="MENSUAL">Mensual</option></select></label>
        <label>Desde <input data-testid="cdesde" type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label><label>Hasta <input data-testid="chasta" type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
        <button type="button" data-testid="precierre" data-primario="" disabled={ocupado || !desde || !hasta} onClick={verPre}>Validar precierre</button>
        <button type="button" data-testid="ejecutar-cierre" data-primario="" disabled={ocupado || !pre?.puedeCerrar} onClick={() => cerrar(false)}>Ejecutar cierre ordinario (sin acreditación)</button>
        {tipoCierre === "ANUAL" && <button type="button" data-testid="ver-apertura" disabled={ocupado || !hasta} onClick={verApertura}>Ver saldos de apertura</button>}</div>
      {pre && <div data-testid="precierre-resultado"><p>Resultado del período: <strong data-testid="precierre-resultado-importe">{mon(pre.resultado)}</strong>{pre.yaCerrado ? " · ya cerrado" : ""}</p>
        {pre.bloqueantes.map(b => <p key={b.codigo + b.mensaje} role="alert" data-testid={`bloqueante-${b.codigo}`}>⛔ {b.mensaje}</p>)}{pre.advertencias.map(b => <p key={b.codigo} data-testid={`advertencia-${b.codigo}`}>⚠ {b.mensaje}</p>)}
        {pre.bloqueantes.length === 0 && !pre.yaCerrado && <p data-testid="precierre-ok">Sin hallazgos bloqueantes.</p>}</div>}
      <CierreAcreditablePanel slug={slug} entidad={entidad} base={base} desde={desde} hasta={hasta} tipoCierre={tipoCierre} ocupado={ocupado} refresco={cierres.map(c => `${c.id}:${c.estado}`).join("|")} autId={autId} setAutId={setAutId} autAdic={autAdic} setAutAdic={setAutAdic} motivoReap={motivoReap} setMotivoReap={setMotivoReap}
        onGenerar={() => void cerrar(true)} onRevertir={id => void revertir(id)} />
      {apertura && <div data-testid="apertura"><h3>Saldos de apertura del ejercicio siguiente (derivados)</h3>{apertura.cierreId === null ? <p>No hay un cierre anual vigente que abra esa fecha.</p> : <><table><tbody>{apertura.saldos.map(l => <tr key={l.codigo}><td>{l.codigo} {l.nombre}</td><td className="num">{mon(l.debe)}</td><td className="num">{mon(l.haber)}</td></tr>)}<tr><th>Total</th><th className="num" data-testid="apertura-debe">{mon(apertura.totalDebe)}</th><th className="num" data-testid="apertura-haber">{mon(apertura.totalHaber)}</th></tr></tbody></table>
        <button type="button" data-testid="verificar-apertura" onClick={verifApertura}>Verificar contra el libro</button> <span data-testid="apertura-verificacion">{verifAp}</span></>}</div>}
      {cierres.length === 0 && <p className="vacio">Esta entidad todavía no tiene cierres.</p>}<table data-testid="cierres"><thead><tr><th>#</th><th>Tipo</th><th>Período</th><th>Estado</th><th>Cierre</th><th>Resultado</th><th /></tr></thead><tbody>{cierres.map(c => <tr key={c.id}><td>{c.id}</td><td>{c.tipo}</td><td>{c.desde} a {c.hasta}</td><td data-testid={`cierre-estado-${c.id}`}>{c.estado}</td><td data-testid={`cierre-tipo-${c.id}`}>{Number(c.acreditable) ? "Acreditable" : "Ordinario (no acredita)"}</td><td className="num">{c.resultado ? mon(c.resultado) : "—"}</td><td>{c.estado === "EJECUTADO" && <button type="button" data-peligro="" data-testid={`revertir-cierre-${c.id}`} onClick={() => revertir(c.id)}>Reabrir (revertir)</button>}</td></tr>)}</tbody></table></div>}
    {tab === "saldos" && entidad && <div data-testid="panel-saldos" className="space-y-2">
      <p className="text-sm">Formato sintético de laboratorio «SINTETICO-SALDOS-1» (JSON). No es el formato de Milenium.</p>
      <textarea data-testid="archivo-saldos" rows={8} cols={90} value={archivo} onChange={e => { setArchivo(e.target.value); setPrev(null); }} placeholder='{"formato":"SINTETICO-SALDOS-1","entidad":"A","moneda":"GTQ","fechaCorte":"2026-01-01","lineas":[{"cuenta":"1101","debe":"100.00","haber":"0"}]}' />
      <div className="flex gap-2"><button type="button" data-testid="previsualizar" data-primario="" disabled={ocupado || !archivo.trim()} onClick={vistaPrevia}>Vista previa</button><button type="button" data-testid="importar" data-primario="" disabled={ocupado || !prev?.puedeImportar} onClick={importar}>Importar</button></div>
      {prev && <div data-testid="vista-previa"><p>Aceptadas {prev.aceptadas} · rechazadas <span data-testid="prev-rechazadas">{prev.rechazadas}</span> · debe {mon(prev.totalDebe)} · haber {mon(prev.totalHaber)}{prev.yaImportado ? " · YA IMPORTADO" : ""}</p>{prev.bloqueantes.map(b => <p key={b.codigo} role="alert">⛔ {b.mensaje}</p>)}
        <table><thead><tr><th>#</th><th>Cuenta</th><th>Mapeo</th><th>Debe</th><th>Haber</th><th>Estado</th></tr></thead><tbody>{prev.lineas.map(l => <tr key={l.n}><td>{l.n}</td><td>{l.cuenta}</td><td>{l.nombre ?? "—"}</td><td className="num">{l.debe}</td><td className="num">{l.haber}</td><td>{l.estado}{l.motivo ? ` · ${l.motivo}` : ""}</td></tr>)}</tbody></table></div>}
      {lotes.length === 0 && <p className="vacio">Todavía no se han importado saldos iniciales.</p>}<table data-testid="lotes"><thead><tr><th>Lote</th><th>Corte</th><th>Estado</th><th>Líneas</th><th>Rechazadas</th><th>Total</th><th /></tr></thead><tbody>{lotes.map(l => <tr key={l.id}><td>{l.id}</td><td>{l.fechaCorte}</td><td data-testid={`lote-estado-${l.id}`}>{l.estado}</td><td>{l.lineas}</td><td>{l.rechazadas}</td><td className="num">{mon(l.totalDebe)}</td>
        <td><button type="button" data-testid={`conciliar-${l.id}`} onClick={() => conciliar(l.id)}>Conciliar</button> <span data-testid={`conciliacion-${l.id}`}>{conc[l.id] ?? ""}</span>{l.estado === "IMPORTADO" && <button type="button" data-peligro="" data-testid={`revertir-lote-${l.id}`} onClick={() => revertirLoteUi(l.id)}>Revertir</button>}</td></tr>)}</tbody></table></div>}
    {tab === "clasificacion" && entidad && <div><table data-testid="clasificacion"><thead><tr><th>Cuenta</th><th>Grupo</th><th>Sección</th><th>Efectivo</th><th>Categoría de flujo</th></tr></thead><tbody>{cuentas.map(c => <tr key={c.cuentaId}><td>{c.codigo} {c.nombre}</td>
      <td><select data-testid={`grupo-${c.codigo}`} value={c.grupo ?? ""} onChange={e => edit(c.cuentaId, { grupo: e.target.value || null })}><option value="">—</option>{GRUPOS.map(g => <option key={g}>{g}</option>)}</select></td>
      <td><input data-testid={`seccion-${c.codigo}`} value={c.seccion ?? ""} onChange={e => edit(c.cuentaId, { seccion: e.target.value })} /></td>
      <td><input type="checkbox" checked={c.esEfectivo} onChange={e => edit(c.cuentaId, { esEfectivo: e.target.checked })} /></td>
      <td><select value={c.flujoCategoria ?? ""} onChange={e => edit(c.cuentaId, { flujoCategoria: e.target.value || null })}>{FLUJOS.map(f => <option key={f} value={f}>{f || "—"}</option>)}</select></td></tr>)}</tbody></table>
      <button type="button" data-testid="guardar-clasificacion" data-primario="" disabled={ocupado} onClick={guardarClas}>Guardar clasificación</button></div>}
  </main>;
}
