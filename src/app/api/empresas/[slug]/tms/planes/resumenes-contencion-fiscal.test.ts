import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantProgramacionOTms: vi.fn() }));
vi.mock("@/lib/tms/cargos-adicionales", () => ({ resumenCargosDePlanes: vi.fn(), listarCerradosPendientesLiquidacion: vi.fn() }));

import { requireTenantProgramacionOTms } from "@/lib/tenant";
import { resumenCargosDePlanes, listarCerradosPendientesLiquidacion } from "@/lib/tms/cargos-adicionales";
import { GET as resumen } from "./cargos-resumen/route";
import { GET as pendientes } from "./cargos-cerrados-pendientes/route";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each([resumen, pendientes])("bloquea resúmenes financieros de laboratorio antes de consultar", async (get) => {
  vi.stubEnv("MIL06_ESTADOS_LAB", "si");
  vi.mocked(requireTenantProgramacionOTms).mockResolvedValue({ empresa: { id: 1 }, session: { id: 7 } } as never);
  const response = await get(new Request("http://localhost/x?ids=1&incluirLiquidados=1"), { params: Promise.resolve({ slug: "qa" }) });
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(resumenCargosDePlanes).not.toHaveBeenCalled();
  expect(listarCerradosPendientesLiquidacion).not.toHaveBeenCalled();
});
