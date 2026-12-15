import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { getPool } from '@/lib/db';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { obtenerAplicado } from './aplicaciones';
import { anticiposAplicadosLab } from './anticipos-saldo-lab';
import { ErrorCxp } from './errores';
import { fechaIso, idPositivo, importe, textoOpcional } from './validacion';
import { bloquearAmbito } from '@/lib/contabilidad/ambito';
import { ORIGEN_DEVOLUCION_CXP, registrarIngresoDevolucionTx, reversarIngresoDevolucionTx } from '@/lib/tesoreria/ingresos-devolucion';

export type ActorAnticipoCxp = { id: number; username: string };
type EntradaRegistro = { proveedorId: unknown; fecha: unknown; monto: unknown; moneda: unknown; referencia: unknown; clave: unknown };
type EntradaAplicacion = { anticipoId: unknown; facturaId: unknown; fecha: unknown; monto: unknown; clave: unknown };
type EntradaDevolucion = { anticipoId: unknown; cuentaBancariaId: unknown; fecha: unknown; monto: unknown; referencia: unknown; clave: unknown };
const monedaValida = (x: unknown) => { if (x !== 'GTQ' && x !== 'USD') throw new ErrorCxp('Moneda inválida.',400,'MONEDA_INVALIDA'); return x; };
const claveValida = (x: unknown) => { if (typeof x !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(x)) throw new ErrorCxp('Clave inválida.',400,'CLAVE_INVALIDA'); return x; };
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

async function transaccion<T>(empresa: number, entidad: number, actor: ActorAnticipoCxp, editar: boolean, revertir: boolean, fn: (c: PoolConnection) => Promise<T>, documentos?: (c: PoolConnection) => Promise<void>) {
  if (process.env.MIL07_CXP_ANTICIPOS_LAB !== 'si') throw new ErrorCxp('Laboratorio no disponible.',404,'NO_DISPONIBLE');
  const c = await getPool().getConnection(); let estado: 'incierto' | 'activo' | 'limpio' = 'incierto';
  try {
    await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'); await c.beginTransaction(); estado = 'activo';
    await exigirLab(c);
    // Orden global de bloqueos (MIL-ACEL-09/10): DOCUMENTO → empresa → entidad → B1 → … Los documentos se bloquean primero, sin revelar nada al llamador.
    if (documentos) await documentos(c);
    await bloquearAmbito(c,empresa,{entidadId:entidad,usuarioId:actor.id,admin:false},editar);
    const fiscal = await autorizarFiscalB1Tx(c,{usuarioId:actor.id,empresaId:empresa,entidadId:entidad,accion:revertir?'aprobacion':editar?'gestion':'consulta'});
    if (!fiscal.permitido) throw new ErrorCxp('Sin autorización fiscal vigente.',403,'SIN_AUTORIZACION_FISCAL');
    const modulos = revertir ? ['cxp_pagos','cxp_reversar_pago'] : ['cxp_pagos'];
    for (const modulo of modulos) {
      const [p] = await c.query<RowDataPacket[]>('SELECT puede_ver,puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=? FOR UPDATE',[actor.id,modulo]);
      if (p.length !== 1 || Number(p[0].puede_ver)!==1 || (editar && Number(p[0].puede_editar)!==1)) throw new ErrorCxp('Permiso de CxP no vigente.',403,'SIN_PERMISO');
    }
    const r = await fn(c); estado='incierto'; await c.commit(); estado='limpio'; return r;
  } catch (error) { if (estado==='activo') { estado='incierto'; try { await c.rollback(); estado='limpio'; } catch { /* descartar conexión */ } } throw error; }
  finally { if (estado==='limpio') c.release(); else c.destroy(); }
}

