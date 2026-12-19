import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { bloquearAmbito, type AmbitoContable } from '@/lib/contabilidad/ambito';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { confirmarEfectoCxcTx, esErrorReintentable, leerEfectoCxcTx } from '@/lib/facturacion/notas-fiscales-lab';
import { SQL_COBRADO } from '@/lib/facturacion/cobrado';
import { ErrorCobro } from '@/lib/facturacion/cobros';
import { expresionCompensacionesVigentesTx } from './compensaciones-saldo-lab';
import { existePlanCuotasTx } from './cuotas-cobro-lab';

const signos:Record<string,number>={APLICAR_NC_CXC:-1,CARGAR_ND_CXC:1,REVERTIR_NC_CXC:1,REVERTIR_ND_CXC:-1};

/** Saldo actual; solo sobre la conexión que mantiene bloqueada la factura. */
export async function saldoConNotasTx(c:PoolConnection,empresaId:number,entidadId:number,facturaId:number):Promise<string>{
 const compensaciones = await expresionCompensacionesVigentesTx(c);
 const [filas]=await c.query<RowDataPacket[]>(`SELECT f.monto_total, ${compensaciones} compensado,
  (SELECT COALESCE(SUM(monto),0) FROM ${SQL_COBRADO} WHERE empresa_id=f.empresa_id AND factura_id=f.id) cobrado,
  (SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_aplicacion_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id AND reversado_en IS NULL) anticipado,
  (SELECT COALESCE(SUM(CASE efecto WHEN 'APLICAR_NC_CXC' THEN -monto WHEN 'CARGAR_ND_CXC' THEN monto WHEN 'REVERTIR_NC_CXC' THEN monto ELSE -monto END),0) FROM cxc_efectos_nota_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id) ajustes
  FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.id=?`,[empresaId,entidadId,facturaId]);
 if(filas.length!==1)throw new ErrorCobro('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
 return new Decimal(String(filas[0].monto_total)).minus(String(filas[0].cobrado)).minus(String(filas[0].anticipado)).minus(String(filas[0].compensado)).plus(String(filas[0].ajustes)).toFixed(2);
}

/** Aplica y confirma un efecto en una sola transacción; no contabiliza el efecto fiscal. */
export async function aplicarEfectoNotaLab(empresaId:number,ambito:AmbitoContable,efectoId:number){
 if(!Number.isSafeInteger(efectoId)||efectoId<1||efectoId>2147483647)throw new ErrorCobro('Efecto inválido.',400,'DATOS_INVALIDOS');
 for(let intento=0;;intento++){
  const c=await getPool().getConnection();let activo=false,limpio=false;
  try{
   await exigirLab(c);await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();activo=true;
   await bloquearAmbito(c,empresaId,ambito,true);
   const permiso=await autorizarFiscalB1Tx(c,{empresaId,entidadId:ambito.entidadId,usuarioId:ambito.usuarioId,accion:'aprobacion'});
   if(!permiso.permitido)throw new ErrorCobro('Sin autorización fiscal de aprobación.',403,'SIN_AUTORIZACION_FISCAL');
   const [pre]=await c.query<RowDataPacket[]>('SELECT factura_id FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[empresaId,ambito.entidadId,efectoId]);
   if(pre.length!==1)throw new ErrorCobro('Efecto no disponible.',404,'EFECTO_NO_ENCONTRADO');
   const facturaId=Number(pre[0].factura_id);
   const [facturas]=await c.query<RowDataPacket[]>("SELECT id,estado_admin,moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[empresaId,ambito.entidadId,facturaId]);
   if(facturas.length!==1||facturas[0].estado_admin!=='Emitida'||facturas[0].moneda!=='GTQ')throw new ErrorCobro('Factura no disponible o moneda no admitida.',409,'FACTURA_NO_DISPONIBLE');
   if(await existePlanCuotasTx(c,empresaId,ambito.entidadId,facturaId))throw new ErrorCobro('La factura tiene un plan de cuotas incompatible con notas.',409,'PLAN_CUOTAS_INCOMPATIBLE');
   const efecto=await leerEfectoCxcTx(c,empresaId,ambito,efectoId);
   if(efecto.facturaId!==facturaId||!(efecto.efecto in signos))throw new ErrorCobro('Identidad de efecto incompatible.',409,'EFECTO_INVALIDO');
   const referencia=`CXC-EFECTO-${efecto.id}`;
   const [previos]=await c.query<RowDataPacket[]>('SELECT id,nota_id,factura_id,efecto,monto FROM cxc_efectos_nota_lab WHERE empresa_id=? AND entidad_id=? AND efecto_id=? FOR UPDATE',[empresaId,ambito.entidadId,efecto.id]);
   if(efecto.estado==='APLICADO'){
    if(previos.length!==1||Number(previos[0].nota_id)!==efecto.notaId||Number(previos[0].factura_id)!==efecto.facturaId||previos[0].efecto!==efecto.efecto||!new Decimal(String(previos[0].monto)).eq(efecto.monto))throw new ErrorCobro('Efecto confirmado sin evidencia compatible en cartera.',409,'EFECTO_SIN_EVIDENCIA');
    await confirmarEfectoCxcTx(c,empresaId,ambito,efecto.id,referencia);
   }else{
    if(efecto.estado!=='PENDIENTE'||previos.length)throw new ErrorCobro('Estado del efecto incompatible.',409,'EFECTO_INVALIDO');
    if(efecto.efecto.startsWith('REVERTIR_')){
     const origen=efecto.efecto==='REVERTIR_NC_CXC'?'APLICAR_NC_CXC':'CARGAR_ND_CXC';
     const [original]=await c.query<RowDataPacket[]>('SELECT monto FROM cxc_efectos_nota_lab WHERE empresa_id=? AND entidad_id=? AND nota_id=? AND factura_id=? AND efecto=? FOR UPDATE',[empresaId,ambito.entidadId,efecto.notaId,facturaId,origen]);
     if(original.length!==1||!new Decimal(String(original[0].monto)).eq(efecto.monto))throw new ErrorCobro('No existe efecto original compatible.',409,'ORIGEN_NO_DISPONIBLE');
    }
    const saldo=new Decimal(await saldoConNotasTx(c,empresaId,ambito.entidadId,facturaId)).plus(new Decimal(efecto.monto).mul(signos[efecto.efecto]));
    if(saldo.lt(0))throw new ErrorCobro('El efecto supera el saldo; la compensación requiere una política aprobada.',409,'SALDO_INSUFICIENTE');
    await c.execute<ResultSetHeader>('INSERT INTO cxc_efectos_nota_lab(empresa_id,entidad_id,factura_id,nota_id,efecto_id,efecto,monto,creado_por) VALUES(?,?,?,?,?,?,?,?)',[empresaId,ambito.entidadId,facturaId,efecto.notaId,efecto.id,efecto.efecto,efecto.monto,ambito.usuarioId]);
    await confirmarEfectoCxcTx(c,empresaId,ambito,efecto.id,referencia);
   }
   const saldo=await saldoConNotasTx(c,empresaId,ambito.entidadId,facturaId);
   activo=false;await c.commit();limpio=true;return {efectoId:efecto.id,facturaId,saldo,repetido:efecto.estado==='APLICADO'};
  }catch(e){
   if(activo){try{await c.rollback();limpio=true;}catch{/* descartar conexión */}}
   if(intento<4&&esErrorReintentable(e)&&limpio)continue;
   throw e;
  }finally{if(limpio)c.release();else c.destroy();}
 }
}
