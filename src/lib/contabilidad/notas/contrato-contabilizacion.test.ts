import { describe, expect, it } from "vitest";
import { ALTERNATIVAS, POLITICA_SIN_APROBAR, proponerPartida, puedeContabilizar, type PoliticaNotas } from "./contrato-contabilizacion";

const completa = (o: Partial<PoliticaNotas["decisiones"]> = {}): PoliticaNotas => ({ version: "T", estado: "APROBADA", aprobacion: { documento: "ACTA-SINTETICA-1", aprobadoPor: "Contabilidad", fecha: "2026-12-20" },
  decisiones: { baseImponible: "MONTO_INCLUYE_IVA", cuentaIngresoNc: "VENTAS_DEL_ROL", saldoAFavor: "RECHAZAR", periodo: "FECHA_NOTA", periodoCerrado: "RECHAZAR", documentosHistoricos: "SOLO_CARTERA", reversion: "FECHA_REVERSION", ...o } });

describe("contrato de contabilización de notas (MIL-CONSOL-02 P4)", () => {
  it("por defecto la política está SIN_APROBAR y NO permite contabilizar (los efectos siguen solo en cartera)", () => {
    const r = puedeContabilizar(POLITICA_SIN_APROBAR);
    expect(r.permitido).toBe(false);
    if (!r.permitido) { expect(r.bloqueos.map(b => b.codigo)).toEqual(expect.arrayContaining(["POLITICA_NO_APROBADA", "DECISION_PENDIENTE"])); expect(r.bloqueos.find(b => b.codigo === "DECISION_PENDIENTE")?.dimensiones).toHaveLength(Object.keys(ALTERNATIVAS).length); }
  });
  it("una política completa pero SIN evidencia de aprobación, o con alternativas inexistentes, tampoco habilita", () => {
    expect(puedeContabilizar({ ...completa(), aprobacion: undefined })).toMatchObject({ permitido: false });
    expect(puedeContabilizar(completa({ periodo: "INVENTADA" }))).toMatchObject({ permitido: false });
    expect(puedeContabilizar({ ...completa(), estado: "SIN_APROBAR" })).toMatchObject({ permitido: false });
    expect(puedeContabilizar(completa())).toEqual({ permitido: true });
  });
  it("las respuestas preliminares no se interpretan como aprobación: sin documento firmado no hay habilitación", () => {
    expect(puedeContabilizar({ ...completa(), aprobacion: { documento: "", aprobadoPor: "Contabilidad", fecha: "2026-12-20" } })).toMatchObject({ permitido: false });
  });
  it("NC con monto que INCLUYE IVA: base e IVA exactos, partida balanceada, y la propuesta NO es registrable", () => {
    const p = proponerPartida(completa(), { tipo: "NC", monto: "200.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "12" });
    expect(p).toMatchObject({ base: "178.57", iva: "21.43", total: "200.00", balanceada: true, registrable: false });
    expect(p.lineas.map(l => l.rol)).toEqual(["VENTAS_SERVICIOS", "IVA_POR_PAGAR", "CLIENTES"]);
  });
  it("NC cuyo monto ES la base, con cuenta de devoluciones (alternativa) y ND inversa", () => {
    const nc = proponerPartida(completa({ baseImponible: "MONTO_ES_BASE", cuentaIngresoNc: "DEVOLUCIONES_VENTAS" }), { tipo: "NC", monto: "100.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "12" });
    expect(nc).toMatchObject({ base: "100.00", iva: "12.00", total: "112.00", balanceada: true }); expect(nc.lineas[0].rol).toBe("DEVOLUCIONES_VENTAS");
    const nd = proponerPartida(completa(), { tipo: "ND", monto: "150.00", clasificacion: "BIENES", tasaIvaPorcentaje: "12" });
    expect(nd.balanceada).toBe(true); expect(nd.lineas[0]).toMatchObject({ rol: "CLIENTES", debe: "150.00" }); expect(nd.lineas[1].rol).toBe("VENTAS_BIENES");
  });
  it("exceso sobre el saldo: se advierte (RECHAZAR) o se reconoce como saldo a favor SOLO si Contabilidad lo decide", () => {
    const a = proponerPartida(completa(), { tipo: "NC", monto: "300.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "12", saldoFactura: "200.00" });
    expect(a.advertencias.join(" ")).toMatch(/supera el saldo/);
    const b = proponerPartida(completa({ saldoAFavor: "SALDO_A_FAVOR_ANTICIPOS" }), { tipo: "NC", monto: "300.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "12", saldoFactura: "200.00" });
    expect(b.balanceada).toBe(true); expect(b.lineas.find(l => l.rol === "ANTICIPOS")?.haber).toBe("100.00"); expect(b.lineas.find(l => l.rol === "CLIENTES")?.haber).toBe("200.00");
  });
  it("sin decisiones de base o de cuenta de ingreso NO propone nada; la tasa de IVA nunca se asume", () => {
    expect(() => proponerPartida(POLITICA_SIN_APROBAR, { tipo: "NC", monto: "10.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "12" })).toThrow(/DECISION_PENDIENTE/);
    expect(() => proponerPartida(completa(), { tipo: "NC", monto: "10.00", clasificacion: "SERVICIO", tasaIvaPorcentaje: "-1" })).toThrow();
  });
  it("redondeo: el IVA se obtiene por diferencia, de modo que base + IVA = total exacto", () => {
    for (const m of ["0.01", "33.33", "999.99", "1234567.89"]) { const p = proponerPartida(completa(), { tipo: "NC", monto: m, clasificacion: "SERVICIO", tasaIvaPorcentaje: "12" }); expect(Number(p.base) + Number(p.iva)).toBeCloseTo(Number(m), 2); expect(p.balanceada).toBe(true); }
  });
});
