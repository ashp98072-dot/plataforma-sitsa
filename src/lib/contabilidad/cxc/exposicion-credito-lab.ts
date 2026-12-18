import Decimal from 'decimal.js';
import type {PoolConnection,RowDataPacket} from 'mysql2/promise';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';
import {AccesoContable} from '@/lib/contabilidad/ambito';
import {estadoCuentaLab} from './estado-cuenta-lab';

/** El llamador conserva la misma transacción y bloqueo de empresa/entidad y autorización B1. */
export async function exposicionCreditoTx(c:PoolConnection,empresa:number,entidad:number,cliente:number,moneda:string){
 if(![empresa,entidad,cliente].every(x=>Number.isSafeInteger(x)&&x>0&&x<=2147483647)||!/^[A-Z]{3}$/.test(moneda))throw new AccesoContable('Ámbito o moneda inválidos.',400);
 await exigirLab(c);
 const [tablas]=await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('cxc_abiertos_neutros_lab','cxc_abierto_cobro_lab','cxc_abierto_anticipo_lab','cxc_efectos_nota_lab')");
 if(Number(tablas[0].n)!==4)throw new AccesoContable('Fuentes de cartera incompletas; exposición no acreditada.',503);
 const [clientes]=await c.query<RowDataPacket[]>('SELECT id FROM clientes WHERE empresa_id=? AND id=?',[empresa,cliente]);if(clientes.length!==1)throw new AccesoContable('Cliente no disponible.',404);
 const cuenta=await estadoCuentaLab(c,empresa,entidad,cliente,moneda);
 if(cuenta.facturas.some(f=>f.saldo!==null&&new Decimal(f.saldo).lt(0))||cuenta.documentosMigrados.some(f=>new Decimal(f.saldo).lt(0)))throw new AccesoContable('La cartera contiene saldos negativos sin política acreditada.',409);
 const facturas=new Decimal(cuenta.totales.saldoFacturas),migrados=new Decimal(cuenta.saldoMigradoActual);
 return {empresaId:empresa,entidadId:entidad,clienteId:cliente,moneda,facturas:facturas.toFixed(2),documentosMigrados:migrados.toFixed(2),exposicion:facturas.plus(migrados).toFixed(2),criterio:'Saldos actuales de facturas emitidas y abiertos migrados vigentes; se descuentan cobros, aplicaciones y notas registradas. No se descuenta anticipo disponible sin aplicar; no es saldo histórico.'};
}
