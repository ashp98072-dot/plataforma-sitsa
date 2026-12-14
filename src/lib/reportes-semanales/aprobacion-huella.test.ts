import { describe, expect, it } from "vitest";
import {
  ajustesSinAutorizar, canonico, evaluarImpedimentos, evaluarSegregacion, huellaContenido, huellaSolicitud, POLITICA_PROPUESTA,
  type ContenidoCongelado, type LineaEvaluable, type PoliticaAprobacion, type RolPreparacion,
} from "./aprobacion-huella";

const linea = (o: Partial<ContenidoCongelado["lineas"][number]> = {}) => ({
  lineaId: 1, planId: 10, planCodigo: "V10", fecha: "2026-12-07", km: 335, tamano: "L", modo: "TARIFA_FIJA", tarifaOrigen: "REP_TARIFA", tarifaId: 5, tarifaUnitaria: "1425.0000", montoCalculado: "1425.00", montoFinal: "1425.00",
  ajustada: false, cortesia: false, moneda: "GTQ", monedaConfirmada: null, estadoCalculo: "TARIFADA", precioIncluyeIva: null, entidadFiscalId: 7, ...o,
});
const base = (): ContenidoCongelado => ({ v: 1, reporte: { id: 1, empresaId: 2, clienteId: 3, plantillaId: 4, plantillaVersion: 1, ivaTratamiento: "POR_LINEA", modoCalculoDefecto: "TARIFA_FIJA", entidadId: 7, desde: "2026-12-07", hasta: "2026-12-11" }, lineas: [linea(), linea({ lineaId: 2, planId: 11, planCodigo: "V11" })], total: "2850.00" });

