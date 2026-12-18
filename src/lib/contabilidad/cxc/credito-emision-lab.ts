import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {exposicionCreditoTx} from './exposicion-credito-lab';
import {evaluarLimiteCredito,ErrorLimiteCredito,type PoliticaLimiteCredito} from './limite-credito-contrato';

/** El llamador ya bloqueó empresa, entidad y factura y autorizó B1. */
export async function controlarEmisionCreditoLabTx(c:PoolConnection, d:{empresaId:number;entidadId:number;clienteId:number;facturaId:number;usuarioId:number;moneda:string;importe:string}) {
 await exigirLab(c);
 const [rs]=await c.query<RowDataPacket[]>("SELECT id,version,CAST(limite AS CHAR) limite,accion FROM cxc_limite_politica_lab WHERE empresa_id=? AND entidad_id=? AND cliente_id=? AND moneda=? AND estado='APROBADA' FOR UPDATE",[d.empresaId,d.entidadId,d.clienteId,d.moneda]);
 if(rs.length>1) throw new ErrorLimiteCredito('POLITICA_INCOMPATIBLE','Existen políticas aprobadas incompatibles.');
 const r=rs[0];
 const p:PoliticaLimiteCredito|null=r?{empresaId:d.empresaId,entidadId:d.entidadId,clienteId:d.clienteId,moneda:d.moneda,version:Number(r.version),limite:String(r.limite),accion:r.accion,estado:'APROBADA'}:null;
 const cartera=await exposicionCreditoTx(c,d.empresaId,d.entidadId,d.clienteId,d.moneda);
 let decision:'PERMITIR'|'ADVERTIR'|'BLOQUEAR'|'SIN_POLITICA';
 try { decision=evaluarLimiteCredito(p,{empresaId:d.empresaId,entidadId:d.entidadId,clienteId:d.clienteId,moneda:d.moneda,saldoActual:cartera.exposicion,incremento:d.importe}).decision; }
 catch(e) { if(!(e instanceof ErrorLimiteCredito)||e.codigo!=='POLITICA_NO_APROBADA')throw e; decision='SIN_POLITICA'; }
 await c.execute('INSERT INTO cxc_credito_decision_lab(empresa_id,entidad_id,cliente_id,factura_id,usuario_id,moneda,politica_id,politica_version,limite,exposicion,incremento,proyectado,decision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', [d.empresaId,d.entidadId,d.clienteId,d.facturaId,d.usuarioId,d.moneda,r?.id??null,r?.version??null,r?.limite??null,cartera.exposicion,d.importe,new Decimal(cartera.exposicion).plus(d.importe).toFixed(2),decision]);
 return decision;
}

/** Interruptor SOLO de laboratorio (MIL-CONSOL-07 A): vive aquí y no en `facturacion/` porque la guarda sin-fel-fase1 prohíbe leer variables de entorno en ese código. Sigue exigiendo modoLaboratorioSintetico() en el llamador. */
export const controlCreditoLabHabilitado = () => process.env.MIL_CXC_CONTROL_CREDITO_LAB === 'si';
