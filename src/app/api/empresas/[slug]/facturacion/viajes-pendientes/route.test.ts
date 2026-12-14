import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantFacturacion: vi.fn() }));
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: vi.fn() }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: vi.fn() }));
vi.mock("@/lib/facturacion/facturas", () => ({
  listarViajesPendientes: vi.fn(() => Promise.resolve({ items: [], totalReal: 0, page: 1, pageSize: 50 })),
}));
const fiscal = vi.hoisted(() => ({ ids: [1, 2], denegar: false }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => {
  class AccesoFiscalB1 extends Error {}
  return { AccesoFiscalB1, conConsultaFiscalB1: async (s: { entidadId?: number }, fn: (ids: number[]) => Promise<unknown>) => {
    if (fiscal.denegar || (s.entidadId && !fiscal.ids.includes(s.entidadId))) throw new AccesoFiscalB1();
    return fn(s.entidadId ? [s.entidadId] : fiscal.ids);
  } };
});

import { requireTenantFacturacion } from "@/lib/tenant";
import { listarViajesPendientes } from "@/lib/facturacion/facturas";
import { GET } from "./route";

const ctx = { params: Promise.resolve({ slug: "prueba" }) };

beforeEach(() => {
  vi.resetAllMocks();
  fiscal.ids = [1, 2]; fiscal.denegar = false;
  vi.mocked(listarViajesPendientes).mockResolvedValue({ items: [], totalReal: 0, page: 1, pageSize: 50 });
  vi.mocked(requireTenantFacturacion).mockResolvedValue(
    { empresa: { id: 7 }, session: { id: 3, username: "facturador1" } } as Awaited<ReturnType<typeof requireTenantFacturacion>>,
  );
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /facturacion/viajes-pendientes — 27) Facturador no necesita permiso TMS", () => {
  it("mantiene la contención productiva mientras A+B1 no esté aprobado", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await GET(new Request("http://localhost/x"), ctx);
    expect(res.status).toBe(503);
    expect(listarViajesPendientes).not.toHaveBeenCalled();
  });
  it("usa EXCLUSIVAMENTE requireTenantFacturacion(slug, 'ver') — nunca un guard de tms", async () => {
    await GET(new Request("http://localhost/x"), ctx);
    expect(requireTenantFacturacion).toHaveBeenCalledWith("prueba", "ver");
    expect(requireTenantFacturacion).toHaveBeenCalledTimes(1);
  });

  it("exige el permiso ANTES de tocar la DB", async () => {
    vi.mocked(requireTenantFacturacion).mockResolvedValue({ error: new Response(null, { status: 403 }) } as Awaited<ReturnType<typeof requireTenantFacturacion>>);
    const res = await GET(new Request("http://localhost/x"), ctx);
    expect(res.status).toBe(403);
    expect(listarViajesPendientes).not.toHaveBeenCalled();
  });

  it("limita el listado al alcance del proveedor fiscal", async () => {
    const res = await GET(new Request("http://localhost/x?clienteId=5&fechaDesde=2026-08-01"), ctx);
    expect(res.status).toBe(200);
    expect(listarViajesPendientes).toHaveBeenCalledWith(7, expect.objectContaining({ entidadesPermitidas: [1, 2], clienteId: 5, fechaDesde: "2026-08-01" }));
  });

  it("conserva el total y limita también la página al alcance fiscal", async () => {
    vi.mocked(listarViajesPendientes).mockResolvedValue({ items: [], totalReal: 812, page: 3, pageSize: 200 });
    const res = await GET(new Request("http://localhost/x?page=3&pageSize=200"), ctx);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ viajes: [], totalReal: 812, page: 3, pageSize: 200 });
    expect(listarViajesPendientes).toHaveBeenCalledWith(7, expect.objectContaining({ entidadesPermitidas: [1, 2], page: 3, pageSize: 200 }));
  });

  it("deniega filtros de otra entidad antes de consultar", async () => {
    const res = await GET(new Request("http://localhost/x?entidad=9"), ctx);
    expect(res.status).toBe(403);
    expect(listarViajesPendientes).not.toHaveBeenCalled();
  });
});