describe("F6 — huella canónica", () => {
  it("es determinista y no depende del orden de las claves", () => {
    const a = base(); const b = JSON.parse(JSON.stringify(a)) as ContenidoCongelado;
    b.reporte = Object.fromEntries(Object.entries(b.reporte).reverse()) as ContenidoCongelado["reporte"]; b.lineas = b.lineas.map((l) => Object.fromEntries(Object.entries(l).reverse()) as typeof l);
    expect(huellaContenido(a)).toBe(huellaContenido(b)); expect(huellaContenido(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(canonico({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });
  const campos: [string, (c: ContenidoCongelado) => void][] = [
    ["importe final", (c) => { c.lineas[0].montoFinal = "1425.01"; }], ["importe calculado", (c) => { c.lineas[0].montoCalculado = "1425.01"; }], ["ajuste", (c) => { c.lineas[0].ajustada = true; }],
    ["cortesía", (c) => { c.lineas[0].cortesia = true; }], ["tarifa usada", (c) => { c.lineas[0].tarifaId = 6; }], ["tarifa unitaria", (c) => { c.lineas[0].tarifaUnitaria = "1425.0001"; }], ["km", (c) => { c.lineas[0].km = 336; }],
    ["tamaño", (c) => { c.lineas[0].tamano = "M"; }], ["modo", (c) => { c.lineas[0].modo = "POR_KM"; }], ["moneda", (c) => { c.lineas[0].moneda = "USD"; }], ["moneda confirmada", (c) => { c.lineas[0].monedaConfirmada = "GTQ"; }],
    ["estado de cálculo", (c) => { c.lineas[0].estadoCalculo = "MONTO_CERO"; }], ["IVA de la línea", (c) => { c.lineas[0].precioIncluyeIva = true; }], ["ATRIBUCIÓN FISCAL del viaje", (c) => { c.lineas[0].entidadFiscalId = 8; }],
    ["atribución ausente", (c) => { c.lineas[1].entidadFiscalId = null; }], ["viaje", (c) => { c.lineas[0].planId = 99; }], ["fecha", (c) => { c.lineas[0].fecha = "2026-12-08"; }], ["origen de la tarifa", (c) => { c.lineas[0].tarifaOrigen = "MANUAL"; }],
    ["línea agregada", (c) => { c.lineas.push(linea({ lineaId: 3, planId: 12 })); }], ["línea quitada", (c) => { c.lineas.pop(); }], ["total", (c) => { c.total = "2850.01"; }],
    ["entidad fiscal del reporte", (c) => { c.reporte.entidadId = 8; }], ["tratamiento de IVA de la plantilla", (c) => { c.reporte.ivaTratamiento = "INCLUIDO"; }], ["versión de plantilla", (c) => { c.reporte.plantillaVersion = 2; }],
    ["modo de cálculo de la plantilla", (c) => { c.reporte.modoCalculoDefecto = "POR_KM"; }], ["período", (c) => { c.reporte.hasta = "2026-12-12"; }], ["cliente", (c) => { c.reporte.clienteId = 9; }], ["empresa", (c) => { c.reporte.empresaId = 9; }], ["versión del algoritmo", (c) => { c.v = 2; }],
  ];
  for (const [nombre, mut] of campos) it(`cambia si cambia: ${nombre}`, () => { const a = base(); const b = base(); mut(b); expect(huellaContenido(b)).not.toBe(huellaContenido(a)); });
  it("el orden de las líneas es parte del contenido; la huella de solicitud distingue operación, reporte y motivo", () => {
    const a = base(); const b = base(); b.lineas.reverse(); expect(huellaContenido(b)).not.toBe(huellaContenido(a));
    expect(huellaSolicitud({ op: "ANULAR", r: 1, m: "x" })).not.toBe(huellaSolicitud({ op: "ANULAR", r: 1, m: "y" })); expect(huellaSolicitud({ op: "ANULAR", r: 1, m: null })).not.toBe(huellaSolicitud({ op: "DEVOLVER", r: 1, m: null }));
  });
});

const ev = (o: Partial<LineaEvaluable> = {}): LineaEvaluable => ({ lineaId: 1, planCodigo: "V1", montoFinal: "100.00", estadoCalculo: "TARIFADA", monedaConfirmada: null, hayDiferencia: false, ajustada: false, desfasada: false, motivosDesfase: [], inconsistencias: [], entidadFiscalId: 7, ajustesAutorizados: true, ...o });
const imp = (lineas: LineaEvaluable[], o: { acreditada?: boolean; politica?: PoliticaAprobacion } = {}) => evaluarImpedimentos({ entidadId: 7, entidadAcreditada: o.acreditada ?? true, lineas, politica: o.politica ?? POLITICA_PROPUESTA }).map((x) => x.codigo);

describe("F6 — impedimentos de aprobación", () => {
  it("un reporte limpio no tiene impedimentos", () => expect(imp([ev(), ev({ lineaId: 2 })])).toEqual([]));
  it("sin viajes", () => expect(imp([])).toEqual(["SIN_LINEAS"]));
  it("viaje sin cerrar", () => expect(imp([ev({ inconsistencias: [{ codigo: "NO_CERRADO", severidad: "RESTRICCION" }] })])).toEqual(["VIAJE_NO_CERRADO"]));
  it("viaje con bloqueo (cancelado, facturado, otro reporte, vínculo inconsistente)", () => expect(imp([ev({ inconsistencias: [{ codigo: "VIAJE_FACTURADO", severidad: "BLOQUEO" }] })])).toEqual(["VIAJE_BLOQUEADO"]));
  it("fecha del viaje cambiada", () => expect(imp([ev({ inconsistencias: [{ codigo: "CAMBIO_FECHA", severidad: "AVISO" }] })])).toEqual(["VIAJE_CAMBIO_FECHA"]));
  it("un cambio de estado informativo (AVISO) no bloquea por sí solo", () => expect(imp([ev({ inconsistencias: [{ codigo: "CAMBIO_ESTADO", severidad: "AVISO" }] })])).toEqual([]));
  it("importe pendiente", () => expect(imp([ev({ montoFinal: null, estadoCalculo: "SIN_TARIFA" })])).toEqual(["IMPORTE_PENDIENTE"]));
  it("moneda desconocida: sin determinar y sin confirmar, o no soportada (no se cuenta además como pendiente)", () => {
    expect(imp([ev({ montoFinal: null, estadoCalculo: "MONEDA_NO_DETERMINADA" })])).toEqual(["MONEDA_DESCONOCIDA"]);
    expect(imp([ev({ montoFinal: null, estadoCalculo: "MONEDA_NO_SOPORTADA" })])).toEqual(["MONEDA_DESCONOCIDA"]);
    expect(imp([ev({ estadoCalculo: "MONEDA_NO_DETERMINADA", monedaConfirmada: "GTQ" })])).toEqual([]);
  });
  it("información desfasada", () => expect(imp([ev({ desfasada: true, motivosDesfase: ["CATALOGO_CAMBIO"] })])).toEqual(["INFORMACION_DESFASADA"]));
  it("diferencia sin resolver: cálculo≠final sin ajuste declarado", () => expect(imp([ev({ hayDiferencia: true, ajustada: false })])).toEqual(["DIFERENCIA_SIN_RESOLVER"]));
  it("un ajuste declarado es una diferencia resuelta SOLO si la política no exige autorización independiente o ya la tiene", () => {
    const aj = ev({ hayDiferencia: true, ajustada: true, ajustesAutorizados: false });
    expect(imp([aj])).toEqual(["DIFERENCIA_SIN_RESOLVER"]);
    expect(imp([aj], { politica: { ...POLITICA_PROPUESTA, ajustesAutorizacionIndependiente: false } })).toEqual([]);
    expect(imp([{ ...aj, ajustesAutorizados: true }])).toEqual([]);
  });
  it("entidad fiscal no acreditada", () => expect(imp([ev()], { acreditada: false })).toEqual(["ENTIDAD_NO_ACREDITADA"]));
  it("atribución fiscal pendiente (null) y viaje atribuido a otra entidad", () => {
    expect(imp([ev({ entidadFiscalId: null })])).toEqual(["ATRIBUCION_PENDIENTE"]); expect(imp([ev({ entidadFiscalId: 8 })])).toEqual(["ENTIDAD_INCOMPATIBLE"]);
  });
  it("acumula varios impedimentos con su línea", () => {
    const r = evaluarImpedimentos({ entidadId: 7, entidadAcreditada: false, lineas: [ev({ lineaId: 5, planCodigo: "V5", montoFinal: null, estadoCalculo: "SIN_KM", entidadFiscalId: null })], politica: POLITICA_PROPUESTA });
    expect(r.map((x) => x.codigo).sort()).toEqual(["ATRIBUCION_PENDIENTE", "ENTIDAD_NO_ACREDITADA", "IMPORTE_PENDIENTE"]); expect(r.find((x) => x.codigo === "IMPORTE_PENDIENTE")).toMatchObject({ lineaId: 5, planCodigo: "V5" });
  });
});

describe("F6 — segregación de funciones", () => {
  const prep = (m: Record<number, RolPreparacion[]>) => new Map(Object.entries(m).map(([k, v]) => [Number(k), new Set(v)]));
  it("la propuesta por defecto está activa y SIN ratificar", () => expect(POLITICA_PROPUESTA).toMatchObject({ segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificada: false, porDefecto: true }));
  for (const rol of ["CREO_REPORTE", "MODIFICO_VIAJES", "CALCULO", "AJUSTO_IMPORTES", "ENVIO_A_REVISION"] as RolPreparacion[]) {
    it(`quien participó como ${rol} no puede aprobar`, () => expect(evaluarSegregacion({ politica: POLITICA_PROPUESTA, aprobadorId: 5, preparadores: prep({ 5: [rol] }) })).toEqual({ permitido: false, roles: [rol] }));
  }
  it("un tercero sí; con la política desactivada, también el preparador", () => {
    expect(evaluarSegregacion({ politica: POLITICA_PROPUESTA, aprobadorId: 6, preparadores: prep({ 5: ["CREO_REPORTE"] }) })).toEqual({ permitido: true });
    expect(evaluarSegregacion({ politica: { ...POLITICA_PROPUESTA, segregarPreparadorAprobador: false }, aprobadorId: 5, preparadores: prep({ 5: ["CREO_REPORTE"] }) })).toEqual({ permitido: true });
  });
  it("lista todos los roles del aprobador, ordenados", () => expect(evaluarSegregacion({ politica: POLITICA_PROPUESTA, aprobadorId: 5, preparadores: prep({ 5: ["CALCULO", "CREO_REPORTE"] }) })).toEqual({ permitido: false, roles: ["CALCULO", "CREO_REPORTE"] }));
  it("ajustes sin autorizar", () => expect(ajustesSinAutorizar([{ id: 1, lineaId: 1, autorId: 2 }, { id: 2, lineaId: 1, autorId: 2 }], new Set([1]))).toEqual([{ id: 2, lineaId: 1 }]));
});
