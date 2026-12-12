import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ guard: vi.fn(), fiscal: vi.fn(), entidad: vi.fn(), listar: vi.fn(), clientes: vi.fn(), facturas: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireTenantCxc: m.guard }));
vi.mock("./cxc", () => ({ exigirEntidadActiva: m.entidad }));
vi.mock("@/lib/facturacion/cobros", () => ({ ErrorCobro: class extends Error {}, listarCobros: m.listar, clientesConSaldo: m.clientes, facturasPendientesCliente: m.facturas }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", async original => ({ ...await original<typeof import("@/lib/contabilidad/autorizacion-fiscal-b1")>(), conConsultaFiscalB1: m.fiscal }));
import { AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { clientesCobroHttp, facturasPendientesHttp, listarCobrosAplicadosHttp } from "./cobros-http";

beforeEach(() => {
  vi.resetAllMocks();
  m.guard.mockResolvedValue({ empresa: { id: 7 }, session: { id: 91, username: "conta", rol: "Contabilidad" } });
  m.fiscal.mockImplementation(async (_solicitud, fn) => fn());
  m.entidad.mockResolvedValue(undefined);
  m.listar.mockResolvedValue({ cobros: [] });
  m.clientes.mockResolvedValue([]);
  m.facturas.mockResolvedValue([]);
});

describe("lecturas de cobros: autorización fiscal", () => {
  it.each([
    ["historial", () => listarCobrosAplicadosHttp(new Request("http://local/x?entidad=1"), "e")],
    ["clientes", () => clientesCobroHttp(new Request("http://local/x?entidad=1"), "e")],
    ["facturas", () => facturasPendientesHttp(new Request("http://local/x?entidad=1&clienteId=5"), "e")],
  ])("%s deniega cuando se revoca la consulta", async (_nombre, llamar) => {
    m.fiscal.mockRejectedValue(new AccesoFiscalB1());
    expect((await llamar()).status).toBe(403);
    expect(m.entidad).not.toHaveBeenCalled();
    expect(m.listar).not.toHaveBeenCalled();
    expect(m.clientes).not.toHaveBeenCalled();
    expect(m.facturas).not.toHaveBeenCalled();
    expect(m.fiscal.mock.calls[0][0]).toEqual({ empresaId: 7, usuarioId: 91, entidadId: 1 });
  });
  it("una consulta concedida usa exclusivamente la entidad solicitada", async () => {
    const r = await listarCobrosAplicadosHttp(new Request("http://local/x?entidad=2"), "e");
    expect(r.status).toBe(200);
    expect(m.fiscal.mock.calls[0][0]).toEqual({ empresaId: 7, usuarioId: 91, entidadId: 2 });
    expect(m.listar.mock.calls[0].slice(0, 2)).toEqual([7, 2]);
  });
});
