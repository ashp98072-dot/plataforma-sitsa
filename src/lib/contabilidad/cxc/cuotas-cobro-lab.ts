import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { distribuirCobroCuotas } from './distribucion-cuotas';

/** La factura debe estar bloqueada por el llamador. Solo la ausencia de la tabla significa que no hay planes instalados. */
export async function existePlanCuotasTx(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number): Promise<boolean> {
  try {
    const [filas] = await c.query<RowDataPacket[]>('SELECT id FROM cxc_plan_cuotas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE',[empresaId,entidadId,facturaId]);
    return filas.length > 0;
  } catch (e) {
    if ((e as {code?: string}).code === 'ER_NO_SUCH_TABLE') return false;
    throw e;
  }
}

/** El llamador debe haber bloqueado la factura y valida su saldo en la misma transacción. */
export async function aplicarCuotasCobroTx(c: PoolConnection, ambito: { empresaId: number; entidadId: number; usuarioId: number }, facturaId: number, cobroId: number, monto: string, saldoFactura: string) {
  const [planes] = await c.query<RowDataPacket[]>('SELECT id,politica FROM cxc_plan_cuotas_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? FOR UPDATE', [ambito.empresaId, ambito.entidadId, facturaId]);
  if (!planes.length) return;
  const plan = planes[0];
  const [cuotas] = await c.query<RowDataPacket[]>(`SELECT q.id,DATE_FORMAT(q.vencimiento,'%Y-%m-%d') vencimiento,CAST(q.monto AS CHAR) monto,
    CAST(COALESCE((SELECT SUM(a.monto) FROM cxc_cuota_aplicacion_lab a JOIN fact_cobros cb ON cb.id=a.cobro_id AND cb.empresa_id=a.empresa_id AND cb.entidad_id=a.entidad_id AND cb.estado='VIGENTE' WHERE a.empresa_id=q.empresa_id AND a.entidad_id=q.entidad_id AND a.cuota_id=q.id),0) AS CHAR) aplicado
    FROM cxc_cuota_lab q WHERE q.empresa_id=? AND q.entidad_id=? AND q.plan_id=? ORDER BY q.numero FOR UPDATE`, [ambito.empresaId, ambito.entidadId, plan.id]);
  const pendientes = cuotas.map(q => ({ id:Number(q.id), vencimiento:String(q.vencimiento), saldo:new Decimal(String(q.monto)).minus(String(q.aplicado)).toFixed(2) }));
  const total = pendientes.reduce((s,q) => s.plus(q.saldo),new Decimal(0));
  if (!total.eq(saldoFactura) || pendientes.some(q => new Decimal(q.saldo).lt(0))) throw new Error('El saldo de cuotas no coincide con la cartera.');
  const politica = String(plan.politica);
  if (politica !== 'VENCIMIENTO' && politica !== 'ORDEN_INDICADO') throw new Error('Política de cuotas inválida.');
  for (const aplicacion of distribuirCobroCuotas(pendientes,monto,politica)) {
    await c.execute('INSERT INTO cxc_cuota_aplicacion_lab(empresa_id,entidad_id,cuota_id,cobro_id,monto) VALUES(?,?,?,?,?)',[ambito.empresaId,ambito.entidadId,aplicacion.cuotaId,cobroId,aplicacion.monto]);
  }
  await c.execute("INSERT INTO cxc_cuota_historial_lab(empresa_id,entidad_id,plan_id,accion,cobro_id,usuario_id) VALUES(?,?,?,'APLICAR',?,?)",[ambito.empresaId,ambito.entidadId,plan.id,cobroId,ambito.usuarioId]);
}

/** Los saldos se calculan con cobros vigentes; el cambio a ANULADO y este historial son atómicos. */
export async function registrarReversionCuotasTx(c: PoolConnection, ambito: { empresaId: number; entidadId: number; usuarioId: number }, cobroId: number) {
  const [planes] = await c.query<RowDataPacket[]>(`SELECT DISTINCT q.plan_id FROM cxc_cuota_aplicacion_lab a JOIN cxc_cuota_lab q ON q.empresa_id=a.empresa_id AND q.entidad_id=a.entidad_id AND q.id=a.cuota_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.cobro_id=?`,[ambito.empresaId,ambito.entidadId,cobroId]);
  for (const plan of planes) await c.execute("INSERT INTO cxc_cuota_historial_lab(empresa_id,entidad_id,plan_id,accion,cobro_id,usuario_id) VALUES(?,?,?,'REVERSAR',?,?)",[ambito.empresaId,ambito.entidadId,plan.plan_id,cobroId,ambito.usuarioId]);
}

/** ¿Tiene la factura algún movimiento histórico (pago legado, cobro, anticipo o efecto de nota)? Un plan de cuotas solo se crea sobre una factura sin movimientos. */
export async function tieneHistorialMovimientosTx(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number): Promise<boolean> {
  const [h] = await c.query<RowDataPacket[]>(`SELECT EXISTS(SELECT 1 FROM fact_pagos WHERE empresa_id=? AND factura_id=?) + EXISTS(SELECT 1 FROM fact_cobro_aplicaciones WHERE empresa_id=? AND entidad_id=? AND factura_id=?) + EXISTS(SELECT 1 FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?) + EXISTS(SELECT 1 FROM cxc_efectos_nota_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?) AS n`,[empresaId,facturaId,empresaId,entidadId,facturaId,empresaId,entidadId,facturaId,empresaId,entidadId,facturaId]);
  return Number(h[0].n) !== 0;
}
