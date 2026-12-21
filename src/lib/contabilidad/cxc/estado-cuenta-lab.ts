import {aplicacionesMigradasPor} from './anticipos-migrados-saldo-lab';
import Decimal from 'decimal.js';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import {ajustesNotasLab} from './ajustes-notas-lab';
import {compensacionesVigentesTx,movimientosCompensacionTx} from './compensaciones-saldo-lab';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';

/** Solo lectura con la conexión de B1 y la misma instantánea. Las fechas filtran movimientos, no reconstruyen saldos históricos. */
export async function estadoCuentaLab(c:PoolConnection,empresa:number,entidad:number,cliente:number,moneda:string,periodo:{desde?:string;hasta?:string}={}) {
 const p=[empresa,entidad,cliente,moneda];
 const [facturas]=await c.query<RowDataPacket[]>(`SELECT f.id,f.numero_factura,DATE_FORMAT(f.fecha_emision,'%Y-%m-%d') fecha,f.moneda,f.estado_admin,CAST(f.monto_total AS CHAR) monto
 FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.cliente_id=? AND f.moneda=? ORDER BY f.id`,p);
 const [pagos]=await c.query<RowDataPacket[]>(`SELECT p.id,p.factura_id,DATE_FORMAT(p.fecha_pago,'%Y-%m-%d') fecha,CAST(p.monto AS CHAR) monto FROM fact_pagos p JOIN fact_facturas f ON f.id=p.factura_id AND f.empresa_id=p.empresa_id WHERE f.empresa_id=? AND f.entidad_id=? AND f.cliente_id=? AND f.moneda=? ORDER BY p.id`,p);
 const [cobros]=await c.query<RowDataPacket[]>(`SELECT id,DATE_FORMAT(fecha_cobro,'%Y-%m-%d') fecha,CAST(monto_total AS CHAR) monto,estado,DATE_FORMAT(anulado_en,'%Y-%m-%d') fecha_anulacion,motivo_anulacion FROM fact_cobros WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? ORDER BY id`,p);
 const [aplicaciones]=await c.query<RowDataPacket[]>(`SELECT a.id,a.cobro_id,a.factura_id,DATE_FORMAT(c.fecha_cobro,'%Y-%m-%d') fecha,CAST(a.monto AS CHAR) monto,c.estado FROM fact_cobro_aplicaciones a JOIN fact_cobros c ON c.empresa_id=a.empresa_id AND c.entidad_id=a.entidad_id AND c.id=a.cobro_id WHERE c.empresa_id=? AND c.entidad_id=? AND c.cliente_id=? AND c.moneda=? ORDER BY a.id`,p);
 const [anticipos]=await c.query<RowDataPacket[]>(`SELECT id,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,CAST(monto AS CHAR) monto,referencia,moneda,huella FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? ORDER BY id`,p);
 const [aplicacionesAnticipo]=await c.query<RowDataPacket[]>(`SELECT id,anticipo_id,factura_id,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,CAST(monto AS CHAR) monto,DATE_FORMAT(reversado_en,'%Y-%m-%d') reversado_en,motivo_reversion FROM fact_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? ORDER BY id`,p);
 const [reservas]=await c.query<RowDataPacket[]>(`SELECT id,anticipo_id,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,CAST(monto AS CHAR) monto,estado,version,referencia FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? ORDER BY id`,p);
 const total=(xs:RowDataPacket[])=>xs.reduce((n,x)=>n.plus(String(x.monto)),new Decimal(0));
 const notas=await ajustesNotasLab(c,empresa,facturas.map(f=>Number(f.id)));
 const movimientosCompensacion=await movimientosCompensacionTx(c,empresa,entidad,cliente,moneda);
 const compensaciones=await compensacionesVigentesTx(c,empresa,entidad,moneda,facturas.map(f=>Number(f.id)));
 const documentos=facturas.map(f=>{const individual=total(pagos.filter(x=>Number(x.factura_id)===Number(f.id))),multiple=total(aplicaciones.filter(x=>Number(x.factura_id)===Number(f.id)&&x.estado==='VIGENTE')),anticipo=total(aplicacionesAnticipo.filter(x=>Number(x.factura_id)===Number(f.id)&&x.reversado_en==null)),nota=notas.get(Number(f.id))??new Decimal(0);return {...f,id:Number(f.id),cobradoIndividual:individual.toFixed(2),cobradoMultiple:multiple.toFixed(2),anticipoAplicado:anticipo.toFixed(2),ajusteNotas:nota.negated().toFixed(2),compensado:(compensaciones.get(Number(f.id))??new Decimal(0)).toFixed(2),saldo:f.estado_admin==='Emitida'?new Decimal(String(f.monto)).minus(individual).minus(multiple).minus(anticipo).minus(nota).minus(compensaciones.get(Number(f.id))??0).toFixed(2):null};});
 const idsIntegrados=anticipos.filter(a=>String(a.huella).startsWith('G')).map(a=>Number(a.id));
 const [ingresos]=idsIntegrados.length?await c.query<RowDataPacket[]>(`SELECT origen_id,estado FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id IN (${idsIntegrados.map(()=>'?').join(',')})`,[empresa,entidad,...idsIntegrados]):[[]];
 const anticiposMigrados=await aplicacionesMigradasPor(c,empresa,entidad,'anticipo_id',anticipos.map(a=>Number(a.id)));
 const saldosAnticipos=anticipos.map(a=>{const aplicado=total(aplicacionesAnticipo.filter(x=>Number(x.anticipo_id)===Number(a.id)&&x.reversado_en==null)).plus(anticiposMigrados.get(Number(a.id))??0),reservado=total(reservas.filter(x=>Number(x.anticipo_id)===Number(a.id)&&['RESERVADA','EMITIDA','LIQUIDADA'].includes(x.estado))),integrado=String(a.huella).startsWith('G'),ingreso=ingresos.find(i=>Number(i.origen_id)===Number(a.id));if(integrado&&!ingreso)throw Error('Falta la evidencia del ingreso integrado.');const {huella: _huella,...datos}=a;void _huella;return {...datos,id:Number(a.id),estadoIngreso:integrado?String(ingreso!.estado):'NO_ACREDITADO',aplicado:aplicado.toFixed(2),reservado:reservado.toFixed(2),disponible:ingreso?.estado==='REVERTIDO'?'0.00':new Decimal(String(a.monto)).minus(aplicado).minus(reservado).toFixed(2)};});
 const [tablasMigradas]=await c.query<RowDataPacket[]>("SELECT TABLE_NAME nombre FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('cxc_abiertos_neutros_lab','cxc_abierto_cobro_lab')");
 if(tablasMigradas.length===1)throw Error('Esquema de cartera migrada incompleto.');
 let migrados:RowDataPacket[]=[],aplicacionesMigradas:RowDataPacket[]=[];
 if(tablasMigradas.length===2){
  await exigirLab(c);
  [migrados]=await c.query<RowDataPacket[]>("SELECT id,documento,identidad_migracion,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,DATE_FORMAT(vencimiento,'%Y-%m-%d') vencimiento,CAST(saldo AS CHAR) saldo_inicial FROM cxc_abiertos_neutros_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado='VIGENTE' ORDER BY id",p);
  [aplicacionesMigradas]=await c.query<RowDataPacket[]>("SELECT a.id,a.abierto_id,a.cobro_id,CAST(a.monto AS CHAR) monto,b.estado,DATE_FORMAT(b.fecha_cobro,'%Y-%m-%d') fecha FROM cxc_abierto_cobro_lab a JOIN fact_cobros b ON b.empresa_id=a.empresa_id AND b.entidad_id=a.entidad_id AND b.id=a.cobro_id WHERE b.empresa_id=? AND b.entidad_id=? AND b.cliente_id=? AND b.moneda=?",p);
 }
 const aplicacionesAbiertos=await aplicacionesMigradasPor(c,empresa,entidad,'abierto_id',migrados.map(d=>Number(d.id)));
 const [tablasAnticipoMigrado]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cxc_abierto_anticipo_lab'");
 const [movimientosAnticipoMigrados]=Number(tablasAnticipoMigrado[0].n)?await c.query<RowDataPacket[]>("SELECT id,anticipo_id,abierto_id,CAST(monto AS CHAR) monto,moneda,DATE_FORMAT(fecha,'%Y-%m-%d') fecha,DATE_FORMAT(reversado_en,'%Y-%m-%d') reversado_en,motivo_reversion FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? ORDER BY id",p):[[]];
 const documentosMigrados=migrados.map(d=>({...d,id:Number(d.id),procedencia:'MIGRACION_NEUTRAL',saldo:new Decimal(String(d.saldo_inicial)).minus(total(aplicacionesMigradas.filter(a=>Number(a.abierto_id)===Number(d.id)&&a.estado==='VIGENTE'))).minus(aplicacionesAbiertos.get(Number(d.id))??0).toFixed(2)}));
 const conciliacionCobros=cobros.map(cobro=>{
  const aplicado=total(aplicaciones.filter(x=>Number(x.cobro_id)===Number(cobro.id))).plus(total(aplicacionesMigradas.filter(x=>Number(x.cobro_id)===Number(cobro.id))));
  const diferencia=new Decimal(String(cobro.monto)).minus(aplicado);
  return {cobroId:cobro.id,estado:cobro.estado,monto:String(cobro.monto),aplicado:aplicado.toFixed(2),diferencia:diferencia.toFixed(2),conciliado:diferencia.isZero()};
 });
 const pendientes=documentos.filter(f=>f.saldo!==null).reduce((n,f)=>n.plus(f.saldo!),new Decimal(0));
 const disponibles=saldosAnticipos.reduce((n,a)=>n.plus(a.disponible),new Decimal(0));
 const acreditados=saldosAnticipos.filter(a=>a.estadoIngreso!=='NO_ACREDITADO').reduce((n,a)=>n.plus(a.disponible),new Decimal(0));
 const noAcreditados=saldosAnticipos.filter(a=>a.estadoIngreso==='NO_ACREDITADO').reduce((n,a)=>n.plus(a.disponible),new Decimal(0));
 const dentro=(x:unknown)=>typeof x==='string' && (!periodo.desde||x>=periodo.desde) && (!periodo.hasta||x<=periodo.hasta);
 const visible=(x:RowDataPacket)=>dentro(x.fecha)||dentro(x.fecha_anulacion)||dentro(x.reversado_en);
 const cobrosVisibles=cobros.filter(visible), idsCobros=new Set(cobrosVisibles.map(x=>Number(x.id)));
 return {periodo,compensaciones:movimientosCompensacion.filter(visible),aplicacionesAnticipoMigradas:movimientosAnticipoMigrados.filter(visible),documentosMigrados:documentosMigrados.filter(visible),aplicacionesMigradas:aplicacionesMigradas.filter(x=>idsCobros.has(Number(x.cobro_id))),saldoMigradoActual:documentosMigrados.reduce((n,d)=>n.plus(d.saldo),new Decimal(0)).toFixed(2),facturas:documentos.filter(visible),pagos:pagos.filter(visible),cobros:cobrosVisibles,aplicaciones:aplicaciones.filter(x=>idsCobros.has(Number(x.cobro_id))),anticipos:saldosAnticipos.filter(visible),aplicacionesAnticipo:aplicacionesAnticipo.filter(visible),reservas:reservas.filter(visible),conciliacionCobros:conciliacionCobros.filter(x=>idsCobros.has(Number(x.cobroId))),totales:{saldoFacturas:pendientes.toFixed(2),anticiposDisponibles:acreditados.toFixed(2),anticiposCalculados:disponibles.toFixed(2),anticiposAcreditados:acreditados.toFixed(2),anticiposNoAcreditados:noAcreditados.toFixed(2)},limitaciones:['El período filtra movimientos por fecha de origen o reversión; los saldos son actuales para toda la cartera, no históricos.','Los importes no acreditan confirmación bancaria.','El disponible de anticipos sin ingreso acreditado es informativo y no acredita disponibilidad.','Las notas modifican el auxiliar sin generar todavía un asiento; puede existir diferencia frente al Mayor.']};
}
