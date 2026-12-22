"use client";
import { useState } from "react";
import { api } from "./lab-shell";
import { Aviso, CLASE_BOTON, CLASE_CAMPO, CLASE_NUM, CLASE_TABLA, CLASE_TH, fmtMonto } from "./tesoreria-comun";

type Col = { empresaId: number; entidadId: number; codigo: string; nombre: string; configurada: boolean; configHuella: string; desde: string; hasta: string };
type Resp = { tipo: string; modo: string; desde: string; hasta: string; etiqueta: string; columnas: Col[]; lineas: { concepto: string; valores: (string | null)[]; enTodas: boolean }[];
  agregado: { etiqueta: string; lineas: { concepto: string; total: string }[]; noAgregables: { concepto: string; presenteEn: string[] }[] } | null; compatibilidad: { moneda: string; periodo: string; clasificacion: string; compatible: boolean } | null };
const TIPOS = [["ESTADO_RESULTADOS", "Estado de resultados"], ["BALANCE_GENERAL", "Balance general"], ["CAMBIOS_PATRIMONIO", "Cambios en el patrimonio"], ["FLUJO_EFECTIVO", "Flujo de efectivo"]];
const MODOS = [["INDIVIDUAL", "Comparación individual (lado a lado)"], ["AGREGACION_INFORMATIVA", "Agregación informativa (suma simple)"], ["CONSOLIDACION", "Consolidación con eliminaciones"]];

export function EstadosEntreEntidadesPantalla({ slug }: { slug: string }) {
  const raiz = `/api/empresas/${encodeURIComponent(slug)}/contabilidad/estados-entre-entidades`;
  const [tipo, setTipo] = useState("ESTADO_RESULTADOS"), [modo, setModo] = useState("INDIVIDUAL"), [desde, setDesde] = useState(""), [hasta, setHasta] = useState(""), [ents, setEnts] = useState(""), [concepto, setConcepto] = useState("");
  const [r, setR] = useState<Resp | null>(null), [error, setError] = useState(""), [bloqueo, setBloqueo] = useState("");
  const qs = (extra = "") => `tipo=${tipo}&desde=${desde}&hasta=${hasta}&entidades=${encodeURIComponent(ents.replace(/\s+/g, ""))}&modo=${modo}${concepto.trim() ? `&concepto=${encodeURIComponent(concepto.trim())}` : ""}${extra}`;
  async function consultar() {
    setError(""); setBloqueo(""); setR(null);
    try { setR(await api(`${raiz}?${qs()}`)); } catch (e) { const c = (e as { codigo?: string }).codigo ?? ""; if (c === "CONSOLIDACION_BLOQUEADA" || c === "AGREGACION_NO_COMPATIBLE") setBloqueo(`${c}: ${(e as Error).message}`); else setError(`${c} ${(e as Error).message}`.trim()); }
  }
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Estados financieros entre entidades (laboratorio)</h1>
    <p>Compara el mismo estado de varias entidades que usted elige expresamente. Cada entidad exige su propia autorización fiscal de consulta. La comparación individual no suma nada; la agregación informativa suma conceptos comunes y NO es una consolidación (sin eliminaciones ni conversión de moneda).</p>
    <p className="print:hidden"><a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad`}>Volver a Contabilidad</a></p>
    <Aviso error={error} ok="" />
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label>Estado <select data-testid="ee-tipo" className={CLASE_CAMPO} value={tipo} onChange={e => setTipo(e.target.value)}>{TIPOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label>Modo <select data-testid="ee-modo" className={CLASE_CAMPO} value={modo} onChange={e => setModo(e.target.value)}>{MODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <label>Desde <input data-testid="ee-desde" type="date" className={CLASE_CAMPO} value={desde} onChange={e => setDesde(e.target.value)} /></label>
      <label>Hasta <input data-testid="ee-hasta" type="date" className={CLASE_CAMPO} value={hasta} onChange={e => setHasta(e.target.value)} /></label>
      <label>Entidades (empresa:entidad, separadas por coma) <input data-testid="ee-entidades" className={CLASE_CAMPO} placeholder="1:10,1:11" value={ents} onChange={e => setEnts(e.target.value)} /></label>
      <label>Filtrar concepto <input data-testid="ee-concepto" className={CLASE_CAMPO} value={concepto} onChange={e => setConcepto(e.target.value)} /></label>
      <button data-testid="ee-consultar" className={CLASE_BOTON} disabled={!desde || !hasta || !ents.trim()} onClick={consultar}>Consultar</button>
      {r && modo !== "CONSOLIDACION" && <a data-testid="ee-excel" className={CLASE_BOTON} href={`${raiz}?${qs("&formato=xlsx")}`}>Exportar Excel</a>}
    </div>
    {bloqueo && <p data-testid="ee-bloqueo" role="note" className="rounded border border-[var(--border)] p-3">{bloqueo}</p>}
    {r && <>
      <p data-testid="ee-etiqueta" role="note">{r.etiqueta}</p>
      <div className={CLASE_TABLA}><table className="w-full text-left" data-testid="ee-tabla" aria-label="Estados entre entidades"><thead><tr><th className={CLASE_TH}>Concepto</th>{r.columnas.map(c => <th key={`${c.empresaId}:${c.entidadId}`} className={CLASE_TH}>{c.empresaId}:{c.entidadId} {c.codigo}</th>)}</tr></thead><tbody>
        {r.lineas.map(l => <tr key={l.concepto}><td>{l.concepto}</td>{l.valores.map((v, i) => <td key={i} className={CLASE_NUM}>{v == null ? "—" : fmtMonto(v)}</td>)}</tr>)}
      </tbody></table></div>
      {r.agregado && <section data-testid="ee-agregado" className="space-y-2"><h2 className="text-lg font-semibold">Agregación informativa</h2><p role="note">{r.agregado.etiqueta}</p>
        {r.compatibilidad && <p data-testid="ee-compat">Compatibilidad: moneda {r.compatibilidad.moneda} · período {r.compatibilidad.periodo} · clasificación {r.compatibilidad.clasificacion}</p>}
        <div className={CLASE_TABLA}><table className="w-full text-left" aria-label="Agregación informativa"><thead><tr><th className={CLASE_TH}>Concepto</th><th className={CLASE_TH}>Total</th></tr></thead><tbody>
          {r.agregado.lineas.map(l => <tr key={l.concepto}><td>{l.concepto}</td><td className={CLASE_NUM}>{fmtMonto(l.total)}</td></tr>)}</tbody></table></div>
        {r.agregado.noAgregables.length > 0 && <p data-testid="ee-noagregables">No agregables (no están en todas las entidades): {r.agregado.noAgregables.map(n => n.concepto).join("; ")}</p>}
      </section>}
      <section data-testid="ee-trazabilidad"><h2 className="text-lg font-semibold">Trazabilidad por entidad</h2><ul>{r.columnas.map(c => <li key={`${c.empresaId}:${c.entidadId}`}>{c.empresaId}:{c.entidadId} {c.nombre} · {c.desde} a {c.hasta} · clasificación {c.configurada ? "configurada" : "NO configurada"} · huella {c.configHuella.slice(0, 12)}</li>)}</ul></section>
    </>}
  </div>;
}
