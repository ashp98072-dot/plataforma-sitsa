import { describe, expect, it } from "vitest";
import { objetosEsperados, eliminados } from "../../../../scripts/ci/rep-sem/lib/integrado.mjs";

describe("instalador integrado estricto: el analizador de objetos SQL", () => {
  it("extrae tablas, columnas, índices, restricciones y disparadores", () => {
    const o = objetosEsperados(`CREATE TABLE IF NOT EXISTS t1 (id INT PRIMARY KEY, nombre VARCHAR(5), -- comentario columna
      otros INT, UNIQUE KEY uq_t1 (nombre), KEY ix_t1 (otros), CONSTRAINT fk_t1 FOREIGN KEY (otros) REFERENCES t0(id));
      ALTER TABLE t1 ADD COLUMN extra INT, ADD INDEX ix_extra (extra);
      CREATE TRIGGER trg_t1 BEFORE UPDATE ON t1 FOR EACH ROW BEGIN SET NEW.id = OLD.id; END;`);
    expect([...o.tablas]).toContain("t1");
    for (const c of ["t1.id", "t1.nombre", "t1.otros", "t1.extra"]) expect([...o.columnas]).toContain(c);
    expect([...o.columnas]).not.toContain("t1.comentario");
    for (const i of ["t1.uq_t1", "t1.ix_t1", "t1.ix_extra"]) expect([...o.indices]).toContain(i);
    expect([...o.restricciones]).toContain("t1.fk_t1");
    expect([...o.disparadores]).toContain("trg_t1");
  });
  it("detecta lo que un archivo posterior elimina", () => {
    const e = eliminados("ALTER TABLE t1 DROP CONSTRAINT ck_x, DROP INDEX ix_y, DROP COLUMN z;");
    expect(JSON.stringify(e)).toMatch(/ck_x/); expect(JSON.stringify(e)).toMatch(/ix_y/); expect(JSON.stringify(e)).toMatch(/z/);
  });
});
