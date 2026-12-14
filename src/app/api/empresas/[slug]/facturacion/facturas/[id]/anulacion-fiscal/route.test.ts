import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantFacturacion: vi.fn() }));
vi.mock("@/lib/facturacion/anulacion-fiscal-solicitada", () => ({ solicitarAnulacionFactura: vi.fn() }));
vi.mock("@/lib/facturacion/servicio-anulacion-fiscal", () => ({ servicioAnulacionFiscal: vi.fn() }));

import { requireTenantFacturacion } from "@/lib/tenant";
import { solicitarAnulacionFactura } from "@/lib/facturacion/anulacion-fiscal-solicitada";
import { servicioAnulacionFiscal } from "@/lib/facturacion/servicio-anulacion-fiscal";
import { POST } from "./route";

const ctx = (id = "7") => ({ params: Promise.resolve({ slug: "prueba", id }) });
const req = (b: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(b) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantFacturacion).mockResolvedValue({ empresa: { id: 3 }, session: { id: 9, username: "u" } } as never);
  vi.mocked(servicioAnulacionFiscal).mockReturnValue({ anularDocumento: vi.fn() } as never);
});

describe("POST anulacion-fiscal", () => {
  it("exige el permiso facturacion:anular", async () => {
    vi.mocked(requireTenantFacturacion).mockResolvedValue({ error: new Response(null, { status: 403 }) } as never);
    expect((await POST(req({ motivo: "motivo valido" }), ctx())).status).toBe(403);
    expect(requireTenantFacturacion).toHaveBeenCalledWith("prueba", "anular");
  });
  it("id inválido → 400; sin servicio configurado → 503 (no se simula nada)", async () => {
    expect((await POST(req({}), ctx("x"))).status).toBe(400);
    vi.mocked(servicioAnulacionFiscal).mockReturnValue(null);
    expect((await POST(req({ motivo: "motivo valido" }), ctx())).status).toBe(503);
    expect(solicitarAnulacionFactura).not.toHaveBeenCalled();
  });
  it("toma empresa y usuario de la sesión, nunca del cuerpo", async () => {
    vi.mocked(solicitarAnulacionFactura).mockResolvedValue({ estado: "COMPLETADA", reanudada: false });
    const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ motivo: "motivo valido", empresaId: 99 }) }), ctx());
    expect(r.status).toBe(200);
    expect(vi.mocked(solicitarAnulacionFactura).mock.calls[0][0]).toEqual({ empresaId: 3, usuarioId: 9, usuario: "u" });
  });
  it("incierta → 202 PENDIENTE_CONFIRMACION; rechazo conserva su status", async () => {
    vi.mocked(solicitarAnulacionFactura).mockResolvedValueOnce({ estado: "PENDIENTE_CONFIRMACION", mensaje: "pendiente" });
    const p = await POST(req({ motivo: "motivo valido" }), ctx());
    expect(p.status).toBe(202); expect(await p.json()).toMatchObject({ estado: "PENDIENTE_CONFIRMACION" });
    vi.mocked(solicitarAnulacionFactura).mockResolvedValueOnce({ estado: "RECHAZADA", error: "no", status: 409 });
    expect((await POST(req({ motivo: "motivo valido" }), ctx())).status).toBe(409);
  });
});
