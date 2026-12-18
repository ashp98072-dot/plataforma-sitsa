import type {PoolConnection,RowDataPacket,ResultSetHeader} from 'mysql2/promise';
import {bloquearAmbito,type AmbitoContable,AccesoContable} from '@/lib/contabilidad/ambito';
import {autorizarFiscalB1Tx} from '@/lib/contabilidad/autorizacion-fiscal-b1';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {transaccionCobro} from '@/lib/facturacion/cobros';
import Decimal from 'decimal.js';
import {exposicionCreditoTx} from './exposicion-credito-lab';

const id=(v:unknown)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<1||n>2147483647)throw new AccesoContable('Identificador inválido.',400);return n;};
async function acceso(c:PoolConnection,empresa:number,a:AmbitoContable,accion:'consulta'|'gestion'|'aprobacion'){
 await exigirLab(c);await bloquearAmbito(c,empresa,a,accion!=='consulta');
 if(!(await autorizarFiscalB1Tx(c,{empresaId:empresa,entidadId:a.entidadId,usuarioId:a.usuarioId,accion})).permitido)throw new AccesoContable('Sin autorización fiscal.',403);
}
export async function crearPoliticaCreditoLab(empresa:number,a:AmbitoContable,d:{clienteId:unknown;moneda:unknown;limite:unknown;accion:unknown}){
 const cliente=id(d.clienteId),moneda=d.moneda,limite=d.limite,accion=d.accion;
 if(typeof moneda!=='string'||!/^[A-Z]{3}$/.test(moneda)||typeof limite!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(limite)||(accion!=='ADVERTIR'&&accion!=='BLOQUEAR'))throw new AccesoContable('Política inválida.',400);
 return transaccionCobro(async c=>{await acceso(c,empresa,a,'gestion');const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=? FOR UPDATE',[empresa,cliente]);if(clientes.length!==1)throw new AccesoContable('Cliente no disponible.',404);
 const [versiones]=await c.query<RowDataPacket[]>('SELECT COALESCE(MAX(version),0) version FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=?',[empresa,a.entidadId,cliente,moneda]);const version=Number(versiones[0].version)+1;
 const [r]=await c.execute<ResultSetHeader>("INSERT INTO cxc_limite_politica_lab(empresa_id,entidad_id,cliente_id,moneda,version,limite,accion,estado,creado_por) VALUES(?,?,?,?,?,?,?,'BORRADOR',?)",[empresa,a.entidadId,cliente,moneda,version,new Decimal(limite).toFixed(2),accion,a.usuarioId]);
 await c.execute("INSERT INTO cxc_limite_historial_lab(politica_id,empresa_id,entidad_id,estado,usuario_id) VALUES(?,?,?,'BORRADOR',?)",[r.insertId,empresa,a.entidadId,a.usuarioId]);return {id:Number(r.insertId),version,estado:'BORRADOR'};});
}
export async function transicionarPoliticaCreditoLab(empresa:number,a:AmbitoContable,politica:unknown,accion:'solicitar'|'aprobar'|'revocar'){
 const politicaId=id(politica);if(!['solicitar','aprobar','revocar'].includes(accion))throw new AccesoContable('Acción inválida.',400);
 return transaccionCobro(async c=>{await acceso(c,empresa,a,accion==='aprobar'?'aprobacion':'gestion');const [rows]=await c.query<RowDataPacket[]>('SELECT * FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,a.entidadId,politicaId]);const p=rows[0];if(!p)throw new AccesoContable('Política no disponible.',404);
 const anterior=accion==='solicitar'?'BORRADOR':accion==='aprobar'?'SOLICITADA':'APROBADA',nuevo=accion==='solicitar'?'SOLICITADA':accion==='aprobar'?'APROBADA':'REVOCADA';
 if(p.estado!==anterior)throw new AccesoContable('Transición incompatible.',409);
 if(accion==='aprobar'&&(Number(p.creado_por)===a.usuarioId||Number(p.solicitado_por)===a.usuarioId))throw new AccesoContable('La aprobación requiere otro usuario.',403);
 if(accion==='aprobar'){const [vigentes]=await c.query<RowDataPacket[]>("SELECT id FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado='APROBADA' FOR UPDATE",[empresa,a.entidadId,p.cliente_id,p.moneda]);if(vigentes.length)throw new AccesoContable('Ya existe una política aprobada; revóquela primero.',409);}
 const columna=accion==='solicitar'?'solicitado_por':accion==='aprobar'?'aprobado_por':'revocado_por';await c.execute(`UPDATE cxc_limite_politica_lab SET estado=?,${columna}=? WHERE empresa_id=? AND entidad_id=? AND id=?`,[nuevo,a.usuarioId,empresa,a.entidadId,politicaId]);
 await c.execute('INSERT INTO cxc_limite_historial_lab(politica_id,empresa_id,entidad_id,estado,usuario_id) VALUES(?,?,?,?,?)',[politicaId,empresa,a.entidadId,nuevo,a.usuarioId]);return {id:politicaId,estado:nuevo};});
}
export async function listarPoliticasCreditoLab(empresa:number,a:AmbitoContable,clienteId:unknown){const cliente=id(clienteId);return transaccionCobro(async c=>{await acceso(c,empresa,a,'consulta');const [rows]=await c.query<RowDataPacket[]>('SELECT id,cliente_id,moneda,version,limite,accion,estado,creado_por,solicitado_por,aprobado_por,revocado_por FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? ORDER BY id DESC',[empresa,a.entidadId,cliente]);const [historial]=await c.query<RowDataPacket[]>('SELECT h.politica_id,h.estado,h.usuario_id,h.fecha FROM cxc_limite_historial_lab h JOIN cxc_limite_politica_lab p ON p.id=h.politica_id AND p.empresa_id=h.empresa_id AND p.entidad_id=h.entidad_id WHERE p.empresa_id=? AND p.entidad_id=? AND p.cliente_id=? ORDER BY h.id',[empresa,a.entidadId,cliente]);const [decisiones]=await c.query<RowDataPacket[]>('SELECT id,factura_id,usuario_id,moneda,politica_id,politica_version,limite,exposicion,incremento,proyectado,decision,fecha FROM cxc_credito_decision_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? ORDER BY id DESC LIMIT 200',[empresa,a.entidadId,cliente]);return {politicas:rows,historial,decisiones};});}

/** Consulta de exposición y política; no autoriza emisiones ni acepta saldos del navegador. */
export async function consultarExposicionCreditoLab(empresa:number,a:AmbitoContable,clienteId:unknown,moneda:unknown){
 const cliente=id(clienteId);if(typeof moneda!=='string'||!/^[A-Z]{3}$/.test(moneda))throw new AccesoContable('Moneda inválida.',400);
 return transaccionCobro(async c=>{await acceso(c,empresa,a,'consulta');const exposicion=await exposicionCreditoTx(c,empresa,a.entidadId,cliente,moneda);
 const [politicas]=await c.query<RowDataPacket[]>("SELECT id,version,CAST(limite AS CHAR) limite,accion FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado='APROBADA' FOR UPDATE",[empresa,a.entidadId,cliente,moneda]);
 if(politicas.length>1)throw new AccesoContable('Políticas aprobadas incompatibles.',409);
 const p=politicas[0],disponible=p?Decimal.max(new Decimal(String(p.limite)).minus(exposicion.exposicion),0).toFixed(2):null;
 return {...exposicion,politica:p?{id:Number(p.id),version:Number(p.version),limite:new Decimal(String(p.limite)).toFixed(2),accion:String(p.accion)}:null,disponible};});
}
