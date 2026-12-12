import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ guard: vi.fn(), fiscal: vi.fn(), asignar: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantProgramacion: m.guard }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => ({ AccesoFiscalB1: class extends Error {}, conAccionFiscalB1: m.fiscal }));
vi.mock("@/lib/tms/atribucion-fiscal-viaje", () => ({ asignarEntidadFiscalViaje: m.asignar, ErrorAtribucionFiscalViaje: class extends Error { status = 403; } }));
import { GET, PATCH } from "./route";

const ctx = { params: Promise.resolve({ slug: "prueba", id: "11" }) };
beforeEach(() => {
  vi.resetAllMocks();
  m.guard.mockResolvedValue({ empresa: { id: 7 }, session: { id: 3 } });
  m.fiscal.mockImplementation(async (_s, fn) => fn([1], { query: m.query }));
});
describe("atribución fiscal HTTP", () => {
  it("mantiene cerrada la escritura hasta integrar los escritores económicos", async () => {
    const r = await PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ entidadId: 1, motivo: "corrección", empresaId: 8, usuarioId: 9 }) }), ctx);
    expect(r.status).toBe(503);
    expect(m.fiscal).not.toHaveBeenCalled();
    expect(m.asignar).not.toHaveBeenCalled();
  });
  it("rechaza asignación sin motivo antes de entrar al proveedor", async () => {
    const r = await PATCH(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ entidadId: 1, motivo: " " }) }), ctx);
    expect(r.status).toBe(400); expect(m.fiscal).not.toHaveBeenCalled();
  });
  it("no revela historial de una entidad no autorizada", async () => {
    m.query.mockResolvedValueOnce([[{ entidad_fiscal_id: 2 }]]);
    const r = await GET(new Request("http://localhost/x"), ctx);
    expect(r.status).toBe(403); expect(m.query).toHaveBeenCalledTimes(1);
  });
});
