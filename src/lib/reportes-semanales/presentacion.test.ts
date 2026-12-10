import { describe, expect, it } from "vitest";
import { estadoAcceso, etiquetaReporte, hoyGuatemala, rangoMostrado, resumenSeleccion, semanaDe, textoKm, tonoFacturacion } from "./presentacion";
import type { ViajeRepSem } from "./viajes-consulta";

describe("kilómetros: cero real ≠ no registrado", () => {
  it("0 km recorridos se muestra como «0 km»", () => {
    const k = textoKm({ estado: "REGISTRADO", salida: 500, llegada: 500, recorridos: 0 });
    expect(k.principal).toBe("0 km");
    expect(k.tono).toBe("ok");
  });
  it("sin registro NO se muestra como 0", () => {
    const k = textoKm({ estado: "SIN_REGISTRO", salida: null, llegada: null, recorridos: null });
    expect(k.principal).toBe("Sin registro");
    expect(k.principal).not.toMatch(/\b0\b/);
  });
  it("incompleto, inconsistente y no disponible se distinguen", () => {
    expect(textoKm({ estado: "INCOMPLETO", salida: 10, llegada: null, recorridos: null }).principal).toBe("Km incompletos");
    expect(textoKm({ estado: "INCONSISTENTE", salida: 10, llegada: 5, recorridos: null }).tono).toBe("aviso");
    expect(textoKm({ estado: "NO_DISPONIBLE", salida: null, llegada: null, recorridos: null }).principal).toBe("Km no disponibles");
  });
});

describe("etiquetas", () => {
  it("reporte: en reporte / sin reporte / no verificable", () => {
    expect(etiquetaReporte({ estado: "EN_REPORTE", reporteId: 4, estadoReporte: "BORRADOR", numero: null }).texto).toBe("En reporte #4 (borrador)");
    expect(etiquetaReporte({ estado: "SIN_REPORTE", reporteId: null, estadoReporte: null, numero: null }).texto).toBe("Sin reporte");
    expect(etiquetaReporte({ estado: "DESCONOCIDO", reporteId: null, estadoReporte: null, numero: null }).texto).toBe("No verificable");
  });
  it("tono de facturación", () => {
    expect(tonoFacturacion("Facturado")).toBe("aviso");
    expect(tonoFacturacion("Pendiente de facturación")).toBe("ok");
    expect(tonoFacturacion("No aplica")).toBe("neutro");
  });
  it("resumen de selección y rango mostrado", () => {
    const mk = (cerrado: boolean) => ({ cerrado }) as ViajeRepSem;
    expect(resumenSeleccion([mk(true), mk(false), mk(true)])).toEqual({ total: 3, cerrados: 2, noCerrados: 1 });
    expect(rangoMostrado(2, 25, 60)).toBe("26–50 de 60");
    expect(rangoMostrado(3, 25, 60)).toBe("51–60 de 60");
    expect(rangoMostrado(1, 25, 0)).toBe("0 de 0");
  });
});

describe("fechas", () => {
  it("semana lunes–domingo (2026-12-10 es jueves)", () => {
    expect(semanaDe("2026-12-10", 0)).toEqual({ desde: "2026-12-07", hasta: "2026-12-13" });
    expect(semanaDe("2026-12-10", -1)).toEqual({ desde: "2026-11-30", hasta: "2026-12-06" });
    expect(semanaDe("2026-12-13", 0).desde).toBe("2026-12-07"); // domingo
    expect(semanaDe("2026-12-07", 0).desde).toBe("2026-12-07"); // lunes
  });
  it("«hoy» en Guatemala (UTC−6)", () => {
    expect(hoyGuatemala(new Date("2026-12-10T03:00:00Z"))).toBe("2026-12-09");
    expect(hoyGuatemala(new Date("2026-12-10T08:00:00Z"))).toBe("2026-12-10");
  });
});

describe("estado de acceso de la pantalla", () => {
  it("depende de la lista de empresas autorizadas devuelta por el servidor", () => {
    expect(estadoAcceso(null, "a")).toBe("cargando");
    expect(estadoAcceso("error", "a")).toBe("error");
    expect(estadoAcceso([], "a")).toBe("bloqueado");
    expect(estadoAcceso([{ slug: "b" }], "a")).toBe("bloqueado");
    expect(estadoAcceso([{ slug: "a" }, { slug: "b" }], "a")).toBe("permitido");
  });
});
