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
  const base = `/api/empresas/${encodeURIComponent(slug)}/contabilidad/cxc/antiguedad`;
  const filtros = new URLSearchParams({ entidad: entidadId, ...(cliente ? { clienteId: cliente } : {}), ...(moneda ? { moneda } : {}), ...(tramo ? { tramo } : {}) }).toString();
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${base}?${filtros}&page=${page}`, { signal: ac.signal, cache: 'no-store' }).then(async r => {
      const d = await r.json(); if (!r.ok) throw Error(d.error); if (!ac.signal.aborted) { setDatos(d); setError(''); }
    }).catch(e => { if (!ac.signal.aborted) { setDatos(null); setError(e.message); } });
    return () => ac.abort();
  }, [base, filtros, page]);
  const cambiar = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setter(e.target.value); setPage(1); };
  return <section className="space-y-3">
    <h2 className="text-lg font-semibold">Antigüedad de cartera</h2>
    <p>{datos?.rotulo ?? 'Saldos actuales; antigüedad desde la emisión.'}</p>
    <div className="flex flex-wrap gap-3 print:hidden">
      <label>Cliente (ID) <input type="number" min="1" value={cliente} onChange={cambiar(setCliente)} /></label>
      <label>Moneda <select value={moneda} onChange={cambiar(setMoneda)}><option value="">Todas</option><option>GTQ</option><option>USD</option></select></label>
      <label>Tramo <select value={tramo} onChange={cambiar(setTramo)}><option value="">Todos</option>{['0-15','16-30','31-60','61-90','90+'].map(x => <option key={x}>{x}</option>)}</select></label>
      {datos && <a href={`${base}?${filtros}&formato=xlsx&corte=${datos.fechaCorte}`}>Exportar Excel</a>}
      <button type="button" onClick={() => window.print()}>Imprimir página</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {datos && <><p>{datos.totalReal} facturas · corte {datos.fechaCorte}</p>
      <table><thead><tr><th>Cliente</th><th>Factura</th><th>Emisión</th><th>Días</th><th>Moneda</th><th>Saldo</th></tr></thead><tbody>{datos.filas.map(f => <tr key={f.facturaId}><td>{f.cliente}</td><td>{f.numeroFactura ?? `#${f.facturaId}`}</td><td>{f.fechaEmision}</td><td>{f.diasDesdeEmision}</td><td>{f.moneda}</td><td>{f.saldoPendiente}</td></tr>)}</tbody></table>
      <ul>{datos.totalesPorMoneda.map(t => <li key={`${t.entidadId}-${t.moneda}`}>{t.moneda}: {t.saldo ?? 'Pendiente de clasificación'} ({t.facturas})</li>)}</ul>
      <div className="print:hidden"><button disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</button> Página {page} <button disabled={page * datos.pageSize >= datos.totalReal} onClick={() => setPage(p => p + 1)}>Siguiente</button></div></>}
  </section>;
}
