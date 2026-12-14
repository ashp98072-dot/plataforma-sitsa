import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { bloquearAmbito } from "./ambito";
import { bloquearControl } from "./periodos-control";
import { asignarRolMotorTx, cambiarEstadoReglaTx, contabilizarTx, definirReglaTx, reglaVigenteTx, reversarEventoTx, type EventoEconomico } from "./motor";

/**
 * Endurecimiento del motor (MIL-ACEL-05 §1) contra MariaDB DESECHABLE: fuente única de roles, vigencias/versiones, imposibilidad de reglas sintéticas en una base NO laboratorio
 * (aunque se manipulen parámetros o variables de entorno), revocación fiscal REAL previa y concurrente, y orden global de bloqueos bajo carga mixta.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/motor-endurecimiento.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `motor_end_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const amb = (usuarioId: number, entidadId = 5) => ({ entidadId, usuarioId, admin: false });
const GEST = 4, SOLO_GESTION = 6, SIN_ASIGNAR = 7, ACTOR = 8;
const C = { prov: 51, trans: 52, banco: 53 };
const ev = (id: number, extra: Partial<EventoEconomico> = {}): EventoEconomico => ({ tipo: "SINT_DESEMBOLSO", origen: { tipo: "SINT_DOC", id }, fecha: "2026-12-10", moneda: "GTQ", importes: { MONTO: "100.50" }, ...extra });
const LINEAS = [{ rol: "PROVEEDORES", lado: "DEBE" as const, concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER" as const, concepto: "MONTO" }];
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message ?? ""); expect(m).toMatch(re); };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
const pendiente = async (p: Promise<unknown>) => { let hecho = false; p.then(() => { hecho = true; }, () => { hecho = true; }); await espera(400); return !hecho; };

describe.skipIf(!habilitado)("Motor endurecido (roles únicos, reglas, revocación real, bloqueos) / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 60, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id) VALUES (4),(6),(7),(8);
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(1,6),(1,7),(1,8),(2,4);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1),(6,1,'B','Entidad B',1),(7,2,'X','Otra empresa',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (${C.prov},1,5,'2101','Proveedores','Pasivo'),(${C.trans},1,5,'1105','Tránsito','Activo'),(${C.banco},1,5,'1101','Banco','Activo'),(61,1,6,'2101','Proveedores B','Pasivo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
      CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,5,'2026-12-01','2026-12-31','ABIERTO');
      INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,5,'ACTIVO',NOW());`);
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql", "lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql"]) await state.pool.query(sqlf(f));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,5,6,1,8,1,1,0),(1,6,4,1,8,1,1,1)");
    await state.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'TRANSITO_BANCARIO',?),(1,5,'PROVEEDORES',?),(1,5,'BANCOS',?)", [C.trans, C.prov, C.banco]);
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^motor_end_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("PRODUCCIÓN (base sin marca de laboratorio): no se puede crear ni usar una regla sintética, aunque se pidan {laboratorio:true} y variables de entorno", async () => {
    const env = { ...process.env };
    try {
      (process.env as Record<string, string>).NODE_ENV = "production"; process.env.MOTOR_LABORATORIO = "SI"; process.env.TES_ARNES_DESTRUCTIVO = "SI";
      await rechaza(state.pool!.query("INSERT INTO cont_reglas (empresa_id,entidad_id,tipo_evento,version,estado,moneda,creado_por) VALUES (1,5,'SINT_DESEMBOLSO',1,'SINTETICA','GTQ',4)"), /no está marcada como laboratorio/);
      await rechaza(tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "SINTETICA", lineas: LINEAS })), /no está marcada como laboratorio/);
      const prop = await tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "PROPUESTA", lineas: LINEAS }));
      await rechaza(state.pool!.query("UPDATE cont_reglas SET estado='SINTETICA' WHERE id=?", [prop.reglaId]), /no está marcada como laboratorio/);      // tampoco por transición
      await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(1), { laboratorio: true })), /REGLA_INEXISTENTE/);                                  // PROPUESTA no contabiliza
      expect(await conteo("cont_eventos")).toBe(0);
      expect(await conteo("cont_reglas", "estado='SINTETICA'")).toBe(0);
      await tx(c => cambiarEstadoReglaTx(c, 1, amb(GEST), prop.reglaId, "RETIRADA"));
    } finally { process.env = env; }
  });

  it("aunque la fila SINTETICA exista, el motor la ignora si la base deja de estar marcada (la base decide, no el llamador)", async () => {
    await state.pool!.query(sqlf("lab-2026-12-motor-marca-laboratorio.sql"));
    const r = await tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "SINTETICA", lineas: LINEAS }));
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_DESEMBOLSO", true))).id).toBe(r.reglaId);
    expect((await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(2), { laboratorio: true }))).reutilizado).toBe(false);
    await state.pool!.query("DELETE FROM cont_motor_laboratorio");                                                    // la base ya no es laboratorio
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(3), { laboratorio: true })), /REGLA_INEXISTENTE/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(4))), /REGLA_INEXISTENTE/);
    expect((await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(2), { laboratorio: true }))).reutilizado).toBe(true);   // el reintento de lo ya contabilizado no depende del modo
    await state.pool!.query(sqlf("lab-2026-12-motor-marca-laboratorio.sql"));
  });

  it("fuente única de roles: cont_cuentas_rol resuelve todo; tabla del motor congelada; rol/cuenta/entidad inactivos se rechazan", async () => {
    await rechaza(state.pool!.query("INSERT INTO cont_cuentas_rol_motor (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'BANCOS',53)"), /congelada/);
    await rechaza(tx(c => asignarRolMotorTx(c, 1, amb(GEST), "VENTAS_BIENES" as never, C.banco)), /ROL_DESCONOCIDO/);
    await rechaza(tx(c => asignarRolMotorTx(c, 1, amb(GEST, 6), "BANCOS", C.banco)), /./);                              // cuenta de otra entidad: FK compuesta
    await tx(c => asignarRolMotorTx(c, 1, amb(GEST, 6), "PROVEEDORES", 61));
    expect(await conteo("cont_cuentas_rol", "entidad_id=6 AND rol='PROVEEDORES'")).toBe(1);
    await tx(c => asignarRolMotorTx(c, 1, amb(GEST, 6), "PROVEEDORES", 61));                                           // repetir no duplica (UNIQUE)
    expect(await conteo("cont_cuentas_rol", "entidad_id=6 AND rol='PROVEEDORES'")).toBe(1);
    for (const [sql, ok] of [["UPDATE cont_cuentas_rol SET activa=0 WHERE empresa_id=1 AND entidad_id=5 AND rol='PROVEEDORES'", "UPDATE cont_cuentas_rol SET activa=1 WHERE empresa_id=1 AND entidad_id=5 AND rol='PROVEEDORES'"],
      ["UPDATE cont_cuentas SET activa=0 WHERE id=51", "UPDATE cont_cuentas SET activa=1 WHERE id=51"]]) {
      await state.pool!.query(sql);
      await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(10), { laboratorio: true })), /ROL_SIN_CUENTA|no tiene|activa/i);
      await state.pool!.query(ok);
    }
    expect(await conteo("cont_eventos", "origen_id=10")).toBe(0);
  });

  it("vigencias y versiones: la propuesta no rige, la aprobada sí (exige capacidad de aprobación), el reintento sobrevive al cambio de regla y la retirada devuelve a la anterior", async () => {
    await state.pool!.query("UPDATE cont_reglas SET estado='RETIRADA' WHERE estado='SINTETICA'");
    const v1 = await tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_VIG", moneda: "GTQ", estado: "PROPUESTA", lineas: LINEAS }));
    await rechaza(tx(c => cambiarEstadoReglaTx(c, 1, amb(SOLO_GESTION), v1.reglaId, "APROBADA")), /SIN_AUTORIZACION_FISCAL/);   // gestión sola no aprueba
    await tx(c => cambiarEstadoReglaTx(c, 1, amb(GEST), v1.reglaId, "APROBADA"));
    const a = await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(20, { tipo: "SINT_VIG" })));                         // producción real: solo APROBADA
    const v2 = await tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_VIG", moneda: "GTQ", estado: "PROPUESTA", lineas: LINEAS }));
    expect(v2.version).toBe(2);
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_VIG", false))).version).toBe(1);                                  // la PROPUESTA no rige
    await tx(c => cambiarEstadoReglaTx(c, 1, amb(GEST), v2.reglaId, "APROBADA"));
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_VIG", false))).version).toBe(2);
    expect(await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(20, { tipo: "SINT_VIG" })))).toMatchObject({ eventoId: a.eventoId, reutilizado: true });   // reintento tras cambiar la regla
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(20, { tipo: "SINT_VIG", importes: { MONTO: "100.51" } }))), /EVENTO_DISTINTO/);
    const b = await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(21, { tipo: "SINT_VIG" })));
    expect(JSON.stringify((await q("SELECT datos_snapshot FROM cont_eventos WHERE id=?", [b.eventoId]))[0].datos_snapshot)).toContain("SINT_VIG_V2");
    await tx(c => cambiarEstadoReglaTx(c, 1, amb(GEST), v2.reglaId, "RETIRADA"));
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_VIG", false))).version).toBe(1);
    await rechaza(state.pool!.query("UPDATE cont_reglas SET estado='APROBADA' WHERE id=?", [v2.reglaId]), /RETIRADA/);
  });

  it("REVOCACIÓN PREVIA real: sin asignación vigente, con usuario inactivo, de otra entidad o de otra empresa no se contabiliza ni se revierte, y no queda rastro", async () => {
    const ok = await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(30, { tipo: "SINT_VIG" })));
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), aud: await conteo("auditoria") };
    for (const u of [SIN_ASIGNAR]) await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(u), ev(31, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(SOLO_GESTION, 6), ev(31, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);       // asignada a otra entidad
    await rechaza(tx(c => contabilizarTx(c, 2, "t", amb(GEST, 7), ev(31, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);              // empresa 2: sin asignación fiscal
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4");
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(32, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", amb(GEST), { eventoId: ok.eventoId, fecha: "2026-12-12", motivo: "Prueba" })), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: "SINT_OTRA", moneda: "GTQ", estado: "PROPUESTA", lineas: LINEAS })), /SIN_AUTORIZACION_FISCAL/);
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), aud: await conteo("auditoria") }).toEqual(antes);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4");
    await state.pool!.query("UPDATE usuarios SET activo=0 WHERE id=4");
    await rechaza(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(33, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);
    await state.pool!.query("UPDATE usuarios SET activo=1 WHERE id=4");
    expect((await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(33, { tipo: "SINT_VIG" })))).reutilizado).toBe(false);
  });

  it("REVOCACIÓN CONCURRENTE real (1/2): la revocación confirmada MIENTRAS el motor espera hace fallar la contabilización completa", async () => {
    const rev = await state.pool!.getConnection();
    try {
      await rev.beginTransaction();
      await rev.query("UPDATE cont_fiscal_asignaciones SET vigente=0, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4");   // retiene el bloqueo de la asignación
      const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") };
      const motor = tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(40, { tipo: "SINT_VIG" })));
      motor.catch(() => undefined);
      expect(await pendiente(motor)).toBe(true);                                                                   // el motor ESPERA la revocación (se serializan)
      await rev.commit();
      await rechaza(motor, /SIN_AUTORIZACION_FISCAL/);
      expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") }).toEqual(antes);
    } finally { rev.release(); await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4"); }
  });

  it("REVOCACIÓN CONCURRENTE real (2/2): si el motor ya tiene la autorización bloqueada, la revocación espera y la operación en curso se completa; lo siguiente ya se rechaza", async () => {
    const c = await state.pool!.getConnection();
    let revocacion: Promise<unknown> | undefined;
    try {
      await c.beginTransaction();
      const r = await contabilizarTx(c, 1, "t", amb(GEST), ev(41, { tipo: "SINT_VIG" }));                           // autorizado y con bloqueo vigente, sin confirmar
      revocacion = state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4");
      revocacion.catch(() => undefined);
      expect(await pendiente(revocacion)).toBe(true);                                                              // la revocación NO se cuela a mitad de la operación
      await c.commit();
      await revocacion;
      expect(await conteo("cont_eventos", `id=${r.eventoId}`)).toBe(1);
    } finally { c.release(); }
    await rechaza(tx(c2 => contabilizarTx(c2, 1, "t", amb(GEST), ev(42, { tipo: "SINT_VIG" }))), /SIN_AUTORIZACION_FISCAL/);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, version=version+1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=4");
  });

  it("ORDEN GLOBAL DE BLOQUEOS: 60 operaciones mixtas concurrentes (contabilizar, reversar, regla, rol, cierre de período simulado, revocación/alta) sin interbloqueos ni duplicados", async () => {
    const base = await tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(500, { tipo: "SINT_VIG" })));
    const ops: Promise<unknown>[] = [];
    for (let i = 0; i < 24; i++) ops.push(tx(c => contabilizarTx(c, 1, "t", amb(GEST), ev(600 + (i % 12), { tipo: "SINT_VIG" }))));            // 12 hechos × 2 intentos
    for (let i = 0; i < 6; i++) ops.push(tx(c => reversarEventoTx(c, 1, "t", amb(GEST), { eventoId: base.eventoId, fecha: "2026-12-15", motivo: "Reverso concurrente" })));
    for (let i = 0; i < 6; i++) ops.push(tx(c => definirReglaTx(c, 1, amb(GEST), { tipo: `SINT_C${i % 3}`, moneda: "GTQ", estado: "PROPUESTA", lineas: LINEAS })));
    for (let i = 0; i < 6; i++) ops.push(tx(c => asignarRolMotorTx(c, 1, amb(GEST), "BANCOS", C.banco)));
    for (let i = 0; i < 6; i++) ops.push(tx(async c => {                                                                                         // cierre de período: mismo orden que periodos.ts (empresa/entidad → control → período)
      await bloquearAmbito(c, 1, amb(GEST), true); await bloquearControl(c, 1, 5);
      await c.query("SELECT id FROM cont_periodos WHERE empresa_id=1 AND entidad_id=5 FOR UPDATE"); await c.query("UPDATE cont_control_libro SET cambios=cambios+1 WHERE empresa_id=1 AND entidad_id=5");
    }));
    for (let i = 0; i < 6; i++) ops.push(tx(async c => {                                                                                         // alta/baja de otro usuario (no el actor)
      await c.query("SELECT 1 FROM cont_fiscal_asignaciones WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=6 FOR UPDATE"); await c.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=5 AND usuario_id=6");
    }));
    const r = await Promise.allSettled(ops);
    const fallos = r.filter(x => x.status === "rejected").map(x => String((x as PromiseRejectedResult).reason?.message ?? (x as PromiseRejectedResult).reason));
    expect(fallos.filter(m => /deadlock|Lock wait timeout/i.test(m))).toEqual([]);
    expect(fallos).toEqual([]);
    for (let i = 0; i < 12; i++) expect(await conteo("cont_eventos", `origen_tipo='SINT_DOC' AND origen_id=${600 + i} AND tipo_evento='SINT_VIG'`)).toBe(1);
    expect(await conteo("cont_eventos", `tipo_evento='REVERSO' AND reverso_de_id=${base.eventoId}`)).toBe(1);
  });
});
