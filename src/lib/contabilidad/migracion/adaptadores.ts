/**
 * Adaptadores de ARCHIVO de la migración neutral (MIL-ACEL-17 §A). Convierten CSV o Excel en una `Tabla` normalizada y NO conocen ningún formato de negocio:
 * la validación, el mapeo y la importación viven en `motor-neutro.ts`. Un archivo CSV y su equivalente Excel producen la misma tabla y la misma huella.
 */
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { parsearCsv, ErrorCsv, MAX_FILAS } from "./csv";

export interface Tabla { columnas: string[]; filas: string[][]; huella: string; anchosIrregulares: number[] }
export class ErrorAdaptador extends Error { constructor(m: string, readonly codigo: string) { super(m); } }
const MAX_XLSX = 5 * 1024 * 1024;

/** Normalización de celdas: Unicode NFC, espacios colapsados y recortados, sin BOM ni caracteres de control. */
export const normalizarCelda = (v: string) => v.normalize("NFC").replace(/^﻿/, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim();
const huellaTabla = (columnas: string[], filas: string[][]) => createHash("sha256").update(JSON.stringify([columnas.map(c => c.toLowerCase()), filas])).digest("hex");

function construir(matriz: string[][]): Tabla {
  if (!matriz.length) throw new ErrorAdaptador("El archivo está vacío.", "ARCHIVO_VACIO");
  const columnas = matriz[0].map(normalizarCelda);
  if (columnas.some(c => !c) || new Set(columnas.map(c => c.toLowerCase())).size !== columnas.length) throw new ErrorAdaptador("Encabezado inválido (columnas vacías o repetidas).", "ENCABEZADO_INVALIDO");
  const filas = matriz.slice(1).filter(f => f.some(x => normalizarCelda(x) !== "")).map(f => f.map(normalizarCelda));
  if (filas.length > MAX_FILAS) throw new ErrorAdaptador("Demasiadas filas.", "DEMASIADAS_FILAS");
  return { columnas, filas, huella: huellaTabla(columnas, filas), anchosIrregulares: filas.map((f, i) => (f.length !== columnas.length ? i + 2 : 0)).filter(Boolean) };
}
export function tablaDesdeCsv(texto: string, delimitador = ","): Tabla {
  try { return construir(parsearCsv(texto, delimitador)); } catch (e) { if (e instanceof ErrorCsv) throw new ErrorAdaptador(e.message, e.codigo); throw e; }
}
const celdaTexto = (v: ExcelJS.CellValue): string => {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") { const o = v as unknown as Record<string, unknown>; if ("result" in o) return celdaTexto(o.result as ExcelJS.CellValue); if ("richText" in o) return (o.richText as { text: string }[]).map(t => t.text).join(""); if ("text" in o) return String(o.text); return ""; }
  return String(v);
};
/** Lee la PRIMERA hoja del libro; las fórmulas se leen por su resultado y las fechas se emiten como AAAA-MM-DD. */
export async function tablaDesdeXlsx(bytes: Uint8Array): Promise<Tabla> {
  if (bytes.byteLength > MAX_XLSX) throw new ErrorAdaptador("El archivo excede el tamaño permitido.", "ARCHIVO_GRANDE");
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes as unknown as ArrayBuffer); } catch { throw new ErrorAdaptador("El archivo no es un libro de Excel válido.", "XLSX_INVALIDO"); }
  const hoja = wb.worksheets[0];
  if (!hoja) throw new ErrorAdaptador("El libro no tiene hojas.", "ARCHIVO_VACIO");
  const ancho = hoja.columnCount, m: string[][] = [];
  hoja.eachRow({ includeEmpty: false }, fila => { const f: string[] = []; for (let i = 1; i <= ancho; i++) f.push(celdaTexto(fila.getCell(i).value)); m.push(f); });
  while (m.length && m[0].every(x => !x)) m.shift();
  const fin = m.length ? m[0].map(x => normalizarCelda(x)).reduce((u, x, i) => (x ? i + 1 : u), 0) : 0;
  return construir(m.map(f => f.slice(0, fin)));
}
export const tablaDesdeEntrada = (e: { tipo: "csv"; texto: string; delimitador?: string } | { tipo: "xlsx"; bytes: Uint8Array }) => (e.tipo === "csv" ? Promise.resolve(tablaDesdeCsv(e.texto, e.delimitador)) : tablaDesdeXlsx(e.bytes));

/** Plantillas: encabezado + una fila de ejemplo SINTÉTICA. */
export const plantillaCsv = (columnas: string[], ejemplo: string[]) => `${columnas.join(",")}\n${ejemplo.map(x => (/[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x)).join(",")}\n`;
export async function plantillaXlsx(titulo: string, columnas: string[], ejemplo: string[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(), h = wb.addWorksheet(titulo.slice(0, 31));
  h.addRow(columnas); h.addRow(ejemplo); h.getRow(1).font = { bold: true }; columnas.forEach((_, i) => { h.getColumn(i + 1).width = 22; });
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
