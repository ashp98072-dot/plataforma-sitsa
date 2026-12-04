import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({
  requireTenantProgramacion: vi.fn(),
  requireTenantProgramacionOTms: vi.fn(),
}));
vi.mock("@/lib/tms/solicitudes-cliente-operaciones", () => ({
  obtenerSolicitudClienteInterno: vi.fn(),
  rechazarSolicitud: vi.fn(),
  tomarEnRevisionSolicitud: vi.fn(),
}));

vi.mock("@/lib/integrations/pricesmart/operacion/ops-view", () => ({ resolverCancelacionAlRechazar: vi.fn(async () => "NOT_REQUESTED") }));

import { requireTenantProgramacion, requireTenantProgramacionOTms } from "@/lib/tenant";
import { resolverCancelacionAlRechazar } from "@/lib/integrations/pricesmart/operacion/ops-view";
import {
  obtenerSolicitudClienteInterno,
  rechazarSolicitud,
  tomarEnRevisionSolicitud,
} from "@/lib/tms/solicitudes-cliente-operaciones";
import { GET, PATCH } from "./route";

const ctx = { params: Promise.resolve({ slug: "kt-monaco", id: "500" }) };

function patchReq(body: unknown) {
  return new Request("http://localhost", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireTenantProgramacionOTms).mockResolvedValue({
    empresa: { id: 7 },
  } as Awaited<ReturnType<typeof requireTenantProgramacionOTms>>);
  vi.mocked(requireTenantProgramacion).mockResolvedValue({
    empresa: { id: 7 },
    session: { username: "operador1" },
  } as Awaited<ReturnType<typeof requireTenantProgramacion>>);
});

describe("GET /api/empresas/[slug]/tms/solicitudes-clientes/[id]", () => {
  it("IDOR: solicitud de otro tenant (dominio devuelve null) → 404", async () => {
    vi.mocked(obtenerSolicitudClienteInterno).mockResolvedValue(null);
    const res = await GET(new Request("http://localhost"), ctx);
    expect(res.status).toBe(404);
    expect(obtenerSolicitudClienteInterno).toHaveBeenCalledWith(7, 500);
  });

  it("propia empresa → 200", async () => {
    vi.mocked(obtenerSolicitudClienteInterno).mockResolvedValue({ id: 500 } as never);
    const res = await GET(new Request("http://localhost"), ctx);
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/empresas/[slug]/tms/solicitudes-clientes/[id]", () => {
  it("exige requireTenantProgramacion('editar') antes de mutar", async () => {
    vi.mocked(requireTenantProgramacion).mockResolvedValue({
      error: new Response(null, { status: 403 }),
    } as Awaited<ReturnType<typeof requireTenantProgramacion>>);
    const res = await PATCH(patchReq({ accion: "revisar", version: 1 }), ctx);
    expect(res.status).toBe(403);
    expect(tomarEnRevisionSolicitud).not.toHaveBeenCalled();
  });

  it("accion=revisar delega con empresaId del guard + usuario de sesión", async () => {
    vi.mocked(tomarEnRevisionSolicitud).mockResolvedValue({ ok: true });
    const res = await PATCH(patchReq({ accion: "revisar", version: 3 }), ctx);
    expect(res.status).toBe(200);
    expect(tomarEnRevisionSolicitud).toHaveBeenCalledWith(7, 500, 3, "operador1");
  });

  it("accion=revisar conflicto → status mapeado desde el dominio (409)", async () => {
    vi.mocked(tomarEnRevisionSolicitud).mockResolvedValue({
      ok: false,
      status: 409,
      mensaje: "conflicto",
    });
    const res = await PATCH(patchReq({ accion: "revisar", version: 1 }), ctx);
    expect(res.status).toBe(409);
  });

  it("accion=rechazar sin motivo → 400 (zod), no llega al dominio", async () => {
    const res = await PATCH(patchReq({ accion: "rechazar", version: 1, motivo: "" }), ctx);
    expect(res.status).toBe(400);
    expect(rechazarSolicitud).not.toHaveBeenCalled();
  });

  it("PS-H08: tras rechazar con éxito se registra la resolución de una cancelación de PriceSmart pendiente (empresa de la sesión, usuario de la sesión, motivo); si esa resolución falla, el rechazo sigue siendo 200", async () => {
    vi.mocked(rechazarSolicitud).mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof rechazarSolicitud>>);
    const res = await PATCH(patchReq({ accion: "rechazar", version: 1, motivo: "Pedido cancelado por PriceSmart", empresaId: 99 }), ctx);
    expect(res.status).toBe(200);
    expect(resolverCancelacionAlRechazar).toHaveBeenCalledWith(7, 500, "operador1", "Pedido cancelado por PriceSmart");
    vi.mocked(resolverCancelacionAlRechazar).mockRejectedValueOnce(new Error("boom"));
    vi.mocked(rechazarSolicitud).mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof rechazarSolicitud>>);
    expect((await PATCH(patchReq({ accion: "rechazar", version: 1, motivo: "Pedido cancelado por PriceSmart" }), ctx)).status).toBe(200);
  });

  it("PS-H08: si el rechazo del dominio falla (409/404/400) NO se intenta resolver ninguna cancelación", async () => {
    vi.mocked(rechazarSolicitud).mockResolvedValue({ ok: false, status: 409, mensaje: "x" } as Awaited<ReturnType<typeof rechazarSolicitud>>);
    expect((await PATCH(patchReq({ accion: "rechazar", version: 1, motivo: "Motivo suficientemente largo" }), ctx)).status).toBe(409);
    expect(resolverCancelacionAlRechazar).not.toHaveBeenCalled();
  });

  it("accion=rechazar solicitud ajena → 404 (mapeado desde el dominio)", async () => {
    vi.mocked(rechazarSolicitud).mockResolvedValue({
      ok: false,
      status: 404,
      mensaje: "Solicitud no encontrada.",
    });
    const res = await PATCH(
      patchReq({ accion: "rechazar", version: 1, motivo: "Motivo suficientemente largo" }),
      ctx,
    );
    expect(res.status).toBe(404);
  });
});
