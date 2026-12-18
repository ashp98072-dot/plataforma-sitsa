import Decimal from 'decimal.js';

/** Contrato de decisión; el escritor que lo utilice debe bloquear ámbito y saldo en su propia transacción. */
export type PoliticaLimiteCredito = { empresaId:number; entidadId:number; clienteId:number; moneda:string; limite:string; accion:'ADVERTIR'|'BLOQUEAR'; estado:'APROBADA'|'REVOCADA'; version:number };
export type SolicitudLimiteCredito = { empresaId:number; entidadId:number; clienteId:number; moneda:string; saldoActual:string; incremento:string };
export class ErrorLimiteCredito extends Error { constructor(readonly codigo:string, mensaje:string){super(mensaje);} }
const entero=(n:number)=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const importe=(x:string)=>typeof x==='string'&&/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(x);
/** No carga configuración ni concede crédito: faltas, ámbitos distintos y montos inválidos fallan cerrados. */
export function evaluarLimiteCredito(p:PoliticaLimiteCredito|null,s:SolicitudLimiteCredito){
 if(!entero(s.empresaId)||!entero(s.entidadId)||!entero(s.clienteId)||!/^[A-Z]{3}$/.test(s.moneda)||!importe(s.saldoActual)||!importe(s.incremento))throw new ErrorLimiteCredito('DATOS_INVALIDOS','Solicitud de crédito inválida.');
 if(!p||p.estado!=='APROBADA')throw new ErrorLimiteCredito('POLITICA_NO_APROBADA','No hay política de crédito aprobada.');
 if(!entero(p.empresaId)||!entero(p.entidadId)||!entero(p.clienteId)||!entero(p.version)||!importe(p.limite)||!['ADVERTIR','BLOQUEAR'].includes(p.accion)||p.empresaId!==s.empresaId||p.entidadId!==s.entidadId||p.clienteId!==s.clienteId||p.moneda!==s.moneda)throw new ErrorLimiteCredito('POLITICA_INCOMPATIBLE','La política no corresponde al ámbito o moneda.');
 const proyectado=new Decimal(s.saldoActual).plus(s.incremento),limite=new Decimal(p.limite),excede=proyectado.gt(limite);
 return {version:p.version,limite:limite.toFixed(2),proyectado:proyectado.toFixed(2),excede,decision:excede?p.accion:'PERMITIR' as const};
}
