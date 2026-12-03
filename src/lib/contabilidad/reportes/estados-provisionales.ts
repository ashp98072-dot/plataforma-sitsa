import { aCentavos, deCentavos } from './calculo';

/** Cálculo aislado: la configuración se suministra expresamente para cada cuenta.
 * Los datos deben pertenecer al mismo libro y corte, ya verificados por el llamador.
 * No regulariza ejercicios, no incorpora resultados a patrimonio ni genera asientos.
 */
export type GrupoEstado = 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'INGRESO' | 'GASTO';
export type CuentaEstado = { cuentaId: number; debe: string; haber: string };
export type ClasificacionEstado = { cuentaId: number; grupo: GrupoEstado };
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
  for (const c of cuentas) {
    if (!Number.isSafeInteger(c.cuentaId) || c.cuentaId <= 0 || vistos.has(c.cuentaId)) throw new Error('Cuenta inválida o duplicada.');
    vistos.add(c.cuentaId);
    const grupo = grupos.get(c.cuentaId);
    if (!grupo) throw new Error('Falta clasificación explícita de una cuenta.');
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(c.debe) || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(c.haber)) throw new Error('Movimiento inválido.');
    const debe = aCentavos(c.debe), haber = aCentavos(c.haber);
    totales[grupo] += grupo === 'ACTIVO' || grupo === 'GASTO' ? debe - haber : haber - debe;
  }
  if (grupos.size !== vistos.size) throw new Error('La clasificación contiene cuentas sin datos.');
  return {
    etiqueta: 'SIMULACIÓN PROVISIONAL: no homologada ni autorizada para operación.',
    grupos: Object.fromEntries(GRUPOS.map((g) => [g, deCentavos(totales[g])])) as Record<GrupoEstado, string>,
    resultadoPeriodo: deCentavos(totales.INGRESO - totales.GASTO),
    diferenciaSinAplicarResultado: deCentavos(totales.ACTIVO - totales.PASIVO - totales.PATRIMONIO),
  };
}
