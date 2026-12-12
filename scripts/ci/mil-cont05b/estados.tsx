import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { calcularEstadosConPeriodos, type GrupoEstado } from '../../../src/lib/contabilidad/reportes/estados-provisionales';

const cuentas = [
  { cuentaId: 1, nombre: 'Caja sintética', debeAnterior: '100.00', haberAnterior: '0.00', debePeriodo: '20.00', haberPeriodo: '7.00' },
  { cuentaId: 2, nombre: 'Capital sintético', debeAnterior: '0.00', haberAnterior: '100.00', debePeriodo: '0.00', haberPeriodo: '0.00' },
  { cuentaId: 3, nombre: 'Ingreso sintético', debeAnterior: '0.00', haberAnterior: '0.00', debePeriodo: '0.00', haberPeriodo: '20.00' },
  { cuentaId: 4, nombre: 'Gasto sintético', debeAnterior: '0.00', haberAnterior: '0.00', debePeriodo: '7.00', haberPeriodo: '0.00' },
];
const grupos: GrupoEstado[] = ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO'];
function Demo() {
  const [seleccion, setSeleccion] = useState<Record<number, string>>({ 1: 'ACTIVO', 2: 'PATRIMONIO', 3: 'INGRESO', 4: 'GASTO' });
  let resultado: ReturnType<typeof calcularEstadosConPeriodos> | null = null, error = '';
  try { resultado = calcularEstadosConPeriodos(cuentas, cuentas.filter(c => seleccion[c.cuentaId]).map(c => ({ cuentaId: c.cuentaId, grupo: seleccion[c.cuentaId] as GrupoEstado }))); }
  catch (e) { error = e instanceof Error ? e.message : 'Datos inválidos.'; }
  return <main><h1>Estados financieros provisionales</h1><p>LABORATORIO · datos sintéticos · no homologado · sin conexión ni guardado</p>
    <section><h2>Clasificación editable en memoria</h2>{cuentas.map(c => <label key={c.cuentaId}>{c.nombre} <select aria-label={c.nombre} value={seleccion[c.cuentaId] ?? ''} onChange={e => setSeleccion({ ...seleccion, [c.cuentaId]: e.target.value })}>
      <option value="">Sin clasificación</option>{grupos.map(g => <option key={g} value={g}>{g}</option>)}</select></label>)}</section>
    {error && <p role="alert">{error}</p>}
    {resultado && <section><h2>Balance provisional: saldos acumulados</h2><table><tbody>{(['ACTIVO', 'PASIVO', 'PATRIMONIO'] as const).map(g => <tr key={g}><th>{g}</th><td>{resultado!.acumulado.grupos[g]}</td></tr>)}</tbody></table>
      <p>Diferencia sin aplicar resultado: {resultado.acumulado.diferenciaSinAplicarResultado}</p><h2>Resultado provisional del período</h2><p data-testid="resultado">{resultado.resultadoPeriodo}</p>
      <p>{resultado.aviso}</p><p>Saldos contrarios: {resultado.saldosContrarios.length ? resultado.saldosContrarios.join(', ') : 'ninguno'}</p></section>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Demo />);
