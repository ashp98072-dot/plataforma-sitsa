import {aplicacionesMigradasPor} from '@/lib/contabilidad/cxc/anticipos-migrados-saldo-lab';
import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { autorizarFiscalB1Tx } from '@/lib/contabilidad/autorizacion-fiscal-b1';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { ErrorCobro, transaccionCobro, type ActorCobro } from './cobros';
import { bloquearAmbito } from '@/lib/contabilidad/ambito';
import { registrarIngresoTx, reversarIngresoTx } from '@/lib/tesoreria/ingresos';

type Entrada = { clienteId: number; fecha: string; monto: string; referencia: string; clave: string; moneda:string; cuentaBancariaId?:number };
/** Política de laboratorio: permiso explícito y autorización fiscal individual, incluso para administradores. */
export async function exigirAccesoTx(c:PoolConnection,actor:ActorCobro,entidad:number,editar:boolean,modulo:'cxc_cobros'|'cxc_anular_cobro'='cxc_cobros'){
 const [usuarios]=await c.query<RowDataPacket[]>('SELECT id FROM usuarios WHERE id=? AND activo=1 FOR UPDATE',[actor.usuarioId]);
 const [empresas]=await c.query<RowDataPacket[]>('SELECT usuario_id FROM usuario_empresa WHERE usuario_id=? AND empresa_id=? FOR UPDATE',[actor.usuarioId,actor.empresaId]);
 const [permisos]=await c.query<RowDataPacket[]>("SELECT puede_ver,puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=? FOR UPDATE",[actor.usuarioId,modulo]);
 if(usuarios.length!==1||empresas.length!==1||permisos.length!==1||Number(permisos[0].puede_ver)!==1||(editar&&Number(permisos[0].puede_editar)!==1))throw new ErrorCobro('Permiso de CxC no vigente.',403,'SIN_PERMISO');
 const fiscal=await autorizarFiscalB1Tx(c,{empresaId:actor.empresaId,usuarioId:actor.usuarioId,entidadId:entidad,accion:editar?'gestion':'consulta'});
 if(!fiscal.permitido)throw new ErrorCobro('Sin autorización fiscal vigente.',403,'SIN_AUTORIZACION_FISCAL');
}
function validar(e: Entrada, entidad: number) {
  const fecha = new Date(`${e.fecha}T00:00:00Z`);
  if (!Number.isSafeInteger(e.clienteId) || e.clienteId < 1 || !Number.isSafeInteger(entidad) || entidad < 1 ||
      typeof e.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.fecha) || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0,10) !== e.fecha ||
      typeof e.monto !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto) || new Decimal(e.monto).lte(0) ||
      typeof e.referencia !== 'string' || !e.referencia.trim() || e.referencia.trim().length > 120 ||
      typeof e.clave !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(e.clave) || !['GTQ','USD'].includes(e.moneda) || (e.cuentaBancariaId!==undefined && (!Number.isSafeInteger(e.cuentaBancariaId)||e.cuentaBancariaId<1||e.cuentaBancariaId>2147483647))) throw new ErrorCobro('Datos de anticipo inválidos.',400,'DATOS_INVALIDOS');
  return { clienteId:e.clienteId, fecha:e.fecha, monto:new Decimal(e.monto).toFixed(2), referencia:e.referencia.trim(), clave:e.clave,moneda:e.moneda };
}

