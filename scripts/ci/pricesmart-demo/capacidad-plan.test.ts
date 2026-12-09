import { describe, expect, it } from "vitest";
import { entornoDeTrabajo, expandirMatriz, validarPlan } from "./capacidad-plan.mjs";

const trabajo = (o: Record<string, unknown> = {}) => ({ id: "sost-1000", modo: "sostenido", escenarios: "1000", escalones: "20,50", segundos: 300, calentamiento: 300, enfriamiento: 120, ...o });
const plan = (o: Record<string, unknown> = {}) => ({ files: ["capacidad"], repeticionesIndependientes: 3, trabajos: [trabajo(), trabajo({ id: "raf-1000", modo: "rafagas", escalones: "1", segundos: 1, calentamiento: 1, enfriamiento: 30 })], ...o });

describe("plan de capacidad API-18D: jobs independientes y acotados", () => {
  it("acepta el formato anterior (un solo trabajo) y el nuevo", () => {
    expect(validarPlan({ files: ["capacidad"], escenarios: "100", escalones: "1,5", segundos: 20, calentamiento: 5, enfriamiento: 10, repeticiones: 1 })).toEqual([]);
    expect(validarPlan(plan())).toEqual([]);
  });
  it("cada repetición es un job independiente (id, trabajo, rep) y ninguno concentra a los demás", () => {
    const m = expandirMatriz(plan()); expect(m).toHaveLength(6); expect(new Set(m.map((x: { id: string }) => x.id)).size).toBe(6);
    expect(m.filter((x: { trabajo: string }) => x.trabajo === "sost-1000").map((x: { rep: number }) => x.rep)).toEqual([1, 2, 3]);
  });
  it("acota: ≤ 3 repeticiones, ≤ 24 jobs, ids únicos, modo y límites válidos", () => {
    expect(validarPlan(plan({ repeticionesIndependientes: 4 })).join()).toContain("1 a 3");
    expect(validarPlan(plan({ trabajos: Array.from({ length: 9 }, (_, i) => trabajo({ id: `t${i}` })) })).join()).toContain("máximo 24");
    expect(validarPlan(plan({ trabajos: [trabajo(), trabajo()] })).join()).toContain("repetido");
    expect(validarPlan(plan({ trabajos: [trabajo({ modo: "otro" })] })).join()).toContain("modo");
    expect(validarPlan(plan({ trabajos: [trabajo({ timeoutMin: 400 })] })).join()).toContain("timeoutMin");
  });
  it("exporta las variables del trabajo elegido (modo, ráfagas, asentar) con el tiempo máximo por debajo del límite del job", () => {
    const e = entornoDeTrabajo(plan({ trabajos: [trabajo({ id: "raf", modo: "rafagas", rafagas: "25,100", timeoutMin: 90 })] }), "raf");
    expect(e).toContain("PS_CAP_MODO=rafagas"); expect(e).toContain("PS_CAP_RAFAGAS=25,100"); expect(e).toContain("PS_CAP_ASENTAR=60,120,180"); expect(e).toContain("PS_E2E_TIMEOUT_MIN=65");
    expect(() => entornoDeTrabajo(plan(), "no-existe")).toThrow();
  });
});
