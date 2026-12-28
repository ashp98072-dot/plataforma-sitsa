/** MIL-ACEL-UAT-01 P2-11 — el analizador de schema.sql debe dar el MISMO resultado con LF y con CRLF (Windows + autocrlf). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs de scripts
import { bloquesSchema, normalizarEol, tablaSchema } from "../../../scripts/ci/lib/leer-sql.mjs";

const lf = normalizarEol(readFileSync("sql/schema.sql", "utf8")), crlf = lf.replace(/\n/g, "\r\n");
describe("schema.sql con LF y CRLF", () => {
  it("el archivo versionado produce bloques por tabla", () => { expect(bloquesSchema(lf).bloques.length).toBeGreaterThan(10); });
  it("LF y CRLF dan los mismos bloques y el mismo residuo", () => {
    const a = bloquesSchema(lf), b = bloquesSchema(crlf);
    expect(b.bloques.map((x: { nombre: string }) => x.nombre)).toEqual(a.bloques.map((x: { nombre: string }) => x.nombre));
    expect(b.bloques.map((x: { sql: string }) => x.sql)).toEqual(a.bloques.map((x: { sql: string }) => x.sql));
    expect(b.residuo).toBe(a.residuo);
  });
  it("sin normalizar, CRLF rompería el patrón (la causa original)", () => {
    expect([...crlf.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \([\s\S]*?\n\)[^;]*;\n/g)].length).toBe(0);
  });
  it("tablaSchema encuentra una tabla con ambos finales de línea y no deja CR", () => {
    const n = bloquesSchema(lf).bloques[0].nombre;
    expect(tablaSchema(crlf, n)).toBe(tablaSchema(lf, n)); expect(tablaSchema(crlf, n)).not.toContain("\r");
    expect(() => tablaSchema(crlf, "no_existe_xyz")).toThrow();
  });
  it("normalizarEol es idempotente y trata CR suelto", () => { expect(normalizarEol("a\r\nb\rc\n")).toBe("a\nb\nc\n"); expect(normalizarEol(normalizarEol(crlf))).toBe(lf); });
});