export async function registrarAnticipoCxpLab(empresa:number, entidad:number, actor:ActorAnticipoCxp, entrada:EntradaRegistro) {
  const proveedor=idPositivo(entrada.proveedorId,'Proveedor'), fecha=fechaIso(entrada.fecha,'Fecha'), monto=importe(entrada.monto,'Monto');
  const moneda=monedaValida(entrada.moneda), referencia=textoOpcional(entrada.referencia,120,'Referencia'), clave=claveValida(entrada.clave);
  if (!referencia) throw new ErrorCxp('Referencia requerida.',400,'REFERENCIA_REQUERIDA');
  const huella=hash([empresa,entidad,actor.id,proveedor,fecha,monto,moneda,referencia]);
  return transaccion(empresa,entidad,actor,true,false,async c=>{
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[empresa,entidad,clave]);
    if(previos.length){if(previos[0].huella!==huella)throw new ErrorCxp('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetido:true};}
    const [proveedores]=await c.query<RowDataPacket[]>('SELECT proveedor_id FROM cxp_proveedor_fiscal WHERE empresa_id=? AND entidad_id=? AND proveedor_id=? AND activo=1 LOCK IN SHARE MODE',[empresa,entidad,proveedor]);
    if(!proveedores.length)throw new ErrorCxp('Proveedor no disponible en la entidad.',404,'PROVEEDOR_NO_DISPONIBLE');
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxp_anticipo_lab(empresa_id,entidad_id,proveedor_id,fecha,monto,moneda,referencia,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?)',[empresa,entidad,proveedor,fecha,monto,moneda,referencia,clave,huella,actor.id]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_anticipo_lab',detalle:JSON.stringify({entidad,proveedor,anticipoId:r.insertId,fecha,monto,moneda,referencia})});
    return {id:Number(r.insertId),repetido:false};
  });
}

