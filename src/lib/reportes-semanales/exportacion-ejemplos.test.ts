import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOGO, PRESETS, columnasPara, type FormatoExportacion } from "./exportacion-config";
import { construirLibro, type DatosExport, type LineaExport } from "./exportacion-excel";

/**
 * REP-SEM-06 (F5) — GENERADOR de los Excel SINTÉTICOS de ejemplo y de su manifiesto de valores esperados. Escribe en REP_EJEMPLOS_DIR (o en un directorio temporal si no se indica); lo consume el validador independiente
 * (scripts/ci/rep-sem/validar-excel-f5.py), que NO usa exceljs ni este código: relee los .xlsx con openpyxl y los compara con el manifiesto y con los formatos originales.
 *   REP_EJEMPLOS_DIR=docs/reportes-semanales/ejemplos-f5 npx vitest run src/lib/reportes-semanales/exportacion-ejemplos.test.ts
 * Todos los datos son inventados (placas, pilotos y clientes de prueba); los importes siguen la estructura de cada formato (por kilómetro y tarifa fija en Quedely; tarifa por tamaño en Ultrus).
 */
const DIR = process.env.REP_EJEMPLOS_DIR || mkdtempSync(join(tmpdir(), "rep-ejemplos-"));
const base = (o: Partial<LineaExport> & { viaje: string; fecha: string }): LineaExport => ({
  orden: 1, placa: "P-101AAA", piloto: "PILOTO DE PRUEBA 1", auxiliar: "AUXILIAR DE PRUEBA 1", puntos: "PUNTO A - PUNTO B - PUNTO C", ruta: "R-1", tamanoSugerido: null, tamanoUsado: null, kmOrigen: null, kmFinal: null,
  precioUnitario: null, montoCalculado: null, montoFinal: null, modo: null, tarifaId: 1, ajustada: false, cortesia: false, estadoCalculo: "TARIFADA", monedaConfirmada: null, moneda: "GTQ", desfase: [], incluida: true, motivoExclusion: null, ...o,
});
const porKm = (viaje: string, fecha: string, km: number, extra: Partial<LineaExport> = {}) => base({ viaje, fecha, kmOrigen: km, precioUnitario: "9.3700", montoCalculado: (Math.round(km * 9.37 * 100) / 100).toFixed(2), montoFinal: (Math.round(km * 9.37 * 100) / 100).toFixed(2), modo: "POR_KM", ...extra });
const fija = (viaje: string, fecha: string, monto: string, extra: Partial<LineaExport> = {}) => base({ viaje, fecha, kmOrigen: 85, precioUnitario: monto + "00", montoCalculado: monto, montoFinal: monto, modo: "TARIFA_FIJA", ...extra });
const pendiente = (viaje: string, fecha: string, extra: Partial<LineaExport> = {}) => base({ viaje, fecha, kmOrigen: 120, estadoCalculo: "SIN_TARIFA", incluida: false, motivoExclusion: "SIN_IMPORTE", ...extra });
const sinMoneda = (viaje: string, fecha: string) => base({ viaje, fecha, kmOrigen: 60, precioUnitario: "9.3700", montoCalculado: null, montoFinal: "562.20", estadoCalculo: "MONEDA_NO_DETERMINADA", incluida: false, motivoExclusion: "MONEDA_NO_DETERMINADA", moneda: "GTQ" });

