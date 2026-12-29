"use client";
import { fetchConReintento } from "@/lib/fetch-reintento";
import { useEffect, useState, type ReactNode } from "react";
import { libroUnicoActivo } from "@/lib/contabilidad/seleccion-libro";
import { CLASE_CAMPO, leer, type Entidad } from "./tesoreria-comun";
import { PestanasAgrupadas, type GrupoPestanas } from "./pestanas-agrupadas";

export type ContextoLab = { slug: string; entidad: string; raiz: string; q: string };
/**
 * Carcasa común de las pantallas de laboratorio de Contabilidad (MIL-ACEL-09): título, entidad fiscal, pestañas y reglas de impresión.
 * La entidad se valida en el servidor; aquí solo se elige entre las disponibles para el usuario.
 */
export function LabShell({ slug, titulo, descripcion, tabs, grupos, children }: { slug: string; titulo: string; descripcion: string; tabs: readonly string[]; grupos?: readonly GrupoPestanas[]; children: (ctx: ContextoLab, tab: string, irA: (t: string) => void) => ReactNode }) {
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
        <PestanasAgrupadas etiqueta={`Secciones de ${titulo}`} tabs={tabs} grupos={grupos} activa={tab} onSelect={setTab} />
        {children({ slug, entidad, raiz, q: `entidad=${entidad}` }, tab, setTab)}
      </div>}
    </>}
  </div>;
}
/** Petición JSON con manejo uniforme: devuelve los datos o lanza Error con el mensaje del servidor. */
/** B10: ante un 503 de saturación reintenta (máx. 3, espera progresiva) SOLO lecturas y escrituras con clave de idempotencia; el resto muestra el mensaje claro del servidor. */
export const api = (url: string, init?: { method?: string; body?: unknown }) => fetchConReintento(url, { cache: "no-store", method: init?.method ?? "GET", headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" }, body: init?.body === undefined ? undefined : JSON.stringify(init.body) }).then(r => leer(r.respuesta));
