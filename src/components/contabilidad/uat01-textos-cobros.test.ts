/** MIL-ACEL-UAT-01 P0-2/P0-3 — textos vigentes de CxC/CxP y estado de conciliación de cobros (guarda estática). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const leer = (f: string) => readFileSync(`src/components/contabilidad/${f}`, "utf8");
describe("UAT-01 textos de CxC/CxP", () => {
  it("ningún texto afirma que no existe reversión de cobros ni que las notas nunca asientan", () => {
    const todo = ["cxc-client.tsx", "cxc-cartera-unificada-lab.tsx", "cxc-notas-lab.tsx", "cxp-client.tsx"].map(leer).join("\n");
    expect(todo).not.toMatch(/No existe reversión de cobros/);
    expect(todo).not.toMatch(/todavía no generan asiento|todavía no acreditan su asiento/);
    expect(todo).not.toMatch(/Informativo: no genera pólizas/);
  });
  it("distingue flujo administrativo e integrado y mantiene pendiente la política definitiva", () => {
    expect(leer("cxc-notas-lab.tsx")).toMatch(/nota administrativa[^.]*sin asiento/);
    expect(leer("cxp-client.tsx")).toMatch(/registros administrativos no generan pólizas/);
    expect(leer("cxc-cartera-unificada-lab.tsx")).toMatch(/política contable definitiva sigue pendiente/);
  });
});
describe("UAT-01 P0-3 cobros conciliados", () => {
  const p = leer("cobros-aplicados-panel.tsx");
  it("identifica integrado/administrativo y conciliación, y explica por qué no se anula", () => {
    expect(p).toMatch(/Cobro administrativo \(sin ingreso en Tesorería\)/);
    expect(p).toMatch(/CONCILIADO con el banco/);
    expect(p).toMatch(/cobro-no-anulable-/);
    expect(p).toMatch(/el servidor rechaza la anulación mientras siga conciliado/);
  });
});

describe("UAT-01 P1-7/8/9/10 cobros y conciliación", () => {
  const p = leer("cobros-aplicados-panel.tsx"), c = leer("tesoreria-conciliacion.tsx");
  it("formulario adaptable a pantallas angostas y con etiquetas visibles", () => {
    expect(p).toMatch(/grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4/);
    for (const t of ["Cliente del cobro", "Medio de pago", "Referencia / boleta", "Observaciones"]) expect(p).toContain(t);
  });
  it("búsqueda de facturas que nunca oculta filas con monto capturado", () => {
    expect(p).toMatch(/aria-label="Buscar factura"/); expect(p).toMatch(/\(montos\[x\.facturaId\] \?\? ""\)\.trim\(\) !== ""/); expect(p).toMatch(/facturasVisibles\.map/);
    // el cálculo del cobro sigue usando TODAS las facturas, no solo las visibles
    expect(p).toMatch(/const filas = facturas\.map/);
  });
  it("distingue cobro administrativo e integrado, y una factura de varias", () => {
    expect(p).toMatch(/Cobro ADMINISTRATIVO/); expect(p).toMatch(/Cobro INTEGRADO a Tesorería y Contabilidad/); expect(p).toMatch(/Aplicado a UNA factura/); expect(p).toMatch(/Se aplicará a UNA factura/);
  });
  it("muestra el cliente actual y el nombre histórico sin modificar documentos", () => {
    expect(p).toMatch(/Cliente actual:/); expect(p).toMatch(/los documentos originales no se modifican/);
    expect(readFileSync("src/lib/facturacion/cobros.ts", "utf8")).toMatch(/cliente_nombre_snapshot/);
  });
  it("la conciliación distingue débitos y créditos conciliados y tipo de cada línea", () => {
    expect(c).toMatch(/débitos conciliados \(salidas del banco\)/); expect(c).toMatch(/créditos conciliados \(entradas al banco\)/); expect(c).toMatch(/Débito \(salida\)/); expect(c).toMatch(/Crédito \(entrada\)/);
  });
});
