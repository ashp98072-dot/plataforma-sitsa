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
