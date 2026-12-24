import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MONEDA_SOPORTADA, esMonedaSoportada } from "./borrador-calculo";

/**
 * MIL-ACEL-CIERRE-06 P0-D (D15): pruebas NEGATIVAS del alcance GTQ de Facturación. No habilitan USD: fijan que, mientras Walter no autorice el perfil de laboratorio combinado,
 * ninguna moneda distinta de GTQ pasa por el escritor real, y que el recorrido en USD vive solo en el laboratorio de valoración (cxc/moneda-extranjera-lab).
 */
describe("D15: Facturación sigue siendo solo GTQ (sin autorización de Walter)", () => {
  it("la moneda soportada es GTQ y ninguna otra la sustituye, con ruido de mayúsculas/espacios incluido", () => {
    expect(MONEDA_SOPORTADA).toBe("GTQ");
    for (const m of ["USD", "usd", " USD ", "EUR", "MXN", "GTQ2", "US$", "USDT"]) expect(esMonedaSoportada(m as string | null | undefined), String(m)).toBe(false);
    expect(esMonedaSoportada("GTQ")).toBe(true);
  });
  it("el filtro SQL del escritor real sigue ligado a GTQ y el laboratorio de USD no importa el escritor de Facturación (se reutiliza el contrato E12, no se duplica)", () => {
    const facturas = readFileSync("src/lib/facturacion/facturas.ts", "utf8");
    expect(facturas).toContain("SQL_MONEDA_GTQ");
    const lab = readFileSync("src/lib/contabilidad/cxc/moneda-extranjera-lab.ts", "utf8");
    expect(lab).not.toMatch(/from ["']@\/lib\/facturacion\/(facturas|borrador-calculo|fel)/);
    expect(lab).toMatch(/modoLaboratorioSintetico\(\)/);   // el recorrido USD solo existe en laboratorio sintético
  });
  it("el contrato de valoración exige tasa autorizada y valor histórico acreditado: sin ellos no hay valor funcional", () => {
    const lab = readFileSync("src/lib/contabilidad/cxc/moneda-extranjera-lab.ts", "utf8");
    for (const codigo of ["FACTURA_SIN_VALOR_HISTORICO", "VALOR_HISTORICO_NO_CONCILIA", "TASA_DOCUMENTO_CAMBIADA"]) expect(lab).toContain(codigo);
  });
});
