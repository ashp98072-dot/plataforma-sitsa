import {afterAll,describe,expect,it} from 'vitest';
import type {RowDataPacket} from 'mysql2/promise';
import {getPool} from '@/lib/db';
import {exigirLab} from '@/lib/contabilidad/reportes/estados-lab';

/** Ejecutar después del instalador consolidado, con usuario restringido y guarda real. */
describe.skipIf(process.env.CXC_CONSOLIDADO_CI!=='si')('esquema oficial de CxC en laboratorio consolidado',()=>{
 afterAll(async()=>{await getPool().end();});
 it('acredita MariaDB, guarda y claves foráneas activas',async()=>{
  const c=await getPool().getConnection();
  try{
   await exigirLab(c);
   const [ambito]=await c.query<RowDataPacket[]>('SELECT VERSION() version, DATABASE() base, CURRENT_USER() usuario, @@foreign_key_checks fk');
   expect(String(ambito[0].version)).toMatch(/^11\.8\.9-MariaDB/);
   expect(Number(ambito[0].fk)).toBe(1);
   expect(String(ambito[0].usuario).toLowerCase()).not.toMatch(/^root@/);
   const [columnas]=await c.query<RowDataPacket[]>("SELECT TABLE_NAME tabla,COLUMN_NAME columna FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_facturas','fact_pagos','fact_pago_confirmaciones','fact_cobros','fact_cobro_aplicaciones')");
   const existentes=new Set(columnas.map(x=>`${x.tabla}.${x.columna}`));
   for(const columna of ['fact_facturas.empresa_id','fact_facturas.entidad_id','fact_facturas.cliente_id','fact_facturas.moneda','fact_facturas.monto_total','fact_pagos.factura_id','fact_pago_confirmaciones.cobro_id','fact_pago_confirmaciones.factura_id','fact_cobros.clave_idempotencia','fact_cobro_aplicaciones.factura_id'])expect(existentes.has(columna),columna).toBe(true);
   const [fks]=await c.query<RowDataPacket[]>("SELECT CONSTRAINT_NAME nombre FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME IN ('fact_facturas','fact_pagos','fact_pago_confirmaciones','fact_cobro_aplicaciones')");
   const nombres=new Set(fks.map(x=>String(x.nombre).toLowerCase()));
   for(const fk of ['fk_fact_factura_entidad','fk_pagos_factura','fk_fpc_factura','fk_fpc_pago','fk_fpc_cobro','fk_fcapl_factura'])expect(nombres.has(fk),fk).toBe(true);
  }finally{c.release();}
 });
});
