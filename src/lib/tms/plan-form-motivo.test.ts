import { describe, expect, it } from "vitest";
import { auxiliaresParaResumenCierre, esAsignacionInicial, motivoCambioEfectivo, MOTIVO_ASIGNACION_INICIAL } from "./plan-form-cambios";

// API-16 H16: una asignación inicial NUNCA se registra como «Piloto indispuesto».
describe("H16 motivo del cambio de recursos", () => {
  it("un plan sin piloto, unidad, auxiliares ni piloto extra es asignación inicial", () => {
    expect(esAsignacionInicial({ piloto: "", placa: null, auxiliares: [], auxiliaresDetalle: [], pilotoExtraNombre: null })).toBe(true);
    expect(esAsignacionInicial({ piloto: "  ", placa: " ", auxiliares: ["  "] })).toBe(true);
  });
  it("con cualquier recurso ya asignado es un cambio real; un plan nuevo (sin plan) no cuenta como asignación inicial", () => {
    for (const p of [{ piloto: "Ana" }, { placa: "P-1" }, { auxiliares: ["Luis"] }, { auxiliaresDetalle: [{}] }, { pilotoExtraNombre: "Eva" }]) expect(esAsignacionInicial(p)).toBe(false);
    expect(esAsignacionInicial(null)).toBe(false);
  });
  it("en asignación inicial sin elección explícita el motivo es «Asignación inicial», nunca «Piloto indispuesto»", () => {
    const m = motivoCambioEfectivo("", "", true); expect(m).toBe(MOTIVO_ASIGNACION_INICIAL); expect(m).not.toMatch(/indispuesto/i);
    expect(motivoCambioEfectivo("", "primera carga del día", true)).toBe("Asignación inicial — primera carga del día");
  });
  it("en un cambio real sin elección el motivo queda VACÍO (el operador debe elegirlo; el servidor lo sigue exigiendo)", () => {
    expect(motivoCambioEfectivo("", "", false)).toBe(""); expect(motivoCambioEfectivo("", "texto suelto", false)).toBe("");
  });
  it("con elección explícita se respeta (Otro exige detalle)", () => {
    expect(motivoCambioEfectivo("Unidad con falla", "", false)).toBe("Unidad con falla");
    expect(motivoCambioEfectivo("Piloto indispuesto", "enfermo", false)).toBe("Piloto indispuesto — enfermo");
    expect(motivoCambioEfectivo("Otro", "", false)).toBe(""); expect(motivoCambioEfectivo("Otro", "x", true)).toBe("x");
  });
});

import { estadoTarifaCierre, mostrarAvisoEnRutaBloqueado } from "./plan-form-cambios";
describe("H21 aviso En ruta vs revisión de cierre", () => {
  it("el aviso de bloqueo solo aparece En ruta SIN llegada; con llegada (pendiente de cierre) no contradice la revisión", () => {
    expect(mostrarAvisoEnRutaBloqueado(true, false)).toBe(true);
    expect(mostrarAvisoEnRutaBloqueado(true, true)).toBe(false);
    expect(mostrarAvisoEnRutaBloqueado(false, false)).toBe(false);
  });
});
describe("H24/H25 tarifa en la confirmación de cierre", () => {
  it("sin tarifa guardada no se puede cerrar, aunque haya una escrita en pantalla (se avisa que está sin guardar)", () => {
    const e = estadoTarifaCierre(null, "1250"); expect(e).toMatchObject({ persistida: null, editadaSinGuardar: true, puedeCerrar: false }); expect(e.mensaje).toMatch(/SIN GUARDAR/);
    expect(estadoTarifaCierre(null, "")).toMatchObject({ puedeCerrar: false, editadaSinGuardar: false });
  });
  it("tarifa guardada igual a la de pantalla: se puede cerrar; Q0.00 guardada SÍ cuenta", () => {
    expect(estadoTarifaCierre(1250, "1250")).toMatchObject({ persistida: "Q1250", editadaSinGuardar: false, puedeCerrar: true, mensaje: null });
    expect(estadoTarifaCierre("1250.00", "1250")).toMatchObject({ puedeCerrar: true });
    expect(estadoTarifaCierre(0, "0")).toMatchObject({ persistida: "Q0", puedeCerrar: true });
  });
  it("valor editado distinto del guardado (o borrado en pantalla) bloquea el cierre y muestra AMBOS valores sin presentar el editado como vigente", () => {
    const e = estadoTarifaCierre(1250, "1500"); expect(e).toMatchObject({ persistida: "Q1250", editadaSinGuardar: true, puedeCerrar: false }); expect(e.mensaje).toMatch(/Q1500.*NO está guardada.*Q1250/);
    expect(estadoTarifaCierre(1250, "").mensaje).toMatch(/Borraste.*Q1250/);
  });
});

describe("H22 — auxiliares del resumen de cierre durante la carga del catálogo", () => {
  it("catálogo cargando y formulario vacío: muestra los auxiliares guardados del plan (no «—»)", () => {
    expect(auxiliaresParaResumenCierre([], ["Auxiliar Laboratorio 01"], true)).toEqual(["Auxiliar Laboratorio 01"]);
  });
  it("catálogo cargado: manda el formulario, aunque el plan tuviera auxiliares (el usuario pudo quitarlos)", () => {
    expect(auxiliaresParaResumenCierre([], ["Auxiliar Laboratorio 01"], false)).toEqual([]);
    expect(auxiliaresParaResumenCierre(["Otro"], ["Auxiliar Laboratorio 01"], false)).toEqual(["Otro"]);
  });
  it("con el formulario ya precargado no se mezclan fuentes; sin datos devuelve vacío", () => {
    expect(auxiliaresParaResumenCierre(["A"], ["B"], true)).toEqual(["A"]);
    expect(auxiliaresParaResumenCierre([], undefined, true)).toEqual([]);
  });
});