/** Registro de efectivo sintético independiente de las facturas; todavía no genera póliza ni aplicación. */
export async function registrarAnticipoLab(actor: ActorCobro, entidad: number, entrada: Entrada) {
  const v=validar(entrada,entidad);
  const digest=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,actor.usuarioId,v.clienteId,v.fecha,v.monto,v.referencia,v.moneda,...(entrada.cuentaBancariaId===undefined?[]:[entrada.cuentaBancariaId])])).digest('hex');
  const huella=entrada.cuentaBancariaId===undefined?digest:`G${digest.slice(0,63)}`;
  return transaccionCobro(async c=>{
    await exigirLab(c);
    await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
    await exigirAccesoTx(c,actor,entidad,true);
    const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? LOCK IN SHARE MODE',[actor.empresaId,v.clienteId]);
    if(!clientes.length) throw new ErrorCobro('Cliente no disponible.',404,'CLIENTE_NO_DISPONIBLE');
    // El bloqueo del libro serializa las solicitudes con la misma clave.
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[actor.empresaId,entidad,v.clave]);
    if(previos.length){if(previos[0].huella!==huella)throw new ErrorCobro('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetido:true};}
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(?,?,?,?,?,?,?,?,?,?)',[actor.empresaId,entidad,v.clienteId,v.fecha,v.monto,v.referencia,v.clave,huella,actor.usuarioId,v.moneda]);
    if(entrada.cuentaBancariaId!==undefined){
      const ingreso=await registrarIngresoTx(c,{empresaId:actor.empresaId,entidadId:entidad},{id:actor.usuarioId},{origenTipo:'CXC_ANTICIPO_CLIENTE',origenId:Number(r.insertId),cuentaBancariaId:entrada.cuentaBancariaId,fecha:v.fecha,moneda:v.moneda,monto:v.monto,referencia:v.referencia});
      if(!ingreso.contabilizacion)throw new ErrorCobro('El anticipo requiere una regla contable de laboratorio vigente.',409,'REGLA_CONTABLE_REQUERIDA');
    }
    await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_anticipo_lab',detalle:`Entidad #${entidad}; cliente #${v.clienteId}; anticipo #${r.insertId}; ${v.moneda} ${v.monto}.`});
    return {id:r.insertId,repetido:false};
  });
}

