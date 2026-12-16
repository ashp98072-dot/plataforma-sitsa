import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { guardarPolitica } from "./politica";
import { TIPO_INGRESO_DEVOLUCION, REGLA_INGRESO_SINTETICA } from "./contabilizacion";
import { registrarIngresoDevolucionTx, reversarIngresoDevolucionTx, ORIGEN_DEVOLUCION_CXP } from "./ingresos-devolucion";
import { importarExtracto, resumenConciliacion, listarLineas } from "./conciliacion";
import { conciliarIngresosAutomatico, conciliarIngresoManual, deshacerConciliacionIngreso, historialConciliacionesIngreso, listarIngresos, conciliacionesIngresoDeExtracto } from "./conciliacion-ingresos";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_cing_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Tesorería: conciliación bancaria de INGRESOS (MIL-ACEL-13) / MariaDB desechable", () => {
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("sql/lab-2026-12-motor-contable-migrate.sql", "utf8"));
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_cing_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number, bancoUsd: number;
  const E = (o: number, extra: Record<string, unknown> = {}) => ({ origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: o, cuentaBancariaId: banco, fecha: "2026-12-10", moneda: "GTQ", monto: "250.00", referencia: "DEV-" + o, ...extra });
  const estado = async () => ({ ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), te: await conteo("tes_eventos") });

  it("preparación", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await tx(async c => { await asignarRolMotorTx(c, 1, CA, "PROVEEDORES", await cc(A, "2101")); await asignarRolMotorTx(c, 1, CA, "BANCOS", await cc(A, "1101")); });
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1102','Banco USD','Activo')");
    bancoUsd = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco USD", alias: "Dólares", moneda: "USD" })).id;
    await guardarPolitica(A, U, { contabilizacion: "LABORATORIO" });
  });

  it("sin regla: el ingreso se deshace completo (ni ingreso, ni evento, ni asiento, ni bitácora)", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(1))), /CONTAB_REGLA_INEXISTENTE/);
    expect(await estado()).toEqual(antes);
    await tx(c => definirReglaTx(c, 1, CA, { tipo: TIPO_INGRESO_DEVOLUCION, moneda: "GTQ", estado: "SINTETICA", lineas: REGLA_INGRESO_SINTETICA }));
  });


  // ── Recorrido real: ingreso → extracto sintético → conciliación (automática / manual) → historial → desconciliación → reversión ──
  const csv = (filas: [string, string, string, string][]) => "fecha,descripcion,referencia,monto\n" + filas.map(f => f.join(",")).join("\n");
  const reg = (o: number, extra: Record<string, unknown> = {}) => tx(c => registrarIngresoDevolucionTx(c, A, U, E(o, extra)));
  const snap = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), det: await conteo("cont_asiento_detalle"), ing: await conteo("tes_ingresos_lab") });
  const ingId = async (o: number) => Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_id=?", [o]))[0].id);
  const linId = async (extracto: number, no: number) => Number((await q("SELECT id FROM tes_extracto_lineas WHERE extracto_id=? AND linea_no=?", [extracto, no]))[0].id);
  const estLinea = async (id: number) => String((await q("SELECT estado FROM tes_extracto_lineas WHERE id=?", [id]))[0].estado);
  const concIng = async (id: number) => String((await q("SELECT conciliacion FROM tes_ingresos_lab WHERE id=?", [id]))[0].conciliacion);
  let ext: number, l: number[] = [];

  it("prepara ingresos (250/250/100.50/80 sin referencia/ambiguos 60+60) y el extracto sintético con créditos, un débito y líneas sin ingreso", async () => {
    await reg(11, { referencia: "DEV-11" }); await reg(12, { referencia: "DEV-12" }); await reg(13, { monto: "100.50", referencia: "dev-13" });
    await reg(14, { monto: "80.00", referencia: null }); await reg(15, { monto: "60.00", referencia: "AMB" }); await reg(16, { monto: "60.00", referencia: "AMB" });
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "2000.50", csv: csv([
      ["2026-12-11", "Deposito devolucion", "DEV-11", "250.00"], ["2026-12-11", "Deposito devolucion", "DEV-12", "250.00"], ["2026-12-12", "Deposito minusculas", " DEV-13 ", "100.50"],
      ["2026-12-12", "Deposito sin referencia", "", "80.00"], ["2026-12-12", "Deposito ambiguo", "AMB", "60.00"], ["2026-12-13", "Deposito sin ingreso", "DEV-99", "300.00"], ["2026-12-13", "Cargo bancario", "CB-1", "-40.00"]]) });
    ext = e.id;
    l = [0, ...(await Promise.all([1, 2, 3, 4, 5, 6, 7].map(n => linId(ext, n))))];
    expect(e).toMatchObject({ lineas: 7, pendientes: 7 });
    expect((await listarIngresos(A, { conciliacion: "PENDIENTE" })).filter(x => x.estado === "REGISTRADO").length).toBeGreaterThanOrEqual(6);
  });

  it("automática: concilia SOLO coincidencias inequívocas (monto + referencia normalizada + moneda), deja ambiguas y sin coincidencia, y NO crea eventos ni asientos", async () => {
    const antes = await snap(), te0 = await conteo("tes_eventos", "objeto='INGRESO'");
    const r = await conciliarIngresosAutomatico(A, U, ext);
    expect(r).toMatchObject({ revisadas: 6, conciliadas: 3, sinCoincidencia: 2 });
    expect(r.ambiguas).toHaveLength(1); expect(r.ambiguas[0].lineaId).toBe(l[5]);
    for (const n of [1, 2, 3]) expect(await estLinea(l[n])).toBe("CONCILIADA");
    for (const n of [4, 5, 6, 7]) expect(await estLinea(l[n])).toBe("PENDIENTE");
    for (const o of [11, 12, 13]) expect(await concIng(await ingId(o))).toBe("CONCILIADO");
    for (const o of [14, 15, 16]) expect(await concIng(await ingId(o))).toBe("PENDIENTE");
    expect(await snap()).toEqual(antes);                                                             // sin movimiento ni asiento nuevo
    expect(await conteo("tes_eventos", "objeto='INGRESO'")).toBe(te0 + 3);                           // un evento de auditoría por conciliación
    expect((await q("SELECT tipo, regla, activa FROM tes_conciliaciones_ingreso_lab ORDER BY id")).map(x => `${x.tipo}/${x.regla}/${x.activa}`)).toEqual(Array(3).fill("AUTOMATICA/REGLA_INGRESO_MONTO_REFERENCIA/1"));
    const res = await resumenConciliacion(A, ext);
    expect(res).toMatchObject({ conciliado: "0.00", conciliadoCreditos: "600.50", pendienteLineas: { cantidad: 4, creditos: "440.00", debitos: "40.00" } });
    // Depósitos en tránsito: los ingresos aún sin respaldo del extracto, contados por una vía independiente (el listado), de la cuenta del extracto.
    const enTransito = (await listarIngresos(A, { conciliacion: "PENDIENTE", cuentaBancariaId: banco })).filter(x => x.estado === "REGISTRADO");
    expect(enTransito.length).toBeGreaterThanOrEqual(3);
    expect(res.ingresosEnTransito).toEqual({ cantidad: enTransito.length, total: enTransito.reduce((s, x) => s + Number(x.monto), 0).toFixed(2) });
    expect((await conciliacionesIngresoDeExtracto(A, ext))[l[1]]).toMatchObject({ ingresoId: await ingId(11) });
  });

  it("reintento y ejecuciones concurrentes de la automática: idempotente, sin doble conciliación", async () => {
    const antes = await snap(), n0 = await conteo("tes_conciliaciones_ingreso_lab");
    const rs = await Promise.all(Array.from({ length: 4 }, () => conciliarIngresosAutomatico(A, U, ext).then(x => x, (e: unknown) => e)));
    for (const r of rs) expect((r as { conciliadas?: number }).conciliadas, String(r)).toBe(0);
    expect(await conteo("tes_conciliaciones_ingreso_lab")).toBe(n0); expect(await snap()).toEqual(antes);
  });

  it("manual: acepta referencia distinta (L4 ↔ ingreso 14) y registra tipo MANUAL con motivo; rechaza monto distinto, débito, línea o ingreso ya conciliados, ingreso de otra cuenta, ingreso inexistente", async () => {
    const antes = await snap();
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[6], ingresoId: await ingId(14) }), /MONTO_DISTINTO/);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[7], ingresoId: await ingId(14) }), /LINEA_NO_ES_CREDITO/);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[1], ingresoId: await ingId(14) }), /LINEA_YA_CONCILIADA/);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[4], ingresoId: await ingId(11) }), /INGRESO_YA_CONCILIADO|MONTO_DISTINTO/);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[4], ingresoId: 99999 }), /NO_ENCONTRADO/);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[4] }), /CAMPO_INVALIDO/);
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1103','Banco 2','Activo')");
    const banco2 = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1103"), banco: "Banco 2", alias: "Secundaria", moneda: "GTQ" })).id;
    await reg(17, { monto: "80.00", referencia: "OTRA", cuentaBancariaId: banco2 });
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[4], ingresoId: await ingId(17) }), /CUENTA_DISTINTA/);
    const antes2 = await snap();
    expect(antes2.ing).toBe(antes.ing + 1);
    const r = await conciliarIngresoManual(A, U, { lineaId: l[4], ingresoId: await ingId(14), motivo: "Depósito sin referencia confirmado con el banco" });
    expect(r.conciliacionId).toBeGreaterThan(0);
    expect(await estLinea(l[4])).toBe("CONCILIADA"); expect(await concIng(await ingId(14))).toBe("CONCILIADO");
    expect(await snap()).toEqual(antes2);
    const h = await historialConciliacionesIngreso(A, { ingresoId: await ingId(14) });
    expect(h).toEqual([expect.objectContaining({ tipo: "MANUAL", regla: null, activa: true, motivo: "Depósito sin referencia confirmado con el banco" })]);
  });

  it("la ambigüedad se resuelve manualmente: una línea ↔ un ingreso; el otro ingreso queda pendiente; una línea ya conciliada no admite un segundo ingreso", async () => {
    await conciliarIngresoManual(A, U, { lineaId: l[5], ingresoId: await ingId(15) });
    expect(await concIng(await ingId(16))).toBe("PENDIENTE");
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[5], ingresoId: await ingId(16) }), /LINEA_YA_CONCILIADA/);
  });

  it("protección: un ingreso CONCILIADO real no se revierte (la guarda ya no depende de marcar el estado a mano)", async () => {
    const antes = await snap();
    await rechaza(tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 11, motivo: "Devolución anulada" })), /INGRESO_CONCILIADO/);
    expect(await snap()).toEqual(antes);
    expect((await q("SELECT estado FROM tes_ingresos_lab WHERE origen_id=11"))[0].estado).toBe("REGISTRADO");
  });

  it("desconciliación controlada: exige motivo, conserva el historial (activa NULL), libera línea e ingreso, no toca asientos y no se repite", async () => {
    const [k] = await historialConciliacionesIngreso(A, { ingresoId: await ingId(11) });
    const antes = await snap();
    await rechaza(deshacerConciliacionIngreso(A, U, k.id, {}), /CAMPO_INVALIDO|Motivo/);
    await rechaza(deshacerConciliacionIngreso(A, U, 99999, { motivo: "Conciliación errónea" }), /NO_ENCONTRADO/);
    expect(await estLinea(l[1])).toBe("CONCILIADA");
    await deshacerConciliacionIngreso(A, U, k.id, { motivo: "Conciliación errónea" });
    expect(await estLinea(l[1])).toBe("PENDIENTE"); expect(await concIng(await ingId(11))).toBe("PENDIENTE");
    expect(await snap()).toEqual(antes);
    const h = await historialConciliacionesIngreso(A, { ingresoId: await ingId(11) });
    expect(h).toEqual([expect.objectContaining({ id: k.id, activa: false, motivoDeshacer: "Conciliación errónea", deshechoPor: 91 })]);
    await rechaza(deshacerConciliacionIngreso(A, U, k.id, { motivo: "Otra vez" }), /TRANSICION_INVALIDA/);
    expect((await q("SELECT accion, estado_anterior a, estado_nuevo n, motivo FROM tes_eventos WHERE objeto='INGRESO' AND objeto_id=? ORDER BY id", [await ingId(11)])).map(x => `${x.accion}:${x.a ?? ""}>${x.n ?? ""}`)).toEqual(["REGISTRAR:>", "CONCILIAR_AUTO:PENDIENTE>CONCILIADO", "DESCONCILIAR:CONCILIADO>PENDIENTE"]);
  });

  it("tras desconciliar: se puede revertir (un solo contra-asiento) y el ingreso revertido ya no se concilia; se puede reconciliar otro ingreso en la línea liberada", async () => {
    const ev0 = await conteo("cont_eventos");
    await tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 11, motivo: "Devolución anulada", fecha: "2026-12-12" }));
    expect(await conteo("cont_eventos")).toBe(ev0 + 1);
    await rechaza(conciliarIngresoManual(A, U, { lineaId: l[1], ingresoId: await ingId(11) }), /TRANSICION_INVALIDA/);
    expect(await estLinea(l[1])).toBe("PENDIENTE");
    await reg(18, { referencia: "DEV-11" });                       // nuevo ingreso por 250 con la referencia de la línea liberada
    const r = await conciliarIngresosAutomatico(A, U, ext);
    expect(r.conciliadas).toBe(1); expect(await estLinea(l[1])).toBe("CONCILIADA");
    expect((await historialConciliacionesIngreso(A)).filter(x => x.activa === false)).toHaveLength(1);
  });

  it("atomicidad: si la bitácora falla a mitad de la conciliación, nada queda (ni conciliación, ni línea, ni ingreso)", async () => {
    await reg(19, { monto: "75.00", referencia: "ATOM" });
    const e2 = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "2000.50", saldoFinal: "2075.50", csv: csv([["2026-12-14", "Deposito", "ATOM", "75.00"]]) });
    const lin = await linId(e2.id, 1), ing = await ingId(19);
    await state.pool!.query("CREATE TRIGGER trg_falla_conc BEFORE INSERT ON tes_eventos FOR EACH ROW BEGIN IF NEW.accion IN ('CONCILIAR','CONCILIAR_AUTO') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='falla simulada'; END IF; END");
    try {
      await rechaza(conciliarIngresoManual(A, U, { lineaId: lin, ingresoId: ing }), /falla simulada/);
      await rechaza(conciliarIngresosAutomatico(A, U, e2.id), /falla simulada/);
    } finally { await state.pool!.query("DROP TRIGGER IF EXISTS trg_falla_conc"); }
    expect(await estLinea(lin)).toBe("PENDIENTE"); expect(await concIng(ing)).toBe("PENDIENTE"); expect(await conteo("tes_conciliaciones_ingreso_lab", `ingreso_id=${ing}`)).toBe(0);
    expect((await conciliarIngresosAutomatico(A, U, e2.id)).conciliadas).toBe(1);                // y sin la falla, funciona
  });

  it("concurrencia: 6 conciliaciones manuales de la misma línea → exactamente 1; conciliar contra revertir el mismo ingreso → resultado consistente; registrar ingresos mientras se concilia → sin deadlock", async () => {
    await reg(21, { monto: "33.00", referencia: "CC1" }); await reg(22, { monto: "44.00", referencia: "CC2" });
    const e3 = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "2075.50", saldoFinal: "2152.50", csv: csv([["2026-12-15", "Dep", "CC1", "33.00"], ["2026-12-15", "Dep", "CC2", "44.00"]]) });
    const [la, lb] = [await linId(e3.id, 1), await linId(e3.id, 2)];
    const ok = await Promise.all(Array.from({ length: 6 }, async () => conciliarIngresoManual(A, U, { lineaId: la, ingresoId: await ingId(21) }).then(x => "ok", (e: { codigo?: string; code?: string }) => e.codigo ?? e.code ?? String(e))));
    expect(ok.filter(x => x === "ok")).toHaveLength(1);
    expect(ok.filter(x => x !== "ok").every(x => ["LINEA_YA_CONCILIADA", "INGRESO_YA_CONCILIADO"].includes(x)), JSON.stringify(ok)).toBe(true);
    expect(await conteo("tes_conciliaciones_ingreso_lab", `ingreso_id=${await ingId(21)} AND activa=1`)).toBe(1);
    // conciliar vs revertir el ingreso 22: gana uno solo, el otro se rechaza y el estado final es coherente
    const [rc, rr] = await Promise.all([
      conciliarIngresoManual(A, U, { lineaId: lb, ingresoId: await ingId(22) }).then(() => "conciliado", (e: { codigo?: string }) => e.codigo ?? String(e)),
      tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 22, motivo: "Devolución anulada", fecha: "2026-12-15" })).then(() => "revertido", (e: { codigo?: string; code?: string }) => e.codigo ?? e.code ?? String(e)),
    ]);
    const fin = (await q("SELECT estado, conciliacion FROM tes_ingresos_lab WHERE origen_id=22"))[0];
    if (rc === "conciliado") { expect(rr).toBe("INGRESO_CONCILIADO"); expect(fin).toMatchObject({ estado: "REGISTRADO", conciliacion: "CONCILIADO" }); }
    else { expect(rr).toBe("revertido"); expect(rc).toBe("TRANSICION_INVALIDA"); expect(fin).toMatchObject({ estado: "REVERTIDO", conciliacion: "PENDIENTE" }); expect(await estLinea(lb)).toBe("PENDIENTE"); }
    const mix = await Promise.all([...Array.from({ length: 4 }, (_, k) => reg(30 + k, { monto: "10.00", referencia: "MIX" + k }).then(x => x, e => e)), conciliarIngresosAutomatico(A, U, e3.id).then(x => x, e => e), conciliarIngresosAutomatico(A, U, ext).then(x => x, e => e)]);
    for (const r of mix) expect((r as { code?: string }).code ?? "", String(r)).not.toBe("ER_LOCK_DEADLOCK");
    expect(await conteo("tes_ingresos_lab", "origen_id BETWEEN 30 AND 33")).toBe(4);
  });

  it("aislamiento: otra entidad de la misma empresa y otra empresa no ven ni concilian ingresos ajenos", async () => {
    const antes = await snap();
    const lin = await linId(ext, 2), ing = await ingId(12);
    await rechaza(conciliarIngresoManual(B, U, { lineaId: lin, ingresoId: ing }), /NO_ENCONTRADO/);
    await rechaza(conciliarIngresoManual({ empresaId: 2, entidadId: 20 }, U, { lineaId: lin, ingresoId: ing }), /NO_ENCONTRADO/);
    await rechaza(conciliarIngresosAutomatico(B, U, ext), /NO_ENCONTRADO/);
    await rechaza(deshacerConciliacionIngreso(B, U, (await historialConciliacionesIngreso(A))[0].id, { motivo: "Intento ajeno" }), /NO_ENCONTRADO/);
    expect(await listarIngresos(B)).toEqual([]); expect(await historialConciliacionesIngreso(B)).toEqual([]); expect(await conciliacionesIngresoDeExtracto(B, ext)).toEqual({});
    expect((await listarLineas(A, ext)).length).toBe(7);
    expect(await snap()).toEqual(antes);
  });
});
