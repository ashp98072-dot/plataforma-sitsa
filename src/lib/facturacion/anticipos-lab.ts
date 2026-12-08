import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { autorizacionFiscalLabTx } from '@/lib/contabilidad/autorizacion-fiscal-lab';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { ErrorCobro, transaccionCobro, type ActorCobro } from './cobros';

type Entrada = { clienteId: number; fecha: string; monto: string; referencia: string; clave: string; moneda:string };
/** Política de laboratorio: permiso explícito y autorización fiscal individual, incluso para administradores. */
export async function exigirAccesoTx(c:PoolConnection,actor:ActorCobro,entidad:number,editar:boolean,modulo:'cxc_cobros'|'cxc_anular_cobro'='cxc_cobros'){
 const [usuarios]=await c.query<RowDataPacket[]>('SELECT id FROM usuarios WHERE id=? AND activo=1 FOR UPDATE',[actor.usuarioId]);
 const [empresas]=await c.query<RowDataPacket[]>('SELECT usuario_id FROM usuario_empresa WHERE usuario_id=? AND empresa_id=? FOR UPDATE',[actor.usuarioId,actor.empresaId]);
 const [permisos]=await c.query<RowDataPacket[]>("SELECT puede_ver,puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo=? FOR UPDATE",[actor.usuarioId,modulo]);
 if(usuarios.length!==1||empresas.length!==1||permisos.length!==1||Number(permisos[0].puede_ver)!==1||(editar&&Number(permisos[0].puede_editar)!==1))throw new ErrorCobro('Permiso de CxC no vigente.',403,'SIN_PERMISO');
 if(!await autorizacionFiscalLabTx(c,actor.empresaId,entidad,actor.usuarioId))throw new ErrorCobro('Sin autorización fiscal sintética vigente.',403,'SIN_AUTORIZACION_FISCAL');
}
function validar(e: Entrada, entidad: number) {
  const fecha = new Date(`${e.fecha}T00:00:00Z`);
  if (!Number.isSafeInteger(e.clienteId) || e.clienteId < 1 || !Number.isSafeInteger(entidad) || entidad < 1 ||
      typeof e.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.fecha) || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0,10) !== e.fecha ||
      typeof e.monto !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto) || new Decimal(e.monto).lte(0) ||
      typeof e.referencia !== 'string' || !e.referencia.trim() || e.referencia.trim().length > 120 ||
      typeof e.clave !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(e.clave) || !['GTQ','USD'].includes(e.moneda)) throw new ErrorCobro('Datos de anticipo inválidos.',400,'DATOS_INVALIDOS');
  return { clienteId:e.clienteId, fecha:e.fecha, monto:new Decimal(e.monto).toFixed(2), referencia:e.referencia.trim(), clave:e.clave,moneda:e.moneda };
}

/** Registro de efectivo sintético independiente de las facturas; todavía no genera póliza ni aplicación. */
export async function registrarAnticipoLab(actor: ActorCobro, entidad: number, entrada: Entrada) {
  const v=validar(entrada,entidad);
  const huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,actor.usuarioId,v.clienteId,v.fecha,v.monto,v.referencia,v.moneda])).digest('hex');
  return transaccionCobro(async c=>{
    await exigirLab(c);
    const [libros]=await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE',[actor.empresaId,entidad]);
    if(!libros.length) throw new ErrorCobro('Entidad no disponible.',404,'ENTIDAD_NO_DISPONIBLE');
    await exigirAccesoTx(c,actor,entidad,true);
    const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? LOCK IN SHARE MODE',[actor.empresaId,v.clienteId]);
    if(!clientes.length) throw new ErrorCobro('Cliente no disponible.',404,'CLIENTE_NO_DISPONIBLE');
    // El bloqueo del libro serializa las solicitudes con la misma clave.
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[actor.empresaId,entidad,v.clave]);
    if(previos.length){if(previos[0].huella!==huella)throw new ErrorCobro('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetido:true};}
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por,moneda) VALUES(?,?,?,?,?,?,?,?,?,?)',[actor.empresaId,entidad,v.clienteId,v.fecha,v.monto,v.referencia,v.clave,huella,actor.usuarioId,v.moneda]);
    await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_anticipo_lab',detalle:`Entidad #${entidad}; cliente #${v.clienteId}; anticipo #${r.insertId}; ${v.moneda} ${v.monto}.`});
    return {id:r.insertId,repetido:false};
  });
}

