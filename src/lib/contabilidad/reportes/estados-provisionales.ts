import { aCentavos, deCentavos } from './calculo';

/** Cálculo aislado: la configuración se suministra expresamente para cada cuenta.
 * Los datos deben pertenecer al mismo libro y corte, ya verificados por el llamador.
 * No regulariza ejercicios, no incorpora resultados a patrimonio ni genera asientos.
 */
export type GrupoEstado = 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'INGRESO' | 'GASTO';
export type CuentaEstado = { cuentaId: number; debe: string; haber: string };
export type ClasificacionEstado = { cuentaId: number; grupo: GrupoEstado };
export type CuentaPeriodo = { cuentaId: number; debeAnterior: string; haberAnterior: string; debePeriodo: string; haberPeriodo: string };
const GRUPOS: readonly GrupoEstado[] = ['ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'GASTO'];

export function calcularEstadosProvisionales(cuentas: CuentaEstado[], clasificaciones: ClasificacionEstado[]) {
  if (!Array.isArray(cuentas) || !cuentas.length || !Array.isArray(clasificaciones)) throw new Error('Se requieren cuentas y clasificaciones.');
  const grupos = new Map<number, GrupoEstado>();
  for (const c of clasificaciones) {
    if (!Number.isSafeInteger(c.cuentaId) || c.cuentaId <= 0 || !GRUPOS.includes(c.grupo) || grupos.has(c.cuentaId)) throw new Error('Clasificación inválida o duplicada.');
    grupos.set(c.cuentaId, c.grupo);
  }
  const totales = Object.fromEntries(GRUPOS.map((g) => [g, BigInt(0)])) as Record<GrupoEstado, bigint>;
  const vistos = new Set<number>();
  let diferenciaOrigen = BigInt(0);
  for (const c of cuentas) {
    if (!Number.isSafeInteger(c.cuentaId) || c.cuentaId <= 0 || vistos.has(c.cuentaId)) throw new Error('Cuenta inválida o duplicada.');
    vistos.add(c.cuentaId);
    const grupo = grupos.get(c.cuentaId);
    if (!grupo) throw new Error('Falta clasificación explícita de una cuenta.');
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(c.debe) || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(c.haber)) throw new Error('Movimiento inválido.');
    const debe = aCentavos(c.debe), haber = aCentavos(c.haber);
    diferenciaOrigen += debe - haber;
    totales[grupo] += grupo === 'ACTIVO' || grupo === 'GASTO' ? debe - haber : haber - debe;
  }
  if (grupos.size !== vistos.size) throw new Error('La clasificación contiene cuentas sin datos.');
  if (diferenciaOrigen !== BigInt(0)) throw new Error('El origen no cuadra.');
  return {
    etiqueta: 'SIMULACIÓN PROVISIONAL: no homologada ni autorizada para operación.',
    grupos: Object.fromEntries(GRUPOS.map((g) => [g, deCentavos(totales[g])])) as Record<GrupoEstado, string>,
    resultadoPeriodo: deCentavos(totales.INGRESO - totales.GASTO),
    diferenciaSinAplicarResultado: deCentavos(totales.ACTIVO - totales.PASIVO - totales.PATRIMONIO),
  };
}

/** Recibe acumulados previos y movimientos del período por separado. Un cuadre
 * por corte no acredita que los ejercicios anteriores estén cerrados o regularizados. */
export function calcularEstadosConPeriodos(cuentas: CuentaPeriodo[], clasificaciones: ClasificacionEstado[]) {
  if (!Array.isArray(cuentas) || !cuentas.length) throw new Error('Se requieren cuentas.');
  const importe = (valor: string) => {
    if (typeof valor !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(valor)) throw new Error('Movimiento inválido.');
    return aCentavos(valor);
  };
  let anterior = BigInt(0), periodo = BigInt(0);
  const acumuladas = cuentas.map((c) => {
    const da = importe(c.debeAnterior), ha = importe(c.haberAnterior), dp = importe(c.debePeriodo), hp = importe(c.haberPeriodo);
    anterior += da - ha; periodo += dp - hp;
    return { cuentaId: c.cuentaId, debe: deCentavos(da + dp), haber: deCentavos(ha + hp) };
  });
  if (anterior !== BigInt(0) || periodo !== BigInt(0)) throw new Error('El origen anterior o el período no cuadra.');
  const acumulado = calcularEstadosProvisionales(acumuladas, clasificaciones);
  const movimientos = calcularEstadosProvisionales(cuentas.map(c => ({ cuentaId: c.cuentaId, debe: c.debePeriodo, haber: c.haberPeriodo })), clasificaciones);
  const mapa = new Map(clasificaciones.map(c => [c.cuentaId, c.grupo]));
  const saldosContrarios = acumuladas.filter(c => {
    const grupo = mapa.get(c.cuentaId)!; const neto = aCentavos(c.debe) - aCentavos(c.haber);
    return grupo === 'ACTIVO' || grupo === 'GASTO' ? neto < BigInt(0) : neto > BigInt(0);
  }).map(c => c.cuentaId);
  return { acumulado, resultadoPeriodo: movimientos.resultadoPeriodo, gruposPeriodo: movimientos.grupos, saldosContrarios,
    aviso: 'Provisional: saldos acumulados y movimientos del período separados; no se aplica resultado al patrimonio ni se acredita cierre anterior.' };
}
