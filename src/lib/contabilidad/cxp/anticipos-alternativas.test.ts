import { describe, expect, it } from "vitest";
import { ALTERNATIVAS_ANTICIPO, asientosDeEscenario, conciliarEscenario, lineasDeAlternativa, requiereRolInexistente, type HechoEscenario } from "./anticipos-alternativas";

const E: HechoEscenario[] = [
  { tipo: "OBLIGACION", monto: "1000.00" }, { tipo: "ANTICIPO_REGISTRO", monto: "500.00" },
  { tipo: "ANTICIPO_APLICACION", monto: "300.00" }, { tipo: "ANTICIPO_DEVOLUCION", monto: "200.00" },
];
const con = (alt: Parameters<typeof conciliarEscenario>[0], h: HechoEscenario[]) => conciliarEscenario(alt, h);

describe("Alternativas de contabilización de anticipos (catálogo puro, SINTÉTICO)", () => {
  it("cada asiento de cada alternativa y operación está balanceado y es exactamente una pareja DEBE/HABER o vacío", () => {
    for (const alt of ALTERNATIVAS_ANTICIPO) for (const op of ["REGISTRO", "APLICACION", "DEVOLUCION"] as const) {
      const l = lineasDeAlternativa(alt, op);
      expect([0, 2]).toContain(l.length);
      if (l.length) expect(l.map(x => x.lado).sort()).toEqual(["DEBE", "HABER"]);
    }
    // el asiento de cada hecho de anticipo cuadra (la obligación se excluye: su contrapartida de gasto no interviene en la conciliación)
    for (const alt of ALTERNATIVAS_ANTICIPO) expect(asientosDeEscenario(alt, E.filter(h => h.tipo !== "OBLIGACION")).reduce((s, a) => s + a.debe - a.haber, BigInt(0)), alt).toBe(BigInt(0));
  });

  it("A0 (estado actual): NO concilia; la diferencia es exactamente el anticipo registrado sin asiento y se explica", () => {
    const c = con("A0_SIN_ASIENTO", E);
    expect(c).toMatchObject({ mayorProveedores: "1200.00", auxiliarFacturas: "700.00", auxiliarAnticipos: "0.00", auxiliarNeto: "700.00", diferencia: "500.00", concilia: false });
    expect(c.explicacion).toMatch(/500\.00.*sin asiento/);
  });

  it("A1 (contra Proveedores): concilia contra el auxiliar NETO en cada paso del escenario", () => {
    for (let n = 1; n <= E.length; n++) expect(con("A1_CONTRA_PROVEEDORES", E.slice(0, n)).concilia, `paso ${n}`).toBe(true);
    expect(con("A1_CONTRA_PROVEEDORES", E)).toMatchObject({ mayorProveedores: "700.00", auxiliarNeto: "700.00", diferencia: "0.00" });
  });

  it("A2 (activo separado): cada cuenta concilia con su auxiliar; Proveedores 700 y Anticipos 0", () => {
    for (let n = 1; n <= E.length; n++) expect(con("A2_ACTIVO_SEPARADO", E.slice(0, n)).concilia, `paso ${n}`).toBe(true);
    expect(con("A2_ACTIVO_SEPARADO", E)).toMatchObject({ mayorProveedores: "700.00", mayorAnticipos: "0.00", auxiliarFacturas: "700.00", auxiliarAnticipos: "0.00" });
  });

  it("reversiones: revertir devolución, aplicación o registro (en ese orden) mantiene la conciliación de A1 y A2 y restaura el auxiliar", () => {
    const pasos: HechoEscenario[][] = [
      E.map((h, i) => i === 3 ? { ...h, revertido: true } : h),
      E.map((h, i) => i >= 2 ? { ...h, revertido: true } : h),
      E.map((h, i) => i >= 1 ? { ...h, revertido: true } : h),
    ];
    for (const alt of ["A1_CONTRA_PROVEEDORES", "A2_ACTIVO_SEPARADO"] as const) for (const [i, h] of pasos.entries()) expect(con(alt, h).concilia, `${alt} reverso ${i + 1}`).toBe(true);
    expect(con("A1_CONTRA_PROVEEDORES", pasos[2])).toMatchObject({ mayorProveedores: "1000.00", auxiliarNeto: "1000.00" });
    // A0 sigue sin conciliar mientras el anticipo (registrado, no revertido) exista; al revertir TODO el anticipo vuelve a coincidir
    expect(con("A0_SIN_ASIENTO", pasos[0]).concilia).toBe(false);
    expect(con("A0_SIN_ASIENTO", pasos[2]).concilia).toBe(true);
  });

  it("importes en centavos exactos: sin errores de punto flotante y rechazo de importes mal formados", () => {
    const h: HechoEscenario[] = [{ tipo: "OBLIGACION", monto: "0.30" }, { tipo: "ANTICIPO_REGISTRO", monto: "0.10" }, { tipo: "ANTICIPO_DEVOLUCION", monto: "0.20" }];
    expect(con("A1_CONTRA_PROVEEDORES", [{ tipo: "OBLIGACION", monto: "0.30" }, { tipo: "ANTICIPO_REGISTRO", monto: "0.20" }, { tipo: "ANTICIPO_DEVOLUCION", monto: "0.10" }]).concilia).toBe(true);
    expect(() => con("A1_CONTRA_PROVEEDORES", [{ tipo: "OBLIGACION", monto: "10" }])).toThrow(/Importe inválido/);
    expect(() => con("A1_CONTRA_PROVEEDORES", [{ tipo: "OBLIGACION", monto: "-1.00" }])).toThrow(/Importe inválido/);
    expect(h).toHaveLength(3);
  });

  it("solo A2 exige un rol inexistente en el motor actual (no ejecutable sin ampliar su contrato)", () => {
    expect(ALTERNATIVAS_ANTICIPO.filter(requiereRolInexistente)).toEqual(["A2_ACTIVO_SEPARADO"]);
  });
});
