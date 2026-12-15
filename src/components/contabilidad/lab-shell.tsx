"use client";
import { useEffect, useState, type ReactNode } from "react";
import { libroUnicoActivo } from "@/lib/contabilidad/seleccion-libro";
import { CLASE_BOTON, CLASE_CAMPO, leer, type Entidad } from "./tesoreria-comun";

export type ContextoLab = { slug: string; entidad: string; raiz: string; q: string };
/**
 * Carcasa común de las pantallas de laboratorio de Contabilidad (MIL-ACEL-09): título, entidad fiscal, pestañas y reglas de impresión.
 * La entidad se valida en el servidor; aquí solo se elige entre las disponibles para el usuario.
 */
export function LabShell({ slug, titulo, descripcion, tabs, children }: { slug: string; titulo: string; descripcion: string; tabs: readonly string[]; children: (ctx: ContextoLab, tab: string, irA: (t: string) => void) => ReactNode }) {
  const [entidades, setEntidades] = useState<Entidad[] | null>(null), [entidad, setEntidad] = useState(""), [error, setError] = useState(""), [tab, setTab] = useState<string>(tabs[0]);
  const raiz = `/api/empresas/${encodeURIComponent(slug)}/contabilidad`;
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${raiz}/bancos`, { cache: "no-store", signal: ac.signal }).then(leer).then(d => { if (!ac.signal.aborted) { setEntidades(d.entidades); setEntidad(libroUnicoActivo(d.entidades)); } }).catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [raiz]);
  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">{titulo}</h1>
    <p>{descripcion}</p>
    <p className="print:hidden"><a className="underline" href={`/e/${encodeURIComponent(slug)}/contabilidad`}>Volver a Contabilidad</a></p>
    {error ? <p role="alert">{error}</p> : entidades === null ? <p role="status">Cargando entidades…</p> : !entidades.length ? <p>No hay entidades disponibles.</p> : <>
      <label className="print:hidden">Entidad fiscal <select aria-label="Entidad fiscal" value={entidad} onChange={e => setEntidad(e.target.value)} className={CLASE_CAMPO}>
        <option value="">Seleccionar entidad</option>{entidades.map(e => <option key={e.id} value={e.id}>{e.codigo} — {e.nombre}</option>)}
      </select></label>
      {entidad && <div className="space-y-4" key={entidad}>
        <div role="tablist" aria-label={`Secciones de ${titulo}`} className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-2 print:hidden">
          {tabs.map(t => <button key={t} role="tab" aria-selected={tab === t} className={`${CLASE_BOTON} ${tab === t ? "border-b-2 border-b-current font-semibold underline" : ""}`} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        {children({ slug, entidad, raiz, q: `entidad=${entidad}` }, tab, setTab)}
      </div>}
    </>}
  </div>;
}
/** Petición JSON con manejo uniforme: devuelve los datos o lanza Error con el mensaje del servidor. */
export const api = (url: string, init?: { method?: string; body?: unknown }) => fetch(url, { cache: "no-store", method: init?.method ?? "GET", headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" }, body: init?.body === undefined ? undefined : JSON.stringify(init.body) }).then(leer);
