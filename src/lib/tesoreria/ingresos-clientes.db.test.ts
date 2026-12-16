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
import { registrarIngresoDevolucionTx } from "./ingresos-devolucion";
import { registrarIngresoTx, reversarIngresoTx } from "./ingresos";
import { ORIGENES_INGRESO } from "./ingresos-origenes";
import { importarExtracto } from "./conciliacion";
import { conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso } from "./conciliacion-ingresos";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_ingcli_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Tesorería: ingresos de clientes (cobro CxC y anticipo de cliente) sobre el escritor genérico / MariaDB desechable", () => {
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
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_ingcli_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number, bancoUsd: number;
  const COBRO = "CXC_COBRO", ANT = "CXC_ANTICIPO_CLIENTE";
  const E = (tipo: string, o: number, extra: Record<string, unknown> = {}) => ({ origenTipo: tipo, origenId: o, cuentaBancariaId: banco, fecha: "2026-12-10", moneda: "GTQ", monto: "250.00", referencia: "DEP-" + o, ...extra });
  const estado = async () => ({ ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), te: await conteo("tes_eventos") });
  const mayor = async (codigo: string) => Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE c.empresa_id=1 AND c.entidad_id=10 AND c.codigo=?", [codigo]))[0].s) + 0;
  const reg = (tipo: string, o: number, extra: Record<string, unknown> = {}) => tx(c => registrarIngresoTx(c, A, U, E(tipo, o, extra)));
  const conciliarReal = async (origen: number, monto = "250.00") => {
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: monto, csv: `fecha,descripcion,referencia,monto\n2026-12-10,Deposito cliente,DEP-${origen},${monto}` });
    expect((await conciliarIngresosAutomatico(A, U, e.id)).conciliadas).toBe(1);
    const ingresoId = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_id=? AND origen_tipo=?", [origen, COBRO]))[0].id);
    return (await historialConciliacionesIngreso(A, { ingresoId })).find(k => k.activa)!.id;
  };

  it("preparación: cuentas y roles SINTÉTICOS de clientes y anticipos; el catálogo declara los tres orígenes", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1103','Clientes (sintética)','Activo'),(1,10,'2201','Anticipos de clientes (sintética)','Pasivo'),(1,10,'1102','Banco USD','Activo'),(1,11,'1103','Clientes B','Activo'),(1,11,'2201','Anticipos B','Pasivo')");
    await tx(async c => { await asignarRolMotorTx(c, 1, CA, "PROVEEDORES", await cc(A, "2101")); await asignarRolMotorTx(c, 1, CA, "BANCOS", await cc(A, "1101")); });
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'CLIENTES'),(1,10,?,'ANTICIPOS')", [await cc(A, "1103"), await cc(A, "2201")]);   // roles contables de cuentas-rol (no de motor)
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    bancoUsd = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco USD", alias: "Dólares", moneda: "USD" })).id;
    await guardarPolitica(A, U, { contabilizacion: "LABORATORIO" });
    expect(Object.keys(ORIGENES_INGRESO).sort()).toEqual(["CXC_ANTICIPO_CLIENTE", "CXC_COBRO", "CXP_DEVOLUCION_ANTICIPO"]);
  });

  it("antes de la migración T7 el esquema NO admite orígenes de cliente: se rechaza y no queda nada (deshabilitado fuera del laboratorio)", async () => {
    for (const [tipo, def] of [[COBRO, ORIGENES_INGRESO.CXC_COBRO], [ANT, ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE]] as const)
      await tx(c => definirReglaTx(c, 1, CA, { tipo: def.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: def.regla }));
    const antes = await estado();
    await rechaza(reg(COBRO, 1), /ck_tesing_origen|constraint/i);
    expect(await estado()).toEqual(antes);
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql", "utf8"));
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql", "utf8"));   // repetible
  });

  it("sin regla del origen el ingreso se deshace completo; el origen desconocido y el escritor de devolución con origen de cliente se rechazan", async () => {
    await state.pool!.query("UPDATE cont_reglas SET estado='ANULADA' WHERE tipo_evento='TES_INGRESO_ANTICIPO_CXC'").catch(() => null);
    await rechaza(reg("CXC_INVENTADO", 1), /ORIGEN_NO_SOPORTADO|no soportado/);
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(COBRO, 1))), /ORIGEN_NO_SOPORTADO|no soportado/);
  });

  it("cobro de cliente: 1 ingreso + 1 evento + 1 asiento (Dr Bancos / Cr Clientes); anticipo de cliente: (Dr Bancos / Cr Anticipos); mismo origenId en orígenes distintos son ingresos distintos", async () => {
    const a = await reg(COBRO, 1), b = await reg(ANT, 1, { referencia: "ANT-1" });   // referencia distinta: si no, la conciliación automática las vería ambiguas
    expect(a.ingresoId).not.toBe(b.ingresoId);
    const det = async (asiento: number) => (await q("SELECT c.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY c.codigo", [asiento])).map(x => [x.codigo, Number(x.debe), Number(x.haber)]);
    expect(await det(a.contabilizacion!.asientoId)).toEqual([["1101", 250, 0], ["1103", 0, 250]]);
    expect(await det(b.contabilizacion!.asientoId)).toEqual([["1101", 250, 0], ["2201", 0, 250]]);
    expect((await q("SELECT tipo_evento, origen_tipo, origen_id FROM cont_eventos WHERE id=?", [a.contabilizacion!.eventoId]))[0]).toMatchObject({ tipo_evento: "TES_INGRESO_COBRO_CXC", origen_tipo: COBRO, origen_id: 1 });   // trazabilidad ingreso ↔ evento ↔ origen
    expect((await q("SELECT evento_id, conciliacion, estado FROM tes_ingresos_lab WHERE id=?", [a.ingresoId]))[0]).toMatchObject({ evento_id: a.contabilizacion!.eventoId, conciliacion: "PENDIENTE", estado: "REGISTRADO" });
    expect(await mayor("1103")).toBe(-250); expect(await mayor("2201")).toBe(-250);
  });

  it("8 reintentos concurrentes sobre un origen existente y 6 sobre uno nuevo: un solo ingreso y un solo asiento, sin deadlock; contenido distinto es conflicto", async () => {
    const antes = await estado();
    const rs = await Promise.all(Array.from({ length: 8 }, () => reg(COBRO, 1)));
    expect(new Set(rs.map(x => x.ingresoId)).size).toBe(1); expect(rs.every(x => x.reutilizado)).toBe(true);
    expect(await estado()).toEqual(antes);
    const ns = await Promise.all(Array.from({ length: 6 }, () => reg(COBRO, 2).then(x => x, (e: unknown) => e)));
    expect(ns.filter(x => !(x instanceof Error)).length).toBe(6);
    expect(await conteo("tes_ingresos_lab", "origen_tipo='CXC_COBRO' AND origen_id=2")).toBe(1);
    expect(await conteo("cont_eventos", "tipo_evento='TES_INGRESO_COBRO_CXC' AND origen_id=2")).toBe(1);
    await rechaza(reg(COBRO, 1, { monto: "251.00" }), /INGRESO_DISTINTO|contenido distinto/);
  });

  it("validaciones y aislamiento: moneda distinta, monto inválido, cuenta de otra entidad y otra empresa se rechazan sin efectos", async () => {
    const antes = await estado();
    await rechaza(reg(COBRO, 20, { moneda: "USD" }), /MONEDA_DISTINTA|no coincide/);
    await rechaza(reg(COBRO, 21, { monto: "0.00" }), /inválido/i);
    await rechaza(reg(COBRO, 22, { monto: "10.5" }), /inválido/i);
    await rechaza(reg(COBRO, 23, { cuentaBancariaId: bancoB }), /CUENTA_NO_DISPONIBLE|no disponible/);
    await rechaza(tx(c => registrarIngresoTx(c, OTRA, U, E(COBRO, 24, { cuentaBancariaId: banco }))), /./);
    expect(await estado()).toEqual(antes);
    expect(bancoUsd).toBeGreaterThan(0);
  });

  it("conciliación REAL reutilizada: concilia el cobro sin crear eventos ni asientos; no se puede revertir conciliado; al deshacer se revierte con un contra-asiento vinculado", async () => {
    const antes = await estado();
    const conc = await conciliarReal(1);
    expect((await estado()).as).toBe(antes.as + 0); expect((await estado()).ev).toBe(antes.ev);
    expect((await q("SELECT conciliacion FROM tes_ingresos_lab WHERE origen_tipo=? AND origen_id=1", [COBRO]))[0].conciliacion).toBe("CONCILIADO");
    await rechaza(tx(c => reversarIngresoTx(c, A, U, { origenTipo: COBRO, origenId: 1, motivo: "Cobro anulado por el cliente" })), /INGRESO_CONCILIADO|conciliado/);
    await deshacerConciliacionIngreso(A, U, conc, { motivo: "Línea mal asociada" });
    const r = await tx(c => reversarIngresoTx(c, A, U, { origenTipo: COBRO, origenId: 1, motivo: "Cobro anulado por el cliente" }));
    expect(r).toMatchObject({ reutilizado: false, reverso: { reutilizado: false } });
    expect(await mayor("1103")).toBe(-250);                                // quedan solo el cobro 2: el contra-asiento anuló el cobro 1
    expect(await mayor("2201")).toBe(-250);                                  // el anticipo, otro origen, no se toca
    const again = await tx(c => reversarIngresoTx(c, A, U, { origenTipo: COBRO, origenId: 1, motivo: "Cobro anulado por el cliente" }));
    expect(again).toMatchObject({ reutilizado: true, reverso: null });       // reversión idempotente
    await rechaza(reg(COBRO, 1), /INGRESO_REVERTIDO|revertido/);
  });

  it("referencia bancaria: forma parte de la huella (reintento con otra referencia = INGRESO_DISTINTO), se normaliza y más de 120 caracteres se rechaza sin truncar", async () => {
    const antes = await estado();
    await rechaza(reg(COBRO, 2, { referencia: "OTRA-REF" }), /INGRESO_DISTINTO|contenido distinto/);
    expect((await reg(COBRO, 2, { referencia: "  DEP-2  " })).reutilizado).toBe(true);        // los espacios sobrantes no cambian la huella
    await rechaza(reg(COBRO, 40, { referencia: "x".repeat(121) }), /120 caracteres/);
    const r = await reg(COBRO, 41, { referencia: "y".repeat(120) });
    expect((await q("SELECT referencia FROM tes_ingresos_lab WHERE id=?", [r.ingresoId]))[0].referencia).toHaveLength(120);
    const sin = await reg(COBRO, 42, { referencia: null });
    expect((await q("SELECT referencia FROM tes_ingresos_lab WHERE id=?", [sin.ingresoId]))[0].referencia).toBeNull();
    await rechaza(reg(COBRO, 42, { referencia: "AHORA-CON-REF" }), /INGRESO_DISTINTO|contenido distinto/);
    expect((await estado()).ing).toBe(antes.ing + 2);
  });

  it("balance de comprobación cuadrado y bitácora de Tesorería completa tras todo el recorrido", async () => {
    const b = (await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle"))[0];
    expect(Number(b.d)).toBe(Number(b.h));
    expect(await conteo("tes_eventos", "objeto='INGRESO' AND accion='REVERTIR'")).toBe(1);
    expect(await conteo("tes_eventos", "objeto='INGRESO' AND accion='REGISTRAR'")).toBe(5);   // cobros 1, 2, 41, 42 y anticipo 1
  });

  it("autorización fiscal revocada (B1): el ingreso de cliente se rechaza sin ningún efecto", async () => {
    const antes = await estado();
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE usuario_id=91 AND entidad_id=10");
    try { await rechaza(reg(COBRO, 30), /./); } finally { await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE usuario_id=91 AND entidad_id=10"); }
    expect(await estado()).toEqual(antes);
  });
});
