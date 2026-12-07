"use client";

import { useState } from "react";

type Fila = { moneda: string; facturas: number; total: string; cobrado: string; anticipado: string; pendiente: string };

export function FinanzasViajesPanel({ slug, filtros }: { slug: string; filtros: string }) {
  const [entidad, setEntidad] = useState("");
  const [resultado, setResultado] = useState<{ consulta: string; filas: Fila[]; nota: string } | null>(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const params = new URLSearchParams(filtros);
  params.set("entidad", entidad);
  const consulta = params.toString();
  const base = `/api/empresas/${slug}/tms/reportes/viajes/finanzas`;
  async function cargar() {
    setError(""); setResultado(null); setCargando(true);
    try {
      const r = await fetch(`${base}?${consulta}`, { cache: "no-store" });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "No se pudo consultar.");
      setResultado({ consulta, filas: data.totales, nota: data.nota });
    } catch (e) { setError(e instanceof Error ? e.message : "Error de conexión."); }
    finally { setCargando(false); }
  }
  const vigente = resultado?.consulta === consulta ? resultado : null;
  return <section className="space-y-2 rounded border border-[var(--border)] p-3" aria-label="Finanzas de viajes">
    <h3 className="font-semibold">Facturas vinculadas · laboratorio</h3>
    <label>Entidad fiscal <input className="w-28 rounded border p-1" type="number" min="1" value={entidad} onChange={e => setEntidad(e.target.value)} /></label>{" "}
    <button type="button" className="rounded border px-2 py-1" disabled={!entidad || cargando} onClick={cargar}>Consultar</button>
    {error && <p role="alert">{error}</p>}
    {resultado && !vigente && <p>Los filtros cambiaron; consulta de nuevo para actualizar.</p>}
    {vigente && <>
      <p className="text-xs">{vigente.nota}</p>
      <div className="overflow-auto"><table className="w-full text-sm"><thead><tr><th>Moneda</th><th>Facturas únicas</th><th>Facturado</th><th>Cobros ordinarios</th><th>Anticipos aplicados</th><th>Saldo pendiente</th></tr></thead>
        <tbody>{vigente.filas.map(f => <tr key={f.moneda}><td>{f.moneda}</td><td>{f.facturas}</td><td>{f.total}</td><td>{f.cobrado}</td><td>{f.anticipado}</td><td>{f.pendiente}</td></tr>)}</tbody></table></div>
      {!vigente.filas.length && <p>No hay facturas vinculadas en esta entidad y filtro.</p>}
      <p><a href={`${base}?${consulta}&formato=xlsx`}>Exportar Excel</a>{" · "}<a href={`${base}?${consulta}&formato=pdf`}>Exportar PDF</a></p>
    </>}
  </section>;
}
