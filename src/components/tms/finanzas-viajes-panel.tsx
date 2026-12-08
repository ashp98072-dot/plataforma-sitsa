"use client";

import { useEffect, useState } from "react";

type Fila = { moneda: string; facturas: number; total: string; cobrado: string; anticipado: string; pendiente: string };
type Factura = {numero:string;moneda:string;total:string;cobrado:string;anticipado:string;pendiente:string};

export function FinanzasViajesPanel({ slug, filtros }: { slug: string; filtros: string }) {
  const [entidad, setEntidad] = useState("");
  const [resultado, setResultado] = useState<{ consulta: string; filas: Fila[]; nota: string; facturas:Factura[];paginaDetalle:number;tamanoDetalle:number;totalDetalle:number } | null>(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(false);
  const [detalleAbierto, setDetalleAbierto] = useState(false);
  const [entidades, setEntidades] = useState<{id:number;codigo:string;nombre:string}[]>([]);
  const params = new URLSearchParams(filtros);
  params.set("entidad", entidad);
  const consulta = params.toString();
  const base = `/api/empresas/${slug}/tms/reportes/viajes/finanzas`;
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${base}?catalogo=1`, {signal:ac.signal,cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!ac.signal.aborted)setEntidades(d.entidades);}).catch(e=>{if(!ac.signal.aborted)setError(e.message);});
    return ()=>ac.abort();
  },[base]);
  async function cargar(paginaDetalle=1) {
    setError(""); setResultado(null); setCargando(true);
    try {
      const r = await fetch(`${base}?${consulta}&paginaDetalle=${paginaDetalle}`, { cache: "no-store" });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error ?? "No se pudo consultar.");
      setResultado({ consulta, filas: data.totales, nota: data.nota, facturas:data.facturas, paginaDetalle:data.paginaDetalle,tamanoDetalle:data.tamanoDetalle,totalDetalle:data.totalDetalle });
    } catch (e) { setError(e instanceof Error ? e.message : "Error de conexión."); }
    finally { setCargando(false); }
  }
  const vigente = resultado?.consulta === consulta ? resultado : null;
  return <section className="space-y-2 rounded border border-[var(--border)] p-3" aria-label="Finanzas de viajes">
    <h3 className="font-semibold">Facturas vinculadas · laboratorio</h3>
    <label>Entidad fiscal <select className="rounded-md border border-[var(--border)] bg-[var(--input)] px-3 py-2 text-[var(--text)]" value={entidad} onChange={e => setEntidad(e.target.value)}><option value="">Seleccionar libro autorizado</option>{entidades.map(e=><option key={e.id} value={e.id}>{e.codigo} · {e.nombre}</option>)}</select></label>{" "}
    <button type="button" className="rounded border px-2 py-1" disabled={!entidad || cargando} onClick={()=>cargar()}>Consultar</button>
    {error && <p role="alert">{error}</p>}
    {resultado && !vigente && <p>Los filtros cambiaron; consulta de nuevo para actualizar.</p>}
    {vigente && <>
      <p className="text-xs">{vigente.nota}</p>
      <div className="overflow-auto"><table className="w-full text-sm"><thead className="text-left"><tr><th>Moneda</th><th>Facturas únicas</th><th>Facturado</th><th>Cobros ordinarios</th><th>Anticipos aplicados</th><th>Saldo pendiente</th></tr></thead>
        <tbody>{vigente.filas.map(f => <tr className="border-t border-[var(--border)]" key={f.moneda}><td className="py-2 font-semibold">{f.moneda}</td><td>{f.facturas}</td><td>{f.total}</td><td>{f.cobrado}</td><td>{f.anticipado}</td><td className="font-semibold">{f.pendiente}</td></tr>)}</tbody></table></div>
      {!vigente.filas.length && <p>No hay facturas vinculadas en esta entidad y filtro.</p>}
      <details open={detalleAbierto} onToggle={e=>setDetalleAbierto(e.currentTarget.open)}><summary className="cursor-pointer font-medium">Detalle de facturas vinculadas</summary>
        <p>Los totales incluyen todas las facturas del filtro; cada consulta usa los saldos actuales.</p>
        <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Factura</th><th>Moneda</th><th>Facturado</th><th>Cobros</th><th>Anticipos</th><th>Saldo</th></tr></thead><tbody>{vigente.facturas.map((f,i)=><tr className="border-t border-[var(--border)]" key={i}><td>{f.numero}</td><td>{f.moneda}</td><td>{f.total}</td><td>{f.cobrado}</td><td>{f.anticipado}</td><td>{f.pendiente}</td></tr>)}</tbody></table></div>
        <div className="flex items-center gap-3"><button type="button" disabled={cargando||vigente.paginaDetalle<=1} onClick={()=>cargar(vigente.paginaDetalle-1)}>Anterior</button><span>Página {vigente.paginaDetalle} de {Math.max(1,Math.ceil(vigente.totalDetalle/vigente.tamanoDetalle))} · {vigente.totalDetalle} facturas</span><button type="button" disabled={cargando||vigente.paginaDetalle*vigente.tamanoDetalle>=vigente.totalDetalle} onClick={()=>cargar(vigente.paginaDetalle+1)}>Siguiente</button></div>
      </details>
      <p><a href={`${base}?${consulta}&formato=xlsx`}>Exportar Excel</a>{" · "}<a href={`${base}?${consulta}&formato=pdf`}>Exportar PDF</a></p>
    </>}
  </section>;
}
