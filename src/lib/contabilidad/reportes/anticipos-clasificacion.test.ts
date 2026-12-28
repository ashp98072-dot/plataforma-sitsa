import { describe, expect, it } from "vitest";
import { clasificarDevolucion as c, clasificarDevolucionDetalle as cd } from "./anticipos-clientes";

const base = { estado: "LIQUIDADA", fecha: "2026-12-14", tieneEvento: true, asientoFecha: "2026-12-14", reversoFecha: null, conciliaciones: [{ desde: "2026-12-16", hasta: null }], historial: null };
describe("UAT-03: clasificación de devoluciones de anticipo al corte (evidencia persistida)", () => {
  it("sin corte: emitida y liquidada se descuenta una vez como LIQUIDADA", () => { expect(c(base)).toBe("LIQUIDADA"); });
  it("corte entre emisión y liquidación: EMITIDA; después de la liquidación: LIQUIDADA", () => { expect(c(base, "2026-12-15")).toBe("EMITIDA"); expect(c(base, "2026-12-16")).toBe("LIQUIDADA"); });
  it("conciliación deshecha DESPUÉS del corte: al corte seguía liquidada; deshecha antes: EMITIDA", () => {
    const k = { ...base, estado: "EMITIDA", conciliaciones: [{ desde: "2026-12-16", hasta: "2026-12-20" }] };
    expect(c(k, "2026-12-18")).toBe("LIQUIDADA"); expect(c(k, "2026-12-20")).toBe("EMITIDA"); expect(c(k)).toBe("EMITIDA");
  });
  it("corte anterior a la emisión sin historial: reserva solo si hay evidencia; se declara no reconstruible", () => {
    expect(c(base, "2026-12-13")).toBe("SIN_EFECTO");
    expect(cd({ ...base, fecha: "2026-12-10" }, "2026-12-12")).toEqual({ tratamiento: "RESERVA", reconstruible: false });
  });
  it("con historial: reserva cancelada DESPUÉS del corte era reserva al corte; cancelada antes no cuenta", () => {
    const r = { estado: "CANCELADA", fecha: "2026-12-10", tieneEvento: false, asientoFecha: null, reversoFecha: null, conciliaciones: [], historial: [{ estado: "RESERVADA", fecha: "2026-12-10" }, { estado: "CANCELADA", fecha: "2026-12-15" }] };
    expect(cd(r, "2026-12-12")).toEqual({ tratamiento: "RESERVA", reconstruible: true }); expect(c(r, "2026-12-15")).toBe("SIN_EFECTO"); expect(c(r, "2026-12-09")).toBe("SIN_EFECTO"); expect(c(r)).toBe("SIN_EFECTO");
  });
  it("sin historial, una reserva cancelada con corte histórico se declara NO reconstruible", () => {
    expect(cd({ estado: "CANCELADA", fecha: "2026-12-10", tieneEvento: false, asientoFecha: null, reversoFecha: null, conciliaciones: [], historial: null }, "2026-12-12")).toEqual({ tratamiento: "SIN_EFECTO", reconstruible: false });
  });
  it("reversión POSTERIOR al corte no altera el corte histórico; anterior o igual lo anula", () => {
    const r = { ...base, estado: "REVERTIDA", conciliaciones: [], reversoFecha: "2026-12-20" };
    expect(c(r, "2026-12-18")).toBe("EMITIDA"); expect(c(r, "2026-12-20")).toBe("SIN_EFECTO"); expect(c(r)).toBe("SIN_EFECTO");
  });
  it("reserva pendiente solo es RESERVA", () => { const r = { ...base, estado: "RESERVADA", tieneEvento: false, asientoFecha: null, conciliaciones: [] }; expect(c(r)).toBe("RESERVA"); });
  it("EMITIDA/LIQUIDADA sin asiento de emisión: SIN_EVIDENCIA (nunca se asume descontada)", () => { expect(c({ ...base, tieneEvento: false, asientoFecha: null })).toBe("SIN_EVIDENCIA"); });
});