/** La moneda de una factura anterior es desconocida hasta que un operador la registre expresamente. */
export async function registrarMonedaFacturaCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp,facturaId:unknown,valor:unknown) {
  const factura=idPositivo(facturaId,'Factura'),moneda=monedaValida(valor);
  return transaccion(empresa,entidad,actor,true,false,async c=>{
    const [fs]=await c.query<RowDataPacket[]>('SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,factura]);
    if(!fs.length)throw new ErrorCxp('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
    const [previo]=await c.query<RowDataPacket[]>('SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?',[empresa,entidad,factura]);
    if(previo.length){if(previo[0].moneda!==moneda)throw new ErrorCxp('La moneda ya fue registrada; requiere revisión.',409,'MONEDA_REGISTRADA');return;}
    await c.execute('INSERT INTO cxp_factura_moneda_lab(empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES(?,?,?,?,?)',[empresa,entidad,factura,moneda,actor.id]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_moneda_factura_lab',detalle:JSON.stringify({entidad,factura,moneda})});
  },async c=>{await c.query('SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,factura]);});
}

export async function aplicarAnticipoCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp,entrada:EntradaAplicacion) {
  const anticipo=idPositivo(entrada.anticipoId,'Anticipo'),factura=idPositivo(entrada.facturaId,'Factura'),fecha=fechaIso(entrada.fecha,'Fecha'),monto=importe(entrada.monto,'Monto'),clave=claveValida(entrada.clave);
  const huella=hash([empresa,entidad,actor.id,anticipo,factura,fecha,monto]);
  return transaccion(empresa,entidad,actor,true,false,async c=>{
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[empresa,entidad,clave]);
    if(previos.length){if(previos[0].huella!==huella)throw new ErrorCxp('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetido:true};}
    // Orden compatible con pagos: factura antes de anticipo; READ COMMITTED ve el ganador tras esperar el bloqueo.
    const [fs]=await c.query<RowDataPacket[]>("SELECT proveedor_id,estado_admin,total_neto_pagar,DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[empresa,entidad,factura]);
    if(!fs.length)throw new ErrorCxp('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
    const [as]=await c.query<RowDataPacket[]>("SELECT proveedor_id,monto,moneda,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[empresa,entidad,anticipo]);
    if(!as.length)throw new ErrorCxp('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
    const f=fs[0],a=as[0];
    if(Number(f.proveedor_id)!==Number(a.proveedor_id))throw new ErrorCxp('Proveedor distinto.',409,'PROVEEDOR_DISTINTO');
    if(f.estado_admin!=='REGISTRADA')throw new ErrorCxp('Factura anulada.',409,'FACTURA_ANULADA');
    const [monedas]=await c.query<RowDataPacket[]>('SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?',[empresa,entidad,factura]);
    if(!monedas.length||monedas[0].moneda!==a.moneda)throw new ErrorCxp('Moneda desconocida o incompatible.',409,'MONEDA_DISTINTA');
    if(fecha<String(f.fecha)||fecha<String(a.fecha))throw new ErrorCxp('La fecha precede a la factura o al anticipo.',409,'FECHA_INVALIDA');
    const [usados]=await c.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) total FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL',[empresa,entidad,anticipo]);
    const [devueltos]=await c.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) total FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL',[empresa,entidad,anticipo]);
    const pagado=(await obtenerAplicado(empresa,entidad,[factura],c)).get(factura)??'0';
    const aplicado=(await anticiposAplicadosLab(c,empresa,entidad,[factura])).get(factura)??new Decimal(0);
    if(new Decimal(monto).gt(new Decimal(String(a.monto)).minus(String(usados[0].total)).minus(String(devueltos[0].total)))||new Decimal(monto).gt(new Decimal(String(f.total_neto_pagar)).minus(pagado).minus(aplicado)))throw new ErrorCxp('El monto supera el anticipo disponible o el saldo de la factura.',409,'SOBREAPLICACION');
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxp_anticipo_aplicacion_lab(empresa_id,entidad_id,anticipo_id,factura_id,fecha,monto,moneda,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?)',[empresa,entidad,anticipo,factura,fecha,monto,a.moneda,clave,huella,actor.id]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_aplicar_anticipo_lab',detalle:JSON.stringify({entidad,anticipo,factura,aplicacionId:r.insertId,monto,moneda:a.moneda})});
    return {id:Number(r.insertId),repetido:false};
  },async c=>{await c.query('SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,factura]);await c.query('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,anticipo]);});
}

/** Recibe la devolución del proveedor sin crear un segundo pago ni un asiento no aprobado. */
export async function devolverAnticipoCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp,entrada:EntradaDevolucion) {
  const anticipo=idPositivo(entrada.anticipoId,'Anticipo'),fecha=fechaIso(entrada.fecha,'Fecha'),monto=importe(entrada.monto,'Monto');
  const cuenta=idPositivo(entrada.cuentaBancariaId,'Cuenta bancaria');
  const referencia=textoOpcional(entrada.referencia,120,'Referencia'),clave=claveValida(entrada.clave);
  if (!referencia) throw new ErrorCxp('Referencia requerida.',400,'REFERENCIA_REQUERIDA');
  const huella=hash([empresa,entidad,actor.id,anticipo,cuenta,fecha,monto,referencia]);
  return transaccion(empresa,entidad,actor,true,false,async c=>{
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[empresa,entidad,clave]);
    const [rows]=await c.query<RowDataPacket[]>("SELECT monto,moneda,DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[empresa,entidad,anticipo]);
    if(!rows.length)throw new ErrorCxp('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
    const a=rows[0];
    if(previos.length){
      if(previos[0].huella!==huella)throw new ErrorCxp('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');
      const [devolucion]=await c.query<RowDataPacket[]>('SELECT id,reversado_en FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,previos[0].id]);
      if(!devolucion.length||devolucion[0].reversado_en)throw new ErrorCxp('Devolución no disponible.',409,'YA_REVERSADA');
      await c.query('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,cuenta]);
      const ingreso=await registrarIngresoDevolucionTx(c,{empresaId:empresa,entidadId:entidad},actor,{origenTipo:ORIGEN_DEVOLUCION_CXP,origenId:Number(previos[0].id),cuentaBancariaId:cuenta,fecha,moneda:String(a.moneda),monto,referencia});
      if(!ingreso.contabilizacion)throw new ErrorCxp('La contabilización de Tesorería no está disponible.',503,'CONTABILIZACION_NO_DISPONIBLE');
      return {id:Number(previos[0].id),repetido:true};
    }
    if(fecha<String(a.fecha))throw new ErrorCxp('La fecha precede al anticipo.',409,'FECHA_INVALIDA');
    const [aplicados]=await c.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) total FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL',[empresa,entidad,anticipo]);
    const [devueltos]=await c.query<RowDataPacket[]>('SELECT COALESCE(SUM(monto),0) total FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL',[empresa,entidad,anticipo]);
    const disponible=new Decimal(String(a.monto)).minus(String(aplicados[0].total)).minus(String(devueltos[0].total));
    if(new Decimal(monto).gt(disponible))throw new ErrorCxp('La devolución supera el anticipo disponible.',409,'SOBREAPLICACION');
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxp_anticipo_devolucion_lab(empresa_id,entidad_id,anticipo_id,fecha,monto,moneda,referencia,clave,huella,creado_por,cuenta_bancaria_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[empresa,entidad,anticipo,fecha,monto,a.moneda,referencia,clave,huella,actor.id,cuenta]);
    await c.query('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,cuenta]);
    const ingreso=await registrarIngresoDevolucionTx(c,{empresaId:empresa,entidadId:entidad},actor,{origenTipo:ORIGEN_DEVOLUCION_CXP,origenId:Number(r.insertId),cuentaBancariaId:cuenta,fecha,moneda:String(a.moneda),monto,referencia});
    if(!ingreso.contabilizacion)throw new ErrorCxp('La contabilización de Tesorería no está disponible.',503,'CONTABILIZACION_NO_DISPONIBLE');
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_devolver_anticipo_lab',detalle:JSON.stringify({entidad,anticipo,devolucionId:r.insertId,fecha,monto,moneda:a.moneda,referencia})});
    return {id:Number(r.insertId),repetido:false};
  },async c=>{await c.query('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,anticipo]);});
}

/** Reversión sintética; la integración con Tesorería requiere su propio contramovimiento. */
export async function reversarDevolucionCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp,identificador:unknown,entrada:unknown) {
  const id=idPositivo(identificador,'Devolución'),motivo=textoOpcional(entrada,500,'Motivo');
  if(motivo.length<3)throw new ErrorCxp('Motivo requerido.',400,'MOTIVO_REQUERIDO');
  return transaccion(empresa,entidad,actor,true,true,async c=>{
    const [refs]=await c.query<RowDataPacket[]>('SELECT anticipo_id FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[empresa,entidad,id]);
    if(!refs.length)throw new ErrorCxp('Devolución no disponible.',404,'NO_ENCONTRADA');
    const [anticipos]=await c.query<RowDataPacket[]>('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].anticipo_id]);
    if(!anticipos.length)throw new ErrorCxp('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
    const [rows]=await c.query<RowDataPacket[]>('SELECT reversado_por,reversado_en,motivo_reversion,cuenta_bancaria_id FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,id]);
    if(!rows.length)throw new ErrorCxp('Devolución no disponible.',404,'NO_ENCONTRADA');
    if(rows[0].reversado_en){if(Number(rows[0].reversado_por)===actor.id&&rows[0].motivo_reversion===motivo)return {id,repetido:true};throw new ErrorCxp('Devolución ya reversada.',409,'YA_REVERSADA');}
    const cuenta=Number(rows[0].cuenta_bancaria_id);
    if(!Number.isSafeInteger(cuenta)||cuenta<=0)throw new ErrorCxp('Devolución sin ingreso contable acreditado.',409,'INGRESO_NO_ACREDITADO');
    await c.query('SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,cuenta]);
    const reverso=await reversarIngresoDevolucionTx(c,{empresaId:empresa,entidadId:entidad},actor,{origenTipo:ORIGEN_DEVOLUCION_CXP,origenId:id,motivo});
    if(!reverso.reverso)throw new ErrorCxp('El contra-asiento de Tesorería no está disponible.',409,'REVERSO_NO_ACREDITADO');
    await c.execute('UPDATE cxp_anticipo_devolucion_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.id,motivo,empresa,entidad,id]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_reversar_devolucion_lab',detalle:JSON.stringify({entidad,devolucionId:id,motivo})});
    return {id,repetido:false};
  },async c=>{
    const [refs]=await c.query<RowDataPacket[]>('SELECT anticipo_id FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[empresa,entidad,id]);
    if(refs.length){await c.query('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].anticipo_id]);await c.query('SELECT id FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,id]);}
  });
}

export async function reversarAplicacionCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp,identificador:unknown,entrada:unknown) {
  const id=idPositivo(identificador,'Aplicación'),motivo=textoOpcional(entrada,500,'Motivo');
  if(motivo.length<3)throw new ErrorCxp('Motivo requerido.',400,'MOTIVO_REQUERIDO');
  return transaccion(empresa,entidad,actor,true,true,async c=>{
    const [refs]=await c.query<RowDataPacket[]>('SELECT factura_id,anticipo_id FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[empresa,entidad,id]);
    if(!refs.length)throw new ErrorCxp('Aplicación no disponible.',404,'NO_ENCONTRADA');
    await c.query('SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].factura_id]);
    await c.query('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].anticipo_id]);
    const [rs]=await c.query<RowDataPacket[]>('SELECT reversado_por,reversado_en,motivo_reversion FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,id]);
    if(rs[0].reversado_en){if(Number(rs[0].reversado_por)===actor.id&&rs[0].motivo_reversion===motivo)return {id,repetido:true};throw new ErrorCxp('Aplicación ya reversada.',409,'YA_REVERSADA');}
    await c.execute('UPDATE cxp_anticipo_aplicacion_lab SET reversado_por=?,reversado_en=NOW(),motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=?',[actor.id,motivo,empresa,entidad,id]);
    await registrarAuditoriaTx(c,{empresaId:empresa,usuario:actor.username,modulo:'contabilidad',accion:'cxp_reversar_anticipo_lab',detalle:JSON.stringify({entidad,aplicacionId:id,motivo})});
    return {id,repetido:false};
  },async c=>{
    const [refs]=await c.query<RowDataPacket[]>('SELECT factura_id,anticipo_id FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?',[empresa,entidad,id]);
    if(refs.length){await c.query('SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].factura_id]);await c.query('SELECT id FROM cxp_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,refs[0].anticipo_id]);await c.query('SELECT id FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,entidad,id]);}
  });
}

export async function listarAnticiposCxpLab(empresa:number,entidad:number,actor:ActorAnticipoCxp) {
  return transaccion(empresa,entidad,actor,false,false,async c=>{
    const [rows]=await c.query<RowDataPacket[]>(`SELECT a.id,a.proveedor_id,p.nombre_comercial,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,a.monto,a.moneda,a.referencia,
      COALESCE((SELECT SUM(x.monto) FROM cxp_anticipo_aplicacion_lab x WHERE x.empresa_id=a.empresa_id AND x.entidad_id=a.entidad_id AND x.anticipo_id=a.id AND x.reversado_en IS NULL),0) aplicado,
      COALESCE((SELECT SUM(d.monto) FROM cxp_anticipo_devolucion_lab d WHERE d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.anticipo_id=a.id AND d.reversado_en IS NULL),0) devuelto
      FROM cxp_anticipo_lab a JOIN compras_proveedores p ON p.empresa_id=a.empresa_id AND p.id=a.proveedor_id WHERE a.empresa_id=? AND a.entidad_id=? ORDER BY a.id DESC LIMIT 100`,[empresa,entidad]);
    const ids=rows.map(r=>Number(r.id));
    const [movimientos]=ids.length?await c.query<RowDataPacket[]>(`SELECT id,anticipo_id,factura_id,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,monto,moneda,creado_por,reversado_por,DATE_FORMAT(reversado_en,'%Y-%m-%d %H:%i:%s') reversado_en,motivo_reversion FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id IN (${ids.map(()=>'?').join(',')}) ORDER BY id`,[empresa,entidad,...ids]):[[]];
    const [devoluciones]=ids.length?await c.query<RowDataPacket[]>(`SELECT id,anticipo_id,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,monto,moneda,referencia,creado_por,DATE_FORMAT(reversado_en,'%Y-%m-%d %H:%i:%s') reversado_en,motivo_reversion FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id IN (${ids.map(()=>'?').join(',')}) ORDER BY id`,[empresa,entidad,...ids]):[[]];
    return rows.map(r=>({id:Number(r.id),proveedorId:Number(r.proveedor_id),proveedor:String(r.nombre_comercial),fecha:String(r.fecha),monto:new Decimal(String(r.monto)).toFixed(2),disponible:new Decimal(String(r.monto)).minus(String(r.aplicado)).minus(String(r.devuelto)).toFixed(2),devuelto:new Decimal(String(r.devuelto)).toFixed(2),moneda:String(r.moneda),referencia:String(r.referencia),devoluciones:devoluciones.filter(d=>Number(d.anticipo_id)===Number(r.id)).map(d=>({id:Number(d.id),fecha:String(d.fecha),monto:new Decimal(String(d.monto)).toFixed(2),moneda:String(d.moneda),referencia:String(d.referencia),creadoPor:Number(d.creado_por),reversadoEn:d.reversado_en==null?null:String(d.reversado_en),motivo:d.motivo_reversion==null?null:String(d.motivo_reversion)})),movimientos:movimientos.filter(m=>Number(m.anticipo_id)===Number(r.id)).map(m=>({id:Number(m.id),facturaId:Number(m.factura_id),fecha:String(m.fecha),monto:String(m.monto),moneda:String(m.moneda),creadoPor:Number(m.creado_por),reversadoPor:m.reversado_por==null?null:Number(m.reversado_por),reversadoEn:m.reversado_en==null?null:String(m.reversado_en),motivo:m.motivo_reversion==null?null:String(m.motivo_reversion)}))}));
  });
}
