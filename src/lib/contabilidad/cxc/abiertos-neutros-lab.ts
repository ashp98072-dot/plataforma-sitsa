import {aplicacionesMigradasPor} from './anticipos-migrados-saldo-lab';
import {createHash} from 'node:crypto';
import Decimal from 'decimal.js';
import type {PoolConnection,ResultSetHeader,RowDataPacket} from 'mysql2/promise';
import {bloquearAmbito,type AmbitoContable} from '@/lib/contabilidad/ambito';
import {autorizarFiscalB1Tx} from '@/lib/contabilidad/autorizacion-fiscal-b1';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {registrarAuditoriaTx} from '@/lib/auditoria';
import {ErrorCobro} from '@/lib/facturacion/cobros';

export type AbiertoNeutral={clienteCodigo:string;documento:string;fecha:string;vencimiento:string;saldo:string;moneda:'GTQ';identidadMigracion:string};
const fechaValida=(s:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(`${s}T00:00:00Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;};
async function autorizar(c:PoolConnection,empresa:number,a:AmbitoContable){
 await exigirLab(c);await bloquearAmbito(c,empresa,a,true);
 const p=await autorizarFiscalB1Tx(c,{empresaId:empresa,entidadId:a.entidadId,usuarioId:a.usuarioId,accion:'aprobacion'});
 if(!p.permitido)throw new ErrorCobro('Sin autorización fiscal de aprobación.',403,'SIN_AUTORIZACION_FISCAL');
}

/** El llamador es dueño de la transacción; no crea facturas ni asientos. */
export async function promoverCxcAbiertoTx(c:PoolConnection,empresa:number,a:AmbitoContable,usuario:string,e:AbiertoNeutral){
 if(typeof e.clienteCodigo!=='string'||!e.clienteCodigo.trim()||e.clienteCodigo.trim().length>40||typeof e.documento!=='string'||!e.documento.trim()||e.documento.trim().length>120||typeof e.identidadMigracion!=='string'||!e.identidadMigracion.trim()||e.identidadMigracion.trim().length>100||typeof e.fecha!=='string'||!fechaValida(e.fecha)||typeof e.vencimiento!=='string'||!fechaValida(e.vencimiento)||e.vencimiento<e.fecha||typeof e.saldo!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(e.saldo)||new Decimal(e.saldo).lte(0)||e.moneda!=='GTQ')throw new ErrorCobro('Documento abierto inválido.',400,'DATOS_INVALIDOS');
 const codigo=e.clienteCodigo.trim(),documento=e.documento.trim(),identidad=e.identidadMigracion.trim(),saldo=new Decimal(e.saldo).toFixed(2);
 await autorizar(c,empresa,a);
 const [preparados]=await c.query<RowDataPacket[]>("SELECT id FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? AND clase='CLIENTE' AND BINARY clave=BINARY ? AND promovido=1 FOR UPDATE",[empresa,a.entidadId,codigo]);
 if(preparados.length!==1)throw new ErrorCobro('Cliente preparado y promovido no acreditado.',409,'CLIENTE_NO_ACREDITADO');
 const [clientes]=await c.query<RowDataPacket[]>("SELECT id FROM clientes WHERE empresa_id=? AND BINARY codigo=BINARY ? AND estado='Activo' ORDER BY id FOR UPDATE",[empresa,codigo]);
 if(clientes.length!==1)throw new ErrorCobro('Cliente no disponible o código ambiguo.',409,'CLIENTE_NO_ACREDITADO');
 const clienteId=Number(clientes[0].id),huella=createHash('sha256').update(JSON.stringify([empresa,a.entidadId,clienteId,codigo,documento,e.fecha,e.vencimiento,saldo,e.moneda,identidad])).digest('hex');
 const [previos]=await c.query<RowDataPacket[]>('SELECT id,huella,estado FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND (identidad_migracion=? OR (cliente_id=? AND documento=?)) FOR UPDATE',[empresa,a.entidadId,identidad,clienteId,documento]);
 if(previos.length){if(previos.length!==1||previos[0].huella!==huella||previos[0].estado!=='VIGENTE')throw new ErrorCobro('Documento o identidad de migración incompatible.',409,'DUPLICADO_INCOMPATIBLE');return {id:Number(previos[0].id),repetido:true};}
 const [r]=await c.execute<ResultSetHeader>('INSERT INTO cxc_abiertos_neutros_lab(empresa_id,entidad_id,cliente_id,cliente_codigo,documento,fecha,vencimiento,saldo,moneda,identidad_migracion,huella,creado_por) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[empresa,a.entidadId,clienteId,codigo,documento,e.fecha,e.vencimiento,saldo,e.moneda,identidad,huella,a.usuarioId]);
 await registrarAuditoriaTx(c,{empresaId:empresa,usuario,modulo:'contabilidad',accion:'cxc_promover_abierto_lab',detalle:JSON.stringify({entidadId:a.entidadId,id:r.insertId,clienteId,documento,saldo,identidad})});
 return {id:Number(r.insertId),repetido:false};
}

/** Revierte solo la promoción original vigente; no elimina evidencia ni genera asientos. */
export async function reversarCxcAbiertoTx(c:PoolConnection,empresa:number,a:AmbitoContable,usuario:string,id:number,motivo:string){
 if(!Number.isSafeInteger(id)||id<1||typeof motivo!=='string'||motivo.trim().length<5||motivo.trim().length>300)throw new ErrorCobro('Reversión inválida.',400,'DATOS_INVALIDOS');
 await autorizar(c,empresa,a);const razon=motivo.trim();
 const [filas]=await c.query<RowDataPacket[]>('SELECT estado,reversado_por,motivo_reversion FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE',[empresa,a.entidadId,id]);
 if(!filas.length)throw new ErrorCobro('Documento no disponible.',404,'NO_ENCONTRADO');
 if(filas[0].estado==='REVERTIDO'){if(Number(filas[0].reversado_por)===a.usuarioId&&filas[0].motivo_reversion===razon)return {id,repetido:true};throw new ErrorCobro('Documento ya reversado.',409,'YA_REVERSADO');}
 const [tablas]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cxc_abierto_cobro_lab'");
 if(Number(tablas[0].n)){const [operaciones]=await c.query<RowDataPacket[]>("SELECT b.id FROM cxc_abierto_cobro_lab x JOIN fact_cobros b ON b.empresa_id=x.empresa_id AND b.entidad_id=x.entidad_id AND b.id=x.cobro_id WHERE x.empresa_id=? AND x.entidad_id=? AND x.abierto_id=? AND b.estado='VIGENTE' FOR UPDATE",[empresa,a.entidadId,id]);if(operaciones.length)throw new ErrorCobro('Existen operaciones vigentes.',409,'DOCUMENTO_EN_USO');}
 if((await aplicacionesMigradasPor(c,empresa,a.entidadId,'abierto_id',[id])).has(id))throw new ErrorCobro('Existen aplicaciones vigentes.',409,'DOCUMENTO_EN_USO');
 await c.execute("UPDATE cxc_abiertos_neutros_lab SET estado='REVERTIDO',reversado_por=?,reversado_en=NOW(),motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=?",[a.usuarioId,razon,empresa,a.entidadId,id]);
 await registrarAuditoriaTx(c,{empresaId:empresa,usuario,modulo:'contabilidad',accion:'cxc_reversar_abierto_lab',detalle:JSON.stringify({entidadId:a.entidadId,id,motivo:razon})});return {id,repetido:false};
}

/** Consulta de apertura, no acredita cobros posteriores ni crea documentos fiscales. */
export async function consultarCxcAbiertosTx(c:PoolConnection,empresa:number,a:AmbitoContable,corte:string,clienteId?:number){
 if(typeof corte!=='string'||!fechaValida(corte)||(clienteId!==undefined&&(!Number.isSafeInteger(clienteId)||clienteId<1)))throw new ErrorCobro('Filtro invalido.',400,'DATOS_INVALIDOS');
 await exigirLab(c);await bloquearAmbito(c,empresa,a,false);
 const permiso=await autorizarFiscalB1Tx(c,{empresaId:empresa,entidadId:a.entidadId,usuarioId:a.usuarioId,accion:'consulta'});
 if(!permiso.permitido)throw new ErrorCobro('Sin autorizacion fiscal de consulta.',403,'SIN_AUTORIZACION_FISCAL');
 return consultarCxcAbiertosYaAutorizadosTx(c,empresa,a.entidadId,corte,clienteId);
}

/** Lectura interna: el llamador mantiene autorización B1 y transacción en la misma conexión. */
export async function consultarCxcAbiertosYaAutorizadosTx(c:PoolConnection,empresa:number,entidadId:number,corte:string,clienteId?:number){
 if(typeof corte!=='string'||!fechaValida(corte)||(clienteId!==undefined&&(!Number.isSafeInteger(clienteId)||clienteId<1)))throw new ErrorCobro('Filtro invalido.',400,'DATOS_INVALIDOS');
 await exigirLab(c);
 const [filas]=await c.query<RowDataPacket[]>(`SELECT id,cliente_id,cliente_codigo,documento,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,DATE_FORMAT(vencimiento,'%Y-%m-%d') vencimiento,CAST(saldo AS CHAR) saldo,moneda,identidad_migracion,DATEDIFF(?,vencimiento) dias_vencidos FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND estado='VIGENTE' AND (? IS NULL OR cliente_id=?) ORDER BY vencimiento,id`,[corte,empresa,entidadId,clienteId??null,clienteId??null]);
 const [tablas]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cxc_abierto_cobro_lab'");
 const [cobros]=Number(tablas[0].n)?await c.query<RowDataPacket[]>("SELECT x.abierto_id,CAST(SUM(x.monto) AS CHAR) total FROM cxc_abierto_cobro_lab x JOIN fact_cobros b ON b.empresa_id=x.empresa_id AND b.entidad_id=x.entidad_id AND b.id=x.cobro_id WHERE x.empresa_id=? AND x.entidad_id=? AND b.estado='VIGENTE' GROUP BY x.abierto_id",[empresa,entidadId]):[[]];
 const anticipos=await aplicacionesMigradasPor(c,empresa,entidadId,'abierto_id',filas.map(f=>Number(f.id)));
 const documentos=filas.map(f=>{const cobrado=new Decimal(String(cobros.find(c=>Number(c.abierto_id)===Number(f.id))?.total??0));const anticipo=new Decimal(anticipos.get(Number(f.id))??0);return {id:Number(f.id),clienteId:Number(f.cliente_id),clienteCodigo:String(f.cliente_codigo),documento:String(f.documento),fecha:String(f.fecha),vencimiento:f.vencimiento==null?null:String(f.vencimiento),saldoInicial:String(f.saldo),cobrado:cobrado.toFixed(2),anticipoAplicado:anticipo.toFixed(2),saldo:new Decimal(String(f.saldo)).minus(cobrado).minus(anticipo).toFixed(2),moneda:String(f.moneda),identidadMigracion:String(f.identidad_migracion),diasVencidos:f.vencimiento==null?null:Math.max(0,Number(f.dias_vencidos)),procedencia:'MIGRACION_NEUTRAL' as const};});
 return {corte,documentos,totalApertura:documentos.reduce((total,f)=>total.plus(f.saldoInicial),new Decimal(0)).toFixed(2),totalPendiente:documentos.reduce((total,f)=>total.plus(f.saldo),new Decimal(0)).toFixed(2),limitacion:'Los saldos son actuales; el corte solo clasifica vencimientos.'};
}
