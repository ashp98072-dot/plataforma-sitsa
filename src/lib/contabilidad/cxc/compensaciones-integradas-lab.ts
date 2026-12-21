import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { aplicarCompensacionCxpTx, normalizarNit, reversarCompensacionCxpTx, validarAutorizadorTx } from '@/lib/contabilidad/cxp/compensaciones';
import { ErrorCxp } from '@/lib/contabilidad/cxp/errores';
import { bloquearAmbito } from '@/lib/contabilidad/ambito';
import { exigirLab } from '@/lib/contabilidad/reportes/estados-lab';
import { registrarAuditoriaTx } from '@/lib/auditoria';
import { fechaIso, idPositivo, importe } from '@/lib/contabilidad/cxp/validacion';
import { ajustesNotasLab } from './ajustes-notas-lab';
import { compensacionesVigentesTx } from './compensaciones-saldo-lab';
import { existePlanCuotasTx } from './cuotas-cobro-lab';
import { exigirAccesoTx } from '@/lib/facturacion/anticipos-lab';
import { aplicadoAnticiposLab } from '@/lib/facturacion/anticipos-saldo-lab';
import { SQL_COBRADO } from '@/lib/facturacion/cobrado';
import { ErrorCobro, transaccionCobro, type ActorCobro } from '@/lib/facturacion/cobros';
import { modoLaboratorioSintetico } from '@/lib/contabilidad/reportes/modo-laboratorio';

type Aplicacion = { facturaId: number; monto: string };
type Entrada = { proveedorId: number; clienteId: number; fecha: string; clave: string; autorizacionId: number; aplicacionesCxp: Aplicacion[]; aplicacionesCxc: Aplicacion[] };
function aplicaciones(v: Aplicacion[]): Aplicacion[] {
 if (!Array.isArray(v) || !v.length || v.length > 50) throw new ErrorCobro('Aplicaciones invalidas.',400,'DATOS_INVALIDOS');
 const vistos = new Set<number>();
 return v.map(x => { const facturaId=idPositivo(x?.facturaId,'Factura'); if(vistos.has(facturaId))throw new ErrorCobro('Factura repetida.',400,'DATOS_INVALIDOS');vistos.add(facturaId);return {facturaId,monto:importe(x?.monto,'Monto')}; }).sort((a,b)=>a.facturaId-b.facturaId);
}
const total = (v: Aplicacion[]) => v.reduce((s,a)=>s.plus(a.monto),new Decimal(0)).toFixed(2);
function habilitado() {
 if (!modoLaboratorioSintetico() || process.env.MIL_CXC_COMPENSACIONES_LAB !== 'si') throw new ErrorCobro('Laboratorio no disponible.',404,'LAB_NO_DISPONIBLE');
}
function contexto(actor:ActorCobro,entidadId:number) { return {empresaId:actor.empresaId,ambito:{entidadId,usuarioId:actor.usuarioId,admin:false},actor:{id:actor.usuarioId,username:actor.usuario}}; }
async function evidencia(c:PoolConnection,actor:ActorCobro,entidad:number,id:number,huella?:string) {
 const [cab]=await c.query<RowDataPacket[]>('SELECT x.huella_cxc,p.monto,p.moneda,p.reversado_en FROM cxc_compensacion_lab x JOIN cxp_compensacion_lab p ON p.empresa_id=x.empresa_id AND p.entidad_id=x.entidad_id AND p.id=x.compensacion_id WHERE x.empresa_id=? AND x.entidad_id=? AND x.compensacion_id=?',[actor.empresaId,entidad,id]);
 const [ap]=await c.query<RowDataPacket[]>('SELECT factura_id,CAST(monto AS CHAR) monto,moneda FROM cxc_compensacion_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND compensacion_id=? ORDER BY factura_id',[actor.empresaId,entidad,id]);
 if(cab.length!==1 || !ap.length || cab[0].moneda!=='GTQ' || ap.some(a=>a.moneda!=='GTQ') || !ap.reduce((s,a)=>s.plus(String(a.monto)),new Decimal(0)).eq(String(cab[0].monto)) || (huella!==undefined && cab[0].huella_cxc!==huella)) throw new ErrorCobro('Compensacion sin evidencia CxC compatible.',409,'EVIDENCIA_CXC_INVALIDA');
 return {ap,estado:cab[0].reversado_en == null?'VIGENTE' as const:'REVERTIDA' as const};
}