export async function listarAnticiposLab(actor: ActorCobro, entidad: number) {
  return transaccionCobro(async c=>{
    await exigirLab(c);
    const [libros]=await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE',[actor.empresaId,entidad]);
    if(!libros.length) throw new ErrorCobro('Entidad no disponible.',404,'ENTIDAD_NO_DISPONIBLE');
    await exigirAccesoTx(c,actor,entidad,false);
    const [rows]=await c.query<RowDataPacket[]>(`SELECT a.id,a.cliente_id,cl.nombre,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,a.monto,a.referencia,a.moneda,
      COALESCE((SELECT SUM(x.monto) FROM fact_anticipo_aplicacion_lab x WHERE x.empresa_id=a.empresa_id AND x.entidad_id=a.entidad_id AND x.anticipo_id=a.id AND x.reversado_en IS NULL),0) aplicado
      FROM fact_anticipo_lab a JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id
      WHERE a.empresa_id=? AND a.entidad_id=? ORDER BY a.id DESC LIMIT 100`,[actor.empresaId,entidad]);
    const ids=rows.map(r=>Number(r.id));
    const [movimientos]=ids.length?await c.query<RowDataPacket[]>(`SELECT m.id,m.anticipo_id,m.factura_id,DATE_FORMAT(m.fecha,'%Y-%m-%d') fecha,m.monto,m.moneda,m.creado_por,m.reversado_por,DATE_FORMAT(m.reversado_en,'%Y-%m-%d %H:%i:%s') reversado_en,m.motivo_reversion,f.numero_factura,u.nombre creado_nombre,r.nombre reversado_nombre FROM fact_anticipo_aplicacion_lab m JOIN fact_facturas f ON f.id=m.factura_id AND f.empresa_id=m.empresa_id AND f.entidad_id=m.entidad_id LEFT JOIN usuarios u ON u.id=m.creado_por LEFT JOIN usuarios r ON r.id=m.reversado_por WHERE m.empresa_id=? AND m.entidad_id=? AND m.anticipo_id IN (${ids.map(()=>'?').join(',')}) ORDER BY m.id`,[actor.empresaId,entidad,...ids]):[[]];
    return rows.map(r=>({id:Number(r.id),clienteId:Number(r.cliente_id),cliente:String(r.nombre),fecha:String(r.fecha),monto:new Decimal(String(r.monto)).toFixed(2),disponible:new Decimal(String(r.monto)).minus(String(r.aplicado)).toFixed(2),moneda:r.moneda==null?null:String(r.moneda),referencia:String(r.referencia),movimientos:movimientos.filter(m=>Number(m.anticipo_id)===Number(r.id)).map(m=>({id:Number(m.id),facturaId:Number(m.factura_id),numeroFactura:m.numero_factura==null?null:String(m.numero_factura),fecha:String(m.fecha),monto:new Decimal(String(m.monto)).toFixed(2),moneda:String(m.moneda),creadoPor:Number(m.creado_por),creadoNombre:m.creado_nombre==null?null:String(m.creado_nombre),reversadoPor:m.reversado_por==null?null:Number(m.reversado_por),reversadoNombre:m.reversado_nombre==null?null:String(m.reversado_nombre),reversadoEn:m.reversado_en==null?null:String(m.reversado_en),motivo:m.motivo_reversion==null?null:String(m.motivo_reversion)}))}));
  });
}
