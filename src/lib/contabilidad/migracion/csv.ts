/** Extractor CSV de laboratorio para formatos SINTÉTICOS (MIL-ACEL-08 §8). No conoce ningún formato real de Milenium. */
import { createHash } from "node:crypto";
export const MAX_BYTES = 5 * 1024 * 1024, MAX_FILAS = 50000;
export class ErrorCsv extends Error { constructor(m: string, readonly codigo: string) { super(m); } }
export function parsearCsv(texto: string, delimitador = ","): string[][] {
  if (Buffer.byteLength(texto) > MAX_BYTES) throw new ErrorCsv("El archivo excede el tamaño permitido.", "ARCHIVO_GRANDE");
  if (![",", ";", "\t", "|"].includes(delimitador)) throw new ErrorCsv("Delimitador no admitido.", "DELIMITADOR_INVALIDO");
  const t = texto.replace(/^﻿/, ""), filas: string[][] = []; let fila: string[] = [], celda = "", q = false, hay = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { celda += '"'; i++; } else q = false; } else celda += ch; continue; }
    if (ch === '"' && celda === "") { q = true; hay = true; }
    else if (ch === delimitador) { fila.push(celda); celda = ""; hay = true; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; if (hay || celda !== "" || fila.length) { fila.push(celda); filas.push(fila); } fila = []; celda = ""; hay = false; if (filas.length > MAX_FILAS + 1) throw new ErrorCsv("Demasiadas filas.", "DEMASIADAS_FILAS"); }
    else { celda += ch; hay = true; }
  }
  if (q) throw new ErrorCsv("Comillas sin cerrar.", "CSV_MALFORMADO");
  if (hay || celda !== "" || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}
export const huella = (texto: string, extra = "") => createHash("sha256").update(texto).update("\u0000").update(extra).digest("hex");
export interface Inventario { columnas: string[]; filas: number; huella: string; muestra: string[][]; anchosIrregulares: number[] }
/** Inventario de la fuente: columnas, filas, huella del contenido y filas con ancho distinto del encabezado (números de fila, 1 = encabezado). */
export function inventariar(texto: string, delimitador = ","): Inventario {
  const f = parsearCsv(texto, delimitador);
  if (f.length === 0) throw new ErrorCsv("El archivo está vacío.", "ARCHIVO_VACIO");
  const cols = f[0].map(c => c.trim());
  if (cols.some(c => !c) || new Set(cols.map(c => c.toLowerCase())).size !== cols.length) throw new ErrorCsv("Encabezado inválido (columnas vacías o repetidas).", "ENCABEZADO_INVALIDO");
  return { columnas: cols, filas: f.length - 1, huella: huella(texto, delimitador), muestra: f.slice(1, 4), anchosIrregulares: f.slice(1).map((r, i) => (r.length !== cols.length ? i + 2 : 0)).filter(Boolean) };
}
