import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ guard: vi.fn(), auth: vi.fn(), list: vi.fn(), exportar: vi.fn() }));
vi.mock('@/lib/tenant', () => ({ requireTenantCxc: m.guard }));
vi.mock('@/lib/contabilidad/ambito', () => ({ ambitoDesdeRequest: () => ({ entidadId: 5 }), errorAmbito: () => null }));
vi.mock('@/lib/contabilidad/autorizacion-fiscal-b1', () => ({ AccesoFiscalB1: class extends Error {}, conAccionFiscalB1: m.auth }));
vi.mock('@/lib/facturacion/antiguedad-cxc', () => ({ ErrorAntiguedad: class extends Error {}, listarAntiguedadCxc: m.list, listarAntiguedadParaExportar: m.exportar }));
vi.mock('@/lib/facturacion/antiguedad-cxc-excel', () => ({ antiguedadAExcel: async () => Buffer.from('xlsx') }));
import { GET } from './route';
const ctx = { params: Promise.resolve({ slug: 'qa' }) };
beforeEach(() => { vi.resetAllMocks(); m.guard.mockResolvedValue({ empresa: { id: 1 }, session: { id: 9 } }); m.auth.mockImplementation(async (_s, fn) => fn()); m.list.mockResolvedValue({ filas: [] }); });
it('acota la consulta a empresa de sesión y entidad autorizada', async () => {
  const r = await GET(new Request('http://localhost/x?entidad=5&clienteId=4&moneda=USD'), ctx);
  expect(r.status).toBe(200);
  expect(m.auth).toHaveBeenCalledWith({ empresaId: 1, usuarioId: 9, entidadId: 5, accion: 'consulta' }, expect.any(Function));
  expect(m.list).toHaveBeenCalledWith(1, expect.objectContaining({ entidad: 5, entidadesPermitidas: [5], clienteId: 4, moneda: 'USD' }));
});
it('no consulta si falta autorización', async () => {
  const { AccesoFiscalB1 } = await import('@/lib/contabilidad/autorizacion-fiscal-b1');
  m.auth.mockRejectedValue(new AccesoFiscalB1());
  expect((await GET(new Request('http://localhost/x?entidad=5'), ctx)).status).toBe(403);
  expect(m.list).not.toHaveBeenCalled();
});
it('exporta el conjunto filtrado y rechaza filtros inválidos', async () => {
  m.exportar.mockResolvedValue({ ok: true, filas: [], totales: [], totalesPorMoneda: [], fechaCorte: '2026-01-01' });
  expect((await GET(new Request('http://localhost/x?entidad=5&formato=xlsx'), ctx)).headers.get('content-type')).toContain('spreadsheet');
  expect((await GET(new Request('http://localhost/x?entidad=5&moneda=XYZ1'), ctx)).status).toBe(400);
});
