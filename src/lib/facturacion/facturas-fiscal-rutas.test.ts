import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ listar: vi.fn(), obtener: vi.fn(), pagos: vi.fn(), bitacora: vi.fn(), pdf: vi.fn(), denegar: false }));
vi.mock("@/lib/tenant", () => ({ requireTenantFacturacion: async () => ({ empresa: { id: 7 }, session: { id: 3 } }) }));
vi.mock("@/lib/contabilidad/autorizacion-fiscal-b1", () => ({
  AccesoFiscalB1: class extends Error {},
  conConsultaFiscalB1: async (s: { entidadId?: number }, fn: (ids: number[]) => Promise<unknown>) => {
    if (m.denegar || (s.entidadId != null && s.entidadId !== 1)) throw new (await import("@/lib/contabilidad/autorizacion-fiscal-b1")).AccesoFiscalB1();
    return fn([1]);
  },
}));
vi.mock("@/lib/facturacion/factura-autorizacion-fiscal", () => ({
  conFacturaFiscalConsulta: async (s: { facturaId: number }, fn: () => Promise<unknown>) => {
    if (m.denegar || s.facturaId !== 11) throw new (await import("@/lib/contabilidad/autorizacion-fiscal-b1")).AccesoFiscalB1();
    return fn();
  },
}));
vi.mock("@/lib/facturacion/facturas", () => ({ listarFacturas: m.listar, obtenerFactura: m.obtener, listarPagos: m.pagos }));
vi.mock("@/lib/facturacion/bitacora", () => ({ listarBitacoraFactura: m.bitacora }));
vi.mock("@/lib/facturacion/factura-demo-pdf", () => ({ generarPdfFacturaDemo: m.pdf }));
import { GET as lista } from "@/app/api/empresas/[slug]/facturacion/facturas/route";
import { GET as detalle } from "@/app/api/empresas/[slug]/facturacion/facturas/[id]/route";
import { GET as pagos } from "@/app/api/empresas/[slug]/facturacion/facturas/[id]/pagos/route";
import { GET as bitacora } from "@/app/api/empresas/[slug]/facturacion/facturas/[id]/bitacora/route";
import { GET as pdf } from "@/app/api/empresas/[slug]/facturacion/facturas/[id]/pdf-demo/route";

const req = (q = "") => new Request(`http://local/api${q}`);
const ctx = { params: Promise.resolve({ slug: "s" }) };
const id = (id: string) => ({ params: Promise.resolve({ slug: "s", id }) });
beforeEach(() => { vi.clearAllMocks(); m.denegar = false; m.listar.mockResolvedValue({ items: [], totalReal: 0, page: 1, pageSize: 50 }); });

it("limita listado y conteo a entidades fiscales y rechaza filtros que ensanchan", async () => {
  expect((await lista(req(), ctx)).status).toBe(200);
  expect(m.listar).toHaveBeenCalledWith(7, expect.objectContaining({ entidadesPermitidas: [1] }));
  for (const q of ["?entidad=2", "?entidad=sin", "?entidad=1&entidad=2", "?entidad=x"]) expect((await lista(req(q), ctx)).status).toBeGreaterThanOrEqual(400);
});
it("un identificador ajeno no permite consultar detalle, pagos, bitácora ni PDF", async () => {
  for (const ruta of [detalle, pagos, bitacora, pdf]) expect((await ruta(req(), id("12"))).status).toBe(403);
  for (const fn of [m.obtener, m.pagos, m.bitacora, m.pdf]) expect(fn).not.toHaveBeenCalled();
});
it("una revocación durante la sesión deniega antes de acceder al listado o detalle", async () => {
  m.denegar = true;
  expect((await lista(req(), ctx)).status).toBe(403);
  expect((await detalle(req(), id("11"))).status).toBe(403);
  expect(m.listar).not.toHaveBeenCalled(); expect(m.obtener).not.toHaveBeenCalled();
});
