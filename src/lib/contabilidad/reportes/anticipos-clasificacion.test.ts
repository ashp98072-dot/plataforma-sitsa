import { describe, expect, it } from "vitest";
import { clasificarDevolucion as c } from "./anticipos-clientes";

const base = { estado: "LIQUIDADA", fecha: "2026-12-14", tieneEvento: true, asientoFecha: "2026-12-14", reversoFecha: null, desembolsoLiquidado: true, liquidacionFecha: "2026-12-16" };
describe("UAT-03: clasificación de devoluciones de anticipo al corte (evidencia persistida)", () => {
  it("sin corte: emitida y liquidada se descuenta una vez como LIQUIDADA", () => { expect(c(base)).toBe("LIQUIDADA"); });
  it("corte entre emisión y liquidación: EMITIDA; después de la liquidación: LIQUIDADA", () => { expect(c(base, "2026-12-15")).toBe("EMITIDA"); expect(c(base, "2026-12-16")).toBe("LIQUIDADA"); });
  it("corte anterior a la emisión: la devolución era solo una reserva (fecha anterior) o no existía", () => { expect(c({ ...base, fecha: "2026-12-10" }, "2026-12-12")).toBe("RESERVA"); expect(c(base, "2026-12-13")).toBe("SIN_EFECTO"); });
  it("reversión POSTERIOR al corte no altera el corte histórico; anterior o igual lo anula", () => {
    const r = { ...base, estado: "REVERTIDA", desembolsoLiquidado: false, reversoFecha: "2026-12-20" };
    expect(c(r, "2026-12-18")).toBe("EMITIDA"); expect(c(r, "2026-12-20")).toBe("SIN_EFECTO"); expect(c(r)).toBe("SIN_EFECTO");
  });
  it("reserva pendiente solo es RESERVA; cancelada sin evento no tiene efecto", () => { const r = { ...base, estado: "RESERVADA", tieneEvento: false, asientoFecha: null, desembolsoLiquidado: false, liquidacionFecha: null }; expect(c(r)).toBe("RESERVA"); expect(c({ ...r, estado: "CANCELADA" })).toBe("SIN_EFECTO"); });
  it("EMITIDA/LIQUIDADA sin asiento de emisión: SIN_EVIDENCIA (nunca se asume descontada)", () => { expect(c({ ...base, tieneEvento: false, asientoFecha: null })).toBe("SIN_EVIDENCIA"); expect(c({ ...base, estado: "EMITIDA", tieneEvento: false, asientoFecha: null, desembolsoLiquidado: false })).toBe("SIN_EVIDENCIA"); });
});