/** Revierte exclusivamente anticipos con ingreso acreditado, sin aplicaciones ni reservas activas. */
export async function reversarAnticipoIntegradoLab(actor:ActorCobro,entidad:number,id:number,motivo:string) {
  if(!Number.isSafeInteger(id)||id<1||id>2147483647||typeof motivo!=='string'||motivo.trim().length<5||motivo.trim().length>300)throw new ErrorCobro('Anticipo o motivo inválido.',400,'DATOS_INVALIDOS');
  const razon=motivo.replace(/\s+/g,' ').trim();
  return transaccionCobro(async c=>{
    await exigirLab(c);
    await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},true);
    await exigirAccesoTx(c,actor,entidad,true);
    await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');
    const [anticipos]=await c.query<RowDataPacket[]>('SELECT huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[actor.empresaId,entidad,id]);
    if(!anticipos.length)throw new ErrorCobro('Anticipo no disponible.',404,'ANTICIPO_NO_ENCONTRADO');
    if(!String(anticipos[0].huella).startsWith('G'))throw new ErrorCobro('El anticipo no tiene ingreso integrado acreditado.',409,'ANTICIPO_NO_INTEGRADO');
    const [ingresos]=await c.query<RowDataPacket[]>("SELECT estado,motivo_reverso FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=? FOR UPDATE",[actor.empresaId,entidad,id]);
    if(ingresos.length!==1)throw new ErrorCobro('Ingreso del anticipo no disponible.',409,'INGRESO_NO_DISPONIBLE');
    if(ingresos[0].estado==='REVERTIDO'){
      if(ingresos[0].motivo_reverso!==razon)throw new ErrorCobro('El anticipo ya fue reversado con otro motivo.',409,'YA_REVERSADO');
      return {id,repetida:true};
    }
    const [uso]=await c.query<RowDataPacket[]>("SELECT (SELECT COUNT(*) FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND reversado_en IS NULL) aplicaciones,(SELECT COUNT(*) FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND anticipo_id=? AND estado IN ('RESERVADA','EMITIDA','LIQUIDADA')) reservas",[actor.empresaId,entidad,id,actor.empresaId,entidad,id]);
    if(Number(uso[0].aplicaciones)||Number(uso[0].reservas)||(await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',[id])).has(id))throw new ErrorCobro('El anticipo tiene aplicaciones o reservas vigentes.',409,'ANTICIPO_EN_USO');
    const reverso=await reversarIngresoTx(c,{empresaId:actor.empresaId,entidadId:entidad},{id:actor.usuarioId},{origenTipo:'CXC_ANTICIPO_CLIENTE',origenId:id,motivo:razon});
    if(!reverso.reverso)throw new ErrorCobro('No existe reverso contable acreditado.',409,'REVERSO_CONTABLE_REQUERIDO');
    await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_reversar_ingreso_anticipo_lab',detalle:JSON.stringify({entidad,anticipoId:id,ingresoId:reverso.ingresoId,eventoId:reverso.reverso.eventoId,motivo:razon})});
    return {id,repetida:false};
  });
}

export async function listarAnticiposLab(actor: ActorCobro, entidad: number) {
  return transaccionCobro(async c=>{
    await exigirLab(c);
    await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},false);
    await exigirAccesoTx(c,actor,entidad,false);
    const [rows]=await c.query<RowDataPacket[]>(`SELECT a.id,a.cliente_id,cl.nombre,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,a.monto,a.referencia,a.moneda,a.huella,
      COALESCE((SELECT SUM(x.monto) FROM fact_anticipo_aplicacion_lab x WHERE x.empresa_id=a.empresa_id AND x.entidad_id=a.entidad_id AND x.anticipo_id=a.id AND x.reversado_en IS NULL),0) aplicado,
      COALESCE((SELECT SUM(d.monto) FROM fact_anticipo_devolucion_lab d WHERE d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.anticipo_id=a.id AND d.estado IN ('RESERVADA','EMITIDA','LIQUIDADA')),0) reservado
      FROM fact_anticipo_lab a JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id
      WHERE a.empresa_id=? AND a.entidad_id=? ORDER BY a.id DESC LIMIT 100`,[actor.empresaId,entidad]);
    const ids=rows.map(r=>Number(r.id));
    const migrados=await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',ids);for(const r of rows)r.aplicado=new Decimal(String(r.aplicado)).plus(migrados.get(Number(r.id))??0).toFixed(2);
    const integrados=rows.filter(r=>String(r.huella).startsWith('G')).map(r=>Number(r.id));
    const [ingresos]=integrados.length?await c.query<RowDataPacket[]>(`SELECT origen_id,estado FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id IN (${integrados.map(()=>'?').join(',')})`,[actor.empresaId,entidad,...integrados]):[[]];
    for(const r of rows)if(String(r.huella).startsWith('G')){const ingreso=ingresos.find(x=>Number(x.origen_id)===Number(r.id));if(!ingreso)throw new ErrorCobro('Ingreso del anticipo no disponible.',409,'INGRESO_NO_DISPONIBLE');if(ingreso.estado==='REVERTIDO'){r.reservado=r.monto;}}
    const [movimientos]=ids.length?await c.query<RowDataPacket[]>(`SELECT m.id,m.anticipo_id,m.factura_id,DATE_FORMAT(m.fecha,'%Y-%m-%d') fecha,m.monto,m.moneda,m.creado_por,m.reversado_por,DATE_FORMAT(m.reversado_en,'%Y-%m-%d %H:%i:%s') reversado_en,m.motivo_reversion,f.numero_factura,u.nombre creado_nombre,r.nombre reversado_nombre FROM fact_anticipo_aplicacion_lab m JOIN fact_facturas f ON f.id=m.factura_id AND f.empresa_id=m.empresa_id AND f.entidad_id=m.entidad_id LEFT JOIN usuarios u ON u.id=m.creado_por LEFT JOIN usuarios r ON r.id=m.reversado_por WHERE m.empresa_id=? AND m.entidad_id=? AND m.anticipo_id IN (${ids.map(()=>'?').join(',')}) ORDER BY m.id`,[actor.empresaId,entidad,...ids]):[[]];
    return rows.map(r=>({id:Number(r.id),clienteId:Number(r.cliente_id),cliente:String(r.nombre),fecha:String(r.fecha),monto:new Decimal(String(r.monto)).toFixed(2),disponible:String(r.huella).startsWith('G')?new Decimal(String(r.monto)).minus(String(r.aplicado)).minus(String(r.reservado)).toFixed(2):'0.00',acreditado:String(r.huella).startsWith('G'),moneda:r.moneda==null?null:String(r.moneda),referencia:String(r.referencia),movimientos:movimientos.filter(m=>Number(m.anticipo_id)===Number(r.id)).map(m=>({id:Number(m.id),facturaId:Number(m.factura_id),numeroFactura:m.numero_factura==null?null:String(m.numero_factura),fecha:String(m.fecha),monto:new Decimal(String(m.monto)).toFixed(2),moneda:String(m.moneda),creadoPor:Number(m.creado_por),creadoNombre:m.creado_nombre==null?null:String(m.creado_nombre),reversadoPor:m.reversado_por==null?null:Number(m.reversado_por),reversadoNombre:m.reversado_nombre==null?null:String(m.reversado_nombre),reversadoEn:m.reversado_en==null?null:String(m.reversado_en),motivo:m.motivo_reversion==null?null:String(m.motivo_reversion)}))}));
  });
}

