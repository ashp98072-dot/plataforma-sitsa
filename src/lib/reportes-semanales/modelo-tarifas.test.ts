import { describe, expect, it } from "vitest";
import { evaluarDdlTarifas } from "./modelo-requerido";

const ddl = (o: { periodo?: string; unico?: string; checkMonto?: string; checkPeriodo?: string } = {}) => `CREATE TABLE \`rep_tarifas\` (
  \`monto\` decimal(14,4) NOT NULL,
  ${o.periodo ?? "PERIOD FOR `vigencia` (`vigente_desde`, `vigente_hasta_excl`)"},
  ${o.unico ?? "UNIQUE KEY `uq_reptar_sin_traslape` (`empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`moneda`,`vigencia` WITHOUT OVERLAPS)"},
  CONSTRAINT \`ck_reptar_monto\` ${o.checkMonto ?? "CHECK (`monto` > 0)"},
  CONSTRAINT \`ck_reptar_periodo\` ${o.checkPeriodo ?? "CHECK (`vigente_hasta_excl` > `vigente_desde`)"}
) ENGINE=InnoDB`;

describe("evaluarDdlTarifas — PERIOD FOR, WITHOUT OVERLAPS y CHECK de rep_tarifas (pura)", () => {
  it("el DDL correcto, con o sin comillas y en cualquier capitalización, cumple", () => {
    expect(evaluarDdlTarifas(ddl())).toEqual([]);
    expect(evaluarDdlTarifas(ddl().replace(/`/g, "").toLowerCase().replace("create table rep_tarifas", "CREATE TABLE rep_tarifas"))).toEqual([]);
    expect(evaluarDdlTarifas(ddl({ unico: "UNIQUE KEY `x` (`modo`, `moneda`, `tamano_codigo`, `ruta_id`, `cliente_tms_id`, `empresa_id`, `vigencia` WITHOUT OVERLAPS)" }))).toEqual([]);   // el orden previo no importa
  });
  it("sin DDL legible ⇒ no cumple", () => { expect(evaluarDdlTarifas(null)).toHaveLength(1); expect(evaluarDdlTarifas("")).toHaveLength(1); });
  it("PERIOD con otro nombre, otras columnas, columnas invertidas o ausente", () => {
    for (const periodo of ["PERIOD FOR `otra` (`vigente_desde`, `vigente_hasta_excl`)", "PERIOD FOR `vigencia` (`vigente_desde`, `otro_fin`)", "PERIOD FOR `vigencia` (`creado_en`, `vigente_hasta_excl`)", "PERIOD FOR `vigencia` (`vigente_hasta_excl`, `vigente_desde`)"]) {
      expect(evaluarDdlTarifas(ddl({ periodo })).some((x) => x.includes("PERIOD FOR vigencia")), periodo).toBe(true);
    }
    expect(evaluarDdlTarifas(ddl({ periodo: "KEY `k` (`id`)" })).some((x) => x.includes("PERIOD FOR vigencia"))).toBe(true);
  });
  it("WITHOUT OVERLAPS ausente, sobre otro período, o en un índice de OTRO alcance (estrecho, amplio o sin la moneda)", () => {
    const f = (unico: string) => evaluarDdlTarifas(ddl({ unico })).some((x) => x.includes("WITHOUT OVERLAPS"));
    expect(f("UNIQUE KEY `u` (`empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`moneda`,`vigente_desde`)")).toBe(true);
    expect(f("UNIQUE KEY `u` (`empresa_id`,`cliente_tms_id`,`vigencia` WITHOUT OVERLAPS)")).toBe(true);
    expect(f("UNIQUE KEY `u` (`empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`moneda`,`creado_por`,`vigencia` WITHOUT OVERLAPS)")).toBe(true);
    expect(f("UNIQUE KEY `u` (`empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`vigencia` WITHOUT OVERLAPS)")).toBe(true);
    expect(f("UNIQUE KEY `u` (`empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`moneda`,`otra` WITHOUT OVERLAPS)")).toBe(true);
    expect(f("UNIQUE KEY `u` (`vigencia` WITHOUT OVERLAPS, `empresa_id`,`cliente_tms_id`,`ruta_id`,`tamano_codigo`,`modo`,`moneda`)")).toBe(true);   // el período debe ir al final
  });
  it("CHECK de monto o de período incorrectos o ausentes", () => {
    for (const c of ["CHECK (`monto` >= 0)", "CHECK (`monto` < 0)", "CHECK (`monto` <> 0)", "CHECK (1 = 1)"]) expect(evaluarDdlTarifas(ddl({ checkMonto: c })).some((x) => x.includes("monto > 0")), c).toBe(true);
    for (const c of ["CHECK (`vigente_hasta_excl` >= `vigente_desde`)", "CHECK (`vigente_desde` > `vigente_hasta_excl`)", "CHECK (1 = 1)"]) expect(evaluarDdlTarifas(ddl({ checkPeriodo: c })).some((x) => x.includes("fin > inicio") || x.includes("vigente_hasta_excl > vigente_desde")), c).toBe(true);
  });
});
