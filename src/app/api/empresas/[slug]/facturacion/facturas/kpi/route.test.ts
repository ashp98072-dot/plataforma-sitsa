import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantFacturacion: vi.fn() }));
vi.mock("@/lib/facturacion/facturas", () => ({ obtenerKpisFacturacionFiscal: vi.fn() }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", async original => ({ ...await original<typeof import("@/lib/contabilidad/autorizacion-fiscal-b1")>(), conConsultaFiscalB1: vi.fn() }));

import { requireTenantFacturacion } from "@/lib/tenant";
import { obtenerKpisFacturacionFiscal } from "@/lib/facturacion/facturas";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { GET } from "./route";

const ctx = { params: Promise.resolve({ slug: "prueba" }) };
const KPI = {
  viajesPendientes: null, facturasEmitidas: 2,
  viajesPendientesPorMoneda: [],
  porMoneda: [{ entidadId: 1, moneda: 'GTQ', facturas: 2, valorFacturado: '5000.00', pendiente: '1200.00', cobrado: '3400.00', anticipoAplicado: '400.00', compensado: '0.00' }],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantFacturacion).mockResolvedValue(
    { empresa: { id: 7 }, session: { id: 3, username: "facturador1" } } as Awaited<ReturnType<typeof requireTenantFacturacion>>,
  );
  vi.mocked(obtenerKpisFacturacionFiscal).mockResolvedValue(KPI);
  vi.mocked(conConsultaFiscalB1).mockImplementation(async (_solicitud, fn) => fn([1]));
});
afterEach(() => vi.restoreAllMocks());

describe("GET /facturacion/facturas/kpi", () => {
  it("exige facturacion:ver ANTES de tocar la DB — nunca tms", async () => {
    vi.mocked(requireTenantFacturacion).mockResolvedValue({ error: new Response(null, { status: 403 }) } as Awaited<ReturnType<typeof requireTenantFacturacion>>);
    const res = await GET(new Request("http://localhost/x"), ctx);
    expect(res.status).toBe(403);
    expect(obtenerKpisFacturacionFiscal).not.toHaveBeenCalled();
    expect(requireTenantFacturacion).toHaveBeenCalledWith("prueba", "ver");
    expect(requireTenantFacturacion).toHaveBeenCalledTimes(1);
  });

  it("responde 200 con el KPI del tenant del guard, agregado (no paginado)", async () => {
    const res = await GET(new Request("http://localhost/x"), ctx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ kpi: KPI });
    expect(obtenerKpisFacturacionFiscal).toHaveBeenCalledWith(7, [1]);
    expect(vi.mocked(conConsultaFiscalB1).mock.calls[0][0]).toEqual({ empresaId: 7, usuarioId: 3, entidadId: undefined });
  });
  it("deniega sin autorización fiscal antes de consultar indicadores", async () => {
    vi.mocked(conConsultaFiscalB1).mockRejectedValue(new AccesoFiscalB1());
    expect((await GET(new Request("http://localhost/x?entidad=2"), ctx)).status).toBe(403);
    expect(obtenerKpisFacturacionFiscal).not.toHaveBeenCalled();
  });
  it("rechaza filtros ambiguos", async () => {
    expect((await GET(new Request("http://localhost/x?entidad=1&entidad=2"), ctx)).status).toBe(400);
    expect(conConsultaFiscalB1).not.toHaveBeenCalled();
  });
});
