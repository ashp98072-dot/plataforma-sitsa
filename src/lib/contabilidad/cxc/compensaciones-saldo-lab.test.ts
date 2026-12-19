import { expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
const lab = vi.hoisted(() => vi.fn());
vi.mock('@/lib/contabilidad/reportes/estados-lab', () => ({ exigirLab: lab }));
import { compensacionesVigentesTx, expresionCompensacionesVigentesTx } from './compensaciones-saldo-lab';
const nombres = ['cxc_compensacion_lab','cxc_compensacion_aplicacion_lab','cxp_compensacion_lab'];
function conexion(tablas: string[], filas: unknown[] = []) {
 const query = vi.fn(async (sql: string) => sql.includes('information_schema') ? [tablas.map(nombre => ({ nombre }))] : [filas]);
 return { c: { query } as unknown as PoolConnection, query };
}
it('suma solo compensaciones vigentes en el ambito y moneda solicitados', async () => {
 const { c, query } = conexion(nombres, [{ factura_id: 10, total: '400.00' }]);
 expect((await compensacionesVigentesTx(c, 1, 2, 'GTQ', [10])).get(10)?.toFixed(2)).toBe('400.00');
 const [sql, params] = query.mock.calls[1] as unknown as [string, unknown[]];
 expect(sql).toContain('p.reversado_en IS NULL'); expect(sql).toContain('p.moneda=a.moneda');
 expect(params).toEqual([1, 2, 'GTQ', 10]);
});
it('distingue esquema ausente de instalacion parcial', async () => {
 expect(await expresionCompensacionesVigentesTx(conexion(['cxp_compensacion_lab']).c)).toBe('0');
 await expect(expresionCompensacionesVigentesTx(conexion(['cxc_compensacion_lab','cxp_compensacion_lab']).c)).rejects.toThrow('incompleto');
 const sql = await expresionCompensacionesVigentesTx(conexion(nombres).c);
 for (const fragmento of ['a.empresa_id=f.empresa_id','a.entidad_id=f.entidad_id','a.factura_id=f.id','a.moneda COLLATE','p.reversado_en IS NULL']) expect(sql).toContain(fragmento);
});
it('rechaza ambitos o monedas invalidos sin consultar la base', async () => {
 const {c, query} = conexion(nombres);
 await expect(compensacionesVigentesTx(c, 1, 2, "GTQ'", [10])).rejects.toThrow();
 expect(query).not.toHaveBeenCalled();
});
