import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { ErrorCobro, transaccionCobro, type ActorCobro } from './cobros';

type Entrada = { clienteId: number; fecha: string; monto: string; referencia: string; clave: string };
function validar(e: Entrada, entidad: number) {
  const fecha = new Date(`${e.fecha}T00:00:00Z`);
  if (!Number.isSafeInteger(e.clienteId) || e.clienteId < 1 || !Number.isSafeInteger(entidad) || entidad < 1 ||
      typeof e.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.fecha) || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0,10) !== e.fecha ||
      typeof e.monto !== 'string' || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.monto) || new Decimal(e.monto).lte(0) ||
      typeof e.referencia !== 'string' || !e.referencia.trim() || e.referencia.trim().length > 120 ||
      typeof e.clave !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(e.clave)) throw new ErrorCobro('Datos de anticipo inválidos.',400,'DATOS_INVALIDOS');
  return { clienteId:e.clienteId, fecha:e.fecha, monto:new Decimal(e.monto).toFixed(2), referencia:e.referencia.trim(), clave:e.clave };
}

/** Registro de efectivo sintético independiente de las facturas; todavía no genera póliza ni aplicación. */
export async function registrarAnticipoLab(actor: ActorCobro, entidad: number, entrada: Entrada) {
  const v=validar(entrada,entidad);
  const huella=createHash('sha256').update(JSON.stringify([actor.empresaId,entidad,v.clienteId,v.fecha,v.monto,v.referencia])).digest('hex');
  return transaccionCobro(async c=>{
    await exigirLab(c);
    const [libros]=await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE',[actor.empresaId,entidad]);
    if(!libros.length) throw new ErrorCobro('Entidad no disponible.',404,'ENTIDAD_NO_DISPONIBLE');
    const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? LOCK IN SHARE MODE',[actor.empresaId,v.clienteId]);
    if(!clientes.length) throw new ErrorCobro('Cliente no disponible.',404,'CLIENTE_NO_DISPONIBLE');
    // El bloqueo del libro serializa las solicitudes con la misma clave.
    const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND clave=?',[actor.empresaId,entidad,v.clave]);
    if(previos.length){if(previos[0].huella!==huella)throw new ErrorCobro('Clave ya usada con otro contenido.',409,'CLAVE_REUTILIZADA');return {id:Number(previos[0].id),repetido:true};}
    const [r]=await c.execute<ResultSetHeader>('INSERT INTO fact_anticipo_lab(empresa_id,entidad_id,cliente_id,fecha,monto,referencia,clave,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?)',[actor.empresaId,entidad,v.clienteId,v.fecha,v.monto,v.referencia,v.clave,huella,actor.usuarioId]);
    await registrarAuditoriaTx(c,{empresaId:actor.empresaId,usuario:actor.usuario,modulo:'contabilidad',accion:'cxc_anticipo_lab',detalle:`Entidad #${entidad}; cliente #${v.clienteId}; anticipo #${r.insertId}; Q${v.monto}.`});
    return {id:r.insertId,repetido:false};
  });
}

export async function listarAnticiposLab(empresa: number, entidad: number) {
  return transaccionCobro(async c=>{
    await exigirLab(c);
    const [libros]=await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1',[empresa,entidad]);
    if(!libros.length) throw new ErrorCobro('Entidad no disponible.',404,'ENTIDAD_NO_DISPONIBLE');
    const [rows]=await c.query<RowDataPacket[]>(`SELECT a.id,a.cliente_id,cl.nombre,DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha,a.monto,a.referencia
      FROM fact_anticipo_lab a JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id
      WHERE a.empresa_id=? AND a.entidad_id=? ORDER BY a.id DESC LIMIT 100`,[empresa,entidad]);
    return rows.map(r=>({id:Number(r.id),clienteId:Number(r.cliente_id),cliente:String(r.nombre),fecha:String(r.fecha),monto:new Decimal(String(r.monto)).toFixed(2),disponible:new Decimal(String(r.monto)).toFixed(2),referencia:String(r.referencia)}));
  });
}
