import crypto, { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsiento, registrarAsientoTx } from "./asientos";
import { operarPeriodo } from "./periodos";
import { CAPACIDADES_PERIODOS, permisoPeriodo } from "./periodos-contrato";
import { crearEjercicioConPeriodos } from "./calendario";
import { guardarClasificacion } from "./estados/estados";
import { cerrarEjercicio, revertirCierre } from "./cierre-contable";
import { sqlC3c2 } from "../../../scripts/ci/c3c2/migration.mjs";

/**
 * MIL-ACEL-06 §5: el cierre anual y el CONTROL EFECTIVO DE PERÍODOS (migraciones reales C3C1/C3C2 y `operarPeriodo` real de Codex, sin modificarlos) funcionan juntos;
 * nada incompatible entra después del cierre; concurrencia cierre ↔ escritores; el libro acumulativo no duplica saldos.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/cierre-periodos.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `c3c1_lab_${crypto.randomBytes(16).toString("hex")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const amb = (usuarioId: number) => ({ entidadId: 5, usuarioId, admin: false });
const ctx = (id = 4) => ({ empresaId: 1, entidadId: 5, actor: { id, username: `u${id}` } });
const op = () => ({ operacion: randomUUID(), motivo: "Motivo de laboratorio ficticio y verificable" });
const K = { caja: 101, capital: 301, resEj: 302, ventas: 401, gastos: 501 };
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
const codigo = async (p: Promise<unknown>, cod: string | RegExp) => { const e = (await p.then(() => null, x => x)) as (Error & { codigo?: string }) | null; expect(e, "debía rechazar").not.toBeNull(); const m = `${e!.codigo ?? ""} ${e!.message}`; expect(cod instanceof RegExp ? cod.test(m) : m.includes(cod), m).toBe(true); };
const asiento = (numero: string, fecha: string, ls: [number, number, number][]) => registrarAsiento(1, "t", { numero, fecha, lineas: ls.map(([cuentaId, debe, haber]) => ({ cuentaId, debe, haber })) }, amb(4));
const periodo = async (codigoP: string) => (await q("SELECT id, version, estado FROM cont_periodos WHERE codigo=?", [codigoP]))[0] as { id: number; version: number; estado: string };
const cerrarPeriodo = async (c: string) => { const p = await periodo(c); return operarPeriodo(ctx(), { ...op(), accion: "cerrar", periodoId: p.id, version: p.version }); };
const reabrirPeriodo = async (c: string) => { const p = await periodo(c); const s = await operarPeriodo(ctx(4), { ...op(), accion: "reabrir_solicitar", periodoId: p.id, version: p.version }); return operarPeriodo(ctx(8), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: true }); };

describe.skipIf(!habilitado)("Cierre anual + control efectivo de períodos (migraciones C3C reales) / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY, activa TINYINT NOT NULL DEFAULT 1, modulos_json TEXT) ENGINE=InnoDB; INSERT INTO empresas VALUES (1,1,'["contabilidad"]');
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(100), rol_global VARCHAR(40) DEFAULT 'Contabilidad', activo TINYINT NOT NULL DEFAULT 1, acceso_todas_empresas TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO usuarios (id, username) VALUES (4,'u4'),(8,'u8'),(6,'u6');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(1,8),(1,6);
      CREATE TABLE usuario_modulo (usuario_id INT, empresa_id INT NULL, modulo VARCHAR(80), puede_ver TINYINT) ENGINE=InnoDB;
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (101,1,5,'1101','Caja','Activo'),(301,1,5,'3101','Capital','Capital'),(302,1,5,'3201','Resultado','Capital'),(401,1,5,'4101','Ventas','Ingreso'),(501,1,5,'5101','Gastos','Gasto');`);
    for (const s of sqlC3c2(process.cwd(), db, "mariadb") as string[]) await state.pool.query(s);                       // migraciones REALES C3C1 + C3C2
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql", "lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql"]) await state.pool.query(sqlf(f));
    expect(JSON.stringify(await q(sqlf("lab-2026-12-cierre-guarda-postcheck.sql")))).not.toMatch(/"ok":0/);
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,5,8,1,4,1,1,1),(1,5,6,1,8,1,1,0)");
    await state.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'RESULTADO_EJERCICIO',302)");
    for (const uid of [4, 8]) for (const cap of ["contabilidad_calendario_ver", ...CAPACIDADES_PERIODOS.map(permisoPeriodo)]) await state.pool.query("INSERT INTO usuario_modulo VALUES (?,NULL,?,1)", [uid, cap]);
    await state.pool.query("INSERT INTO cont_control_libro(empresa_id,entidad_id) VALUES (1,5)");
    for (const uid of [4, 8]) for (const cap of CAPACIDADES_PERIODOS) await state.pool.query("INSERT INTO cont_periodos_operadores(empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,5,?,?,1,?)", [uid, cap, uid === 4 ? 8 : 4]);
    await crearEjercicioConPeriodos(1, "u4", amb(4), { codigo: "E2026", fechaInicio: "2026-01-01", fechaFin: "2026-12-31", periodos: [{ codigo: "P26A", fechaInicio: "2026-01-01", fechaFin: "2026-06-30" }, { codigo: "P26B", fechaInicio: "2026-07-01", fechaFin: "2026-12-31" }] });
    await crearEjercicioConPeriodos(1, "u4", amb(4), { codigo: "E2027", fechaInicio: "2027-01-01", fechaFin: "2027-12-31", periodos: [{ codigo: "P27", fechaInicio: "2027-01-01", fechaFin: "2027-12-31" }] });
    for (const c of ["P26A", "P26B", "P27"]) { const p = await periodo(c); await operarPeriodo(ctx(4), { ...op(), accion: "abrir", periodoId: p.id, version: p.version }); }
    const d = await operarPeriodo(ctx(4), { ...op(), accion: "diagnosticar" });
    const s = await operarPeriodo(ctx(4), { ...op(), accion: "activar_solicitar", diagnosticoId: d.diagnosticoId, aceptaHistoria: true });
    await operarPeriodo(ctx(8), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: true });
    expect((await q("SELECT estado FROM cont_control_libro WHERE entidad_id=5"))[0].estado).toBe("ACTIVO");
    await guardarClasificacion(1, "t", amb(4), [{ cuentaId: K.caja, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: K.capital, grupo: "PATRIMONIO", seccion: "Capital", flujoCategoria: "FINANCIAMIENTO" }, { cuentaId: K.resEj, grupo: "PATRIMONIO", seccion: "Resultados" }, { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.gastos, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" }]);
    await asiento("A-1", "2026-01-05", [[K.caja, 10000, 0], [K.capital, 0, 10000]]);
    await asiento("A-2", "2026-03-10", [[K.caja, 4000, 0], [K.ventas, 0, 4000]]);
    await asiento("A-3", "2026-08-10", [[K.gastos, 1500, 0], [K.caja, 0, 1500]]);
  }, 180000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^c3c1_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.end(); } });

  it("con el período abierto el cierre anual entra; después, NINGÚN escritor puede registrar partidas en el ejercicio (guarda de datos), aunque el período siga abierto", async () => {
    const c = await cerrarEjercicio(1, "t", amb(4), { desde: "2026-01-01", hasta: "2026-12-31" });
    expect(c).toMatchObject({ resultado: "2500.00", reutilizado: false });
    await codigo(asiento("X-1", "2026-09-01", [[K.gastos, 10, 0], [K.caja, 0, 10]]), /Ejercicio cerrado/);                 // período P26B sigue ABIERTO, pero el ejercicio está cerrado
    await codigo(state.pool!.query("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado) VALUES (1,5,'2026-10-01','X-2','Registrado')"), /Ejercicio cerrado/);
    await q("INSERT INTO cont_asientos (empresa_id,entidad_id,fecha,numero,estado) VALUES (1,5,'2026-10-01','X-3','Borrador')");   // un borrador no es partida
    await codigo(state.pool!.query("UPDATE cont_asientos SET estado='Registrado' WHERE numero='X-3'"), /Ejercicio cerrado/);
    await q("DELETE FROM cont_asientos WHERE numero='X-3'");                                                               // un borrador sin líneas impediría cerrar el período (evidencia de Codex)
    await asiento("N-1", "2027-02-01", [[K.caja, 500, 0], [K.ventas, 0, 500]]);                                            // el ejercicio siguiente sigue operando
    expect((await q("SELECT COUNT(*) n FROM cont_asientos WHERE numero IN ('X-1','X-2')"))[0].n).toBe(0);
  });

  it("cierre de los períodos con operarPeriodo (real): cierre anual + períodos cerrados; reversar exige reabrir primero; la apertura no duplica saldos", async () => {
    await cerrarPeriodo("P26A"); await cerrarPeriodo("P26B");
    await codigo(asiento("X-4", "2026-12-15", [[K.gastos, 1, 0], [K.caja, 0, 1]]), /PERIODO_NO_ABIERTO|Ejercicio cerrado/);
    const [c] = await q("SELECT id FROM cont_cierres WHERE activo=1 AND tipo='ANUAL'");
    await codigo(revertirCierre(1, "t", amb(4), c.id, "reapertura de prueba"), /PERIODO_NO_ABIERTO/);                      // el contra-asiento también respeta el período
    expect((await q("SELECT estado FROM cont_cierres WHERE id=?", [c.id]))[0].estado).toBe("EJECUTADO");
    await reabrirPeriodo("P26B");
    await revertirCierre(1, "t", amb(4), c.id, "reapertura de prueba");
    await asiento("AJ-X", "2026-12-20", [[K.gastos, 100, 0], [K.caja, 0, 100]]);                                           // con el cierre revertido y el período reabierto se puede ajustar
    const c2 = await cerrarEjercicio(1, "t", amb(4), { desde: "2026-01-01", hasta: "2026-12-31" });
    expect(c2).toMatchObject({ resultado: "2400.00", reutilizado: false });
    await cerrarPeriodo("P26B");
    // libro acumulativo: la apertura derivada coincide con el libro y el saldo de caja NO se duplica
    const ap = await q("SELECT CAST(debe AS CHAR) d FROM cont_cierre_saldos WHERE cierre_id=? AND cuenta_id=?", [c2.id, K.caja]);
    expect(ap[0].d).toBe("12400.00");                                                                                       // 10 000 + 4 000 − 1 500 − 100 (sin sumar la apertura otra vez)
    expect((await q("SELECT CAST(SUM(d.debe-d.haber) AS CHAR) s FROM cont_asiento_detalle d WHERE d.cuenta_id=?", [K.caja]))[0].s).toBe("12900.00");   // incluye los 500 del 2027
  });

  it("concurrencia: un escritor que posee primero el ámbito confirma ANTES del cierre y su partida entra en el resultado; uno que llega después es rechazado", async () => {
    const [{ id: viejo }] = await q("SELECT id FROM cont_cierres WHERE activo=1 AND tipo='ANUAL'");
    await reabrirPeriodo("P26B"); await revertirCierre(1, "t", amb(4), viejo, "reapertura para prueba de concurrencia");
    const w: PoolConnection = await state.pool!.getConnection();
    try {
      await w.beginTransaction();
      await registrarAsientoTx(w, 1, "t", { numero: "CONC-1", fecha: "2026-11-15", lineas: [{ cuentaId: K.ventas, debe: 0, haber: 700 }, { cuentaId: K.caja, debe: 700, haber: 0 }] }, amb(4));
      const cierre = cerrarEjercicio(1, "t", amb(4), { desde: "2026-01-01", hasta: "2026-12-31" });
      await espera(400);                                                                                                    // el cierre espera el bloqueo del ámbito
      await w.commit();
      const r = await cierre;
      expect(r.resultado).toBe("3100.00");                                                                                  // 2 400 + 700: nada quedó fuera del cierre
    } catch (e) { await w.rollback(); throw e; } finally { w.release(); }
    await codigo(asiento("CONC-2", "2026-11-16", [[K.ventas, 0, 5], [K.caja, 5, 0]]), /Ejercicio cerrado/);
    expect((await q("SELECT COUNT(*) n FROM cont_asientos WHERE numero='CONC-2'"))[0].n).toBe(0);
  });

  it("carrera cierre ↔ varios escritores: cada partida queda dentro del resultado o es rechazada, nunca a medias", async () => {
    const [{ id: vigente }] = await q("SELECT id FROM cont_cierres WHERE activo=1 AND tipo='ANUAL'");
    await revertirCierre(1, "t", amb(4), vigente, "preparar carrera").catch(async () => { await reabrirPeriodo("P26B").catch(() => undefined); await revertirCierre(1, "t", amb(4), vigente, "preparar carrera"); });
    const escritores = [1, 2, 3, 4, 5, 6].map(i => asiento(`R-${i}`, "2026-12-10", [[K.ventas, 0, 10], [K.caja, 10, 0]]).then(() => "ok", e => String((e as Error).message)));
    const cierre = cerrarEjercicio(1, "t", amb(4), { desde: "2026-01-01", hasta: "2026-12-31" }).then(x => x, e => e as Error);
    const res = await Promise.all(escritores); const c = await cierre;
    expect(c).not.toBeInstanceOf(Error);
    const entradas = Number((await q("SELECT COUNT(*) n FROM cont_asientos WHERE numero LIKE 'R-%'"))[0].n);
    expect(res.filter(x => x === "ok").length).toBe(entradas);
    expect(res.filter(x => x !== "ok").every(m => /Ejercicio cerrado|PERIODO_NO_ABIERTO|no está abierto/.test(m))).toBe(true);
    const r = (c as { resultado: string }).resultado;
    expect(r).toBe(`${(310000 + entradas * 1000) / 100}.00`);                                                               // lo que entró antes del cierre está en el resultado
    expect((await q("SELECT CAST(SUM(d.haber-d.debe) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE d.cuenta_id=? AND a.fecha<='2026-12-31'", [K.ventas]))[0].s).toBe("0.00");
  });
});
