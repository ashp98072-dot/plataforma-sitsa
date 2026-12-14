import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  guard: { empresa: { id: 5 }, session: { usuarioId: 9 }, error: null as null | Response },
  rf: { libroVentasEntidad: vi.fn(), libroComprasEntidad: vi.fn(), resumenIva: vi.fn(), retencionesIva: vi.fn(), conciliacionDocumentoPartida: vi.fn(), csvRetenciones: vi.fn(() => "csv-ret"), csvConciliacion: vi.fn(() => "csv-con") },
}));
vi.mock("@/lib/tenant", () => ({ requireTenantModulo: vi.fn(async () => m.guard) }));
vi.mock("@/lib/contabilidad/ambito", async () => {
  class AccesoContable extends Error { constructor(msg: string, readonly status = 403) { super(msg); } }
  return { AccesoContable, ambitoDesdeRequest: () => ({ entidadId: 10, usuarioId: 9, admin: false }) };
});
vi.mock("@/lib/contabilidad/reportes-fiscales", () => m.rf);
vi.mock("@/lib/contabilidad/libros-fiscales", () => ({ libroACsv: () => "csv-libro" }));
import { GET } from "./route";
import { AccesoContable } from "@/lib/contabilidad/ambito";

const call = (reporte: string, qs = "desde=2026-11-01&hasta=2026-11-30") => GET(new Request(`http://x/api?${qs}`), { params: Promise.resolve({ slug: "s", reporte }) });
beforeEach(() => { vi.clearAllMocks(); m.guard.error = null; });

describe("GET reportes fiscales por entidad", () => {
  it("entrega JSON con el ámbito de la sesión (empresa y usuario del servidor, nunca del cliente) y sin caché", async () => {
    m.rf.resumenIva.mockResolvedValue({ ok: 1 });
    const r = await call("iva");
    expect(r.status).toBe(200); expect(r.headers.get("Cache-Control")).toBe("private, no-store"); expect(await r.json()).toEqual({ reporte: { ok: 1 } });
    expect(m.rf.resumenIva).toHaveBeenCalledWith(5, { entidadId: 10, usuarioId: 9, admin: false }, "2026-11-01", "2026-11-30");
  });
  it("exporta CSV de los reportes que lo tienen y rechaza el IVA en CSV", async () => {
    m.rf.retencionesIva.mockResolvedValue({}); m.rf.conciliacionDocumentoPartida.mockResolvedValue({});
    expect(await (await call("retenciones", "desde=2026-11-01&hasta=2026-11-30&formato=csv")).text()).toBe("csv-ret");
    expect(await (await call("conciliacion", "desde=2026-11-01&hasta=2026-11-30&formato=csv")).text()).toBe("csv-con");
    m.rf.resumenIva.mockResolvedValue({});
    expect((await call("iva", "desde=2026-11-01&hasta=2026-11-30&formato=csv")).status).toBe(400);
    expect((await call("iva", "desde=2026-11-01&hasta=2026-11-30&formato=xml")).status).toBe(400);
  });
  it("404 para un reporte inexistente, 400 para parámetros ajenos (p. ej. empresaId del cliente) y propaga el 403 fiscal", async () => {
    expect((await call("nada")).status).toBe(404);
    expect((await call("iva", "desde=2026-11-01&hasta=2026-11-30&empresaId=9")).status).toBe(400);
    m.rf.libroVentasEntidad.mockRejectedValue(new AccesoContable("sin autorización", 403));
    expect((await call("ventas")).status).toBe(403);
  });
  it("esquema ausente → 503; error inesperado → 500 sin filtrar detalles", async () => {
    m.rf.retencionesIva.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "ER_NO_SUCH_TABLE" }));
    expect((await call("retenciones")).status).toBe(503);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.rf.retencionesIva.mockRejectedValueOnce(new Error("secreto interno"));
    const r = await call("retenciones"); expect(r.status).toBe(500); expect(JSON.stringify(await r.json())).not.toContain("secreto");
  });
  it("respeta el rechazo del guard de módulo/tenant", async () => {
    m.guard.error = new Response(JSON.stringify({ error: "x" }), { status: 401 }) as never;
    expect((await call("iva")).status).toBe(401);
  });
});
