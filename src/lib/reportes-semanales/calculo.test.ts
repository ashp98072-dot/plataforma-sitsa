import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { calcularLinea, calcularLineaAuto, clasificarDiferencia, fechaIsoValida, tarifasAplicables, totalesReporte, type EntradaCalculo, type TarifaCandidata } from "./calculo";

const ABIERTO = "9999-12-31";
let seq = 0;
const tar = (o: Partial<TarifaCandidata> = {}): TarifaCandidata => ({ id: ++seq, empresaId: 1, clienteId: 10, rutaId: 0, tamano: "", modo: "FIJA", monto: "1425.00", moneda: "GTQ", vigenteDesde: "2026-01-01", vigenteHastaExcl: ABIERTO, ...o });
const ent = (o: Partial<EntradaCalculo> = {}): EntradaCalculo => ({ empresaId: 1, clienteId: 10, rutaId: 7, tamano: null, fechaServicio: "2026-12-08", monedaViaje: "GTQ", km: null, modo: "FIJA", ...o });
const ok = (r: ReturnType<typeof calcularLinea>) => { if (r.estado !== "TARIFADA") throw new Error(`esperaba TARIFADA, fue ${r.estado}: ${r.mensaje}`); return r; };

describe("F4a calcularLinea — casos de oro (Excel Quedely/Ultrus)", () => {
  it("por km: 335×9.37=3138.95, 345×9.37=3232.65 y el 8.37 mal digitado se calcula con SU tarifa", () => {
    const t = [tar({ modo: "POR_KM", monto: "9.37" })];
    expect(ok(calcularLinea(ent({ modo: "POR_KM", km: "335" }), t)).montoCalculado).toBe("3138.95");
    expect(ok(calcularLinea(ent({ modo: "POR_KM", km: "345" }), t)).montoCalculado).toBe("3232.65");
    expect(ok(calcularLinea(ent({ modo: "POR_KM", km: "480" }), [tar({ modo: "POR_KM", monto: "8.37" })])).montoCalculado).toBe("4017.60");
  });
  it("tarifa fija con cambio de vigencia: 1 320 → 1 425 en la fecha exacta", () => {
    const t = [tar({ monto: "1320", vigenteDesde: "2026-08-01", vigenteHastaExcl: "2026-09-28" }), tar({ monto: "1425", vigenteDesde: "2026-09-28" })];
    expect(ok(calcularLinea(ent({ fechaServicio: "2026-09-27" }), t)).montoCalculado).toBe("1320.00");
    expect(ok(calcularLinea(ent({ fechaServicio: "2026-09-28" }), t)).montoCalculado).toBe("1425.00");   // hasta_excl excluido, desde incluido
    expect(calcularLinea(ent({ fechaServicio: "2026-07-31" }), t).estado).toBe("SIN_TARIFA");
  });
  it("mismo servicio por tamaño: Ultrus 5T 2850.45 vs 10T 3217.93", () => {
    const t = [tar({ rutaId: 7, tamano: "5T", monto: "2850.45" }), tar({ rutaId: 7, tamano: "10T", monto: "3217.93" })];
    expect(ok(calcularLinea(ent({ tamano: "5T" }), t)).montoCalculado).toBe("2850.45");
    expect(ok(calcularLinea(ent({ tamano: "10T" }), t)).montoCalculado).toBe("3217.93");
    const sin = calcularLinea(ent({ tamano: null }), t);
    expect(sin.estado).toBe("SIN_TARIFA");
    expect(sin.estado === "SIN_TARIFA" && sin.pista).toBe("TAMANO_NO_DEFINIDO");
    const otro = calcularLinea(ent({ tamano: "15T" }), t);
    expect(otro.estado === "SIN_TARIFA" && otro.pista).toBe("OTRO_TAMANO");
  });
});

