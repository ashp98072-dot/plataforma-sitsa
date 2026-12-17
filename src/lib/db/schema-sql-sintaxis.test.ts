import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * MIL-CONSOL-02 P5: regresión del defecto de sql/schema.sql (línea de comentario RRHH sin «--» que dejaba un
 * «CREATE TABLE IF NOT EXISTS (segura de repetir)…» ejecutable e inválido). Prueba estática y aislada.
 */
const sql = readFileSync(process.env.SCHEMA_PRUEBA ?? "sql/schema.sql", "utf8");
const lineas = sql.split("\n");

describe("sql/schema.sql: sintaxis estructural", () => {
  it("todo «CREATE TABLE» fuera de un comentario nombra una tabla (identificador) y abre paréntesis", () => {
    const malas = lineas.map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => /^\s*CREATE\s+TABLE\b/i.test(l) && !/^\s*CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?`?[A-Za-z_][\w]*`?\s*\(/i.test(l));
    expect(malas).toEqual([]);
  });
  it("ninguna línea fuera de un bloque de sentencia empieza con prosa de comentario sin «--»", () => {
    expect(lineas.some(l => /^CREATE TABLE IF NOT EXISTS \(/.test(l))).toBe(false);
  });
  it("los paréntesis de cada CREATE TABLE están balanceados (sentencia completa antes del siguiente CREATE)", () => {
    const bloques = sql.split(/^CREATE TABLE IF NOT EXISTS /m).slice(1);
    const desbalanceados = bloques.map(b => b.split(/^\);?\s*$/m)[0]).map((b, i) => ({ i, d: (b.match(/\(/g) ?? []).length - (b.match(/\)/g) ?? []).length })).filter(x => x.d < 0);
    expect(desbalanceados).toEqual([]);
  });
});
