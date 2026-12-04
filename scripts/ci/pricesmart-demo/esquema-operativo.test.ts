// PRICESMART API-14 (PS-H09/H10/H11) — pruebas ESTÁTICAS del esquema operativo del laboratorio (sin base de datos ni procesos).
// Auditan, contra el repositorio, qué columnas de `tms_viaticos` lee el código y de qué archivo SQL sale cada una.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COLUMNAS_PROPIEDAD, EXPANSION_PROPIEDAD_FLOTA, MIGRACION_IDENTIDAD_FISICA, PROPUESTAS_APLICADAS, guardasDelCodigo, sentencias } from "./esquema-operativo.mjs";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const columnasDe = (texto: string): Set<string> => {
  const out = new Set<string>();
  for (const bloque of texto.matchAll(/CREATE TABLE(?: IF NOT EXISTS)? tms_viaticos \(([\s\S]*?)\n\)\s*ENGINE/g)) for (const l of bloque[1].split("\n")) { const m = l.match(/^\s{2}([a-z_]+)\s+(?:INT|VARCHAR|DECIMAL|DATETIME|TINYINT)/i); if (m) out.add(m[1]); }
  for (const alter of texto.matchAll(/ALTER TABLE tms_viaticos\s+([\s\S]*?);/g)) for (const m of alter[1].matchAll(/ADD COLUMN(?: IF NOT EXISTS)? ([a-z_]+)/gi)) out.add(m[1]);
  return out;
};
const usadasPorElCodigo = () => new Set([...read("src/lib/tms/viaticos.ts").matchAll(/\bv\.([a-z_]+)\b/g)].map((m) => m[1]).filter((c) => c !== "cuenta_bancaria"));   // `v.cuenta_bancaria` es una variable JS, no una columna

describe("sentencias(): divisor que respeta DELIMITER", () => {
  it("un trigger con ';' internos es UNA sentencia y DELIMITER no se ejecuta", () => {
    const s = sentencias("CREATE TABLE a (id INT);\nDELIMITER //\nCREATE TRIGGER t BEFORE INSERT ON a FOR EACH ROW\nBEGIN\n SET NEW.id = 1;\n SET NEW.id = 2;\nEND//\nDELIMITER ;\nSELECT 1;\n");
    expect(s).toHaveLength(3); expect(s[1]).toMatch(/^CREATE TRIGGER t/); expect(s[1]).toContain("SET NEW.id = 1;"); expect(s[1].endsWith("END")).toBe(true); expect(s.some((x) => /DELIMITER/i.test(x))).toBe(false);
  });
  it("la migración REAL de identidad física produce 4 tablas y exactamente las 15 guardas que exige el código (`guardasFisicas`)", () => {
    const s = sentencias(read(MIGRACION_IDENTIDAD_FISICA));
    const triggers = s.map((x) => x.match(/^CREATE TRIGGER (\w+)/)?.[1]).filter(Boolean) as string[];
    expect(s.filter((x) => /^CREATE TABLE/.test(x))).toHaveLength(4); expect(s.every((x) => /^CREATE (TABLE|TRIGGER)/.test(x))).toBe(true);
    expect(triggers.sort()).toEqual([...guardasDelCodigo(process.cwd())].sort()); expect(triggers).toHaveLength(15);
  });
});

describe("PS-H10/H11 causa raíz y cobertura de columnas de tms_viaticos", () => {
  const baseDelLaboratorio = () => { const t = new Set(columnasDe(read("sql/schema.sql"))); for (const f of readdirSync("sql").filter((x) => /^migrate-2026-.*\.sql$/.test(x))) for (const c of columnasDe(read(`sql/${f}`))) t.add(c); return t; };
  it("SIN las propuestas aplicadas faltan exactamente las columnas del informe (y ninguna más): gastos_comprobados, reintegro, rechazado_por, rechazado_en, motivo_rechazo, pago_*", () => {
    const faltan = [...usadasPorElCodigo()].filter((c) => !baseDelLaboratorio().has(c)).sort();
    expect(faltan).toEqual(["gastos_comprobados", "motivo_rechazo", "pago_banco", "pago_cuenta_bancaria", "pago_tipo_cuenta", "rechazado_en", "rechazado_por", "reintegro"]);
  });
  it("CON los archivos ya aplicados en producción no falta NINGUNA columna que el código lea", () => {
    const todas = baseDelLaboratorio(); for (const f of PROPUESTAS_APLICADAS) for (const c of columnasDe(read(f))) todas.add(c);
    expect([...usadasPorElCodigo()].filter((c) => !todas.has(c))).toEqual([]);
  });
  it("solo se usan archivos marcados como aplicados y con DDL aditivo (nunca DROP/TRUNCATE/RENAME ni sentencias DELETE/UPDATE/INSERT; `ON DELETE`/`ON UPDATE` de una FK son definición, no operación)", () => {
    for (const f of PROPUESTAS_APLICADAS) {
      const t = read(f); expect(t.slice(0, 1500)).toMatch(/APLICADA MANUALMENTE|REGISTRO HIST[ÓO]RICO/i);
      for (const s of sentencias(t)) { expect(s).toMatch(/^(ALTER TABLE|CREATE TABLE IF NOT EXISTS)\b/i); expect(s).not.toMatch(/\b(DROP|TRUNCATE|RENAME)\b/i); expect(s).not.toMatch(/^(DELETE|UPDATE|INSERT)\b/i); }
    }
  });
});

describe("PS-H09 prerrequisito de los triggers de identidad física: columnas de propiedad de flota_vehiculos", () => {
  it("la expansión documentada es UN ALTER aditivo y crea exactamente las columnas que el laboratorio verifica", () => {
    const ss = sentencias(read(EXPANSION_PROPIEDAD_FLOTA)); expect(ss).toHaveLength(1); expect(ss[0]).toMatch(/^ALTER TABLE flota_vehiculos\b/); expect(ss[0]).not.toMatch(/\b(DROP|TRUNCATE|RENAME)\b/i);
    const nuevas = [...ss[0].matchAll(/ADD COLUMN ([a-z_]+)/g)].map((m) => m[1]); expect(nuevas.sort()).toEqual([...COLUMNAS_PROPIEDAD].sort());
  });
  it("toda columna NEW.<col> de los triggers sobre flota_vehiculos existe en schema.sql o en la expansión (si no, el trigger falla en CADA UPDATE)", () => {
    const base = read("sql/schema.sql"); const bloque = base.match(/CREATE TABLE IF NOT EXISTS flota_vehiculos \(([\s\S]*?)\n\) ENGINE/)![1];
    const cols = new Set([...bloque.split("\n").map((l) => l.match(/^\s{2}([a-z_]+)\s+[A-Z]/)?.[1]).filter(Boolean) as string[], ...COLUMNAS_PROPIEDAD]);
    const trig = sentencias(read(MIGRACION_IDENTIDAD_FISICA)).find((x) => /^CREATE TRIGGER fifv_identidad/.test(x))!;
    const usadas = [...new Set([...trig.matchAll(/NEW\.([a-z_]+)/g)].map((m) => m[1]))];
    expect(usadas.filter((c) => !cols.has(c))).toEqual([]);
  });
});
