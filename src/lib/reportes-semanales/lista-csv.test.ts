import { describe, expect, it } from "vitest";
import { celdaSegura, csvDeReportes } from "./lista-csv";
import type { ReporteResumen } from "./borradores";

const base: ReporteResumen = { id: 1, numero: "REP-1", clienteId: 2, clienteNombre: "=HYPERLINK(\"x\")", entidadId: 10, entidadNombre: "Ent, S.A.", estado: "APROBADO", periodoDesde: "2026-12-14", periodoHasta: "2026-12-18", lineas: 3, noCerrados: 0, version: 1, creadoEn: "", actualizadoEn: "2026-12-19 10:00:00", importeAprobado: "1500.00", importeFacturado: "1500.00", facturas: 1 };
describe("CSV de la lista de reportes", () => {
  it("neutraliza fórmulas, escapa comas y comillas y conserva números negativos", () => {
    expect(celdaSegura("=1+1")).toBe("'=1+1"); expect(celdaSegura("@x")).toBe("'@x"); expect(celdaSegura("-5.25")).toBe("-5.25");
    expect(celdaSegura('a,"b"')).toBe('"a,""b"""'); expect(celdaSegura(null)).toBe("");
  });
  it("incluye encabezado, una fila por reporte e importes con dos decimales", () => {
    const t = csvDeReportes([base, { ...base, id: 2, numero: null, importeAprobado: null, importeFacturado: "0.00", facturas: 0 }]);
    const l = t.replace("\uFEFF", "").trim().split("\r\n"); expect(l).toHaveLength(3);
    expect(l[1]).toContain("'=HYPERLINK"); expect(l[1]).toContain('"Ent, S.A."'); expect(l[1]).toContain("1500.00,1500.00,1"); expect(l[2].startsWith("#2,")).toBe(true);
  });
});
