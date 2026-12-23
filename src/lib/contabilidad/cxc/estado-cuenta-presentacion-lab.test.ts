import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { ErrorPresentacion, PLANTILLAS_SINTETICAS, huellaFuente, presentacionAExcel, presentarEstadoCuenta, validarConfiguracion } from "./estado-cuenta-presentacion-lab";

const f = (id: number, fecha: string, monto: string, saldo: string | null, estado = "Emitida") => ({ id, numero_factura: `F-${id}`, fecha, moneda: "GTQ", estado_admin: estado, monto, cobradoIndividual: "0.00", cobradoMultiple: "0.00", anticipoAplicado: "0.00", ajusteNotas: "0.00", compensado: "0.00", saldo });
const estado = () => ({ periodo: {}, facturas: [f(1, "2026-12-01", "1120.00", "1120.00"), f(2, "2026-12-05", "560.00", "100.50"), f(3, "2026-12-03", "300.00", "0.00"), f(4, "2026-12-09", "200.00", null, "Borrador")],
  documentosMigrados: [{ id: 9, documento: "MIG-1", identidad_migracion: "ID-1", fecha: "2026-01-10", vencimiento: "2026-02-10", saldo_inicial: "700.00", saldo: "700.00", procedencia: "MIGRACION_NEUTRAL" }],
  totales: { saldoFacturas: "1220.50", anticiposAcreditados: "0.00" }, saldoMigradoActual: "700.00", limitaciones: ["x"] });

describe("E09 · presentación configurable del estado de cuenta (transformación pura)", () => {
  it("columnas elegidas y su orden se respetan; los vacíos van al final; el orden es estable y exacto en decimales", () => {
    const p = presentarEstadoCuenta(estado(), { seccion: "FACTURAS", columnas: ["saldo", "numero_factura"], orden: { columna: "saldo", direccion: "DESC" } });
    expect(p.columnas.map(c => c.clave)).toEqual(["saldo", "numero_factura"]);
    expect(p.filas.map(r => r.numero_factura)).toEqual(["F-1", "F-2", "F-3", "F-4"]);   // 1120.00 > 100.50 > 0.00 > null
    expect(presentarEstadoCuenta(estado(), { seccion: "FACTURAS", columnas: ["numero_factura"], orden: { columna: "saldo", direccion: "ASC" } }).filas.map(r => r.numero_factura)).toEqual(["F-3", "F-2", "F-1", "F-4"]);
  });
  it("filtros y totales: suman solo lo mostrado; los totales de la fuente viajan sin cambios", () => {
    const e = estado(), h0 = huellaFuente(e);
    const p = presentarEstadoCuenta(e, PLANTILLAS_SINTETICAS.CONSULTA_RAPIDA);
    expect(p.filas.map(r => r.numero_factura)).toEqual(["F-2", "F-1"]);                  // solo con saldo, por fecha descendente
    expect(p.totales).toEqual({ monto: "1680.00", saldo: "1220.50" }); expect(p.filasMostradas).toBe(2); expect(p.filasOrigen).toBe(4);
    expect(p.totalesFuente).toEqual(e.totales); expect(huellaFuente(e)).toBe(h0);
    const sinFiltro = presentarEstadoCuenta(e, PLANTILLAS_SINTETICAS.COMPLETO); expect(sinFiltro.totales.saldo).toBe(e.totales.saldoFacturas);   // sin filtros la suma mostrada coincide con la cartera
    expect(presentarEstadoCuenta(e, { seccion: "FACTURAS", columnas: ["saldo"], filtros: { saldoMinimo: "100.00", desde: "2026-12-02", hasta: "2026-12-31" }, totales: true }).totales.saldo).toBe("100.50");
  });
  it("cualquier configuración produce la MISMA fuente (huella idéntica) y no muta la entrada congelada", () => {
    const e = estado(); Object.freeze(e); e.facturas.forEach(Object.freeze);
    const hs = new Set([PLANTILLAS_SINTETICAS.COMPLETO, PLANTILLAS_SINTETICAS.CONSULTA_RAPIDA, PLANTILLAS_SINTETICAS.MIGRADOS_POR_VENCIMIENTO, { seccion: "FACTURAS", columnas: ["id"], orden: { columna: "monto", direccion: "ASC" }, filtros: { estado: "Emitida" } }].map(c => presentarEstadoCuenta(e, c).huellaFuente));
    expect(hs.size).toBe(1);
  });
  it("sección de documentos migrados con vencimiento", () => {
    const p = presentarEstadoCuenta(estado(), PLANTILLAS_SINTETICAS.MIGRADOS_POR_VENCIMIENTO);
    expect(p.filas).toEqual([{ documento: "MIG-1", fecha: "2026-01-10", vencimiento: "2026-02-10", saldo: "700.00" }]); expect(p.totales).toEqual({ saldo: "700.00" });
  });
  it("rechaza configuraciones inválidas: columnas ajenas/repetidas, orden o filtros mal formados, prototipos", () => {
    const mal = (c: unknown) => expect(() => validarConfiguracion(c)).toThrow(ErrorPresentacion);
    mal(null); mal({ seccion: "OTRA", columnas: ["id"] }); mal({ seccion: "FACTURAS", columnas: [] }); mal({ seccion: "FACTURAS", columnas: ["id", "id"] }); mal({ seccion: "FACTURAS", columnas: ["vencimiento"] });   // la factura NO tiene vencimiento en la fuente
    mal({ seccion: "FACTURAS", columnas: ["constructor"] }); mal({ seccion: "FACTURAS", columnas: ["id"], orden: { columna: "x", direccion: "ASC" } }); mal({ seccion: "FACTURAS", columnas: ["id"], orden: { columna: "id", direccion: "UP" } });
    mal({ seccion: "FACTURAS", columnas: ["id"], filtros: { saldoMinimo: "abc" } }); mal({ seccion: "FACTURAS", columnas: ["id"], filtros: { desde: "2026-13-40" } }); mal({ seccion: "FACTURAS", columnas: ["id"], filtros: { desde: "2026-12-31", hasta: "2026-12-01" } }); mal({ seccion: "FACTURAS", columnas: ["id"], filtros: { soloConSaldo: "si" } });
  });
  it("Excel: encabezados en el orden elegido, filas mostradas, total y huella de la fuente", async () => {
    const p = presentarEstadoCuenta(estado(), PLANTILLAS_SINTETICAS.CONSULTA_RAPIDA), buf = await presentacionAExcel(p, 7, "GTQ");
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as never);
    const h = wb.getWorksheet("Presentación")!; expect(h.getRow(5).values).toEqual([undefined, "Documento", "Fecha", "Cargo (monto)", "Saldo"]);
    expect(h.getRow(6).getCell(1).value).toBe("F-2"); expect(h.getRow(8).getCell(4).value).toBe(1220.5);
    expect(JSON.stringify(wb.getWorksheet("Fuente")!.getSheetValues())).toContain(p.huellaFuente);
  });
});