const QUEDELY: LineaExport[] = [
  porKm("V-Q-001", "2026-12-07", 625, { orden: 1, placa: "P-101AAA", piloto: "PILOTO DE PRUEBA 1", auxiliar: "AUXILIAR DE PRUEBA 1", puntos: "PUNTO A - PUNTO B - PUNTO C" }),
  porKm("V-Q-002", "2026-12-07", 518, { orden: 2, placa: "P-102BBB", piloto: "PILOTO DE PRUEBA 2", auxiliar: "AUXILIAR DE PRUEBA 2", puntos: "PUNTO D - PUNTO E" }),
  fija("V-Q-003", "2026-12-08", "1320.00", { orden: 3, placa: "P-103CCC", piloto: "PILOTO DE PRUEBA 3", auxiliar: "AUXILIAR DE PRUEBA 3", puntos: "ZONA URBANA - PLAZA 1", precioUnitario: "1320.0000" }),
  porKm("V-Q-004", "2026-12-09", 335, { orden: 4, placa: "P-101AAA", piloto: "PILOTO DE PRUEBA 1", auxiliar: "AUXILIAR DE PRUEBA 1", puntos: "PUNTO F - PUNTO G", kmFinal: 340, ajustada: true, montoFinal: "3200.00" }),
  pendiente("V-Q-005", "2026-12-10", { orden: 5, placa: "P-104DDD", piloto: "PILOTO DE PRUEBA 4", auxiliar: "AUXILIAR DE PRUEBA 4", puntos: "PUNTO H - PUNTO I" }),
  sinMoneda("V-Q-006", "2026-12-11"),
];
const ULTRUS: LineaExport[] = ([["V-U-001", "2026-12-07", "5T", "2850.45", "TRASLADO ZONA SUR", "PILOTO DE PRUEBA 5", "P-201EEE"], ["V-U-002", "2026-12-07", "5T", "1750.00", "TIENDAS 1-2-3", "PILOTO DE PRUEBA 6", "P-202FFF"],
  ["V-U-003", "2026-12-08", "10T", "3217.93", "TRASLADO ZONA SUR", "PILOTO DE PRUEBA 5", "P-201EEE"], ["V-U-004", "2026-12-08", "5T", "1750.00", "TIENDAS 1-2-3", "PILOTO DE PRUEBA 6", "P-202FFF"],
  ["V-U-005", "2026-12-09", "5T", "2850.45", "TRASLADO ZONA SUR", "PILOTO DE PRUEBA 5", "P-201EEE"]] as const).map(([v, f, t, m, p, pi, pl], i) => fija(v, f, m, { orden: i + 1, tamanoSugerido: t, tamanoUsado: t, puntos: p, piloto: pi, placa: pl, kmOrigen: null }));

type Caso = { archivo: string; formato: FormatoExportacion; audiencia: "CLIENTE" | "INTERNO"; estado: string; lineas: LineaExport[]; cliente: DatosExport["cliente"]; iva?: DatosExport["ivaTratamiento"] };
const CASOS: Caso[] = [
  { archivo: "quedely-cliente-preliminar.xlsx", formato: "QUEDELY", audiencia: "CLIENTE", estado: "BORRADOR", lineas: QUEDELY, cliente: { nombre: "CLIENTE QUEDELY DE PRUEBA, S. A.", nit: "1234567-8", direccion: "Dirección de prueba, Zona 1" } },
  { archivo: "quedely-interno-preliminar.xlsx", formato: "QUEDELY", audiencia: "INTERNO", estado: "BORRADOR", lineas: QUEDELY, cliente: { nombre: "CLIENTE QUEDELY DE PRUEBA, S. A.", nit: "1234567-8", direccion: "Dirección de prueba, Zona 1" } },
  { archivo: "ultrus-cliente-aprobado.xlsx", formato: "ULTRUS", audiencia: "CLIENTE", estado: "APROBADO", lineas: ULTRUS, cliente: { nombre: "CLIENTE ULTRUS DE PRUEBA, S. A.", nit: "7654321-0", direccion: "Dirección de prueba, Zona 10" }, iva: "INCLUIDO" },
  { archivo: "ultrus-interno-aprobado.xlsx", formato: "ULTRUS", audiencia: "INTERNO", estado: "APROBADO", lineas: ULTRUS, cliente: { nombre: "CLIENTE ULTRUS DE PRUEBA, S. A.", nit: "7654321-0", direccion: "Dirección de prueba, Zona 10" }, iva: "INCLUIDO" },
  { archivo: "ultrus-cliente-preliminar-pendiente.xlsx", formato: "ULTRUS", audiencia: "CLIENTE", estado: "EN_REVISION", lineas: [...ULTRUS.slice(0, 3), pendiente("V-U-006", "2026-12-10", { orden: 4, tamanoSugerido: "5T", puntos: "TIENDAS 4-5", piloto: "PILOTO DE PRUEBA 6", placa: "P-202FFF" })], cliente: { nombre: "CLIENTE ULTRUS DE PRUEBA, S. A.", nit: "7654321-0", direccion: "Dirección de prueba, Zona 10" } },
];
const centavos = (s: string | null) => (s === null ? 0 : Math.round(Number(s) * 100));

