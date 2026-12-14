import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarEventoContableTx } from "./eventos";
import { asignarRolMotorTx, cambiarEstadoReglaTx, contabilizarTx, definirReglaTx, reglaVigenteTx, reversarEventoTx, type EventoEconomico } from "./motor";
import { balanceComprobacion, libroMayor } from "./reportes/reportes";

/**
 * Motor de contabilización + generalización de cont_eventos (MIL-ACEL-04) contra MariaDB DESECHABLE, con las tablas REALES de sql/schema.sql y el SQL de laboratorio
 * sql/lab-2026-12-motor-contable-*.sql (precheck, migrate x2, postcheck, rollback). Cuentas y reglas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `motor_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const A = { entidadId: 5, usuarioId: 4, admin: false }, B = { entidadId: 6, usuarioId: 4, admin: false }, X = { entidadId: 7, usuarioId: 4, admin: false };
const C = { prov: 51, trans: 52, banco: 53, provB: 61, otra: 71 };
const ev = (id: number, extra: Partial<EventoEconomico> = {}): EventoEconomico => ({ tipo: "SINT_DESEMBOLSO", origen: { tipo: "SINT_DOC", id }, fecha: "2026-12-10", moneda: "GTQ", importes: { MONTO: "100.50" }, ...extra });
const LAB = { laboratorio: true };
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string; message?: string }).codigo ?? "") + " " + String((e as Error).message); expect(m).toMatch(typeof re === "string" ? new RegExp(re) : re); };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);

describe.skipIf(!habilitado)("Motor contable + cont_eventos generalizado / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id) VALUES (4),(8);
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(2,4),(1,8);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB; INSERT INTO fact_facturas VALUES (900,1,5);
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1),(6,1,'B','Entidad B',1),(7,2,'X','Otra empresa',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (${C.prov},1,5,'2101','Proveedores (sintética)','Pasivo'),(${C.trans},1,5,'1105','Banco en tránsito (sintética)','Activo'),(${C.banco},1,5,'1101','Banco (sintética)','Activo'),
        (${C.provB},1,6,'2101','Proveedores B','Pasivo'),(${C.otra},2,7,'2101','Proveedores X','Pasivo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;`);
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(sqlf(f));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,6,4,1,8,1,1,1),(2,7,4,1,8,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^motor_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("migración: precheck → migrate (repetible) → postcheck; las filas y el comportamiento de factura no cambian", async () => {
    expect((await q(sqlf("lab-2026-12-motor-contable-precheck.sql")))[0]).toMatchObject({ estado: "LISTO" });
    // un evento LEGADO de factura creado ANTES de migrar
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,5,?,'TRANSITO_BANCARIO')", [C.trans]);
    const snap = { version: 1, versionCalculo: "LEGADO", origen: { tipo: "FACTURA", id: 900 }, cuentas: [], importes: [], impuestos: [] };
    const antes = await tx(c => registrarEventoContableTx(c, 1, "legado", A, { facturaId: 900, tipo: "FACTURA_EMITIDA", snapshot: snap, asiento: { numero: "LEG-1", fecha: "2026-12-01", lineas: [{ cuentaId: C.prov, debe: 10 }, { cuentaId: C.banco, haber: 10 }] } }));
    await state.pool!.query(sqlf("lab-2026-12-motor-contable-migrate.sql"));
    await state.pool!.query(sqlf("lab-2026-12-motor-contable-migrate.sql"));   // repetible
    // MIL-ACEL-05: roles unificados + guarda de reglas sintéticas (la fila legada del motor se copia y la tabla queda congelada)
    await state.pool!.query("INSERT INTO cont_cuentas_rol_motor (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,6,'PROVEEDORES',?)", [C.provB]);
    expect((await q(sqlf("lab-2026-12-roles-unificados-precheck.sql")))[0]).toMatchObject({ estado: "LISTO" });
    await state.pool!.query(sqlf("lab-2026-12-roles-unificados-migrate.sql"));
    await state.pool!.query(sqlf("lab-2026-12-roles-unificados-migrate.sql"));
    expect((await q(sqlf("lab-2026-12-roles-unificados-postcheck.sql"))).filter(r => Number(r.ok) !== 1).map(r => r.control)).toEqual([]);
    expect((await q(sqlf("lab-2026-12-roles-unificados-precheck.sql")))[0]).toMatchObject({ estado: "YA_APLICADA" });
    expect(await conteo("cont_cuentas_rol", `entidad_id=6 AND rol='PROVEEDORES' AND cuenta_id=${C.provB}`)).toBe(1);
    await rechaza(state.pool!.query("INSERT INTO cont_cuentas_rol_motor (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'BANCOS',53)"), /congelada/);
    await state.pool!.query("DELETE FROM cont_cuentas_rol WHERE entidad_id=6 AND rol='PROVEEDORES'");      // la prueba de reglas/roles lo vuelve a configurar
    await rechaza(state.pool!.query("INSERT INTO cont_reglas (empresa_id,entidad_id,tipo_evento,version,estado,moneda,creado_por) VALUES (1,5,'SINT_NO_LAB',1,'SINTETICA','GTQ',4)"), /no está marcada como laboratorio/);
    await state.pool!.query(sqlf("lab-2026-12-motor-marca-laboratorio.sql"));
    const post = await q(sqlf("lab-2026-12-motor-contable-postcheck.sql"));
    expect(post.filter(r => Number(r.ok) !== 1).map(r => r.control)).toEqual([]);
    expect((await q(sqlf("lab-2026-12-motor-contable-precheck.sql")))[0]).toMatchObject({ estado: "YA_APLICADA" });
    expect((await q("SELECT id, factura_id, tipo_evento, origen_tipo, reverso_de_id FROM cont_eventos WHERE id=?", [antes.eventoId]))[0]).toMatchObject({ factura_id: 900, tipo_evento: "FACTURA_EMITIDA", origen_tipo: null, reverso_de_id: null });
    // el helper de factura sigue siendo idempotente tras la migración
    const otra = await tx(c => registrarEventoContableTx(c, 1, "legado", A, { facturaId: 900, tipo: "FACTURA_EMITIDA", snapshot: snap, asiento: { numero: "LEG-OTRO", fecha: "2026-12-01", lineas: [{ cuentaId: C.prov, debe: 10 }, { cuentaId: C.banco, haber: 10 }] } }));
    expect(otra).toMatchObject({ eventoId: antes.eventoId, reutilizado: true });
    await rechaza(tx(c => registrarEventoContableTx(c, 1, "x", A, { facturaId: 900, tipo: "COBRO_CONFIRMADO", snapshot: snap, asiento: { numero: "COB", fecha: "2026-12-01", lineas: [{ cuentaId: C.prov, debe: 1 }, { cuentaId: C.banco, haber: 1 }] } })), /no implementadas/);
  });

  it("las restricciones de la tabla impiden eventos mal formados aunque se escriba SQL directo", async () => {
    const base = "INSERT INTO cont_eventos (empresa_id,entidad_id,factura_id,tipo_evento,origen_tipo,origen_id,reverso_de_id,moneda,regla_id,asiento_id,clave_evento,huella,fecha_contable,datos_snapshot,creado_por) VALUES";
    const as = Number((await q("SELECT id FROM cont_asientos LIMIT 1"))[0].id), h = "a".repeat(64), snap = JSON.stringify({ version: 1 });
    await rechaza(state.pool!.query(`${base} (1,5,NULL,'SINT_X',NULL,NULL,NULL,NULL,NULL,${as},'k1','${h}','2026-12-01','${snap}',4)`), /ck_cont_evento_(forma|origen_legacy)/);          // sin origen
    await rechaza(state.pool!.query(`${base} (1,5,900,'SINT_X','SINT_DOC',1,NULL,'GTQ',NULL,${as},'k2','${h}','2026-12-01','${snap}',4)`), /ck_cont_evento_(forma|origen_legacy)/);       // factura Y origen
    await rechaza(state.pool!.query(`${base} (1,5,NULL,'FACTURA_EMITIDA','SINT_DOC',1,NULL,'GTQ',NULL,${as},'k3','${h}','2026-12-01','${snap}',4)`), /ck_cont_evento_(forma|origen_legacy)/); // tipo reservado sin factura
    await rechaza(state.pool!.query(`${base} (1,5,NULL,'SINT_X','SINT_DOC',1,NULL,'GTQ',NULL,${as},'k4','${h}','2026-12-01','${snap}',4)`), /ck_cont_evento_(forma|origen_legacy)/);        // nuevo sin regla
    await rechaza(state.pool!.query(`${base} (1,5,NULL,'REVERSO','SINT_DOC',1,NULL,'GTQ',NULL,${as},'k5','${h}','2026-12-01','${snap}',4)`), /ck_cont_evento_(forma|origen_legacy)/);        // reverso sin original
    await rechaza(state.pool!.query("UPDATE cont_eventos SET huella=? WHERE id=1", ["b".repeat(64)]), /solo inserción/);
    await rechaza(state.pool!.query("DELETE FROM cont_eventos WHERE id=1"), /solo inserción/);
  });

  it("reglas: versionadas, de solo inserción, y la sintética solo vale en laboratorio", async () => {
    await state.pool!.query(`INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'PROVEEDORES',${C.prov}),(1,5,'BANCOS',${C.banco})`);
    const r1 = await tx(c => definirReglaTx(c, 1, A, { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] }));
    expect(r1.version).toBe(1);
    await rechaza(tx(c => definirReglaTx(c, 1, A, { tipo: "FACTURA_EMITIDA", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "A", lado: "DEBE", concepto: "M" }, { rol: "B", lado: "HABER", concepto: "M" }] })), /Estado|reservado|invalid|regex|pattern/i);
    await rechaza(state.pool!.query("UPDATE cont_regla_lineas SET rol='BANCOS' WHERE regla_id=?", [r1.reglaId]), /solo inserción/);
    await rechaza(state.pool!.query("UPDATE cont_reglas SET moneda='USD' WHERE id=?", [r1.reglaId]), /solo puede cambiar el estado/);
    await rechaza(tx(c => reglaVigenteTx(c, 1, 5, "SINT_DESEMBOLSO", false)), /REGLA_INEXISTENTE/);                       // producción: la sintética no se acepta
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_DESEMBOLSO", true))).version).toBe(1);
    const r2 = await tx(c => definirReglaTx(c, 1, A, { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "PROPUESTA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] }));
    expect(r2.version).toBe(2);
    expect((await tx(c => reglaVigenteTx(c, 1, 5, "SINT_DESEMBOLSO", true))).version).toBe(1);                              // la PROPUESTA no se usa
    await tx(c => cambiarEstadoReglaTx(c, 1, A, r2.reglaId, "RETIRADA"));
    await rechaza(state.pool!.query("UPDATE cont_reglas SET estado='APROBADA' WHERE id=?", [r2.reglaId]), /RETIRADA no vuelve/);
    await rechaza(state.pool!.query("DELETE FROM cont_reglas WHERE id=?", [r1.reglaId]), /no se borra/);
  });

  it("éxito: UN evento, UN asiento cuadrado, snapshot con procedencia; reintento idempotente; contenido distinto rechazado", async () => {
    const r = await tx(c => contabilizarTx(c, 1, "tesorero", A, ev(1), LAB));
    expect(r).toMatchObject({ reutilizado: false });
    const e = (await q("SELECT * FROM cont_eventos WHERE id=?", [r.eventoId]))[0];
    expect(e).toMatchObject({ factura_id: null, tipo_evento: "SINT_DESEMBOLSO", origen_tipo: "SINT_DOC", origen_id: 1, moneda: "GTQ", asiento_id: r.asientoId, regla_id: r.reglaId });
    expect((typeof e.datos_snapshot === "string" ? JSON.parse(e.datos_snapshot) : e.datos_snapshot)).toMatchObject({ version: 1, versionCalculo: "SINT_DESEMBOLSO_V1", origen: { tipo: "SINT_DOC", id: 1 } });
    const det = await q("SELECT cuenta_id, debe, haber FROM cont_asiento_detalle WHERE asiento_id=? ORDER BY id", [r.asientoId]);
    expect(det.map(d => [Number(d.cuenta_id), String(d.debe), String(d.haber)])).toEqual([[C.prov, "100.50", "0.00"], [C.trans, "0.00", "100.50"]]);
    const otra = await tx(c => contabilizarTx(c, 1, "tesorero", A, ev(1), LAB));
    expect(otra).toMatchObject({ eventoId: r.eventoId, asientoId: r.asientoId, reutilizado: true });
    expect(await conteo("cont_eventos", "tipo_evento='SINT_DESEMBOLSO' AND origen_id=1")).toBe(1);
    await rechaza(tx(c => contabilizarTx(c, 1, "tesorero", A, ev(1, { importes: { MONTO: "100.51" } }), LAB)), /contenido diferente/);
    expect(await conteo("cont_asientos", "numero LIKE 'MC-%'")).toBe(1);
    expect((await q("SELECT COUNT(*) n FROM auditoria WHERE accion='registrar_evento' AND detalle LIKE '%SINT_DOC#1%'"))[0].n).toBe(1);
  });

  it("concurrencia: 12 intentos simultáneos del MISMO hecho producen un solo evento y un solo asiento", async () => {
    const rs = await Promise.all(Array.from({ length: 12 }, () => tx(c => contabilizarTx(c, 1, "t", A, ev(2), LAB))));
    expect(new Set(rs.map(r => r.eventoId)).size).toBe(1);
    expect(rs.filter(r => !r.reutilizado)).toHaveLength(1);
    expect(await conteo("cont_eventos", "origen_id=2 AND tipo_evento='SINT_DESEMBOLSO'")).toBe(1);
    expect(await conteo("cont_asientos", "numero IN (SELECT CONCAT('MC-',UPPER(LEFT(SHA2(CONCAT('1:5:SINT_DESEMBOLSO:SINT_DOC:',2),256),20))))")).toBe(1);
    const d = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => tx(c => contabilizarTx(c, 1, "t", A, ev(10 + i), LAB))));
    expect(d.every(x => x.status === "fulfilled")).toBe(true);                                                                // hechos distintos en paralelo: cada uno el suyo
  });

  it("rechazos y rollback: sin regla, sin cuenta por rol, moneda, importes, descuadre; nada queda a medias", async () => {
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), au: await conteo("auditoria") };
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { tipo: "SINT_SIN_REGLA" }), LAB)), /REGLA_INEXISTENTE/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { moneda: "USD" }), LAB)), /MONEDA_NO_SOPORTADA/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { importes: {} }), LAB)), /IMPORTE_FALTANTE/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { importes: { MONTO: "0.00" } }), LAB)), /IMPORTE_FALTANTE/);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { importes: { MONTO: "1.5" } }), LAB)), /./);                  // formato de importe
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20), {})), /REGLA_INEXISTENTE/);                                    // producción: solo APROBADA
    await rechaza(tx(c => contabilizarTx(c, 1, "t", B, ev(20), LAB)), /REGLA_INEXISTENTE/);                                   // la entidad B no tiene reglas
    const sinCuenta = await tx(c => definirReglaTx(c, 1, B, { tipo: "SINT_DESEMBOLSO", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] }));
    expect(sinCuenta.version).toBe(1);
    await rechaza(tx(c => contabilizarTx(c, 1, "t", B, ev(20), LAB)), /ROL_SIN_CUENTA/);                                       // roles sin cuenta en la entidad B
    await tx(c => definirReglaTx(c, 1, A, { tipo: "SINT_DESCUADRADA", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "OTRO" }] }));
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(20, { tipo: "SINT_DESCUADRADA", importes: { MONTO: "10.00", OTRO: "9.99" } }), LAB)), /PARTIDA_DESCUADRADA/);
    await rechaza(tx(async c => { await contabilizarTx(c, 1, "t", A, ev(21), LAB); throw new Error("falla posterior de la operación económica"); }), /falla posterior/);
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), au: await conteo("auditoria") }).toEqual(antes);       // el rollback deshizo evento, asiento y auditoría
    expect(await conteo("cont_eventos", "origen_id=21")).toBe(0);
  });

  it("período cerrado: no se contabiliza (ni se revierte) y no queda nada; abierto sí", async () => {
    await state.pool!.query(`CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,5,'2026-11-01','2026-11-30','CERRADO'),(1,5,'2026-12-01','2026-12-31','ABIERTO');
      INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,5,'ACTIVO',NOW()) ON DUPLICATE KEY UPDATE estado='ACTIVO', activado_en=NOW();`);
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") };
    await rechaza(tx(c => contabilizarTx(c, 1, "t", A, ev(30, { fecha: "2026-11-15" }), LAB)), /PERIODO_NO_ABIERTO|período no está abierto/);
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") }).toEqual(antes);
    expect((await tx(c => contabilizarTx(c, 1, "t", A, ev(30, { fecha: "2026-12-15" }), LAB))).reutilizado).toBe(false);
  });

  it("reverso: contra-asiento vinculado y exacto, uno por evento, el original intacto; el período cerrado lo bloquea", async () => {
    const orig = await tx(c => contabilizarTx(c, 1, "t", A, ev(40, { fecha: "2026-12-12", importes: { MONTO: "321.09" } }), LAB));
    const snapshotOriginal = JSON.stringify(await q("SELECT * FROM cont_eventos WHERE id=?", [orig.eventoId]));
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", A, { eventoId: orig.eventoId, fecha: "2026-12-12", motivo: "" })), /MOTIVO_REQUERIDO/);
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", A, { eventoId: orig.eventoId, fecha: "2026-12-01", motivo: "Fecha anterior" })), /FECHA_INVALIDA/);
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", A, { eventoId: orig.eventoId, fecha: "2026-11-30", motivo: "Período cerrado" })), /FECHA_INVALIDA/);   // anterior al original
    const rev = await tx(c => reversarEventoTx(c, 1, "autoriza", A, { eventoId: orig.eventoId, fecha: "2026-12-20", motivo: "Anulación autorizada" }));
    expect(rev.reutilizado).toBe(false);
    const e = (await q("SELECT * FROM cont_eventos WHERE id=?", [rev.eventoId]))[0];
    expect(e).toMatchObject({ tipo_evento: "REVERSO", reverso_de_id: orig.eventoId, origen_tipo: "SINT_DOC", origen_id: 40, regla_id: null });
    const det = await q("SELECT cuenta_id, debe, haber FROM cont_asiento_detalle WHERE asiento_id=? ORDER BY id", [rev.asientoId]);
    expect(det.map(d => [Number(d.cuenta_id), String(d.debe), String(d.haber)])).toEqual([[C.prov, "0.00", "321.09"], [C.trans, "321.09", "0.00"]]);
    expect(JSON.stringify(await q("SELECT * FROM cont_eventos WHERE id=?", [orig.eventoId]))).toBe(snapshotOriginal);          // historial intacto
    const rep = await tx(c => reversarEventoTx(c, 1, "autoriza", A, { eventoId: orig.eventoId, fecha: "2026-12-20", motivo: "Anulación autorizada" }));
    expect(rep).toMatchObject({ eventoId: rev.eventoId, reutilizado: true });                                                  // reintento: el mismo reverso
    await rechaza(tx(c => reversarEventoTx(c, 1, "autoriza", A, { eventoId: orig.eventoId, fecha: "2026-12-21", motivo: "Otro intento" })), /contenido diferente|uq_cont_evento/);   // no se revierte dos veces
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", A, { eventoId: rev.eventoId, fecha: "2026-12-22", motivo: "Reversar el reverso" })), /REVERSO_INVALIDO/);
    expect(await conteo("cont_eventos", `reverso_de_id=${orig.eventoId}`)).toBe(1);
    await rechaza(tx(c => reversarEventoTx(c, 1, "t", B, { eventoId: orig.eventoId, fecha: "2026-12-20", motivo: "Otra entidad" })), /EVENTO_INEXISTENTE/);     // aislamiento
    await rechaza(tx(c => reversarEventoTx(c, 2, "t", X, { eventoId: orig.eventoId, fecha: "2026-12-20", motivo: "Otra empresa" })), /EVENTO_INEXISTENTE/);
  });

  it("aislamiento: el evento de A no existe para B ni para otra empresa; la clave se repite sin chocar entre entidades", async () => {
    expect(await conteo("cont_eventos", "entidad_id=6")).toBe(0);
    await state.pool!.query(`INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,6,'PROVEEDORES',${C.provB})`);
    await state.pool!.query(`INSERT INTO cont_cuentas (id,empresa_id,entidad_id,codigo,nombre,tipo) VALUES (62,1,6,'1101','Banco B','Activo')`);
    await state.pool!.query(`INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,6,'BANCOS',62)`);
    const b = await tx(c => contabilizarTx(c, 1, "t", B, ev(1), LAB));                                                         // mismo tipo y origen que A#1, otra entidad
    expect(b.reutilizado).toBe(false);
    expect(await conteo("cont_eventos", "tipo_evento='SINT_DESEMBOLSO' AND origen_id=1")).toBe(2);
    await rechaza(tx(c => contabilizarTx(c, 2, "t", X, ev(1), LAB)), /REGLA_INEXISTENTE/);
    await rechaza(tx(c => asignarRolMotorTx(c, 1, B, "BANCOS", C.otra)), /./);                                                  // cuenta de otra empresa/entidad: la FK compuesta la rechaza
  });

  it("recorrido: el desembolso contabilizado y revertido llega al Mayor y al balance de comprobación, y netea a cero", async () => {
    const bal = await balanceComprobacion(1, 5, { incluirSinMovimiento: false });
    expect(bal.totales.totalDebe).toBe(bal.totales.totalHaber);                                                              // el balance de comprobación cuadra
    const mayor = await libroMayor(1, 5, C.trans);
    expect(JSON.stringify(mayor)).toContain("REVERSO del evento");                                                             // el contra-asiento aparece en el Mayor
    // el evento 40 y su reverso suman cero en tránsito
    const [neto] = await q(`SELECT SUM(d.debe)-SUM(d.haber) AS s FROM cont_asiento_detalle d JOIN cont_eventos e ON e.asiento_id=d.asiento_id WHERE e.empresa_id=1 AND e.entidad_id=5 AND d.cuenta_id=${C.trans} AND (e.origen_id=40 AND e.origen_tipo='SINT_DOC')`);
    expect(String(neto.s)).toBe("0.00");
  });
});
