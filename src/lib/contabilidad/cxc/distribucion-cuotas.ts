import Decimal from 'decimal.js';

export type CuotaPendiente = { id: number; vencimiento: string; saldo: string };
export type DistribucionCuota = { cuotaId: number; monto: string };

/** Calcula una distribución sintética sin escribir cartera ni redondear dinero implícitamente. */
export function distribuirCobroCuotas(cuotas: CuotaPendiente[], monto: string, politica: 'VENCIMIENTO' | 'ORDEN_INDICADO'): DistribucionCuota[] {
  const dinero = (valor: string) => {
    if (typeof valor !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(valor)) throw new Error('Importe de cuota inválido.');
    return new Decimal(valor);
  };
  if (politica !== 'VENCIMIENTO' && politica !== 'ORDEN_INDICADO') throw new Error('Política de distribución inválida.');
  const restanteInicial = dinero(monto);
  if (restanteInicial.lte(0) || !cuotas.length) throw new Error('Cobro o cuotas inválidos.');
  const ids = new Set<number>();
  const pendientes = cuotas.map(c => {
    if (!Number.isSafeInteger(c.id) || c.id <= 0 || ids.has(c.id)) throw new Error('Identificador de cuota inválido o repetido.');
    ids.add(c.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.vencimiento)) throw new Error('Vencimiento inválido.');
    const fecha = new Date(`${c.vencimiento}T00:00:00Z`);
    if (!Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== c.vencimiento) throw new Error('Vencimiento inválido.');
    return { ...c, pendiente: dinero(c.saldo) };
  });
  if (restanteInicial.gt(pendientes.reduce((s, c) => s.plus(c.pendiente), new Decimal(0)))) throw new Error('El cobro supera el saldo de las cuotas.');
  if (politica === 'VENCIMIENTO') pendientes.sort((a, b) => a.vencimiento.localeCompare(b.vencimiento) || a.id - b.id);
  let restante = restanteInicial;
  const resultado: DistribucionCuota[] = [];
  for (const cuota of pendientes) {
    const aplicado = Decimal.min(restante, cuota.pendiente);
    if (aplicado.gt(0)) resultado.push({ cuotaId: cuota.id, monto: aplicado.toFixed(2) });
    restante = restante.minus(aplicado);
    if (restante.isZero()) break;
  }
  return resultado;
}
