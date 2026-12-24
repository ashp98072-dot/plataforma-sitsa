import { exigirPoliticaCombinadaTx } from '@/lib/contabilidad/politicas-autorizacion-lab';
import { validarFacturaLiquidable } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { bloquearAmbito, type AmbitoContable } from '@/lib/contabilidad/ambito';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { MotorContableError, contabilizarTx, reversarEventoTx } from '@/lib/contabilidad/motor';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';
import { confirmarEfectoCxcTx, esErrorReintentable, leerEfectoCxcTx } from '@/lib/facturacion/notas-fiscales-lab';
import { SQL_COBRADO } from '@/lib/facturacion/cobrado';
import { ErrorCobro } from '@/lib/facturacion/cobros';
import { expresionCompensacionesVigentesTx } from './compensaciones-saldo-lab';
import { existePlanCuotasTx } from './cuotas-cobro-lab';
import { consumirAutorizacionTx, desglosarNotaTx, reglaExigidaTx, huellaReversoNota, notaTieneDesgloseTx, revertirDesgloseNotaTx } from '@/lib/contabilidad/notas-reglas-fiscales-lab';

/**
 * E07 (MIL-CONSOL-09, laboratorio): efecto CONTABLE de las notas sobre la cartera, en la MISMA transacción del efecto administrativo.
 * Con MIL_CXC_NOTAS_CONTABLES_LAB='si' el efecto se asienta por el motor con reglas SINTÉTICAS configurables (la política definitiva y las cuentas de contrapartida son de Contabilidad):
 *   NC (aplicar):   Dr DEVOLUCIONES_VENTAS / Cr CLIENTES      ND (cargar): Dr CLIENTES / Cr VENTAS_SERVICIOS
 * y su reversión revierte el asiento original. Sin regla vigente el efecto completo se rechaza (NOTA_SIN_POLITICA). Apagado, no se contabiliza (diferencia Mayor–auxiliar explícita).
 */
export const TIPO_EVENTO_NOTA_CXC={NC:'NC_CXC_EFECTO_LAB',ND:'ND_CXC_EFECTO_LAB'} as const;
export const ORIGEN_EFECTO_NOTA='CXC_EFECTO_NOTA';
export const REGLAS_NOTA_SUGERIDAS={
 NC:[{rol:'DEVOLUCIONES_VENTAS',lado:'DEBE',concepto:'MONTO'},{rol:'CLIENTES',lado:'HABER',concepto:'MONTO'}],
 ND:[{rol:'CLIENTES',lado:'DEBE',concepto:'MONTO'},{rol:'VENTAS_SERVICIOS',lado:'HABER',concepto:'MONTO'}],
} as const;
const contabilizaNotas=()=>modoLaboratorioSintetico()&&process.env.MIL_CXC_NOTAS_CONTABLES_LAB==='si';
/** MIL-CONSOL-20 P0-B: modo FAIL-CLOSED opcional. Con MIL_CXC_NOTAS_EXIGIR_ASIENTO='si' un efecto que NO pueda asentarse (bandera contable apagada o regla ausente) se rechaza ENTERO: la cartera nunca se mueve sin el Mayor. Apagado, el efecto queda solo en cartera y se informa como tal (contabilizado:false) y en la conciliación. */
// CIERRE-01: el perfil estricto de cartera (MIL_CXC_EXIGIR_CONTABILIZADA_LAB) implica efecto contable OBLIGATORIO en notas.
// CIERRE-01: el perfil estricto implica efecto contable OBLIGATORIO; solo el valor explícito 'no' (perfil «solo cartera heredado») lo omite.
const exigeAsiento=()=>modoLaboratorioSintetico()&&process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO!=='no'&&(process.env.MIL_CXC_NOTAS_EXIGIR_ASIENTO==='si'||process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB==='si');
const hoyGt=()=>new Date(Date.now()-6*3600000).toISOString().slice(0,10);
async function contabilizarEfectoNotaTx(c:PoolConnection,empresaId:number,usuario:string,ambito:AmbitoContable,e:{id:number;efecto:string;monto:string}){
 try{
  if(e.efecto==='APLICAR_NC_CXC'||e.efecto==='CARGAR_ND_CXC'){
   const tipo=e.efecto==='APLICAR_NC_CXC'?TIPO_EVENTO_NOTA_CXC.NC:TIPO_EVENTO_NOTA_CXC.ND;
   await contabilizarTx(c,empresaId,usuario,ambito,{tipo,origen:{tipo:ORIGEN_EFECTO_NOTA,id:e.id},fecha:hoyGt(),moneda:'GTQ',importes:{MONTO:e.monto}},{laboratorio:true});
   return;
  }
  // Reversión: el asiento original es el del efecto de aplicación de la misma nota (se localiza por el efecto original ya aplicado)
  const [orig]=await c.query<RowDataPacket[]>(`SELECT ev.id, DATE_FORMAT(ev.fecha_contable,'%Y-%m-%d') f FROM cxc_efectos_nota_lab o JOIN cont_eventos ev ON ev.empresa_id=o.empresa_id AND ev.entidad_id=o.entidad_id AND ev.origen_tipo=? AND ev.origen_id=o.efecto_id AND ev.tipo_evento IN (?,?)
   WHERE o.empresa_id=? AND o.entidad_id=? AND o.nota_id=(SELECT nota_id FROM cxc_efectos_nota_lab WHERE empresa_id=? AND entidad_id=? AND efecto_id=?) AND o.efecto=? FOR UPDATE`,[ORIGEN_EFECTO_NOTA,TIPO_EVENTO_NOTA_CXC.NC,TIPO_EVENTO_NOTA_CXC.ND,empresaId,ambito.entidadId,empresaId,ambito.entidadId,e.id,e.efecto==='REVERTIR_NC_CXC'?'APLICAR_NC_CXC':'CARGAR_ND_CXC']);
  if(orig.length===0)return;   // el original se aplicó sin asiento (perfil apagado en su momento): no hay nada contable que revertir
  if(orig.length!==1)throw new ErrorCobro('Asiento original de la nota ambiguo.',409,'NOTA_ASIENTO_AMBIGUO');
  const hoy=hoyGt();
  await reversarEventoTx(c,empresaId,usuario,ambito,{eventoId:Number(orig[0].id),fecha:hoy>orig[0].f?hoy:orig[0].f,motivo:`Reversión del efecto de nota #${e.id}`});
 }catch(x){
  if(x instanceof MotorContableError)throw new ErrorCobro(`Motor contable: ${x.message}`,409,x.codigo==='REGLA_INEXISTENTE'||x.codigo==='ROL_SIN_CUENTA'?'NOTA_SIN_POLITICA':x.codigo);
  throw x;
 }
}


