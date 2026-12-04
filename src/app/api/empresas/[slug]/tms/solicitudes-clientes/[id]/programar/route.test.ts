import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantProgramacion: vi.fn() }));
vi.mock("@/lib/tms/solicitudes-cliente-operaciones", () => ({ programarSolicitud: vi.fn() }));
vi.mock("@/lib/integrations/pricesmart/operacion/ops-view", () => ({ crearGuardaProgramacionPriceSmart: vi.fn(async () => null) }));

import { requireTenantProgramacion } from "@/lib/tenant";
import { programarSolicitud } from "@/lib/tms/solicitudes-cliente-operaciones";
import { crearGuardaProgramacionPriceSmart } from "@/lib/integrations/pricesmart/operacion/ops-view";
import { POST } from "./route";

const ctx = { params: Promise.resolve({ slug: "kt-monaco", id: "500" }) };

function req(body: unknown) {
  return new Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(crearGuardaProgramacionPriceSmart).mockResolvedValue(null);
  vi.mocked(requireTenantProgramacion).mockResolvedValue({
    empresa: { id: 7 },
    session: { username: "operador1" },
  } as Awaited<ReturnType<typeof requireTenantProgramacion>>);
});

describe("POST /api/empresas/[slug]/tms/solicitudes-clientes/[id]/programar", () => {
  it("exige requireTenantProgramacion('crear')", async () => {
    vi.mocked(requireTenantProgramacion).mockResolvedValue({
      error: new Response(null, { status: 403 }),
    } as Awaited<ReturnType<typeof requireTenantProgramacion>>);
    const res = await POST(req({ version: 3 }), ctx);
    expect(res.status).toBe(403);
    expect(programarSolicitud).not.toHaveBeenCalled();
  });

  it("delega con empresaId del guard, solicitudId de la URL y usuario de sesión", async () => {
    vi.mocked(programarSolicitud).mockResolvedValue({ ok: true, planId: 900, planCodigo: "PLAN-1" });
    const res = await POST(req({ version: 3, vehiculoSolicitadoPerfilId: 11, empresaId: 99 }), ctx);
    expect(res.status).toBe(200);
    expect(programarSolicitud).toHaveBeenCalledWith(7, 500, 3, "operador1", 11, null);
    const data = await res.json();
    expect(data.planId).toBe(900);
    expect(data.planCodigo).toBe("PLAN-1");
  });

  it("VEHÍCULO SOLICITADO: sin él el dominio responde 400 con el mensaje (la ruta lo traduce tal cual)", async () => {
    vi.mocked(programarSolicitud).mockResolvedValue({ ok: false, status: 400, mensaje: "Selecciona el vehículo solicitado por el cliente." });
    const res = await POST(req({ version: 3 }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Selecciona el vehículo solicitado por el cliente.");
    expect(programarSolicitud).toHaveBeenCalledWith(7, 500, 3, "operador1", undefined, null);
  });

  it("VEHÍCULO SOLICITADO: un valor no numérico/negativo se rechaza en el esquema", async () => {
    for (const v of ["11", -1, 0, 1.5]) expect((await POST(req({ version: 3, vehiculoSolicitadoPerfilId: v }), ctx)).status).toBe(400);
    expect(programarSolicitud).not.toHaveBeenCalled();
  });

  it("solicitud ya programada (doble clic) → 409 mapeado desde el dominio, mensaje exacto", async () => {
    vi.mocked(programarSolicitud).mockResolvedValue({
      ok: false,
      status: 409,
      mensaje: "La solicitud ya fue programada.",
    });
    const res = await POST(req({ version: 3 }), ctx);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error).toBe("La solicitud ya fue programada.");
  });

  it("PS-H07: la guarda de PriceSmart se entrega al dominio (corre dentro de la transacción); un bloqueo del dominio se traduce a 409 con su mensaje", async () => {
    const guarda = vi.fn(async () => null);
    vi.mocked(crearGuardaProgramacionPriceSmart).mockResolvedValue(guarda);
    vi.mocked(programarSolicitud).mockResolvedValue({ ok: false, status: 409, mensaje: "Cancelación pedida sin resolver." });
    const res = await POST(req({ version: 3, vehiculoSolicitadoPerfilId: 11 }), ctx);
    expect(programarSolicitud).toHaveBeenCalledWith(7, 500, 3, "operador1", 11, guarda);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Cancelación pedida sin resolver.");
  });

  it("solicitud ajena → 404", async () => {
    vi.mocked(programarSolicitud).mockResolvedValue({
      ok: false,
      status: 404,
      mensaje: "Solicitud no encontrada.",
    });
    const res = await POST(req({ version: 3 }), ctx);
    expect(res.status).toBe(404);
  });
});
