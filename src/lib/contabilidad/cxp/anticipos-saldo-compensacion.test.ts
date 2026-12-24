import { afterEach, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';
import { anticiposAplicadosLab } from './anticipos-saldo-lab';

afterEach(() => { delete process.env.MIL07_CXP_ANTICIPOS_LAB; });

it('suma notas y compensaciones vigentes al saldo utilizado por los escritores CxP', async () => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('cxp_nota_credito_lab')) return [[{ factura_id: 4, total: '50.00' }]];
    if (sql.includes('cxp_compensacion_aplicacion_lab')) return [[{ factura_id: 4, total: '400.00' }]];
    if (sql.includes('cont_retc_lab')) return [[]];
    throw new Error('Consulta inesperada');
  });
  const saldo = await anticiposAplicadosLab({ query } as unknown as PoolConnection, 1, 10, [4]);
  expect(saldo.get(4)?.toFixed(2)).toBe('450.00');
  const compensaciones = query.mock.calls.find(([sql]) => sql.includes('cxp_compensacion_aplicacion_lab'));
  expect(compensaciones?.[0]).toContain('k.reversado_en IS NULL');
});

it('propaga errores distintos de una tabla aún no instalada', async () => {
  const query = vi.fn(async () => { throw Object.assign(new Error('permiso denegado'), { code: 'ER_TABLEACCESS_DENIED_ERROR' }); });
  await expect(anticiposAplicadosLab({ query } as unknown as PoolConnection, 1, 10, [4])).rejects.toMatchObject({ code: 'ER_TABLEACCESS_DENIED_ERROR' });
});
