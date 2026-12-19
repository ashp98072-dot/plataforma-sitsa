import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { aplicarCompensacionCxpTx, normalizarNit, reversarCompensacionCxpTx } from '@/lib/contabilidad/cxp/compensaciones';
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
type Entrada = { proveedorId: number; clienteId: number; fecha: string; clave: string; autorizadoPor: number; aplicacionesCxp: Aplicacion[]; aplicacionesCxc: Aplicacion[] };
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

/** Entrada interna: no tiene ruta publica; el llamador debe pasar por este escritor completo. */
export async function aplicarCompensacionCxcLab(actor:ActorCobro,entidad:number,e:Entrada) {
 habilitado();idPositivo(entidad,'Entidad');const proveedorId=idPositivo(e.proveedorId,'Proveedor'),clienteId=idPositivo(e.clienteId,'Cliente'),autorizadoPor=idPositivo(e.autorizadoPor,'Autorizador'),fecha=fechaIso(e.fecha,'Fecha');
 if(typeof e.clave!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(e.clave))throw new ErrorCobro('Clave invalida.',400,'DATOS_INVALIDOS');
 const cxc=aplicaciones(e.aplicacionesCxc),cxp=aplicaciones(e.aplicacionesCxp);
 if(!new Decimal(total(cxc)).eq(total(cxp)))throw new ErrorCobro('Las aplicaciones no cuadran.',400,'APLICACIONES_NO_CUADRAN');
 const huella=createHash('sha256').update(JSON.stringify([1,actor.empresaId,entidad,clienteId,proveedorId,fecha,autorizadoPor,cxc])).digest('hex');
 return transaccionCobro(async c=>{
  const resultado=await aplicarCompensacionCxpTx(c,contexto(actor,entidad),{proveedorId,clienteId,fecha,autorizadoPor,clave:e.clave,referenciaCxc:`CXC-${huella}`,aplicaciones:cxp,bloquearCxc:async tx=>{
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
  return {...resultado,estado:'VIGENTE' as const};
 });
}

export async function reversarCompensacionCxcLab(actor:ActorCobro,entidad:number,id:number,fecha:string,motivo:string,autorizadoPor:number){
 habilitado();idPositivo(entidad,'Entidad');idPositivo(id,'Compensacion');
 return transaccionCobro(async c=>{
  const r=await reversarCompensacionCxpTx(c,contexto(actor,entidad),{compensacionId:id,fecha,motivo,autorizadoPor,bloquearCxc:async tx=>{
   await exigirAccesoTx(tx,actor,entidad,true,'cxc_anular_cobro');
   const {ap}=await evidencia(tx,actor,entidad,id);const ids=ap.map(a=>Number(a.factura_id));
   const [fs]=await tx.query<RowDataPacket[]>(`SELECT id,estado_admin,moneda FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,[actor.empresaId,entidad,...ids]);
   if(fs.length!==ids.length||fs.some(f=>f.estado_admin!=='Emitida'||f.moneda!=='GTQ'))throw new ErrorCobro('Factura no disponible para reverso.',409,'FACTURA_NO_DISPONIBLE');
   for(const f of fs)if(await existePlanCuotasTx(tx,actor.empresaId,entidad,Number(f.id)))throw new ErrorCobro('Plan de cuotas incompatible.',409,'PLAN_CUOTAS_INCOMPATIBLE');
   return {facturaIds:ids};
  }});
  if(r.repetido){await exigirAccesoTx(c,actor,entidad,true,'cxc_anular_cobro');await evidencia(c,actor,entidad,id);}
  return r;
 });
}