/** MIL-CONSOL-14 P0-B: con IVA de ventas OBLIGATORIO la nota hereda la regla/versión de la factura original (desglose base/IVA con topes); la reversa de una nota con desglose exige la autorización de otra persona ligada al contenido. Misma transacción del efecto. */
async function reglaFiscalEfectoTx(c:PoolConnection,empresaId:number,ambito:AmbitoContable,efecto:{id:number;notaId:number;facturaId:number;efecto:string;monto:string},autorizacionId:unknown,adicionales?:unknown){
 if(efecto.efecto==='APLICAR_NC_CXC'||efecto.efecto==='CARGAR_ND_CXC'){
  if(!(await reglaExigidaTx(c,empresaId,ambito.entidadId,'IVA_VENTAS')))return;   // sin exigencia no se leen ni se validan importes de IVA: la nota sigue su camino habitual
  const [o]=await c.query<RowDataPacket[]>('SELECT monto_total,iva_monto FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?',[empresaId,ambito.entidadId,efecto.facturaId]);
  if(o.length!==1)throw new ErrorCobro('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
  const f=o[0];
  await desglosarNotaTx(c,empresaId,ambito.entidadId,{tipoRegla:'IVA_VENTAS',origenTipo:'FACT_FACTURA',origenId:efecto.facturaId,documentoTipo:'CXC_EFECTO_NOTA',documentoId:efecto.id,naturaleza:efecto.efecto==='APLICAR_NC_CXC'?'ACREDITA':'DEBITA',total:new Decimal(efecto.monto).toFixed(2),totalOrigen:new Decimal(String(f.monto_total)).toFixed(2),ivaOrigen:new Decimal(String(f.iva_monto??0)).toFixed(2),usuarioId:ambito.usuarioId});
  return;
 }
 const origenEfecto=efecto.efecto==='REVERTIR_NC_CXC'?'APLICAR_NC_CXC':'CARGAR_ND_CXC';
 const [o]=await c.query<RowDataPacket[]>('SELECT id FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND nota_id=? AND factura_id=? AND efecto=?',[empresaId,ambito.entidadId,efecto.notaId,efecto.facturaId,origenEfecto]);
 if(o.length!==1||!(await notaTieneDesgloseTx(c,empresaId,ambito.entidadId,'CXC_EFECTO_NOTA',Number(o[0].id))))return;   // la nota no se aplicó bajo regla: su reversa sigue el camino habitual
 const aid=Number(autorizacionId);
 if(!Number.isSafeInteger(aid)||aid<1)throw new ErrorCobro('La reversión de una nota aplicada bajo regla fiscal requiere la autorización de otra persona (A15).',409,'REVERSO_REQUIERE_AUTORIZACION');
 const huellaNota=huellaReversoNota(efecto.id,efecto.notaId,efecto.facturaId,efecto.efecto,new Decimal(efecto.monto).toFixed(2));
 const porAut=await consumirAutorizacionTx(c,empresaId,ambito.entidadId,aid,'NOTA_FISCAL_REVERSO',huellaNota,ambito.usuarioId);
 // CIERRE-07 P1-A: políticas de la reversión de notas — por IMPORTE acreditado de la nota y por TIPO de operación (se aplica la más exigente, una sola vez); sin política vigente no añaden requisitos.
 await exigirPoliticaCombinadaTx(c,empresaId,ambito.entidadId,'NOTA_FISCAL_REVERSO',new Decimal(efecto.monto),{primario:porAut,preparadorId:ambito.usuarioId,huella:huellaNota,extras:adicionales});
 await revertirDesgloseNotaTx(c,empresaId,ambito.entidadId,'CXC_EFECTO_NOTA',Number(o[0].id),ambito.usuarioId,{documentoTipo:'CXC_EFECTO_NOTA',documentoId:efecto.id});
}

/** ¿Tiene el efecto su asiento? Aplicar/cargar: evento propio. Revertir: el original estaba asentado (su reverso se generó en la misma transacción). Solo lectura. */
async function efectoAsentadoTx(c:PoolConnection,empresaId:number,entidadId:number,e:{id:number;notaId:number;efecto:string}):Promise<boolean>{
 if(e.efecto==='APLICAR_NC_CXC'||e.efecto==='CARGAR_ND_CXC'){
  const [r]=await c.query<RowDataPacket[]>('SELECT 1 FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? LIMIT 1',[empresaId,entidadId,ORIGEN_EFECTO_NOTA,e.id]);
  return r.length>0;
 }
 const [r]=await c.query<RowDataPacket[]>(`SELECT 1 FROM cxc_efectos_nota_lab o JOIN cont_eventos ev ON ev.empresa_id=o.empresa_id AND ev.entidad_id=o.entidad_id AND ev.origen_tipo=? AND ev.origen_id=o.efecto_id WHERE o.empresa_id=? AND o.entidad_id=? AND o.nota_id=? AND o.efecto=? LIMIT 1`,[ORIGEN_EFECTO_NOTA,empresaId,entidadId,e.notaId,e.efecto==='REVERTIR_NC_CXC'?'APLICAR_NC_CXC':'CARGAR_ND_CXC']);
 return r.length>0;
}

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
export async function aplicarEfectoNotaLab(empresaId:number,ambito:AmbitoContable,efectoId:number,usuario:string=`u${ambito.usuarioId}`,extra:{autorizacionId?:unknown;autorizacionesAdicionales?:unknown}={}){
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
   {const liq=await validarFacturaLiquidable(c,empresaId,ambito.entidadId,facturaId);if(!liq.ok)throw new ErrorCobro(liq.mensaje,409,liq.codigo);}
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
    const revierte=efecto.efecto.startsWith('REVERTIR_');
    if(!contabilizaNotas()){
     if(!revierte&&exigeAsiento())throw new ErrorCobro('La política de contabilización de notas está apagada y se exige asiento: el efecto no se aplica a la cartera.',409,'NOTA_SIN_POLITICA');
     // Un efecto YA asentado no se revierte solo en cartera: dejaría el asiento original vivo y el Mayor distinto del auxiliar.
     if(revierte&&await efectoAsentadoTx(c,empresaId,ambito.entidadId,efecto))throw new ErrorCobro('El efecto original está asentado y la política de contabilización está apagada: no se revierte solo en cartera.',409,'NOTA_SIN_POLITICA');
    }
    await c.execute<ResultSetHeader>('INSERT INTO cxc_efectos_nota_lab(empresa_id,entidad_id,factura_id,nota_id,efecto_id,efecto,monto,creado_por) VALUES(?,?,?,?,?,?,?,?)',[empresaId,ambito.entidadId,facturaId,efecto.notaId,efecto.id,efecto.efecto,efecto.monto,ambito.usuarioId]);
    await reglaFiscalEfectoTx(c,empresaId,ambito,efecto,extra.autorizacionId,extra.autorizacionesAdicionales);
    if(contabilizaNotas())await contabilizarEfectoNotaTx(c,empresaId,usuario,ambito,{id:efecto.id,efecto:efecto.efecto,monto:efecto.monto});
    await confirmarEfectoCxcTx(c,empresaId,ambito,efecto.id,referencia);
   }
   const saldo=await saldoConNotasTx(c,empresaId,ambito.entidadId,facturaId);
   const contabilizado=await efectoAsentadoTx(c,empresaId,ambito.entidadId,efecto);
   activo=false;await c.commit();limpio=true;return {efectoId:efecto.id,facturaId,saldo,repetido:efecto.estado==='APLICADO',contabilizado};
  }catch(e){
   if(activo){try{await c.rollback();limpio=true;}catch{/* descartar conexión */}}
   if(intento<4&&esErrorReintentable(e)&&limpio)continue;
   throw e;
  }finally{if(limpio)c.release();else c.destroy();}
 }
}
