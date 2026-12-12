import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", () => ({ requireTenantProgramacionOTms: vi.fn(), requireTenantGastos: vi.fn(), requireTenantViajesCargosAdicionales: vi.fn() }));
vi.mock("@/lib/tms/reportes-viajes", () => ({ obtenerReporteViajePorId: vi.fn() }));
vi.mock("@/lib/tms/reporte-viaje-pdf", () => ({ reporteViajePdf: vi.fn() }));
vi.mock("@/lib/tms/resumen-liquidacion", () => ({ obtenerResumenLiquidacionViaje: vi.fn() }));
vi.mock("@/lib/tms/cargos-adicionales", () => ({ obtenerVistaCargosPlan: vi.fn(), crearCargoAdicional: vi.fn() }));
vi.mock("@/lib/tms/liquidacion-viaje", () => ({ leerLiquidacionPlan: vi.fn(), listarEventosLiquidacion: vi.fn() }));
vi.mock("@/lib/tms/liquidacion-viaje-snapshot", () => ({ construirSnapshotOperativo: vi.fn() }));
vi.mock("@/lib/db", () => ({ getPool: vi.fn() }));

import { requireTenantProgramacionOTms } from "@/lib/tenant";
import { obtenerReporteViajePorId } from "@/lib/tms/reportes-viajes";
import { obtenerResumenLiquidacionViaje } from "@/lib/tms/resumen-liquidacion";
import { obtenerVistaCargosPlan } from "@/lib/tms/cargos-adicionales";
import { leerLiquidacionPlan, listarEventosLiquidacion } from "@/lib/tms/liquidacion-viaje";
import { construirSnapshotOperativo } from "@/lib/tms/liquidacion-viaje-snapshot";
import { GET as expediente } from "./reporte-pdf/route";
import { GET as resumen } from "./resumen-liquidacion/route";
import { GET as cargos } from "./cargos/route";
import { GET as liquidacion } from "./liquidacion/route";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each([expediente, resumen, cargos, liquidacion])("contiene lecturas financieras en laboratorio antes de consultar el plan", async get => {
  vi.stubEnv("MIL06_ESTADOS_LAB", "si");
  vi.mocked(requireTenantProgramacionOTms).mockResolvedValue({empresa:{id:1},session:{id:7}} as never);
  const res = await get(new Request("http://localhost/x"), {params:Promise.resolve({slug:"qa",id:"1"})});
  expect(res.status).toBe(403);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  for (const consulta of [obtenerReporteViajePorId, obtenerResumenLiquidacionViaje, obtenerVistaCargosPlan, leerLiquidacionPlan, listarEventosLiquidacion, construirSnapshotOperativo]) expect(consulta).not.toHaveBeenCalled();
});
