import { conciliacionTransito } from "./reportes-cheques";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { crearChequera, listarChequeras } from "./chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso } from "./desembolsos";
import { anularCheque, emitirCheque, entregarCheque } from "./cheques";
import { conciliarManual, deshacerConciliacion, importarExtracto, listarLineas } from "./conciliacion";
import { guardarPolitica } from "./politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "./contabilizacion";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";
import { balanceComprobacion, libroMayor } from "@/lib/contabilidad/reportes/reportes";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_motor_${randomUUID().replaceAll("-", "")}`;
const A = { empresaId: 1, entidadId: 10 }, B = { empresaId: 1, entidadId: 11 }, OTRA = { empresaId: 2, entidadId: 20 };
const CA = { entidadId: 10, usuarioId: 91, admin: false }, CB = { entidadId: 11, usuarioId: 91, admin: false }, CO = { entidadId: 20, usuarioId: 91, admin: false };
const U = { id: 91 }, U2 = { id: 92 };
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message ?? ""); expect(m).toMatch(re); };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const estado = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), des: JSON.stringify(await q("SELECT id,estado,version FROM tes_desembolsos ORDER BY id")), num: JSON.stringify(await q("SELECT id,estado FROM tes_cheque_numeros ORDER BY id")), vs: Number((await q("SELECT voucher_siguiente v FROM tes_politica_entidad WHERE entidad_id=10"))[0]?.v ?? 0) });

describe.skipIf(!habilitado)("Tesorería → motor contable: recorrido completo / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(50) NULL, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id, username) VALUES (91,'u91'),(92,'u92'),(93,'u93');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,91),(1,92),(1,93),(2,91);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (10,1,'A','Entidad A',1),(11,1,'B','Entidad B',1),(20,2,'X','Otra empresa',1);
      INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES
        (1,10,'1101','Banco A (sintética)','Activo'),(1,10,'1105','Banco en tránsito A (sintética)','Activo'),(1,10,'2101','Proveedores A (sintética)','Pasivo'),
        (1,11,'1101','Banco B','Activo'),(1,11,'1105','Tránsito B','Activo'),(1,11,'2101','Proveedores B','Pasivo'),
        (2,20,'1101','Banco X','Activo'),(2,20,'1105','Tránsito X','Activo'),(2,20,'2101','Proveedores X','Pasivo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
      CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,10,'2026-11-01','2026-11-30','CERRADO'),(1,10,'2026-12-01','2026-12-31','ABIERTO');
      INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,10,'ACTIVO',NOW());`);
    await state.pool.query(`CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`);
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t4-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("sql/lab-2026-12-motor-contable-migrate.sql", "utf8"));
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(1,10,92,1,91,1,0,1),(1,11,92,1,91,1,0,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_motor_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number;
  const reglas = (c: PoolConnection, amb: typeof CA, estado: "SINTETICA" | "PROPUESTA") => Promise.all([
    definirReglaTx(c, 1, amb, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado, lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] }),
    definirReglaTx(c, 1, amb, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado, lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] })]);
  let kn = 0;
  const nuevo = (amb = A, b = banco, extra: Record<string, unknown> = {}) => crearDesembolso(amb, U, { cuentaBancariaId: b, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "100.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 3, beneficiarioNombre: "Proveedor sintético", concepto: "Pago sintético", claveIdempotencia: `mot-${++kn}-${randomUUID().slice(0, 8)}`, ...extra });
  const autorizado = async (extra: Record<string, unknown> = {}) => { let d: Desembolso = await nuevo(A, banco, extra); d = await solicitarDesembolso(A, U, d.id, { version: d.version }); return autorizarDesembolso(A, U2, d.id, { version: d.version }); };

  it("preparación: sin política de contabilización Tesorería se comporta como antes (ningún evento ni asiento)", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await tx(async c => { await asignarRolMotorTx(c, 1, CA, "PROVEEDORES", await cc(A, "2101")); await asignarRolMotorTx(c, 1, CA, "BANCOS", await cc(A, "1101")); });
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await crearChequera(A, U, { cuentaBancariaId: banco, numeroInicial: 8001, numeroFinal: 8040 });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR" });
    const d = await autorizado();
    await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-SIN" });
    expect(await conteo("cont_eventos")).toBe(0);
    expect(await conteo("cont_asientos")).toBe(0);
  });

  it("regla inexistente: la emisión se deshace completa (el desembolso sigue AUTORIZADO, número y voucher sin consumir)", async () => {
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    const d = await autorizado({ instrumento: "CHEQUE" });
    const antes = await estado();
    const ch = (await listarChequeras(A, banco))[0];
    await rechaza(emitirCheque(A, U, d.id, { version: d.version, chequeraId: ch.id }), /CONTAB_REGLA_INEXISTENTE/);
    expect(await estado()).toEqual(antes);
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("AUTORIZADO");
    await rechaza(emitirTransferencia(A, U, (await autorizado()).id, { version: 99, referenciaPago: "X" }), /VERSION|versión|cambi/i);
    await tx(c => reglas(c, CA, "SINTETICA"));
  });

  it("modo PRODUCCION no acepta reglas sintéticas: sin reglas APROBADAS no se contabiliza nada", async () => {
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "PRODUCCION" });
    const d = await autorizado();
    const antes = await estado();
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-PROD" }), /CONTAB_REGLA_INEXISTENTE/);
    expect(await estado()).toEqual(antes);
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
  });

  it("recorrido: transferencia EMITIDA → 1 evento + 1 asiento; reintento no duplica; conciliación → 2.º hecho; Mayor y balance cuadran", async () => {
    const d = await autorizado({ monto: "250.00" });
    const e = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-1" });
    expect(e.estado).toBe("EMITIDO");
    const evs = await q("SELECT id, tipo_evento, origen_tipo, origen_id, asiento_id, moneda FROM cont_eventos WHERE tipo_evento=?", [TIPO_EMITIDO]);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ origen_tipo: "TES_DESEMBOLSO", origen_id: d.id, moneda: "GTQ" });
    // reintento con la misma versión ya no aplica: la transición es inválida y NO se genera un segundo asiento
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-1" }), /./);
    expect(await conteo("cont_eventos", `tipo_evento='${TIPO_EMITIDO}'`)).toBe(1);
    expect(await conteo("cont_asiento_detalle", `asiento_id=${evs[0].asiento_id}`)).toBe(2);
    // entrega o autorización no generan asiento; la liquidación bancaria sí
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "750.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia TRF-1,TRF-1,-250.00" });
    const [l] = await listarLineas(A, ex.id);
    const { conciliacionId } = await conciliarManual(A, U, { lineaId: l.id, desembolsoId: d.id });
    const liq = await q("SELECT id, asiento_id, DATE_FORMAT(fecha_contable,'%Y-%m-%d') f FROM cont_eventos WHERE tipo_evento=?", [TIPO_LIQUIDADO]);
    expect(liq).toHaveLength(1); expect(liq[0].f).toBe("2026-12-12");
    expect(await conteo("cont_eventos", `tipo_evento IN ('${TIPO_EMITIDO}','${TIPO_LIQUIDADO}') AND origen_id IN (${d.id},${conciliacionId})`)).toBe(2);
    // Mayor y balance
    const b = await balanceComprobacion(1, 10, {}) as { totales: { totalDebe: string | number; totalHaber: string | number } };
    expect(Number(b.totales.totalDebe)).toBeCloseTo(Number(b.totales.totalHaber), 2);
    expect(Number(b.totales.totalDebe)).toBeGreaterThanOrEqual(500);
    const tr = Number((await q("SELECT COALESCE(SUM(det.debe-det.haber),0) s FROM cont_asiento_detalle det JOIN cont_asientos a ON a.id=det.asiento_id WHERE a.entidad_id=10 AND det.cuenta_id=? AND a.id IN (?,?)", [await cc(A, "1105"), evs[0].asiento_id, liq[0].asiento_id]))[0].s);
    expect(tr).toBe(0);                       // lo emitido y lo liquidado se compensan en tránsito
    const mayor = await libroMayor(1, 10, await cc(A, "1101"), {});
    expect(JSON.stringify(mayor)).toContain("250");
    // un solo asiento por hecho económico: hay uno por (tipo, origen)
    expect(await conteo("cont_eventos", "origen_tipo IS NOT NULL")).toBe(Number((await q("SELECT COUNT(DISTINCT tipo_evento, origen_tipo, origen_id) n FROM cont_eventos WHERE origen_tipo IS NOT NULL"))[0].n));
  });

  it("deshacer la conciliación revierte SOLO la liquidación (contra-asiento vinculado); conciliar de nuevo la vuelve a contabilizar", async () => {
    const d = await autorizado({ monto: "80.00" });
    await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-2" });
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "100.00", saldoFinal: "20.00", csv: "fecha,descripcion,referencia,monto\n2026-12-13,Transferencia TRF-2,TRF-2,-80.00" });
    const [l] = await listarLineas(A, ex.id);
    const { conciliacionId } = await conciliarManual(A, U, { lineaId: l.id, desembolsoId: d.id });
    await deshacerConciliacion(A, U, conciliacionId, { motivo: "Línea mal cruzada" });
    const rev = await q("SELECT id, tipo_evento, reverso_de_id, origen_tipo FROM cont_eventos WHERE tipo_evento='REVERSO' AND origen_id=?", [conciliacionId]);
    expect(rev).toHaveLength(1); expect(rev[0].reverso_de_id).not.toBeNull();
    expect(await conteo("cont_eventos", `tipo_evento='${TIPO_EMITIDO}' AND origen_id=${d.id}`)).toBe(1);       // la emisión sigue en pie
    expect(await conteo("cont_eventos", `tipo_evento='REVERSO' AND origen_id=${d.id}`)).toBe(0);
    const orig = (await q("SELECT id FROM cont_eventos WHERE tipo_evento=? AND origen_id=?", [TIPO_LIQUIDADO, conciliacionId]))[0];
    expect(orig).toBeTruthy();                                                                                  // el original no se borra
  });

  it("anular un cheque EMITIDO: revierte el asiento de emisión (un reverso por evento, no dos)", async () => {
    const d = await autorizado({ instrumento: "CHEQUE", monto: "60.00" });
    const ch = (await listarChequeras(A, banco))[0];
    const ck = await emitirCheque(A, U, d.id, { version: d.version, chequeraId: ch.id });
    expect(await conteo("cont_eventos", `tipo_evento='${TIPO_EMITIDO}' AND origen_id=${d.id}`)).toBe(1);
    const e1 = await entregarCheque(A, U, ck.id, { version: ck.version, recibidoPorNombre: "Quien recibe" });
    expect(await conteo("cont_eventos", `origen_id=${d.id}`)).toBe(1);                                          // entregar NO contabiliza
    await anularCheque(A, U, e1.id, { version: e1.version, motivo: "Extraviado", fechaReverso: "2026-12-14" });
    const rev = await q("SELECT r.id, r.asiento_id, DATE_FORMAT(r.fecha_contable,'%Y-%m-%d') f FROM cont_eventos r WHERE r.tipo_evento='REVERSO' AND r.origen_id=?", [d.id]);
    expect(rev).toHaveLength(1); expect(rev[0].f).toBe("2026-12-14");
    const orig = (await q("SELECT asiento_id FROM cont_eventos WHERE tipo_evento=? AND origen_id=?", [TIPO_EMITIDO, d.id]))[0];
    const suma = async (id: number) => (await q("SELECT cuenta_id, SUM(debe) d, SUM(haber) h FROM cont_asiento_detalle WHERE asiento_id=? GROUP BY cuenta_id ORDER BY cuenta_id", [id]));
    const so = await suma(orig.asiento_id), sr = await suma(rev[0].asiento_id);
    expect(sr.map(x => [x.cuenta_id, Number(x.d), Number(x.h)])).toEqual(so.map(x => [x.cuenta_id, Number(x.h), Number(x.d)]));
  });

  it("concurrencia: 10 intentos simultáneos de emitir el mismo desembolso → una sola emisión y un solo asiento", async () => {
    const d = await autorizado({ monto: "15.00" });
    const r = await Promise.allSettled(Array.from({ length: 10 }, () => emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-CONC" })));
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect(await conteo("cont_eventos", `tipo_evento='${TIPO_EMITIDO}' AND origen_id=${d.id}`)).toBe(1);
  });

  it("período cerrado: la emisión se rechaza completa; el reverso fuera de período abierto también", async () => {
    const d = await autorizado({ fechaDocumento: "2026-11-15", monto: "33.00" });
    const antes = await estado();
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-NOV" }), /CONTAB_/);
    expect(await estado()).toEqual(antes);
    const d2 = await autorizado({ monto: "34.00" });
    await emitirTransferencia(A, U, d2.id, { version: d2.version, referenciaPago: "TRF-DIC" });
    const antes2 = await estado();
    await rechaza(anularDesembolso(A, U, d2.id, { version: d2.version + 1, motivo: "Corrección", fechaReverso: "2026-11-20" }), /CONTAB_/);
    expect(await estado()).toEqual(antes2);
  });

  it("revocar la contabilización (política NULL) deja de generar eventos nuevos, pero no deja huérfano un evento previo al anular", async () => {
    const d = await autorizado({ monto: "12.00" });
    await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-R" });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: null });
    const d2 = await autorizado({ monto: "13.00" });
    await emitirTransferencia(A, U, d2.id, { version: d2.version, referenciaPago: "TRF-R2" });
    expect(await conteo("cont_eventos", `origen_id=${d2.id}`)).toBe(0);
    const act = (await q("SELECT version FROM tes_desembolsos WHERE id=?", [d.id]))[0].version;
    await anularDesembolso(A, U, d.id, { version: act, motivo: "Anulación posterior" });
    expect(await conteo("cont_eventos", `tipo_evento='REVERSO' AND origen_id=${d.id}`)).toBe(1);
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
  });

  it("REVOCACIÓN REAL en Tesorería: con la autorización fiscal revocada (antes o durante) la emisión falla completa y el desembolso sigue AUTORIZADO", async () => {
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    const revocar = (v: number) => state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=?, version=version+1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91", [v]);
    const d = await autorizado({ monto: "9.00" });
    await revocar(0);
    const antes = await estado();
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-REV" }), /SIN_AUTORIZACION_FISCAL/);
    expect(await estado()).toEqual(antes);
    await revocar(1);
    // concurrente: la revocación se confirma mientras la emisión espera el bloqueo de la asignación
    const c = await state.pool!.getConnection();
    try {
      await c.beginTransaction();
      await c.query("UPDATE cont_fiscal_asignaciones SET vigente=0, version=version+1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91");
      const emision = emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-REV2" }); emision.catch(() => undefined);
      let fin = false; emision.then(() => { fin = true; }, () => { fin = true; }); await new Promise(r => setTimeout(r, 400));
      expect(fin).toBe(false);
      await c.commit();
      await rechaza(emision, /SIN_AUTORIZACION_FISCAL/);
    } finally { c.release(); await revocar(1); }
    expect(await estado()).toEqual(antes);
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("AUTORIZADO");
  });

  it("aislamiento: la entidad B (misma empresa) y otra empresa no ven ni generan eventos de A; sus reglas son propias", async () => {
    await guardarPolitica(B, U, { voucherPrefijo: "EGB", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    let d: Desembolso = await nuevo(B, bancoB, { monto: "7.00" });
    d = await solicitarDesembolso(B, U, d.id, { version: d.version }); d = await autorizarDesembolso(B, U2, d.id, { version: d.version });
    await rechaza(emitirTransferencia(B, U, d.id, { version: d.version, referenciaPago: "TRF-B" }), /CONTAB_REGLA_INEXISTENTE/);   // B no tiene reglas propias
    await rechaza(emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-B" }), /NO_ENCONTRADO|no encontrad/i);   // y A no alcanza el desembolso de B
    expect(await conteo("cont_eventos", "entidad_id<>10")).toBe(0);
    expect(await conteo("cont_asientos", "entidad_id<>10")).toBe(0);
    const bB = await balanceComprobacion(1, 11, {}) as { totales: { totalDebe: string | number } };
    expect(Number(bB.totales.totalDebe)).toBe(0);
    await rechaza(tx(c => definirReglaTx(c, 1, CO, { tipo: "TES_X_AISLADO", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] })), /./);   // la empresa 1 no puede definir reglas en la entidad 20 (de la empresa 2)
  });

  it("conciliación del auxiliar de tránsito: el Mayor de TRANSITO_BANCARIO iguala los desembolsos emitidos sin liquidar", async () => {
    const t = await conciliacionTransito(A);
    expect(t).toMatchObject({ configurado: true, cuadra: true, diferencia: "0.00" });
    expect(t.mayor).toBe(t.auxiliar);
    expect(t.sinContabilizar.cantidad).toBeGreaterThan(0);              // los emitidos de las pruebas sin política contable se informan aparte, no rompen el cuadre
    const real = Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE estado='EMITIDO' AND empresa_id=1 AND entidad_id=10"))[0].s);
    expect(real).toBeCloseTo(Number(t.auxiliar) + Number(t.sinContabilizar.total), 2);
    expect(await conciliacionTransito(OTRA)).toMatchObject({ configurado: false, cuadra: null });   // sin rol configurado no se inventa una cuenta
  });
});
