/** MIL-ACEL-UAT-01 P2-11 — lectura de SQL independiente de los finales de línea (Windows con autocrlf entrega CRLF; los analizadores usan «\n»). */
import { readFileSync } from 'node:fs';

/** CRLF y CR sueltos -> LF. Idempotente; no toca el contenido de las sentencias. */
export const normalizarEol = (texto) => String(texto).replace(/\r\n?/g, '\n');
export const leerSql = (ruta) => normalizarEol(readFileSync(ruta, 'utf8'));

/** Separa schema.sql por tabla (CREATE TABLE IF NOT EXISTS ... ;) y devuelve también el residuo. Acepta LF o CRLF. */
export function bloquesSchema(texto) {
  const schema = normalizarEol(texto);
  const bloques = []; let residuo = schema;
  for (const m of schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \([\s\S]*?\n\)[^;]*;\n/g)) { bloques.push({ nombre: m[1], sql: m[0] }); residuo = residuo.replace(m[0], ''); }
  return { bloques, residuo };
}

/** Sentencia CREATE TABLE de una tabla concreta, sin depender de los finales de línea. */
export function tablaSchema(texto, nombre) {
  const schema = normalizarEol(texto); const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${nombre} (`);
  if (i < 0) throw new Error(nombre); return schema.slice(i, schema.indexOf(';', i) + 1);
}