type Operacion='APLICAR'|'REVERTIR';
type Contenido={clienteId:number;proveedorId:number;fecha:string;cxc:Aplicacion[];cxp:Aplicacion[]};
/** Huella COMPLETA de la operación (partes, fecha y ambos lados); cualquier cambio de contenido invalida la autorización previa. */
function huellaApertura(empresa:number,entidad:number,k:Contenido){return createHash('sha256').update(JSON.stringify(['APLICAR',2,empresa,entidad,k.clienteId,k.proveedorId,k.fecha,k.cxc,k.cxp])).digest('hex');}
function huellaReverso(empresa:number,entidad:number,id:number,fecha:string,motivo:string){return createHash('sha256').update(JSON.stringify(['REVERTIR',2,empresa,entidad,id,fecha,motivo])).digest('hex');}
function tablaAutorizaciones(e:unknown):never{if((e as {code?:string}).code==='ER_NO_SUCH_TABLE')throw new ErrorCobro('Autorizaciones de compensacion no instaladas.',409,'AUTORIZACION_NO_INSTALADA');throw e;}

/** Crea la autorización con la SESIÓN autenticada de quien autoriza (nunca un identificador recibido en la petición). Exige ahora permiso de CxP y B1 de aprobación. */
export async function autorizarCompensacionCxcLab(autorizador:ActorCobro,entidad:number,e:({operacion:'APLICAR'}&Omit<Entrada,'clave'|'autorizacionId'>)|{operacion:'REVERTIR';compensacionId:number;fecha:string;motivo:string}){
 habilitado();idPositivo(entidad,'Entidad');
 let operacion:Operacion,huella:string;
 if(e.operacion==='APLICAR'){
  const proveedorId=idPositivo(e.proveedorId,'Proveedor'),clienteId=idPositivo(e.clienteId,'Cliente'),fecha=fechaIso(e.fecha,'Fecha'),cxc=aplicaciones(e.aplicacionesCxc),cxp=aplicaciones(e.aplicacionesCxp);
  if(!new Decimal(total(cxc)).eq(total(cxp)))throw new ErrorCobro('Las aplicaciones no cuadran.',400,'APLICACIONES_NO_CUADRAN');
  operacion='APLICAR';huella=huellaApertura(autorizador.empresaId,entidad,{clienteId,proveedorId,fecha,cxc,cxp});
 }else if(e.operacion==='REVERTIR'){
  const motivo=typeof e.motivo==='string'?e.motivo.trim():'';if(motivo.length<3||motivo.length>300)throw new ErrorCobro('El motivo es obligatorio (3 a 300 caracteres).',400,'MOTIVO_REQUERIDO');
  operacion='REVERTIR';huella=huellaReverso(autorizador.empresaId,entidad,idPositivo(e.compensacionId,'Compensacion'),fechaIso(e.fecha,'Fecha'),motivo);
 }else throw new ErrorCobro('Operacion invalida.',400,'DATOS_INVALIDOS');
 return transaccionCobro(async c=>{
  const ambito={entidadId:entidad,usuarioId:autorizador.usuarioId,admin:false};
  await bloquearAmbito(c,autorizador.empresaId,ambito,true);
  await exigirLab(c);
  await validarAutorizadorTx(c,autorizador.empresaId,entidad,autorizador.usuarioId).catch(x=>{if(x instanceof ErrorCxp&&x.codigo==='AUTORIZADOR_SIN_PERMISO'||x instanceof ErrorCxp&&x.codigo==='AUTORIZADOR_SIN_B1')throw new ErrorCobro('Sin permiso o autorizacion fiscal para autorizar compensaciones.',403,x.codigo);throw x;});
  // La autorización solo se registra sobre objetos que existen en ESTE alcance (empresa/entidad): sin evidencia inerte ni sondeo entre entidades
  if(e.operacion==='REVERTIR'){
   const [x]=await c.query<RowDataPacket[]>('SELECT compensacion_id FROM cxc_compensacion_lab WHERE empresa_id=? AND entidad_id=? AND compensacion_id=?',[autorizador.empresaId,entidad,Number(e.compensacionId)]).catch(()=>[[]] as unknown as [RowDataPacket[]]);
   if(x.length!==1)throw new ErrorCobro('Compensación no encontrada.',404,'COMPENSACION_NO_ENCONTRADA');
  }else{
   const ids=[...new Set(aplicaciones(e.aplicacionesCxc).map(a=>Number(a.facturaId)))];
   const [x]=await c.query<RowDataPacket[]>(`SELECT id FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(()=>'?').join(',')})`,[autorizador.empresaId,entidad,...ids]);
   if(x.length!==ids.length)throw new ErrorCobro('Factura no disponible en esta entidad.',404,'FACTURA_NO_ENCONTRADA');
  }
  try{
   const [previa]=await c.query<RowDataPacket[]>("SELECT id FROM cxc_compensacion_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND huella=? AND autorizado_por=? AND estado='VIGENTE' ORDER BY id LIMIT 1 FOR UPDATE",[autorizador.empresaId,entidad,operacion,huella,autorizador.usuarioId]);
   if(previa.length)return {id:Number(previa[0].id),huella,operacion,repetido:true};
   const [r]=await c.execute<ResultSetHeader>("INSERT INTO cxc_compensacion_autorizacion_lab(empresa_id,entidad_id,operacion,huella,autorizado_por) VALUES(?,?,?,?,?)",[autorizador.empresaId,entidad,operacion,huella,autorizador.usuarioId]);
   await registrarAuditoriaTx(c,{empresaId:autorizador.empresaId,usuario:autorizador.usuario,modulo:'contabilidad',accion:'cxc_compensacion_autorizar_lab',detalle:JSON.stringify({entidad,autorizacionId:Number(r.insertId),operacion,huella})});
   return {id:Number(r.insertId),huella,operacion,repetido:false};
  }catch(x){return tablaAutorizaciones(x);}
 });
}
export async function revocarAutorizacionCompensacionCxcLab(autorizador:ActorCobro,entidad:number,autorizacionId:number){
 habilitado();idPositivo(entidad,'Entidad');idPositivo(autorizacionId,'Autorizacion');
 return transaccionCobro(async c=>{
  await bloquearAmbito(c,autorizador.empresaId,{entidadId:entidad,usuarioId:autorizador.usuarioId,admin:false},true);
  await exigirLab(c);
  try{
   const [a]=await c.query<RowDataPacket[]>("SELECT autorizado_por,estado FROM cxc_compensacion_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[autorizador.empresaId,entidad,autorizacionId]);
   if(a.length!==1||Number(a[0].autorizado_por)!==autorizador.usuarioId)throw new ErrorCobro('Autorizacion no encontrada.',404,'AUTORIZACION_NO_ENCONTRADA');
   if(a[0].estado!=='VIGENTE')throw new ErrorCobro('La autorizacion ya no esta vigente.',409,'AUTORIZACION_NO_VIGENTE');
   await c.execute("UPDATE cxc_compensacion_autorizacion_lab SET estado='REVOCADA',revocado_en=NOW(3) WHERE empresa_id=? AND entidad_id=? AND id=?",[autorizador.empresaId,entidad,autorizacionId]);
   return {id:autorizacionId,estado:'REVOCADA' as const};
  }catch(x){return tablaAutorizaciones(x);}
 });
}
/** Se ejecuta DESPUÉS de los bloqueos canónicos (facturas CxP → empresa/entidad → B1). Devuelve quién autorizó; el contrato CxP vuelve a exigir independencia, permiso y B1 vigentes. */
async function resolverAutorizacionTx(c:PoolConnection,actor:ActorCobro,entidad:number,operacion:Operacion,autorizacionId:number,huella:string,clave:string|number){
 try{
  const [a]=await c.query<RowDataPacket[]>("SELECT operacion,huella,autorizado_por,estado,compensacion_id FROM cxc_compensacion_autorizacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE",[actor.empresaId,entidad,autorizacionId]);
  if(a.length!==1)throw new ErrorCobro('Autorizacion no encontrada.',404,'AUTORIZACION_NO_ENCONTRADA');
  const x=a[0];
  if(x.operacion!==operacion||x.huella!==huella)throw new ErrorCobro('La autorizacion no corresponde al contenido completo de la operacion.',409,'AUTORIZACION_NO_COINCIDE');
  if(x.estado==='REVOCADA')throw new ErrorCobro('La autorizacion fue revocada.',409,'AUTORIZACION_REVOCADA');
  if(x.estado==='CONSUMIDA'){
   // Reintento idempotente de la MISMA operación (misma clave, o misma compensación en la reversión); cualquier otro uso es doble consumo.
   const compensacionId=Number(x.compensacion_id);
   if(operacion==='REVERTIR'){if(compensacionId!==Number(clave))throw new ErrorCobro('La autorizacion ya fue consumida.',409,'AUTORIZACION_CONSUMIDA');}
   else{const [k]=await c.query<RowDataPacket[]>("SELECT clave FROM cxp_compensacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?",[actor.empresaId,entidad,compensacionId]);if(k.length!==1||k[0].clave!==clave)throw new ErrorCobro('La autorizacion ya fue consumida.',409,'AUTORIZACION_CONSUMIDA');}
  }
  return Number(x.autorizado_por);
 }catch(e){return tablaAutorizaciones(e);}
}
async function consumirAutorizacionTx(c:PoolConnection,actor:ActorCobro,entidad:number,autorizacionId:number,compensacionId:number){
 const [r]=await c.execute<ResultSetHeader>("UPDATE cxc_compensacion_autorizacion_lab SET estado='CONSUMIDA',compensacion_id=?,consumido_por=?,consumido_en=NOW(3) WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='VIGENTE'",[compensacionId,actor.usuarioId,actor.empresaId,entidad,autorizacionId]);
 if(r.affectedRows!==1)throw new ErrorCobro('La autorizacion ya fue consumida.',409,'AUTORIZACION_CONSUMIDA');
}

/** Entrada interna: no tiene ruta publica; el llamador debe pasar por este escritor completo. */
export async function aplicarCompensacionCxcLab(actor:ActorCobro,entidad:number,e:Entrada) {
 habilitado();idPositivo(entidad,'Entidad');const proveedorId=idPositivo(e.proveedorId,'Proveedor'),clienteId=idPositivo(e.clienteId,'Cliente'),autorizacionId=idPositivo(e.autorizacionId,'Autorizacion'),fecha=fechaIso(e.fecha,'Fecha');
 if(typeof e.clave!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Clave invalida.',400,'DATOS_INVALIDOS');
 const cxc=aplicaciones(e.aplicacionesCxc),cxp=aplicaciones(e.aplicacionesCxp);
 if(!new Decimal(total(cxc)).eq(total(cxp)))throw new ErrorCobro('Las aplicaciones no cuadran.',400,'APLICACIONES_NO_CUADRAN');
 const huella=huellaApertura(actor.empresaId,entidad,{clienteId,proveedorId,fecha,cxc,cxp});
 return transaccionCobro(async c=>{
  const resultado=await aplicarCompensacionCxpTx(c,contexto(actor,entidad),{proveedorId,clienteId,fecha,resolverAutorizador:tx=>resolverAutorizacionTx(tx,actor,entidad,'APLICAR',autorizacionId,huella,e.clave),clave:e.clave,referenciaCxc:`CXC-${huella}`,aplicaciones:cxp,bloquearCxc:async tx=>{
   await exigirAccesoTx(tx,actor,entidad,true);
   const ids=cxc.map(a=>a.facturaId);
   const [facturas]=await tx.query<RowDataPacket[]>(`SELECT id,cliente_id,estado_admin,moneda,monto_total,cliente_nit_snapshot,DATE_FORMAT(fecha_emision,'%Y-%m-%d') fecha FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[actor.empresaId,entidad,...ids]);
   if(facturas.length!==ids.length)throw new ErrorCobro('Factura no disponible.',404,'FACTURA_NO_ENCONTRADA');
   const [clientes]=await tx.query<RowDataPacket[]>('SELECT nit FROM clientes WHERE empresa_id=? AND id=? FOR UPDATE',[actor.empresaId,clienteId]);
   if(clientes.length!==1)throw new ErrorCobro('Cliente no disponible.',404,'CLIENTE_NO_DISPONIBLE');
   const nit=normalizarNit(clientes[0].nit);
   for(const f of facturas){
    if(Number(f.cliente_id)!==clienteId||f.estado_admin!=='Emitida'||f.moneda!=='GTQ'||!f.fecha||fecha<String(f.fecha)||!nit||nit!==normalizarNit(f.cliente_nit_snapshot))throw new ErrorCobro('Factura incompatible con la contraparte o fecha.',409,'FACTURA_NO_DISPONIBLE');
    if(await existePlanCuotasTx(tx,actor.empresaId,entidad,Number(f.id)))throw new ErrorCobro('La factura tiene un plan de cuotas incompatible.',409,'PLAN_CUOTAS_INCOMPATIBLE');
    const [eventos]=await tx.query<RowDataPacket[]>("SELECT e.id FROM cont_eventos e JOIN cont_asientos a ON a.empresa_id=e.empresa_id AND a.entidad_id=e.entidad_id AND a.id=e.asiento_id AND a.estado='Registrado' WHERE e.empresa_id=? AND e.entidad_id=? AND e.factura_id=? AND e.tipo_evento='FACTURA_EMITIDA' AND NOT EXISTS(SELECT 1 FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id)",[actor.empresaId,entidad,f.id]);
    if(eventos.length!==1)throw new ErrorCobro('Factura sin contabilizacion vigente.',409,'FACTURA_SIN_MAYOR');
   }
   const [pagos]=await tx.query<RowDataPacket[]>(`SELECT factura_id,SUM(monto) total FROM ${SQL_COBRADO} WHERE empresa_id=? AND factura_id IN (${ids.map(()=>'?').join(',')}) GROUP BY factura_id`,[actor.empresaId,...ids]);
   const anticipos=await aplicadoAnticiposLab(tx,actor.empresaId,ids),notas=await ajustesNotasLab(tx,actor.empresaId,ids),comp=await compensacionesVigentesTx(tx,actor.empresaId,entidad,'GTQ',ids);
   for(const a of cxc){const f=facturas.find(f=>Number(f.id)===a.facturaId)!;const pagado=pagos.find(p=>Number(p.factura_id)===a.facturaId);const saldo=new Decimal(String(f.monto_total)).minus(String(pagado?.total??0)).minus(anticipos.get(a.facturaId)??0).minus(notas.get(a.facturaId)??0).minus(comp.get(a.facturaId)??0);if(new Decimal(a.monto).gt(saldo))throw new ErrorCobro('La compensacion supera el saldo.',409,'SOBREAPLICACION');}
   return {clienteNit:nit};
  }});
  if(resultado.repetido){await exigirAccesoTx(c,actor,entidad,true);const anterior=await evidencia(c,actor,entidad,resultado.id,huella);if(JSON.stringify(anterior.ap.map(a=>[Number(a.factura_id),new Decimal(String(a.monto)).toFixed(2),String(a.moneda)]))!==JSON.stringify(cxc.map(a=>[a.facturaId,a.monto,'GTQ'])))throw new ErrorCobro('Aplicaciones CxC incompatibles.',409,'EVIDENCIA_CXC_INVALIDA');return {...resultado,estado:anterior.estado};}
  if(!resultado.eventoId||!resultado.asientoId||!new Decimal(resultado.monto).eq(total(cxc)))throw new ErrorCobro('Falta contabilizacion conjunta.',409,'EVENTO_NO_DISPONIBLE');
  await c.execute('INSERT INTO cxc_compensacion_lab(empresa_id,entidad_id,compensacion_id,huella_cxc) VALUES(?,?,?,?)',[actor.empresaId,entidad,resultado.id,huella]);
  for(const a of cxc)await c.execute("INSERT INTO cxc_compensacion_aplicacion_lab(empresa_id,entidad_id,compensacion_id,factura_id,moneda,monto) VALUES(?,?,?,?,'GTQ',?)",[actor.empresaId,entidad,resultado.id,a.facturaId,a.monto]);
  await consumirAutorizacionTx(c,actor,entidad,autorizacionId,resultado.id);
  return {...resultado,estado:'VIGENTE' as const};
 });
}

export async function reversarCompensacionCxcLab(actor:ActorCobro,entidad:number,id:number,fecha:string,motivo:string,autorizacionId:number){
 habilitado();idPositivo(entidad,'Entidad');idPositivo(id,'Compensacion');idPositivo(autorizacionId,'Autorizacion');
 const motivoN=typeof motivo==='string'?motivo.trim():'';const huellaRev=huellaReverso(actor.empresaId,entidad,id,fechaIso(fecha,'Fecha'),motivoN);
 return transaccionCobro(async c=>{
  const r=await reversarCompensacionCxpTx(c,contexto(actor,entidad),{compensacionId:id,fecha,motivo,resolverAutorizador:tx=>resolverAutorizacionTx(tx,actor,entidad,'REVERTIR',autorizacionId,huellaRev,id),bloquearCxc:async tx=>{
   await exigirAccesoTx(tx,actor,entidad,true,'cxc_anular_cobro');
   const {ap}=await evidencia(tx,actor,entidad,id);const ids=ap.map(a=>Number(a.factura_id));
   const [fs]=await tx.query<RowDataPacket[]>(`SELECT id,estado_admin,moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[actor.empresaId,entidad,...ids]);
   if(fs.length!==ids.length||fs.some(f=>f.estado_admin!=='Emitida'||f.moneda!=='GTQ'))throw new ErrorCobro('Factura no disponible para reverso.',409,'FACTURA_NO_DISPONIBLE');
   for(const f of fs)if(await existePlanCuotasTx(tx,actor.empresaId,entidad,Number(f.id)))throw new ErrorCobro('Plan de cuotas incompatible.',409,'PLAN_CUOTAS_INCOMPATIBLE');
   return {facturaIds:ids};
  }});
  if(r.repetido){await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');await evidencia(c,actor,entidad,id);}
  else await consumirAutorizacionTx(c,actor,entidad,autorizacionId,id);
  return r;
 });
}