describe("F4a — precedencia determinista y ambigüedad", () => {
  const a = tar({ rutaId: 7, tamano: "5T", monto: "4" });
  const b = tar({ rutaId: 7, monto: "3" });
  const c = tar({ tamano: "5T", monto: "2" });
  const d = tar({ monto: "1" });
  const permutaciones = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutaciones([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  it("ruta+tamaño > ruta > tamaño > general, sin importar el orden de entrada", () => {
    for (const p of permutaciones([a, b, c, d])) expect(ok(calcularLinea(ent({ tamano: "5T" }), p))).toMatchObject({ montoCalculado: "4.00", nivel: "RUTA_Y_TAMANO" });
    for (const p of permutaciones([b, c, d])) expect(ok(calcularLinea(ent({ tamano: "5T" }), p))).toMatchObject({ montoCalculado: "3.00", nivel: "RUTA" });
    for (const p of permutaciones([c, d])) expect(ok(calcularLinea(ent({ tamano: "5T" }), p))).toMatchObject({ montoCalculado: "2.00", nivel: "TAMANO" });
    expect(ok(calcularLinea(ent({ tamano: "5T" }), [d]))).toMatchObject({ montoCalculado: "1.00", nivel: "GENERAL" });
  });
  it("sin ruta en el viaje solo aplican tarifas sin ruta; sin tamaño, solo las sin tamaño", () => {
    expect(ok(calcularLinea(ent({ rutaId: null, tamano: "5T" }), [a, b, c, d])).montoCalculado).toBe("2.00");
    expect(ok(calcularLinea(ent({ rutaId: null, tamano: null }), [a, b, c, d])).montoCalculado).toBe("1.00");
  });
  it("dos tarifas aplicables del mismo nivel ⇒ AMBIGUA (con sus ids), en cualquier orden; jamás se elige una", () => {
    const x = tar({ monto: "10" }); const y = tar({ monto: "11", vigenteDesde: "2026-12-01" });
    for (const p of permutaciones([x, y])) {
      const r = calcularLinea(ent(), p);
      expect(r).toMatchObject({ estado: "AMBIGUA", tarifaIds: [x.id, y.id].sort((m, n) => m - n) });
    }
    // el nivel más específico desambigua aunque el general esté duplicado
    expect(ok(calcularLinea(ent(), [x, y, b])).montoCalculado).toBe("3.00");
  });
  it("solo cuenta lo vigente: la tarifa vencida o futura no genera ambigüedad", () => {
    const vieja = tar({ monto: "9", vigenteDesde: "2026-01-01", vigenteHastaExcl: "2026-12-08" });
    const nueva = tar({ monto: "8", vigenteDesde: "2026-12-08" });
    expect(ok(calcularLinea(ent({ fechaServicio: "2026-12-08" }), [vieja, nueva])).montoCalculado).toBe("8.00");
  });
});

describe("F4a — aislamiento, modo y moneda", () => {
  it("tarifas de otra empresa o de otro cliente nunca aplican (aunque sean las únicas)", () => {
    expect(calcularLinea(ent(), [tar({ empresaId: 2 })]).estado).toBe("SIN_TARIFA");
    expect(calcularLinea(ent(), [tar({ clienteId: 11 })]).estado).toBe("SIN_TARIFA");
    expect(tarifasAplicables(ent(), [tar({ empresaId: 2 }), tar({ clienteId: 11 }), tar()])).toHaveLength(1);
  });
  it("el modo pedido filtra: una tarifa por km no sirve para fija y viceversa", () => {
    expect(calcularLinea(ent({ modo: "FIJA" }), [tar({ modo: "POR_KM", monto: "9.37" })]).estado).toBe("SIN_TARIFA");
    expect(calcularLinea(ent({ modo: "POR_KM", km: "10" }), [tar({ modo: "FIJA" })]).estado).toBe("SIN_TARIFA");
  });
  it("moneda: USD ⇒ NO_SOPORTADA; null, vacía o en blanco ⇒ NO_DETERMINADA (nunca GTQ); «Q», «qtz», « gtq » registradas ⇒ GTQ; una tarifa sin moneda o en USD se ignora", () => {
    expect(calcularLinea(ent({ monedaViaje: "USD" }), [tar()]).estado).toBe("MONEDA_NO_SOPORTADA");
    for (const m of ["", " ", "\t", null, undefined as never]) expect(calcularLinea(ent({ monedaViaje: m }), [tar()]).estado, String(m)).toBe("MONEDA_NO_DETERMINADA");
    for (const m of ["Q", "qtz", " gtq ", "GTQ"]) expect(calcularLinea(ent({ monedaViaje: m }), [tar()]).estado, m).toBe("TARIFADA");
    expect(calcularLinea(ent(), [tar({ moneda: "USD" })]).estado).toBe("SIN_TARIFA");
    expect(calcularLinea(ent(), [tar({ moneda: "" })]).estado).toBe("SIN_TARIFA");
    expect(calcularLinea(ent(), [tar({ moneda: null as never })]).estado).toBe("SIN_TARIFA");
  });
});

describe("F4a — km, ceros y entradas inválidas", () => {
  const km = (v: string | null) => calcularLinea(ent({ modo: "POR_KM", km: v }), [tar({ modo: "POR_KM", monto: "9.37" })]);
  it("km ausente ⇒ SIN_KM (nunca 0); en tarifa fija los km no se necesitan", () => {
    expect(km(null).estado).toBe("SIN_KM");
    expect(ok(calcularLinea(ent({ km: null }), [tar()])).km).toBeNull();
  });
  it("km 0 ⇒ MONTO_CERO (no se genera un importe 0)", () => {
    expect(km("0")).toMatchObject({ estado: "MONTO_CERO" });
  });
  it("un importe que redondea a 0.00 también es MONTO_CERO", () => {
    expect(calcularLinea(ent({ modo: "POR_KM", km: "1" }), [tar({ modo: "POR_KM", monto: "0.0049" })]).estado).toBe("MONTO_CERO");
  });
  it("km no enteros, negativos o con formato raro se rechazan sin truncar", () => {
    for (const v of ["12.5", "-1", "1e3", " 5", "5 ", "", "0x10", "+5", "１２", "9999999999"]) expect(km(v).estado).toBe("ENTRADA_INVALIDA");
  });
  it("entradas inválidas: fecha inexistente, empresa/cliente/ruta no positivos, modo desconocido", () => {
    for (const e of [ent({ fechaServicio: "2026-02-30" }), ent({ fechaServicio: "26-12-08" }), ent({ empresaId: 0 }), ent({ clienteId: -1 }), ent({ rutaId: 0 }), ent({ rutaId: 1.5 }), ent({ modo: "MANUAL" as never })]) {
      expect(calcularLinea(e, [tar()]).estado).toBe("ENTRADA_INVALIDA");
    }
    expect(fechaIsoValida("2028-02-29")).toBe(true);
    expect(fechaIsoValida("2026-02-29")).toBe(false);
  });
  it("tarifa con monto no positivo o malformado en la base ⇒ ENTRADA_INVALIDA, no un cálculo", () => {
    for (const m of ["0", "0.0000", "-5", "abc", "1e2"]) expect(calcularLinea(ent(), [tar({ monto: m })]).estado).toBe("ENTRADA_INVALIDA");
  });
});

describe("F4a — redondeo half-up exacto (sin punto flotante)", () => {
  it("casos que el punto flotante resuelve mal", () => {
    const r = (m: string, km = "1") => ok(calcularLinea(ent({ modo: "POR_KM", km }), [tar({ modo: "POR_KM", monto: m })])).montoCalculado;
    expect(r("9.375")).toBe("9.38");
    expect(r("2.675")).toBe("2.68");        // 2.675 en float es 2.67499999…
    expect(r("1.005")).toBe("1.01");        // idem
    expect(r("0.005")).toBe("0.01");
    expect(r("0.0049", "3")).toBe("0.01");  // 0.0147 → 0.01
    expect(r("0.1", "3")).toBe("0.30");     // 0.1×3 ≠ 0.30000000000000004
  });
  it("tarifa fija con más de 2 decimales se redondea half-up y lo advierte", () => {
    expect(ok(calcularLinea(ent(), [tar({ monto: "1425.005" })]))).toMatchObject({ montoCalculado: "1425.01", advertencias: ["TARIFA_FIJA_REDONDEADA"] });
    expect(ok(calcularLinea(ent(), [tar({ monto: "1425" })])).advertencias).toEqual([]);
  });
  it("oráculo independiente con BigInt: 3 000 casos pseudoaleatorios coinciden exactamente", () => {
    let s = 123456789;
    const rnd = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s % n; };
    for (let i = 0; i < 3000; i++) {
      const enteros = rnd(10000), dec4 = rnd(10000), km = rnd(5000) + 1;
      const monto = `${enteros}.${String(dec4).padStart(4, "0")}`;
      const escala = BigInt(enteros) * BigInt(10000) + BigInt(dec4);       // tarifa × 10^4
      const prod = escala * BigInt(km);                                     // × 10^4
      const centavos = (prod + BigInt(50)) / BigInt(100);                   // half-up a 2 decimales (positivos)
      const esperado = `${centavos / BigInt(100)}.${String(centavos % BigInt(100)).padStart(2, "0")}`;
      const r = calcularLinea(ent({ modo: "POR_KM", km: String(km) }), [tar({ modo: "POR_KM", monto })]);
      if (centavos === BigInt(0)) expect(r.estado).toBe("MONTO_CERO"); else expect(ok(r).montoCalculado).toBe(esperado);
    }
  });
  it("magnitudes grandes no pierden precisión", () => {
    expect(ok(calcularLinea(ent({ modo: "POR_KM", km: "999999999" }), [tar({ modo: "POR_KM", monto: "999999999999.999999" })])).montoCalculado).toBe("999999998999999999000.00");   // calculado aparte con Python decimal
  });
});

describe("F4a — pureza", () => {
  it("no muta la entrada, es repetible y no altera la configuración global de decimal.js", () => {
    const before = { precision: Decimal.precision, rounding: Decimal.rounding };
    const e = Object.freeze(ent({ modo: "POR_KM", km: "10" }));
    const t = Object.freeze([Object.freeze(tar({ modo: "POR_KM", monto: "9.37" }))]);
    const r1 = calcularLinea(e, t); const r2 = calcularLinea(e, t);
    expect(r1).toEqual(r2);
    expect({ precision: Decimal.precision, rounding: Decimal.rounding }).toEqual(before);
  });
});

describe("F4a — totales y diferencias", () => {
  it("el total suma importes ya redondeados, sin flotantes; las líneas sin monto no valen 0", () => {
    expect(totalesReporte([{ montoFinal: "0.10" }, { montoFinal: "0.20" }])).toEqual({ total: "0.30", conMonto: 2, sinMonto: 0 });
    expect(totalesReporte([{ montoFinal: "1320.00" }, { montoFinal: null }, { montoFinal: "1425.00" }, { montoFinal: null }])).toEqual({ total: "2745.00", conMonto: 2, sinMonto: 2 });
    expect(totalesReporte([])).toEqual({ total: "0.00", conMonto: 0, sinMonto: 0 });
    const muchas = Array.from({ length: 1000 }, () => ({ montoFinal: "29440.10" }));
    expect(totalesReporte(muchas).total).toBe("29440100.00");
    expect(() => totalesReporte([{ montoFinal: "1e3" }])).toThrow(RangeError);
  });
  it("D5: la diferencia entre calculado y final queda identificada", () => {
    expect(clasificarDiferencia("3138.95", "3138.95")).toEqual({ hayDiferencia: false, delta: "0.00" });
    expect(clasificarDiferencia("3138.95", "890.15")).toEqual({ hayDiferencia: true, delta: "-2248.80" });
    expect(clasificarDiferencia(null, "10.00")).toEqual({ hayDiferencia: true, delta: null });
    expect(clasificarDiferencia(null, null)).toEqual({ hayDiferencia: false, delta: null });
  });
});

describe("F4c — modo automático (FIJA o POR_KM según el catálogo)", () => {
  const e = (o: Partial<EntradaCalculo> = {}) => { const { modo: _m, ...r } = ent(o); void _m; return r; };
  it("solo FIJA aplicable ⇒ FIJA; solo POR_KM aplicable ⇒ POR_KM con km", () => {
    expect(calcularLineaAuto(e(), [tar({ modo: "FIJA", monto: "1425.00" })])).toMatchObject({ estado: "TARIFADA", modo: "FIJA", montoCalculado: "1425.00" });
    expect(calcularLineaAuto(e({ km: "335" }), [tar({ modo: "POR_KM", monto: "9.37" })])).toMatchObject({ estado: "TARIFADA", modo: "POR_KM", montoCalculado: "3138.95" });
  });
  it("ambas modalidades aplicables (incluso si la POR_KM no tiene km) ⇒ AMBIGUA con los ids; nunca se elige", () => {
    const a = tar({ modo: "FIJA", monto: "100" }), b = tar({ modo: "POR_KM", monto: "9.37" });
    expect(calcularLineaAuto(e({ km: "10" }), [a, b])).toMatchObject({ estado: "AMBIGUA", tarifaIds: [a.id, b.id].sort((x, y) => x - y) });
    expect(calcularLineaAuto(e({ km: null }), [a, b]).estado).toBe("AMBIGUA");
  });
  it("sin tarifa ⇒ SIN_TARIFA; POR_KM sin km ⇒ SIN_KM; moneda no determinada gana sobre lo demás; orden de entrada irrelevante", () => {
    expect(calcularLineaAuto(e(), []).estado).toBe("SIN_TARIFA");
    expect(calcularLineaAuto(e({ km: null }), [tar({ modo: "POR_KM" })]).estado).toBe("SIN_KM");
    expect(calcularLineaAuto(e({ monedaViaje: null }), [tar()]).estado).toBe("MONEDA_NO_DETERMINADA");
    const a = tar({ modo: "FIJA" }), b = tar({ modo: "POR_KM" });
    expect(calcularLineaAuto(e({ km: "1" }), [b, a])).toEqual(calcularLineaAuto(e({ km: "1" }), [a, b]));
  });
});