describe("F5 — generador de ejemplos sintéticos", () => {
  it("genera los .xlsx y el manifiesto de valores esperados", async () => {
    mkdirSync(DIR, { recursive: true });
    const manifiesto = [];
    for (const [i, c] of CASOS.entries()) {
      const datos: DatosExport = { numero: `RS-2026-90000${i + 1}`, estado: c.estado, periodoDesde: "2026-12-07", periodoHasta: "2026-12-11", empresa: "EMPRESA TRANSPORTISTA DE PRUEBA, S. A.", entidad: "ENTIDAD FISCAL DE PRUEBA",
        cliente: c.cliente, ivaTratamiento: c.iva ?? "POR_LINEA", lineas: c.lineas, generadoEn: "2026-12-11T20:00:00.000Z", huellaDatos: "d".repeat(64), codigo: `00000000-0000-4000-8000-00000000000${i + 1}`, audiencia: c.audiencia, formato: c.formato, versionReporte: 3 };
      const cfg = PRESETS[c.formato];
      const { buffer, resumen, nombreArchivo } = await construirLibro(datos, cfg);
      writeFileSync(join(DIR, c.archivo), buffer);
      const inc = c.lineas.filter((l) => l.incluida);
      manifiesto.push({
        archivo: c.archivo, nombreSugerido: nombreArchivo, formato: c.formato, audiencia: c.audiencia, estado: c.estado, preliminar: resumen.preliminar,
        cabeceras: columnasPara(cfg, c.audiencia).map((x) => x.titulo), claves: columnasPara(cfg, c.audiencia).map((x) => x.def.clave),
        lineas: c.lineas.length, incluidas: inc.length, noIncluidas: c.lineas.length - inc.length, indicesNoIncluidos: c.lineas.map((l, k) => (l.incluida ? -1 : k)).filter((k) => k >= 0),
        totalMonto: (inc.reduce((n, l) => n + centavos(l.montoFinal), 0) / 100).toFixed(2), totalCalculado: (inc.reduce((n, l) => n + centavos(l.montoCalculado ?? l.montoFinal), 0) / 100).toFixed(2),
        totalKm: inc.reduce((n, l) => n + (l.kmFinal ?? l.kmOrigen ?? 0), 0), totalesKm: cfg.totales.km, etiquetaMonto: cfg.totales.etiquetaMonto, montosFinales: c.lineas.map((l) => (l.incluida ? l.montoFinal : null)),
        montosCalculados: c.lineas.map((l) => l.montoCalculado), ivaTratamiento: datos.ivaTratamiento, hojas: c.audiencia === "INTERNO" ? ["Reporte", "Conciliación"] : ["Reporte"],
        leyendas: cfg.leyendas, firma: cfg.firma, titulo: cfg.titulo, titulosCatalogo: Object.fromEntries(Object.values(CATALOGO).map((d) => [d.clave, d.titulo])),
      });
    }
    writeFileSync(join(DIR, "manifiesto.json"), JSON.stringify({ version: 1, sintetico: true, archivos: manifiesto }, null, 2));
    expect(manifiesto).toHaveLength(CASOS.length);
  });
});
