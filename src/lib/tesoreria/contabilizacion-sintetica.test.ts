import { describe, expect, it } from "vitest";
import { REGLAS_SINTETICAS, armarPartida, type EventoTes } from "./contabilizacion-sintetica";

const ev = (extra: Partial<EventoTes> = {}): EventoTes => ({ tipo: "TES_DESEMBOLSO_EMITIDO", origen: { tabla: "tes_desembolsos", id: 7 }, empresaId: 1, entidadId: 10, fecha: "2026-12-10", moneda: "GTQ", monto: "1234.56", ...extra });
describe("contabilización sintética de Tesorería (pura)", () => {
  it("construye partidas balanceadas con roles ficticios y clave determinista", () => {
    const p = armarPartida(ev(), undefined, { laboratorio: true });
    expect(p.lineas).toEqual([{ rol: "SINT_PASIVO_PROVEEDOR", debe: "1234.56", haber: "0.00" }, { rol: "SINT_BANCO_TRANSITO", debe: "0.00", haber: "1234.56" }]);
    expect(p.clave).toBe("TES_DESEMBOLSO_EMITIDO:tes_desembolsos:7:v1");
    for (const t of Object.keys(REGLAS_SINTETICAS) as (keyof typeof REGLAS_SINTETICAS)[]) {
      const l = armarPartida(ev({ tipo: t, monto: "0.01" }), undefined, { laboratorio: true }).lineas;
      expect(l.reduce((s, x) => s + Number(x.debe), 0)).toBeCloseTo(l.reduce((s, x) => s + Number(x.haber), 0), 2);
    }
  });
  it("la regla sintética NO se acepta fuera de laboratorio; PROPUESTA tampoco; aprobada sí", () => {
    expect(() => armarPartida(ev())).toThrow(/solo se acepta en laboratorio/);
    expect(() => armarPartida(ev(), { ...REGLAS_SINTETICAS.TES_DESEMBOLSO_EMITIDO, estado: "PROPUESTA" }, { laboratorio: true })).toThrow(/PROPUESTA/);
    expect(armarPartida(ev(), { ...REGLAS_SINTETICAS.TES_DESEMBOLSO_EMITIDO, estado: "APROBADA" }).lineas).toHaveLength(2);
  });
  it("valida monto y coherencia tipo/regla", () => {
    for (const m of ["0", "0.00", "-1", "1.234", "abc"]) expect(() => armarPartida(ev({ monto: m }), undefined, { laboratorio: true })).toThrow();
    expect(() => armarPartida(ev({ tipo: "TES_DESEMBOLSO_LIQUIDADO" }), REGLAS_SINTETICAS.TES_DESEMBOLSO_EMITIDO, { laboratorio: true })).toThrow(/no corresponde/);
  });
});
