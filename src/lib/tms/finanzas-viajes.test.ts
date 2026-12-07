import { expect, it } from "vitest";
import { consultarFinanzasPlanes, resumirFacturasViajes, type FacturaViajeFinanciera } from "./finanzas-viajes";

const factura: FacturaViajeFinanciera = { empresaId: 1, entidadId: 5, facturaId: 10, moneda: "GTQ", total: "1000.00", cobrado: "300.00", anticipado: "400.00" };

it("deduplica la factura multiviaje y mantiene separados cobros, anticipos y moneda", () => {
  expect(resumirFacturasViajes([
    factura, { ...factura },
    { ...factura, facturaId: 11, moneda: "USD", total: "0.30", cobrado: "0.10", anticipado: "0.10" },
    { ...factura, facturaId: 12, moneda: null, total: "40.00", cobrado: "0.00", anticipado: "0.00" },
  ])).toEqual([
    { moneda: "GTQ", facturas: 1, total: "1000.00", cobrado: "300.00", anticipado: "400.00", pendiente: "300.00" },
    { moneda: "SIN MONEDA", facturas: 1, total: "40.00", cobrado: "0.00", anticipado: "0.00", pendiente: "40.00" },
    { moneda: "USD", facturas: 1, total: "0.30", cobrado: "0.10", anticipado: "0.10", pendiente: "0.10" },
  ]);
  expect(resumirFacturasViajes([{ ...factura, anticipado: "0" }, { ...factura, anticipado: "0" }])[0].pendiente).toBe("700.00");
});

it("distingue empresa y entidad y rechaza filas contradictorias de una misma factura", () => {
  expect(resumirFacturasViajes([factura, { ...factura, empresaId: 2 }, { ...factura, entidadId: 7 }])[0].facturas).toBe(3);
  expect(() => resumirFacturasViajes([factura, { ...factura, anticipado: "399" }])).toThrow("Datos contradictorios");
});

it("rechaza consultas superiores al límite sin truncarlas", async () => {
  await expect(consultarFinanzasPlanes(1, Array.from({ length: 20001 }, (_, i) => i + 1))).rejects.toThrow("máximo de 20000 viajes");
});
