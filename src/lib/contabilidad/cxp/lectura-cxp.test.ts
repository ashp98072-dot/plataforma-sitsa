import { describe, expect, it } from "vitest";
import { literalFecha } from "./lectura-cxp";

describe("fecha de corte de CxP", () => {
  it("rechaza fechas imposibles con el error de dominio", () => {
    for (const fecha of ["2026-99-99", "2026-00-00", "2026-02-30", "2026-11-30'; DROP TABLE cxp_facturas;--"]) {
      expect(() => literalFecha(fecha)).toThrow(expect.objectContaining({ codigo: "CORTE_INVALIDO", status: 400 }));
    }
  });
  it("acepta fechas reales, incluso el día bisiesto", () => {
    expect(literalFecha("2024-02-29")).toBe("'2024-02-29'");
  });
});
