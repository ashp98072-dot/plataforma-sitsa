import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * MIL-CONSOL-17 R04 — bitácora de accesos: insert-only (UPDATE/DELETE rechazados), aislada por empresa y entidad, sin datos sensibles, que no rompe la lectura si falla.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_PORT=3411 npx vitest run src/lib/contabilidad/acceso-log.db.test.ts     (MariaDB desechable)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `acc_log_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p as never))[0] }));
import { FiltroAccesoInvalido, consultarAccesos, diagnosticoAccesoLog, recursoDeRuta, registrarAcceso, reiniciarDiagnosticoAccesoLog } from "./acceso-log";

let admin: Connection, pool: Pool;
const ev = (o: Partial<Parameters<typeof registrarAcceso>[0]> = {}) => ({ empresaId: 7, entidadId: 1, usuarioId: 3, modulo: "contabilidad", recurso: "reportes/mayor", resultado: "PERMITIDO" as const, ...o });

describe.skipIf(!habilitado)("R04 bitácora de accesos / MariaDB desechable", { timeout: 60000 }, () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db}`); await admin.query(`USE ${db}`);
    await admin.query("CREATE TABLE usuarios(id INT PRIMARY KEY, username VARCHAR(50)) ENGINE=InnoDB; INSERT INTO usuarios VALUES(3,'ana'),(4,'beto');");
    await admin.query(readFileSync("sql/lab-2026-12-acceso-log-migrate.sql", "utf8").replace(/DROP TRIGGER IF EXISTS (\w+);\nCREATE TRIGGER/g, "CREATE OR REPLACE TRIGGER"));
    pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, connectionLimit: 4 }); state.pool = pool;
  });
  afterAll(async () => { await pool?.end(); if (admin) { if (!/^acc_log_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("registra usuario, empresa, entidad, módulo, recurso, acción y resultado, incluidos los denegados", async () => {
    await registrarAcceso(ev()); await registrarAcceso(ev({ usuarioId: 4, resultado: "DENEGADO", recurso: "parametros-inventario" }));
    const r = await consultarAccesos(7, { entidadIds: [1, 2] });
    expect(r.instalada).toBe(true); expect(r.filas).toHaveLength(2);
    expect(r.filas[1]).toMatchObject({ usuario: "ana", entidadId: 1, modulo: "contabilidad", recurso: "reportes/mayor", accion: "LECTURA", resultado: "PERMITIDO" });
    expect(r.filas[0]).toMatchObject({ usuario: "beto", resultado: "DENEGADO" });
  });
  it("historial inmutable: UPDATE y DELETE se rechazan, incluso para quien tenga acceso directo", async () => {
    await expect(pool.query("UPDATE cont_acceso_log SET resultado='PERMITIDO' WHERE id>0")).rejects.toThrow(/ACCESO_LOG_INMUTABLE/);
    await expect(pool.query("DELETE FROM cont_acceso_log")).rejects.toThrow(/ACCESO_LOG_INMUTABLE/);
    expect((await pool.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_acceso_log"))[0][0].n).toBe(2);
  });
  it("aislamiento: otra empresa no ve estos accesos; la entidad y el usuario filtran; el límite se respeta", async () => {
    await registrarAcceso(ev({ empresaId: 8, entidadId: 1, usuarioId: 3 })); await registrarAcceso(ev({ entidadId: 2 }));
    expect((await consultarAccesos(8, { entidadIds: [1, 2] })).filas).toHaveLength(1);
    expect((await consultarAccesos(7, { entidadIds: [2] })).filas).toHaveLength(1);
    expect((await consultarAccesos(7, { entidadIds: [1, 2], usuarioId: 4 })).filas.every(f => f.usuarioId === 4)).toBe(true);
    expect((await consultarAccesos(7, { entidadIds: [1, 2], tamano: 1 })).filas).toHaveLength(1);
    expect((await consultarAccesos(9, { entidadIds: [1, 2] })).filas).toHaveLength(0);
    // solo entidades AUTORIZADAS: sin la entidad 2 no se ve su acceso; sin entidades autorizadas no hay nada; los accesos sin entidad no se devuelven
    expect((await consultarAccesos(7, { entidadIds: [1] })).filas.every(f => f.entidadId === 1)).toBe(true);
    expect((await consultarAccesos(7, { entidadIds: [] })).total).toBe(0);
    await registrarAcceso(ev({ entidadId: null, recurso: "accesos" }));
    expect((await consultarAccesos(7, { entidadIds: [1, 2], tamano: 200 })).filas.some(f => f.recurso === "accesos")).toBe(false);
  });
  it("entradas inválidas no se escriben (módulo/recurso con símbolos) y el registro nunca lanza", async () => {
    const antes = (await consultarAccesos(7, { entidadIds: [1, 2], tamano: 200 })).total;
    await registrarAcceso(ev({ recurso: "x'; DROP TABLE cont_acceso_log;--" })); await registrarAcceso(ev({ modulo: "Contabilidad Alto" }));
    expect((await consultarAccesos(7, { entidadIds: [1, 2], tamano: 200 })).total).toBe(antes);
    state.pool = { query: async () => { throw Object.assign(new Error("caída"), { code: "ER_LOCK_WAIT_TIMEOUT" }); }, execute: async () => { throw new Error("caída"); } } as never;
    try { await expect(registrarAcceso(ev())).resolves.toBe(false); } finally { state.pool = pool; }
  });
  it("sin la tabla instalada la consulta informa instalada=false y el registro no falla", async () => {
    await admin.query("RENAME TABLE cont_acceso_log TO cont_acceso_log_x");
    try { expect((await consultarAccesos(7, { entidadIds: [1] })).instalada).toBe(false); await expect(registrarAcceso(ev())).resolves.toBe(false); }
    finally { await admin.query("RENAME TABLE cont_acceso_log_x TO cont_acceso_log"); }
  });

  it("paginación y filtros: validados (inválidos se rechazan, no se ignoran) y con total", async () => {
    reiniciarDiagnosticoAccesoLog();   // el caso anterior dejó la memoria de «tabla ausente»
    for (let i = 0; i < 5; i++) await registrarAcceso(ev({ recurso: `reportes/diario` }));
    const p1 = await consultarAccesos(7, { entidadIds: [1, 2], tamano: 2, pagina: 1 }), p2 = await consultarAccesos(7, { entidadIds: [1, 2], tamano: 2, pagina: 2 });
    expect(p1.filas).toHaveLength(2); expect(p2.filas).toHaveLength(2); expect(p1.total).toBeGreaterThan(4);
    expect(p1.filas.map(f => f.id).filter(id => p2.filas.some(f => f.id === id))).toEqual([]);
    expect((await consultarAccesos(7, { entidadIds: [1, 2], resultado: "DENEGADO" })).filas.every(f => f.resultado === "DENEGADO")).toBe(true);
    expect((await consultarAccesos(7, { entidadIds: [1, 2], desde: "2999-01-01" })).total).toBe(0);
    for (const mal of [{ tamano: 0 }, { tamano: 201 }, { pagina: 0 }, { pagina: 1.5 }, { usuarioId: -1 }, { modulo: "x;DROP" }, { resultado: "TAL" }, { desde: "2026-13-01" }, { hasta: "ayer" }])
      await expect(consultarAccesos(7, { entidadIds: [1], ...mal })).rejects.toBeInstanceOf(FiltroAccesoInvalido);
  });
  it("diagnóstico: un fallo de persistencia se cuenta y se informa sin datos sensibles; la tabla ausente se recuerda sin consultar de nuevo", async () => {
    reiniciarDiagnosticoAccesoLog();
    state.pool = { query: async () => { throw new Error("x"); }, execute: async () => { throw Object.assign(new Error("secreto-usuario-9"), { code: "ER_LOCK_WAIT_TIMEOUT" }); } } as never;
    try { expect(await registrarAcceso(ev())).toBe(false); } finally { state.pool = pool; }
    const d = diagnosticoAccesoLog(); expect(d).toMatchObject({ fallos: 1, ultimoCodigo: "ER_LOCK_WAIT_TIMEOUT" }); expect(JSON.stringify(d)).not.toMatch(/secreto|usuario/i);
    reiniciarDiagnosticoAccesoLog();
    let llamadas = 0; state.pool = { query: async () => [[]], execute: async () => { llamadas++; throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" }); } } as never;
    try { await registrarAcceso(ev()); await registrarAcceso(ev()); await registrarAcceso(ev()); } finally { state.pool = pool; }
    expect(llamadas).toBe(1); expect(diagnosticoAccesoLog().omitidosPorTablaAusente).toBe(3); reiniciarDiagnosticoAccesoLog();
  });
  it("recurso: sin identificadores, sin consulta y sin secretos", () => {
    expect(recursoDeRuta("http://x/api/empresas/lab-uno/contabilidad/tesoreria/extractos/12/conciliar-ingresos?entidad=1&token=SECRETO")).toBe("tesoreria/extractos/_id/conciliar-ingresos");
    expect(recursoDeRuta("http://x/api/empresas/qa/facturacion/facturas/77")).toBe("facturacion/facturas/_id");
  });
});
