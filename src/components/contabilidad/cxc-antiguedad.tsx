'use client';
import { useEffect, useState } from 'react';
import type { RespuestaAntiguedad } from '@/lib/facturacion/antiguedad-cxc-shared';

export function CxcAntiguedad({ slug, entidadId }: { slug: string; entidadId: string }) {
  const [cliente, setCliente] = useState('');
  const [moneda, setMoneda] = useState('');
  const [tramo, setTramo] = useState('');
  const [page, setPage] = useState(1);
  const [datos, setDatos] = useState<RespuestaAntiguedad | null>(null);
  const [error, setError] = useState('');
  const [vencimientos, setVencimientos] = useState<{facturaId:number;cliente:string;numeroFactura:string|null;moneda:string;saldoPendiente:string;vencimiento:string|null;diasVencidos:number|null;situacion:string}[] | null>(null);
  const base = `/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/antiguedad`;
  const filtros = new URLSearchParams({ entidad: entidadId, ...(cliente ? { clienteId: cliente } : {}), ...(moneda ? { moneda } : {}), ...(tramo ? { tramo } : {}) }).toString();
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${base}?${filtros}&page=${page}`, { signal: ac.signal, cache: 'no-store' }).then(async r => {
      const d = await r.json(); if (!r.ok) throw Error(d.error); if (!ac.signal.aborted) { setDatos(d); setError(''); }
    }).catch(e => { if (!ac.signal.aborted) { setDatos(null); setError(e.message); } });
    return () => ac.abort();
  }, [base, filtros, page]);
  const cambiar = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setter(e.target.value); setPage(1); setVencimientos(null); };
  async function consultarVencimientos() {
    try { const r=await fetch(`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/vencimientos-lab?${filtros}`,{cache:'no-store'}),d=await r.json(); if(!r.ok)throw Error(d.error);setVencimientos(d.filas);setError(''); }
    catch(e) { setVencimientos(null);setError(e instanceof Error?e.message:'No se pudo consultar vencimientos.'); }
  }
  return <section className="space-y-3">
    <h2 className="text-lg font-semibold">Antigüedad de cartera</h2>
    <p>{datos?.rotulo ?? 'Saldos actuales; antigüedad desde la emisión.'}</p>
    <div className="flex flex-wrap gap-3 print:hidden">
      <label>Cliente (ID) <input type="number" min="1" value={cliente} onChange={cambiar(setCliente)} /></label>
      <label>Moneda <select value={moneda} onChange={cambiar(setMoneda)}><option value="">Todas</option><option>GTQ</option><option>USD</option></select></label>
      <label>Tramo <select value={tramo} onChange={cambiar(setTramo)}><option value="">Todos</option>{['0-15','16-30','31-60','61-90','90+'].map(x => <option key={x}>{x}</option>)}</select></label>
      {datos && <a href={`${base}?${filtros}&formato=xlsx&corte=${datos.fechaCorte}`}>Exportar Excel</a>}
      <button type="button" onClick={() => window.print()}>Imprimir página</button>
      <button type="button" onClick={consultarVencimientos}>Consultar vencimientos acreditados</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {datos && <><p>{datos.totalReal} facturas · corte {datos.fechaCorte}</p>
      <table><thead><tr><th>Cliente</th><th>Factura</th><th>Emisión</th><th>Días</th><th>Moneda</th><th>Saldo</th></tr></thead><tbody>{datos.filas.map(f => <tr key={f.facturaId}><td>{f.cliente}</td><td>{f.numeroFactura ?? `#${f.facturaId}`}</td><td>{f.fechaEmision}</td><td>{f.diasDesdeEmision}</td><td>{f.moneda}</td><td>{f.saldoPendiente}</td></tr>)}</tbody></table>
      <ul>{datos.totalesPorMoneda.map(t => <li key={`${t.entidadId}-${t.moneda}`}>{t.moneda}: {t.saldo ?? 'Pendiente de clasificación'} ({t.facturas})</li>)}</ul>
      <div className="print:hidden"><button disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</button> Página {page} <button disabled={page * datos.pageSize >= datos.totalReal} onClick={() => setPage(p => p + 1)}>Siguiente</button></div></>}
    {vencimientos && <><h3>Vencimientos acreditados — laboratorio</h3><p>El saldo es actual; las facturas sin fecha acreditada se muestran como sin vencimiento disponible.</p><a className="print:hidden" href={`/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/vencimientos-lab?${filtros}&formato=xlsx`}>Exportar vencimientos a Excel</a><table><thead><tr><th>Cliente</th><th>Factura</th><th>Vencimiento</th><th>Situación</th><th>Días vencidos</th><th>Saldo</th></tr></thead><tbody>{vencimientos.map(f=><tr key={f.facturaId}><td>{f.cliente}</td><td>{f.numeroFactura??`#${f.facturaId}`}</td><td>{f.vencimiento??'No disponible'}</td><td>{f.situacion}</td><td>{f.diasVencidos??'No disponible'}</td><td>{f.moneda} {f.saldoPendiente}</td></tr>)}</tbody></table></>}
  </section>;
}
