/** MIL-ACEL-UAT-01 P0-1 — aritmética y CSV de Proveedores vs Mayor: todos los componentes visibles, nada se oculta ni se ajusta. */
import { describe, expect, it } from "vitest";
import { conciliarProveedoresMayor, csvProveedoresMayor, FORMULA_PROVEEDORES_MAYOR, type ReporteProveedoresMayor } from "./auxiliares-mayor";

const base = { auxiliar: "1000.00", mayor: "700.00", facturasSinObligacion: "0", desembolsosSinPagoEfecto: "0", pagosAdministrativos: "0", devolucionesAnticipo: "0" };

describe("conciliarProveedoresMayor", () => {
  it("sin componentes, toda la diferencia es residuo", () => {
    const r = conciliarProveedoresMayor(base);
    expect(r.diferencia.toFixed(2)).toBe("300.00"); expect(r.residuo.toFixed(2)).toBe("300.00");
  });
  it("facturas sin obligación suben el auxiliar sobre el Mayor: restan del residuo", () => {
    expect(conciliarProveedoresMayor({ ...base, facturasSinObligacion: "300" }).residuo.isZero()).toBe(true);
  });
  it("un pago administrativo baja solo el auxiliar (Mayor mayor): suma al residuo", () => {
    // auxiliar 900 (pagó 100 sin asiento), mayor 1000 → dif −100; admin 100 explica
    const r = conciliarProveedoresMayor({ ...base, auxiliar: "900", mayor: "1000", pagosAdministrativos: "100" });
    expect(r.diferencia.toFixed(2)).toBe("-100.00"); expect(r.residuo.isZero()).toBe(true);
  });
  it("desembolso sin pago con asiento baja el Mayor: explica con su efecto real", () => {
    expect(conciliarProveedoresMayor({ ...base, auxiliar: "1000", mayor: "900", desembolsosSinPagoEfecto: "100" }).residuo.isZero()).toBe(true);
  });
  it("desembolso sin asiento tiene efecto 0: NO explica y la diferencia queda como residuo", () => {
    const r = conciliarProveedoresMayor({ ...base, auxiliar: "1000", mayor: "1000", desembolsosSinPagoEfecto: "0" });
    expect(r.residuo.isZero()).toBe(true); // no hay diferencia que ocultar
    const r2 = conciliarProveedoresMayor({ ...base, auxiliar: "1000", mayor: "900", desembolsosSinPagoEfecto: "0" });
    expect(r2.residuo.toFixed(2)).toBe("100.00");
  });
  it("devoluciones de anticipo acreditan el Mayor: suman a la explicación", () => {
    const r = conciliarProveedoresMayor({ ...base, auxiliar: "1000", mayor: "1050", devolucionesAnticipo: "50" });
    expect(r.diferencia.toFixed(2)).toBe("-50.00"); expect(r.residuo.isZero()).toBe(true);
  });
  it("identidad: diferencia = facturas + desembolsos − admin − devoluciones + residuo", () => {
    const i = { auxiliar: "1234.56", mayor: "987.65", facturasSinObligacion: "111.11", desembolsosSinPagoEfecto: "22.22", pagosAdministrativos: "33.33", devolucionesAnticipo: "4.44" };
    const r = conciliarProveedoresMayor(i);
    expect(r.diferencia.toFixed(2)).toBe(r.residuo.plus("111.11").plus("22.22").minus("33.33").minus("4.44").toFixed(2));
  });
});

describe("csvProveedoresMayor", () => {
  const rep = { auxiliarCxp: "900.00", mayorProveedores: "1000.00", diferencia: "-100.00", explicacion: { facturasSinObligacion: "0.00", desembolsosSinPagoCxp: "0.00", pagosAdministrativosSinAsiento: "100.00", devolucionesAnticipoSinAsientoOriginal: "5.00", desembolsosSinPagoSinAsiento: "20.00", pagosVinculadosInconsistentes: "0.00" },
    formula: FORMULA_PROVEEDORES_MAYOR, alertaIntegridad: true, alertas: ["Pago CxP 1 (Q100.00) registrado SIN desembolso, \"administrativo\""], residuoNoExplicado: "5.00", estado: "RESIDUO_NO_EXPLICADO", porProveedor: [], facturas: [],
    desembolsosSinPago: [{ desembolsoId: 9, voucher: "V-9", proveedor: "Prov", monto: "20.00", asientoId: null, efectoMayor: "0.00", clase: "SIN_ASIENTO" }], aviso: "", pagos: {}, empresaId: 1, entidadId: 1, moneda: "GTQ" } as unknown as ReporteProveedoresMayor;
  const csv = csvProveedoresMayor(rep);
  it("incluye TODOS los componentes y la alerta de integridad", () => {
    for (const k of ["pagos_administrativos_sin_asiento,100.00", "devoluciones_anticipo_sin_asiento_original,5.00", "desembolsos_sin_pago_y_sin_asiento_no_explican,20.00", "pagos_vinculados_inconsistentes_no_explican,0.00", "alerta_integridad,SI", "residuo_no_explicado,5.00"]) expect(csv).toContain(k);
  });
  it("incluye fórmula, alertas escapadas y desembolsos con SIN_ASIENTO", () => {
    expect(csv).toContain("formula,diferencia = auxiliar CxP");
    expect(csv).toContain('"Pago CxP 1 (Q100.00) registrado SIN desembolso, ""administrativo"""');
    expect(csv).toContain("9,V-9,Prov,20.00,SIN_ASIENTO,0.00,SIN_ASIENTO");
  });
});
