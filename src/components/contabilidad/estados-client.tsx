"use client";
import { useCallback, useEffect, useState } from "react";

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
  const q = (extra: string) => `entidad=${entidad}&${extra}`;
  const llamar = useCallback(async (url: string, init?: RequestInit) => { setError(""); setMsg(""); setOcupado(true); try { const r = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } }); const d = await r.json().catch(() => ({})); if (!r.ok) { setError(d.error ?? "No se pudo completar la operación."); return null; } return d; } finally { setOcupado(false); } }, []);
  useEffect(() => { fetch(`${base}/reportes/opciones`, { cache: "no-store" }).then(r => r.json()).then(d => setEntidades(d.entidades ?? [])).catch(() => setError("No se pudieron cargar las entidades.")); }, [base]);
  const consultar = async () => { setEstado(null); setCmp(null); const d = await llamar(`${base}/estados/vivo?${q(`tipo=${tipo}&desde=${desde}&hasta=${hasta}`)}`); if (d) setEstado(d); };
  const comparar = async () => { setCmp(null); const d = await llamar(`${base}/estados/comparar?${q(`tipo=${tipo}&adesde=${desde}&ahasta=${hasta}&bdesde=${bd}&bhasta=${bh}`)}`); if (d) setCmp(d.lineas); };
  const guardar = async () => { const d = await llamar(`${base}/estados/guardados?${q("")}`, { method: "POST", body: JSON.stringify({ tipo, desde, hasta }) }); if (d) setMsg(d.reutilizado ? `Ya existía el estado #${d.id} con el mismo contenido.` : `Estado #${d.id} guardado.`); };
  const listar = async () => { const d = await llamar(`${base}/estados/guardados?${q("")}`); if (d) setGuardados(d.estados); };
  const verificar = async (id: number) => { const d = await llamar(`${base}/estados/guardados/${id}?${q("verificar=1")}`); if (d) setVerif(v => ({ ...v, [id]: d.estado })); };
  const cargarClas = async () => { const d = await llamar(`${base}/estados/clasificacion?${q("")}`); if (d) setCuentas(d.cuentas); };
  const guardarClas = async () => { const items = cuentas.filter(c => c.grupo && c.seccion).map(c => ({ cuentaId: c.cuentaId, grupo: c.grupo, seccion: c.seccion, orden: c.orden ?? 0, esEfectivo: c.esEfectivo, flujoCategoria: c.flujoCategoria || null })); const d = await llamar(`${base}/estados/clasificacion?${q("")}`, { method: "PUT", body: JSON.stringify({ items }) }); if (d) setMsg(`Clasificación guardada (${d.guardadas} cuentas).`); };
  const edit = (id: number, p: Partial<Cuenta>) => setCuentas(cs => cs.map(c => c.cuentaId === id ? { ...c, ...p } : c));
  const lista = entidades.filter(e => e.activa);
  return <main className="space-y-4 p-4" data-testid="estados-main"><style>{`@media print{nav,header,.no-imprimir{display:none!important}} .num{text-align:right;font-variant-numeric:tabular-nums} table{border-collapse:collapse} td,th{padding:2px 8px}`}</style>
    <h1 className="text-2xl font-semibold">Estados financieros</h1>
    <p className="text-sm no-imprimir">Clasificación y presentación configurables, de laboratorio: no están homologadas con Milenium ni aprobadas por Contabilidad.</p>
    <div className="no-imprimir flex flex-wrap gap-2 items-end">
      <label>Entidad <select data-testid="entidad" value={entidad} onChange={e => { setEntidad(e.target.value); setEstado(null); setCmp(null); }}><option value="">Seleccionar</option>{lista.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}</select></label>
      {["estados", "comparar", "guardados", "clasificacion"].map(t => <button key={t} type="button" data-testid={`tab-${t}`} aria-pressed={tab === t} onClick={() => { setTab(t); setError(""); setMsg(""); if (entidad && t === "guardados") void listar(); if (entidad && t === "clasificacion") void cargarClas(); }}>{{ estados: "Estados", comparar: "Comparar", guardados: "Guardados", clasificacion: "Clasificación" }[t]}</button>)}
    </div>
    {error && <p role="alert" data-testid="error">{error}</p>}{msg && <p role="status" data-testid="msg">{msg}</p>}
    {entidad && (tab === "estados" || tab === "comparar") && <div className="no-imprimir flex flex-wrap gap-2 items-end">
      <label>Estado <select data-testid="tipo" value={tipo} onChange={e => { setTipo(e.target.value); setEstado(null); }}>{TIPOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
      <label>Desde <input data-testid="desde" type="date" value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input data-testid="hasta" type="date" value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      {tab === "comparar" && <><label>Comparar con desde <input data-testid="bdesde" type="date" value={bd} onChange={e => setBd(e.target.value)} /></label><label>hasta <input data-testid="bhasta" type="date" value={bh} onChange={e => setBh(e.target.value)} /></label><button type="button" data-testid="comparar" disabled={ocupado} onClick={comparar}>Comparar</button></>}
      {tab === "estados" && <><button type="button" data-testid="consultar" disabled={ocupado || !desde || !hasta} onClick={consultar}>Consultar</button>
        {estado && <><a data-testid="xlsx" href={`${base}/estados/vivo?${q(`tipo=${tipo}&desde=${desde}&hasta=${hasta}&formato=xlsx`)}`}>Excel</a><button type="button" data-testid="imprimir" onClick={() => window.print()}>Imprimir</button><button type="button" data-testid="guardar-estado" disabled={ocupado} onClick={guardar}>Guardar estado</button></>}</>}
    </div>}
    {tab === "estados" && estado && <VistaEstado e={estado} />}
    {tab === "comparar" && cmp && <table data-testid="comparacion"><thead><tr><th>Concepto</th><th>Período A</th><th>Período B</th><th>Diferencia</th><th>%</th></tr></thead><tbody>{cmp.map(l => <tr key={l.clave}><td>{l.clave}</td><td className="num">{mon(l.a)}</td><td className="num">{mon(l.b)}</td><td className="num">{mon(l.diferencia)}</td><td className="num">{l.porcentaje ?? "—"}</td></tr>)}</tbody></table>}
    {tab === "guardados" && entidad && <table data-testid="guardados"><thead><tr><th>#</th><th>Estado</th><th>Período</th><th>Huella</th><th>Integridad</th></tr></thead><tbody>{guardados.map(g => <tr key={g.id}><td>{g.id}</td><td>{g.tipo}</td><td>{g.desde} a {g.hasta}</td><td title={g.huella}>{g.huella.slice(0, 10)}…</td><td><button type="button" data-testid={`verificar-${g.id}`} onClick={() => verificar(g.id)}>Verificar</button> <span data-testid={`integridad-${g.id}`}>{verif[g.id] ?? ""}</span></td></tr>)}</tbody></table>}
    {tab === "clasificacion" && entidad && <div><table data-testid="clasificacion"><thead><tr><th>Cuenta</th><th>Grupo</th><th>Sección</th><th>Efectivo</th><th>Categoría de flujo</th></tr></thead><tbody>{cuentas.map(c => <tr key={c.cuentaId}><td>{c.codigo} {c.nombre}</td>
      <td><select data-testid={`grupo-${c.codigo}`} value={c.grupo ?? ""} onChange={e => edit(c.cuentaId, { grupo: e.target.value || null })}><option value="">—</option>{GRUPOS.map(g => <option key={g}>{g}</option>)}</select></td>
      <td><input data-testid={`seccion-${c.codigo}`} value={c.seccion ?? ""} onChange={e => edit(c.cuentaId, { seccion: e.target.value })} /></td>
      <td><input type="checkbox" checked={c.esEfectivo} onChange={e => edit(c.cuentaId, { esEfectivo: e.target.checked })} /></td>
      <td><select value={c.flujoCategoria ?? ""} onChange={e => edit(c.cuentaId, { flujoCategoria: e.target.value || null })}>{FLUJOS.map(f => <option key={f} value={f}>{f || "—"}</option>)}</select></td></tr>)}</tbody></table>
      <button type="button" data-testid="guardar-clasificacion" disabled={ocupado} onClick={guardarClas}>Guardar clasificación</button></div>}
  </main>;
}
