import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ guard: vi.fn(), fiscal: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantProgramacion: m.guard }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => ({ AccesoFiscalB1: class extends Error {}, conAccionFiscalB1: m.fiscal }));
import { GET } from "./route";

const ctx = { params: Promise.resolve({ slug: "sintetico" }) };
beforeEach(() => {
  vi.resetAllMocks(); m.guard.mockResolvedValue({ empresa: { id: 7 }, session: { id: 3 } });
  m.fiscal.mockImplementation(async (_s, fn) => fn([5], { query: m.query }));
  m.query.mockResolvedValue([[{ id: 5, nombre: "Entidad sintética" }]]);
});
describe("catálogo fiscal para Programación", () => {
  it("deriva usuario y empresa de sesión e intersecta la entidad autorizada con el cliente", async () => {
    const r = await GET(new Request("http://localhost/x?clienteId=11&empresaId=99"), ctx);
    expect(r.status).toBe(200); expect(await r.json()).toEqual({ entidades: [{ id: 5, nombre: "Entidad sintética" }] });
    expect(m.fiscal).toHaveBeenCalledWith({ empresaId: 7, usuarioId: 3, accion: "gestion" }, expect.any(Function));
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining("v.vigente=1"), [7, 11, 5]);
    expect(m.query.mock.calls[0][0]).toContain("e.activa=1");
  });
  it("rechaza cliente inválido antes de acceder al proveedor", async () => {
    expect((await GET(new Request("http://localhost/x?clienteId=-1"), ctx)).status).toBe(400); expect(m.fiscal).not.toHaveBeenCalled();
  });
  it("falla cerrado si falla la consulta", async () => {
    m.query.mockRejectedValueOnce(new Error("detalle privado"));
    const r = await GET(new Request("http://localhost/x?clienteId=11"), ctx);
    expect(r.status).toBe(503); expect(await r.text()).not.toContain("detalle privado");
  });
  it("deniega sin permiso de Programación", async () => {
    m.guard.mockResolvedValueOnce({ error: new Response(null, { status: 403 }) });
    expect((await GET(new Request("http://localhost/x?clienteId=11"), ctx)).status).toBe(403); expect(m.fiscal).not.toHaveBeenCalled();
  });
});
