import { beforeEach, expect, it, vi } from 'vitest';
import type { PoolConnection } from 'mysql2/promise';

const mocks = vi.hoisted(() => ({ lock: vi.fn(), b1: vi.fn(), lab: vi.fn(), reverse: vi.fn(), audit: vi.fn() }));
vi.mock('@/lib/contabilidad/ambito', () => ({ bloquearAmbito: mocks.lock }));
vi.mock('@/lib/contabilidad/autorizacion-fiscal-b1', () => ({ autorizarFiscalB1Tx: mocks.b1 }));
vi.mock('@/lib/contabilidad/reportes/estados-lab', () => ({ exigirLab: mocks.lab }));
vi.mock('@/lib/contabilidad/motor', () => ({ MotorContableError: class extends Error {}, reversarEventoTx: mocks.reverse }));
vi.mock('@/lib/auditoria', () => ({ registrarAuditoriaTx: mocks.audit }));
import { reversarCompensacionCxpTx } from './compensaciones';

const ctx = { empresaId: 1, ambito: { entidadId: 2, usuarioId: 3, admin: false }, actor: { id: 3, username: 'actor' } };
const datos = { compensacionId: 4, fecha: '2026-12-01', motivo: 'Reversion', autorizadoPor: 5 };
function conexion(revertido = false) {
 const query = vi.fn(async (sql: string) => {
  if (sql.includes('cxp_compensacion_aplicacion_lab')) return [[{ factura_id: 7 }]];
  if (sql.includes('FROM cxp_facturas')) return [[{ id: 7 }]];
  if (sql.includes('FROM cxc_compensacion_aplicacion_lab')) return [[{ factura_id: 9, monto: '400.00' }]];
  if (sql.includes('FROM fact_facturas')) return [[{ id: 9 }]];
  if (sql.includes('usuario_modulo')) return [[{ puede_ver: 1, puede_editar: 1 }]];
  if (sql.includes('FROM cxp_compensacion_lab')) return [[{ evento_id: 8, monto: '400.00', reversado_en: revertido ? '2026-12-01' : null, reversado_por: 3, motivo_reversion: 'Reversion', evento_reverso_id: 9 }]];
  throw Error('Consulta inesperada');
 });
 const execute = vi.fn(async () => [[]]);
 return { c: { query, execute } as unknown as PoolConnection, query, execute };
}
beforeEach(() => { mocks.b1.mockResolvedValue({ permitido: true }); mocks.reverse.mockResolvedValue({ eventoId: 9 }); });
it('rechaza la reversión sin consumidor antes de modificar el Mayor', async () => {
 const { c, execute } = conexion();
 await expect(reversarCompensacionCxpTx(c, ctx, datos)).rejects.toMatchObject({ codigo: 'CONSUMIDOR_CXC_REQUERIDO' });
 expect(mocks.reverse).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
});
it('bloquea CxC antes de revertir el Mayor y propaga cualquier error', async () => {
 const { c, execute } = conexion();
 const bloqueo = vi.fn(async () => { throw Error('CxC no disponible'); });
 await expect(reversarCompensacionCxpTx(c, ctx, { ...datos, bloquearCxc: bloqueo })).rejects.toThrow('CxC no disponible');
 expect(mocks.reverse).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
 const bloqueado = vi.fn(async () => { expect(mocks.reverse).not.toHaveBeenCalled(); return {facturaIds:[9]}; });
 await expect(reversarCompensacionCxpTx(c, ctx, { ...datos, bloquearCxc: bloqueado })).resolves.toMatchObject({ id: 4, eventoReversoId: 9, repetido: false });
 expect(bloqueado).toHaveBeenCalledOnce(); expect(mocks.reverse).toHaveBeenCalledOnce();
});
it('un reintento compatible no ejecuta nuevamente el callback ni el motor', async () => {
 const { c, execute } = conexion(true); const bloqueo = vi.fn();
 await expect(reversarCompensacionCxpTx(c, ctx, { ...datos, bloquearCxc: bloqueo })).resolves.toMatchObject({ repetido: true });
 expect(bloqueo).not.toHaveBeenCalled(); expect(mocks.reverse).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
});
it('rechaza callback vacio antes del reverso contable', async () => {
 const { c, execute } = conexion();
 const vacio = (async () => undefined) as unknown as () => Promise<{facturaIds:number[]}>;
 await expect(reversarCompensacionCxpTx(c,ctx,{...datos,bloquearCxc:vacio})).rejects.toMatchObject({codigo:'EVIDENCIA_CXC_INVALIDA'});
 expect(mocks.reverse).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
});