export type FiltrosAnticiposLab = {cliente:string;referencia:string;factura:string;fecha:string;moneda:string;estado:string;pagina:number;paginaMovimientos:number};

/** Ambas páginas se filtran en SQL sobre el libro autorizado; ninguna se limita al primer centenar. */
export async function listarAnticiposPaginadosLab(actor:ActorCobro,entidad:number,f:FiltrosAnticiposLab) {
 return transaccionCobro(async c=>{
  await exigirLab(c);
  await bloquearAmbito(c,actor.empresaId,{entidadId:entidad,usuarioId:actor.usuarioId,admin:false},false);
  await exigirAccesoTx(c,actor,entidad,false);
  const condiciones=['a.empresa_id=?','a.entidad_id=?'],params:(string|number)[]=[actor.empresaId,entidad];
  if(f.cliente){condiciones.push('cl.nombre LIKE ?');params.push(`%${f.cliente}%`);}
  if(f.referencia){condiciones.push('a.referencia LIKE ?');params.push(`%${f.referencia}%`);}
  if(f.fecha){condiciones.push('a.fecha=?');params.push(f.fecha);}
  if(f.moneda==='SIN_MONEDA')condiciones.push("(a.moneda IS NULL OR TRIM(a.moneda)='')");
  else if(f.moneda){condiciones.push('a.moneda=?');params.push(f.moneda);}
  const movCond:string[]=[],movParams:string[]=[];
  if(f.factura){movCond.push('f.numero_factura LIKE ?');movParams.push(`%${f.factura}%`);}
  if(f.estado)movCond.push(f.estado==='Vigente'?'m.reversado_en IS NULL':'m.reversado_en IS NOT NULL');
  const movimientoBase=' FROM fact_anticipo_aplicacion_lab m JOIN fact_facturas f ON f.id=m.factura_id AND f.empresa_id=m.empresa_id AND f.entidad_id=m.entidad_id ';
  const donde=condiciones.join(' AND ');
  const existe=movCond.length?` AND EXISTS (SELECT 1 ${movimientoBase} WHERE m.empresa_id=a.empresa_id AND m.entidad_id=a.entidad_id AND m.anticipo_id=a.id AND ${movCond.join(' AND ')})`:'';
  const base=' FROM fact_anticipo_lab a JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id ';
  const [[conteo]]=await c.query<RowDataPacket[]>(`SELECT COUNT(*) total ${base} WHERE ${donde}${existe}`,[...params,...movParams]);
  const [anticipos]=await c.query<RowDataPacket[]>(`SELECT a.id,a.cliente_id,cl.nombre,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,a.monto,a.referencia,a.moneda,a.huella,
    COALESCE((SELECT SUM(x.monto) FROM fact_anticipo_aplicacion_lab x WHERE x.empresa_id=a.empresa_id AND x.entidad_id=a.entidad_id AND x.anticipo_id=a.id AND x.reversado_en IS NULL),0) aplicado,
    COALESCE((SELECT SUM(d.monto) FROM fact_anticipo_devolucion_lab d WHERE d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.anticipo_id=a.id AND d.estado IN ('RESERVADA','EMITIDA','LIQUIDADA')),0) reservado
    ${base} WHERE ${donde}${existe} ORDER BY a.id DESC LIMIT 20 OFFSET ?`,[...params,...movParams,(f.pagina-1)*20]);
  const migrados=await aplicacionesMigradasPor(c,actor.empresaId,entidad,'anticipo_id',anticipos.map(a=>Number(a.id)));for(const a of anticipos)a.aplicado=new Decimal(String(a.aplicado)).plus(migrados.get(Number(a.id))??0).toFixed(2);
  const integrados=anticipos.filter(a=>String(a.huella).startsWith('G')).map(a=>Number(a.id));
  const [ingresos]=integrados.length?await c.query<RowDataPacket[]>(`SELECT origen_id,estado FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id IN (${integrados.map(()=>'?').join(',')})`,[actor.empresaId,entidad,...integrados]):[[]];
  for(const a of anticipos)if(String(a.huella).startsWith('G')){const ingreso=ingresos.find(x=>Number(x.origen_id)===Number(a.id));if(!ingreso)throw new ErrorCobro('Ingreso del anticipo no disponible.',409,'INGRESO_NO_DISPONIBLE');if(ingreso.estado==='REVERTIDO'){a.reservado=a.monto;}}
  const join=` FROM fact_anticipo_aplicacion_lab m JOIN fact_anticipo_lab a ON a.empresa_id=m.empresa_id AND a.entidad_id=m.entidad_id AND a.id=m.anticipo_id JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id JOIN fact_facturas f ON f.id=m.factura_id AND f.empresa_id=m.empresa_id AND f.entidad_id=m.entidad_id `;
  const filtroMov=movCond.length?` AND ${movCond.join(' AND ')}`:'';
  const [[conteoMov]]=await c.query<RowDataPacket[]>(`SELECT COUNT(*) total ${join} WHERE ${donde}${filtroMov}`,[...params,...movParams]);
  const [movimientos]=await c.query<RowDataPacket[]>(`SELECT m.id,m.anticipo_id,m.factura_id,f.numero_factura,a.referencia,DATE_FORMAT(m.fecha,'%Y-%m-%d') fecha,m.monto,m.moneda,m.creado_por,m.reversado_por,DATE_FORMAT(m.reversado_en,'%Y-%m-%d %H:%i:%s') reversado_en,m.motivo_reversion,u.nombre creado_nombre,r.nombre reversado_nombre ${join} LEFT JOIN usuarios u ON u.id=m.creado_por LEFT JOIN usuarios r ON r.id=m.reversado_por WHERE ${donde}${filtroMov} ORDER BY m.id DESC LIMIT 20 OFFSET ?`,[...params,...movParams,(f.paginaMovimientos-1)*20]);
  return {anticipos:anticipos.map(a=>({id:Number(a.id),clienteId:Number(a.cliente_id),cliente:String(a.nombre),fecha:String(a.fecha),monto:new Decimal(String(a.monto)).toFixed(2),disponible:String(a.huella).startsWith('G')?new Decimal(String(a.monto)).minus(String(a.aplicado)).minus(String(a.reservado)).toFixed(2):'0.00',acreditado:String(a.huella).startsWith('G'),moneda:a.moneda==null?null:String(a.moneda),referencia:String(a.referencia)})),total:Number(conteo.total),pagina:f.pagina,
   movimientos:movimientos.map(m=>({id:Number(m.id),anticipoId:Number(m.anticipo_id),referencia:String(m.referencia),facturaId:Number(m.factura_id),numeroFactura:m.numero_factura==null?null:String(m.numero_factura),fecha:String(m.fecha),monto:new Decimal(String(m.monto)).toFixed(2),moneda:String(m.moneda),creadoPor:Number(m.creado_por),creadoNombre:m.creado_nombre==null?null:String(m.creado_nombre),reversadoPor:m.reversado_por==null?null:Number(m.reversado_por),reversadoNombre:m.reversado_nombre==null?null:String(m.reversado_nombre),reversadoEn:m.reversado_en==null?null:String(m.reversado_en),motivo:m.motivo_reversion==null?null:String(m.motivo_reversion)})),totalMovimientos:Number(conteoMov.total),paginaMovimientos:f.paginaMovimientos};
 });
}
