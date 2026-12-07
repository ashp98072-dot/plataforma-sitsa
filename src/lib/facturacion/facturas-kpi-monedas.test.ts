import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn(), getPool: vi.fn() }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: vi.fn() }));
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: vi.fn() }));

import { getPool, query } from "@/lib/db";
import { obtenerKpisFacturacion } from "./facturas";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPool).mockReturnValue({ getConnection: async () => ({
    query: async () => [[{ moneda: "USD", facturas: 1, facturado: "90.00", cobrado: "30.00", anticipo: "20.00", pendiente: "40.00" }]],
    release: () => undefined,
  }) } as never);
});

it("agrupa los viajes elegibles por moneda acreditada sin sumar el grupo desconocido a GTQ", async () => {
  vi.mocked(query).mockResolvedValue([
    { moneda: "GTQ", total: 2, importe: "123.45" },
    { moneda: "SIN MONEDA", total: 1, importe: "12.34" },
  ] as never);
  const kpi = await obtenerKpisFacturacion(1);
  expect(kpi.viajesPendientes).toBe(3);
  expect(kpi.viajesPendientesPorMoneda).toEqual([
    { moneda: "GTQ", viajes: 2, importe: "123.45" },
    { moneda: "SIN MONEDA", viajes: 1, importe: "12.34" },
  ]);
  expect(kpi.porMoneda).toEqual([{ moneda: "USD", facturas: 1, valorFacturado: "90.00", cobrado: "30.00", anticipoAplicado: "20.00", pendiente: "40.00" }]);
  const sql = String(vi.mocked(query).mock.calls[0][0]);
  expect(sql).toContain("p.tarifa_moneda_historico");
  expect(sql).toContain("NOT EXISTS (SELECT 1 FROM fact_factura_viajes ffv WHERE ffv.plan_id = p.id)");
  expect(sql).toContain("GROUP BY moneda");
});
