import { describe, expect, it } from "vitest";
import { aEscalado, convertirMonto, deEscalado, diferenciaCambio, dividirRedondeando, equivalenteCoincide } from "./aritmetica";

describe("aritmética decimal multimoneda", () => {
  it("convierte con una sola operación de redondeo y respeta los decimales de cada moneda", () => {
    expect(convertirMonto("1000.33", 2, "7.80", 2, "HALF_UP")).toBe("7802.57");
    expect(convertirMonto("1.005", 3, "1", 2, "HALF_UP")).toBe("1.01");
    expect(convertirMonto("1.005", 3, "1", 2, "HALF_EVEN")).toBe("1.00");
    expect(convertirMonto("1.015", 3, "1", 2, "HALF_EVEN")).toBe("1.02");
    expect(convertirMonto("1.019", 3, "1", 2, "DOWN")).toBe("1.01");
    expect(convertirMonto("100", 0, "0.0517241379", 2, "HALF_UP")).toBe("5.17");
    expect(convertirMonto("-10.00", 2, "7.755", 2, "HALF_UP")).toBe("-77.55");
    expect(convertirMonto("0.01", 2, "0.4", 0, "HALF_UP")).toBe("0");
  });
  it("rechaza entradas no decimales, tasas no positivas y exceso de decimales (nunca redondea en silencio la entrada)", () => {
    for (const x of ["", "abc", "1e3", "1,5", "--1"]) expect(() => aEscalado(x, 2)).toThrow();
    expect(() => aEscalado("1.234", 2)).toThrow(/decimales/);
    expect(() => convertirMonto("1", 2, "0", 2, "HALF_UP")).toThrow();
    expect(() => dividirRedondeando(BigInt(1), BigInt(0), "DOWN")).toThrow();
    expect(deEscalado(BigInt(-5), 2)).toBe("-0.05"); expect(deEscalado(BigInt(0), 2)).toBe("0.00"); expect(deEscalado(BigInt(7), 0)).toBe("7");
  });
  it("valida el equivalente declarado y es exacto en grandes magnitudes (sin flotantes)", () => {
    expect(equivalenteCoincide("1000.33", 2, "7.80", 2, "HALF_UP", "7802.57")).toBe(true);
    expect(equivalenteCoincide("1000.33", 2, "7.80", 2, "HALF_UP", "7802.58")).toBe(false);
    expect(convertirMonto("999999999999.99", 2, "7.7777777777", 2, "HALF_UP")).toBe("7777777777699.92");
    let semilla = 7; const al = (n: number) => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla % n; };
    for (let i = 0; i < 300; i++) { const m = `${al(1_000_000)}.${String(al(100)).padStart(2, "0")}`, t = `${1 + al(20)}.${String(al(10_000_000)).padStart(7, "0")}`; const dn = convertirMonto(m, 2, t, 2, "DOWN"), up = convertirMonto(m, 2, t, 2, "HALF_UP"); expect(aEscalado(up, 2) - aEscalado(dn, 2)).toBeLessThanOrEqual(BigInt(1)); expect(aEscalado(up, 2) >= aEscalado(dn, 2)).toBe(true); }
  });
  it("diferencia cambiaria: signo según naturaleza y cero si la tasa no cambia", () => {
    expect(diferenciaCambio("100", 2, "7.76", "7.80", 2, "ACTIVO", "HALF_UP")).toBe("4.00");
    expect(diferenciaCambio("100", 2, "7.76", "7.80", 2, "PASIVO", "HALF_UP")).toBe("-4.00");
    expect(diferenciaCambio("100", 2, "7.80", "7.80", 2, "PASIVO", "HALF_UP")).toBe("0.00");
  });
});
