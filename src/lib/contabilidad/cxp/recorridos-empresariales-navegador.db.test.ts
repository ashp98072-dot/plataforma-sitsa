/* eslint-disable @typescript-eslint/no-explicit-any */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PW = any;
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { contabilizarObligacionCxp } from "./obligacion";
import { pagarFacturasConDesembolsoCxp } from "./pago-tesoreria";
import { reversarPago } from "./pagos";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { crearChequera } from "@/lib/tesoreria/chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso } from "@/lib/tesoreria/desembolsos";
import { importarExtracto, listarLineas, conciliarManual } from "@/lib/tesoreria/conciliacion";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { configurarRol, habilitarOperacion, sembrarReglasSinteticas, reversarOperacion, contabilizarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { balanceComprobacion, libroDiario, libroMayor } from "@/lib/contabilidad/reportes/reportes";
import { consultarEstado, generarEstado } from "@/lib/contabilidad/estados/estados";
import { comparativoAcreditado } from "@/lib/contabilidad/estados/comparativo";
import { exportarComparativoXlsx } from "@/lib/contabilidad/estados/exportar";
import { crearCentro, asignarLinea, lineasAsignables, reportePorCentro, xlsxReportePorCentro } from "@/lib/contabilidad/centros-costo/centros";
import { generarReporteCxp, reporteCxpAExcel } from "./reportes-cxp";
import ExcelJS from "exceljs";
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SignJWT } from "jose";
vi.mock("@/lib/contabilidad/reportes/estados-lab", () => ({ exigirLab: async () => {} }));

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.RE_E2E === "SI" && Boolean(process.env.TES_DB_PORT) && Boolean(process.env.PLAYWRIGHT_MODULE);
const db = `re_e2e_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("MIL-ACEL-20 P2-A: recorrido empresarial en navegador (Compra → Recepción → Factura → CxP → Pago → Emisión → Conciliación → Mayor)", () => {
  beforeAll(async () => {
    process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS = "SI";   // perfil restringido explícito (CIERRE-06 P1-B): este esquema de Tesorería+CxP no incluye la tabla de política de autorización; solo se conserva el mínimo propio de Tesorería
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas(id INT PRIMARY KEY,codigo VARCHAR(40),nombre VARCHAR(100),slug VARCHAR(80),logo_url VARCHAR(255),activa TINYINT,modulos_json TEXT) ENGINE=InnoDB; INSERT INTO empresas VALUES(1,'QA','Empresa sintetica A','qa',NULL,1,'["contabilidad"]'),(2,'QB','Empresa sintetica B','qb',NULL,1,'["contabilidad"]');
      CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_crear TINYINT,puede_editar TINYINT,puede_eliminar TINYINT) ENGINE=InnoDB;
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(50) NULL, nombre VARCHAR(100) NULL, rol_global VARCHAR(80) NULL, activo TINYINT NOT NULL DEFAULT 1, acceso_todas_empresas TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB; INSERT INTO usuarios (id, username, nombre, rol_global) VALUES (91,'u91','Contador A','Contabilidad'),(92,'u92','Autorizador A','Contabilidad'),(93,'u93','Sin B1','Contabilidad'),(98,'u98','Contador B','Contabilidad');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,91),(1,92),(1,93),(2,98);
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
    for (const f of ["lab-2026-12-motor-contable-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO centros_costo (empresa_id,codigo,nombre) VALUES (1,'RH-1','Operaciones RRHH'),(2,'RH-X','Otra empresa')");
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-monedas-migrate.sql", "lab-2026-12-activos-presupuestos-migrate.sql", "lab-2026-12-operaciones-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1),(1,10,92,1,91,1,0,1),(1,11,92,1,91,1,0,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^re_e2e_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  let nAs = 0;
  /** Partida SINTÉTICA registrada con sus líneas; devuelve los ids de las líneas. */
  const partida = async (e: typeof A, fecha: string, lineas: { cuenta: string; debe?: string; haber?: string }[]) => {
    const [r] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado) VALUES (?,?,?,?,?, 'Registrado')", [e.empresaId, e.entidadId, fecha, `CC-${++nAs}`, "sintética"]);
    const ids: number[] = [];
    for (const l of lineas) ids.push(Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [e.empresaId, e.entidadId, r.insertId, await cc(e, l.cuenta), l.debe ?? "0.00", l.haber ?? "0.00"]))[0].insertId));
    return { asientoId: Number(r.insertId), ids };
  };
  const C94 = { entidadId: 10, usuarioId: 94, admin: false }, C92 = { entidadId: 10, usuarioId: 92, admin: false };
  const fondo = async (estado: string, total: string, ent: number | null, liq: string | null, cod = `F-${Math.random().toString(36).slice(2, 8)}`) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO tms_solicitudes_fondo (empresa_id, codigo, entidad_requirente_id, estado, total, liquidado_en) VALUES (1,?,?,?,?,?)", [cod, ent, estado, total, liq]))[0].insertId);
  const saldoCuenta = async (e: typeof A, codigo: string) => { const r = await q("SELECT COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h FROM cont_asiento_detalle d WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=?", [e.empresaId, e.entidadId, await cc(e, codigo)]); return { debe: Number(r[0].d), haber: Number(r[0].h) }; };
  const huella = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), det: await conteo("cont_asiento_detalle"), at: await conteo("cont_op_atribuciones"), cc: await conteo("cont_cc_asignaciones") });



  const U = { id: 91 }, U2 = { id: 92 }, actor = { id: 91, username: "u91" };
  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message); expect(m).toMatch(re); };
  const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
  let banco = 0, kn = 0;
  const nuevaFactura = async (num: string, total: string, prov = 5) => { const id = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, total_documento, total_neto_pagar) VALUES (1,10,?,'C',?,'C',?,?,?)", [prov, num, num, total, total]))[0].insertId); await state.pool!.query("INSERT INTO cxp_factura_moneda_lab (empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES (1,10,?,'GTQ',91)", [id]); return id; };
  const emitido = async (monto: string, extra: Record<string, unknown> = {}) => {
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago a proveedor", claveIdempotencia: `pg-${++kn}-${randomUUID().slice(0, 8)}`, ...extra });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: `TRF-${kn}` });
  };
  const saldoMayor = async (codigo: string) => Number((await q("SELECT COALESCE(SUM(det.haber-det.debe),0) s FROM cont_asiento_detalle det JOIN cont_asientos a ON a.id=det.asiento_id WHERE a.entidad_id=10 AND det.cuenta_id=?", [await cc(A, codigo)]))[0].s);
  const saldoSub = async () => Number((await q("SELECT COALESCE(SUM(f.total_neto_pagar),0) - COALESCE((SELECT SUM(ap.monto) FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND p.entidad_id=10),0) s FROM cxp_facturas f WHERE f.entidad_id=10 AND f.estado_admin='REGISTRADA' AND EXISTS (SELECT 1 FROM cont_op_atribuciones a WHERE a.origen_tipo='CXP_FACTURA' AND a.origen_id=f.id AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.reverso_de_id=a.evento_id))"))[0].s);

  it("preparación con Tesorería REAL, motor, Operaciones y CxP", async () => {
    await state.pool!.query(`CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo TINYINT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB; INSERT INTO cxp_proveedor_fiscal VALUES(1,10,5,1);
      CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL DEFAULT '', serie_norm VARCHAR(100) NOT NULL, numero_norm VARCHAR(100) NOT NULL, fecha_documento DATE NOT NULL DEFAULT '2026-12-07', estado_admin VARCHAR(20) NOT NULL DEFAULT 'REGISTRADA', iva_monto DECIMAL(14,2) NOT NULL DEFAULT 0, isr_monto DECIMAL(14,2) NOT NULL DEFAULT 0, total_documento DECIMAL(14,2) NOT NULL, total_neto_pagar DECIMAL(14,2) NOT NULL, UNIQUE KEY uq_ambito (empresa_id, entidad_id, id)) ENGINE=InnoDB;
      CREATE TABLE compras_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, fecha_requerimiento DATE NOT NULL, entidad_requirente_id INT NULL, estado VARCHAR(20) NOT NULL, autorizado_en DATETIME NULL) ENGINE=InnoDB;
      CREATE TABLE mil04_eventos_lab (id BIGINT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, linea_id INT NOT NULL, tipo VARCHAR(30) NOT NULL, registrado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB;
      CREATE TABLE compras_requerimiento_lineas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, proveedor_id INT NOT NULL, serie_factura VARCHAR(100) NULL, numero_factura VARCHAR(100) NULL, total DECIMAL(12,2) NOT NULL) ENGINE=InnoDB;`);
    await state.pool!.query(readFileSync("scripts/cxp-m3b1-ddl.sql", "utf8"));
    for (const f of ["src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "src/lib/tesoreria/sql/tes-t4-laboratorio.sql"]) await state.pool!.query(readFileSync(f, "utf8"));
    for (const f of ["mil-cont07-anticipos-cxp-lab.sql", "mil-cxp-anticipo-devolucion-lab.sql", "mil-cxp-reversion-devolucion-lab.sql"]) await state.pool!.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'5101','Gastos','Gasto'),(1,10,'2301','Recepciones por facturar (sintética)','Pasivo')");
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "2101"), grupo: "PASIVO", seccion: "Operación" }, { cuentaId: await cc(A, "2301"), grupo: "PASIVO", seccion: "Operación" }]);
    await configurarRol(1, CA, "GASTOS_OPERATIVOS", await cc(A, "5101")); await configurarRol(1, CA, "PROVEEDORES", await cc(A, "2101")); await configurarRol(1, CA, "RECEPCIONES_POR_FACTURAR", await cc(A, "2301")); await configurarRol(1, CA, "BANCOS", await cc(A, "1101"));
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await sembrarReglasSinteticas(1, CA); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION", "OP_COMPRA_RECEPCION"]) await habilitarOperacion(1, CA, t, true);
    await state.pool!.query("INSERT INTO usuarios (id, username) VALUES (94,'u94') ON DUPLICATE KEY UPDATE username=username");
    const c = await state.pool!.getConnection();
    try { await c.beginTransaction();
      await definirReglaTx(c, 1, CA, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 1, CA, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await c.commit(); } finally { c.release(); }
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await crearChequera(A, U, { cuentaBancariaId: banco, numeroInicial: 9001, numeroFinal: 9040 });
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
  });

  // ───────────── Recorridos (escritores REALES; reglas y cuentas SINTÉTICAS; ninguna política contable aprobada) ─────────────
  const CSIN = { entidadId: 10, usuarioId: 93, admin: false };   // 93: sin autorización fiscal B1
  const reqX = async () => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, entidad_requirente_id, estado, autorizado_en) VALUES (1,?,'2026-12-01',10,'Autorizada','2026-12-02 08:00:00')", [`RX-${Math.random().toString(36).slice(2, 8)}`]))[0].insertId);
  const linX = async (r: number, total: string, num: string, prov = 5) => Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, proveedor_id, serie_factura, numero_factura, total) VALUES (1,?,?,'B',?,?)", [r, prov, num, total]))[0].insertId);
  const recibir = async (r: number, l: number) => { await state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (1,?,?,'BIEN_ACEPTADO','2026-12-05 09:00:00')", [r, l]); return contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l }); };
  const facX = async (num: string, total: string, fecha = "2026-12-07", prov = 5) => { const id = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, fecha_documento, total_documento, total_neto_pagar) VALUES (1,10,?,'B',?,'B',?,?,?,?)", [prov, num, num, fecha, total, total]))[0].insertId); await state.pool!.query("INSERT INTO cxp_factura_moneda_lab (empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES (1,10,?,'GTQ',91)", [id]); return id; };
  const m = async (codigo: string) => Math.round((Number((await q("SELECT COALESCE(SUM(det.debe-det.haber),0) s FROM cont_asiento_detalle det JOIN cont_asientos a ON a.id=det.asiento_id WHERE a.entidad_id=10 AND det.cuenta_id=?", [await cc(A, codigo)]))[0].s) + Number.EPSILON) * 100) / 100;   // saldo deudor (+) / acreedor (−)
  const foto = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), det: await conteo("cont_asiento_detalle"), at: await conteo("cont_op_atribuciones"), pg: await conteo("cxp_pagos"), ap: await conteo("cxp_pago_aplicaciones") });
  const pagar = async (monto: string, f: number, clave: string) => { const d = await emitido(monto); return { d, p: await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto }], claveIdempotencia: clave }) }; };
  let nClave = 0; const clave = () => `rec-clave-${String(++nClave).padStart(5, "0")}`;
  const cuadra = async () => { const b = await balanceComprobacion(1, 10, {}) as { totales: { totalDebe: string | number; totalHaber: string | number } }; expect(Number(b.totales.totalDebe)).toBeCloseTo(Number(b.totales.totalHaber), 2); };

  // ───────────── P2-A: el recorrido se ejerce por HTTP real (Next dev) y navegador; los importes los calcula el servidor ─────────────
  const CB2 = { entidadId: 20, usuarioId: 98, admin: false };
  let next: ChildProcess | undefined, browser: PW | undefined, nextLog = "";
  const OUT = process.env.RE_E2E_OUT || "artifacts/recorridos-empresariales-navegador";
  const tmpOut = mkdtempSync(join(tmpdir(), "re-e2e-"));
  const resultado = { ok: false, version: "", checks: [] as string[], capturas: [] as string[], dinero: {} as Record<string, unknown> };
  const ok = (n: string, cond: unknown, detalle = "") => { expect(cond, n + " " + detalle).toBeTruthy(); resultado.checks.push(n); };
  const BASE = `http://127.0.0.1:${process.env.RE_E2E_PORT || "3171"}`;
  const secreto = randomUUID() + randomUUID();
  afterAll(async () => {
    await browser?.close().catch(() => {}); next?.kill("SIGTERM");
    mkdirSync(OUT, { recursive: true }); cpSync(tmpOut, OUT, { recursive: true });
    writeFileSync(join(OUT, "resultado.json"), JSON.stringify(resultado, null, 2));
  });

  it("preparación de la empresa B (entidad 20): mismo andamiaje, importes distintos", async () => {
    await state.pool!.query("INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (2,20,'2026-12-01','2026-12-31','ABIERTO')");
    await state.pool!.query("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (2,20,'ACTIVO',NOW())");
    await state.pool!.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (2,20,98,1,92,1,1,1)");
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (2,20,'5101','Gastos B','Gasto'),(2,20,'2301','Recepciones por facturar B','Pasivo')");
    await guardarClasificacion(2, "t", CB2, [{ cuentaId: await cc(OTRA, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(OTRA, "2101"), grupo: "PASIVO", seccion: "Operación" }, { cuentaId: await cc(OTRA, "2301"), grupo: "PASIVO", seccion: "Operación" }]);
    await configurarRol(2, CB2, "GASTOS_OPERATIVOS", await cc(OTRA, "5101")); await configurarRol(2, CB2, "PROVEEDORES", await cc(OTRA, "2101")); await configurarRol(2, CB2, "RECEPCIONES_POR_FACTURAR", await cc(OTRA, "2301")); await configurarRol(2, CB2, "BANCOS", await cc(OTRA, "1101"));
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (2,20,?,'TRANSITO_BANCARIO')", [await cc(OTRA, "1105")]);
    await sembrarReglasSinteticas(2, CB2); for (const t of ["CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION", "OP_COMPRA_RECEPCION"]) await habilitarOperacion(2, CB2, t, true);
    const c = await state.pool!.getConnection();
    try { await c.beginTransaction();
      await definirReglaTx(c, 2, CB2, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 2, CB2, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await c.commit(); } finally { c.release(); }
    const CO2 = { empresaId: 2, entidadId: 20 }, UB = { id: 98 };
    const bancoB = (await crearCuentaBancaria(CO2, UB, { cuentaContableId: await cc(OTRA, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await crearChequera(CO2, UB, { cuentaBancariaId: bancoB, numeroInicial: 7001, numeroFinal: 7020 });
    await guardarPolitica(CO2, UB, { voucherPrefijo: "EGB", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    const mod = (u: number, m: string, v = 1, c = 0, e = 0) => `(${u},NULL,'${m}',${v},${c},${e},0)`;
    const filas: string[] = [];
    for (const u of [91, 92, 98]) for (const m of ["contabilidad", "contabilidad_diario", "contabilidad_mayor", "contabilidad_balance", "tes_bancos", "tes_chequeras", "tes_numeros", "tes_politica", "tes_bitacora", "tes_cheques", "tes_conciliacion", "tes_desembolsos", "cxp_facturas"]) filas.push(mod(u, m, 1, 0, u === 92 && m !== "tes_desembolsos" ? 0 : 1));
    filas.push(mod(92, "tes_autorizar", 1, 0, 1), mod(91, "tes_autorizar", 1, 0, 1));
    await state.pool!.query(`INSERT INTO usuario_modulo VALUES ${filas.join(",")}`);
  }, 120000);

  it("P2-A: recorrido completo en navegador y HTTP real, dos empresas / dos entidades, con comprobaciones monetarias persistentes", async () => {
    const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE!).href);
    const v = String((await q("SELECT VERSION() v"))[0].v); resultado.version = v;
    const env = { ...process.env, DB_HOST: "127.0.0.1", DB_PORT: String(process.env.TES_DB_PORT), DB_USER: "root", DB_PASSWORD: "", DB_NAME: db, AUTH_SECRET: secreto, NEXT_TELEMETRY_DISABLED: "1" };
    next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", new URL(BASE).port, ...(process.env.RE_E2E_WEBPACK === "SI" ? ["--webpack"] : [])], { env, stdio: ["ignore", "pipe", "pipe"] });
    next.stdout?.on("data", d => { nextLog += d; }); next.stderr?.on("data", d => { nextLog += d; });
    let listo = false;
    for (let i = 0; i < 150 && !listo; i++) { try { await fetch(`${BASE}/login`); listo = true; } catch { await new Promise(r => setTimeout(r, 1000)); } }
    expect(listo, `Next no arrancó\n${nextLog.slice(-1500)}`).toBe(true);
    const ahora = Math.floor(Date.now() / 1000);
    const token = (id: number, username: string, empresaId: number, slug: string) => new SignJWT({ id, username, rol: "Contabilidad", accesoTodas: false, empresaId, empresaSlug: slug, empresaNombre: "Empresa sintetica", authAt: ahora, lastActivityAt: ahora })
      .setProtectedHeader({ alg: "HS256" }).setIssuedAt(ahora).setExpirationTime(ahora + 3600).sign(new TextEncoder().encode(secreto));
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
    const ctx = async (id: number, u: string, e: number, s: string) => { const c = await browser!.newContext({ viewport: { width: 1440, height: 1000 } }); await c.addCookies([{ name: "sitsa_session", value: await token(id, u, e, s), url: BASE }]); return c; };
    const cA = await ctx(91, "u91", 1, "qa"), cAut = await ctx(92, "u92", 1, "qa"), cB = await ctx(98, "u98", 2, "qb");
    const T = 180000;
    const api = (slug: string, ent: number) => (ruta: string) => `${BASE}/api/empresas/${slug}/contabilidad/${ruta}${ruta.includes("?") ? "&" : "?"}entidad=${ent}`;
    const apiA = api("qa", 10), apiB = api("qb", 20);
    const llamar = async (c: Awaited<ReturnType<typeof ctx>>, m: "get" | "post" | "put", url: string, data?: unknown) => { const r = await c.request[m](url, { data, timeout: T }); let j: Record<string, unknown> = {}; try { j = await r.json(); } catch { /* sin cuerpo */ } return { s: r.status(), j }; };
    const foto = async (pg: PW, n: string) => { await pg.screenshot({ path: join(tmpOut, `${n}.png`), fullPage: true }); resultado.capturas.push(`${n}.png`); };

    // calentamiento (compila las rutas con peticiones sin efecto)
    for (const u of ["tesoreria/desembolsos?entidad=10", "tesoreria/extractos?entidad=10", "operaciones/documentos?entidad=10&tipo=OP_COMPRA_RECEPCION", "reportes/mayor?entidad=10", "cxp/facturas?entidad=10"]) await cA.request.get(`${BASE}/api/empresas/qa/contabilidad/${u}`, { timeout: T });
    for (const u of ["operaciones/contabilizar", "operaciones/cxp/obligacion", "operaciones/cxp/pago-desembolso", "tesoreria/desembolsos", "tesoreria/conciliaciones", "tesoreria/extractos"]) await cA.request.post(`${BASE}/api/empresas/qa/contabilidad/${u}?entidad=10`, { data: {}, timeout: T });
    const pre = await foto2();
    async function foto2() { return { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), des: await conteo("tes_desembolsos"), pg: await conteo("cxp_pagos") }; }
    ok("calentamiento sin efectos contables", pre.ev === 0 && pre.as === 0 && pre.des === 0 && pre.pg === 0);

    // ── Empresa A / entidad 10: 1000.00 ──
    const r = await reqX(), l = await linX(r, "1000.00", "9001");
    await state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (1,?,?,'BIEN_ACEPTADO','2026-12-05 09:00:00')", [r, l]);
    let x = await llamar(cA, "post", apiA("operaciones/contabilizar"), { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l });
    ok("recepción contabilizada por HTTP (201)", x.s === 201);
    ok("recepción: Dr Gasto 1000.00 / Cr Recepciones por facturar", (await m("5101")) === 1000 && (await m("2301")) === -1000 && (await m("2101")) === 0);
    const rep = await llamar(cA, "post", apiA("operaciones/contabilizar"), { tipoEvento: "OP_COMPRA_RECEPCION", origenId: l });
    ok("recepción repetida no duplica asientos", [200, 201, 409].includes(rep.s) && (await conteo("cont_eventos", "tipo_evento='OP_COMPRA_RECEPCION'")) === 1);
    const f = await facX("9001", "1000.00");
    x = await llamar(cA, "post", apiA("operaciones/cxp/obligacion"), { facturaId: f });
    ok("obligación CxP por HTTP (201)", x.s === 201);
    ok("obligación: el gasto no se reconoce dos veces; CxP = 1000.00 acreedor", (await m("5101")) === 1000 && (await m("2301")) === 0 && (await m("2101")) === -1000);

    // desembolso con segregación real
    x = await llamar(cA, "post", apiA("tesoreria/desembolsos"), { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1000.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago factura B-9001", claveIdempotencia: "re-a-0001" });
    ok("desembolso creado en BORRADOR", x.s === 201, JSON.stringify(x));
    const did = Number((x.j.desembolso as { id: number }).id); let ver = Number((x.j.desembolso as { version: number }).version);
    x = await llamar(cA, "post", apiA(`tesoreria/desembolsos/${did}/solicitar`), { version: ver }); ver = Number((x.j.desembolso as { version: number }).version);
    const seg = await llamar(cA, "post", apiA(`tesoreria/desembolsos/${did}/autorizar`), { version: ver });
    ok("segregación: quien solicita no autoriza (rechazo HTTP)", seg.s >= 400 && /SEGREGACION/i.test(JSON.stringify(seg.j)));
    x = await llamar(cAut, "post", apiA(`tesoreria/desembolsos/${did}/autorizar`), { version: ver });
    ok("autorizado por otro usuario", x.s === 200); ver = Number((x.j.desembolso as { version: number }).version);
    ok("autorizar no contabiliza", (await m("1105")) === 0);
    const sinPago = await llamar(cA, "post", apiA("operaciones/cxp/pago-desembolso"), { desembolsoId: did, aplicaciones: [{ facturaId: f, monto: "1000.00" }], claveIdempotencia: "re-a-pago-x" });
    ok("pago CxP sin emisión previa rechazado", sinPago.s >= 400 && (await conteo("cxp_pagos")) === 0);
    x = await llamar(cA, "post", apiA(`tesoreria/desembolsos/${did}/emitir`), { version: ver, referenciaPago: "TRF-RE-A" });
    ok("transferencia emitida", x.s === 200);
    const exceso = await llamar(cA, "post", apiA("operaciones/cxp/pago-desembolso"), { desembolsoId: did, aplicaciones: [{ facturaId: f, monto: "1000.01" }], claveIdempotencia: "re-a-pago-e" });
    ok("aplicar más que el desembolso o el saldo es rechazado", exceso.s >= 400 && (await conteo("cxp_pagos")) === 0);
    x = await llamar(cA, "post", apiA("operaciones/cxp/pago-desembolso"), { desembolsoId: did, aplicaciones: [{ facturaId: f, monto: "1000.00" }], claveIdempotencia: "re-a-pago-1" });
    ok("pago aplicado por HTTP (201)", x.s === 201);
    const idem = await llamar(cA, "post", apiA("operaciones/cxp/pago-desembolso"), { desembolsoId: did, aplicaciones: [{ facturaId: f, monto: "1000.00" }], claveIdempotencia: "re-a-pago-1" });
    ok("reintento idempotente no duplica el pago", (await conteo("cxp_pagos")) === 1 && idem.s < 500);
    ok("emisión: Dr Proveedores / Cr Tránsito; auxiliar CxP = Mayor", (await m("2101")) === 0 && (await m("1105")) === -1000 && (await saldoSub()) === 0);

    // conciliación bancaria
    x = await llamar(cA, "post", apiA("tesoreria/extractos"), { cuentaBancariaId: banco, saldoInicial: "5000.00", saldoFinal: "4000.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia proveedor,TRF-RE-A,-1000.00" });
    ok("extracto importado", x.s === 201); const exid = Number((x.j.extracto as { id: number }).id);
    x = await llamar(cA, "get", apiA(`tesoreria/extractos/${exid}`));
    const lineaId = Number((x.j.lineas as { id: number }[])[0].id);
    x = await llamar(cA, "post", apiA("tesoreria/conciliaciones"), { lineaId, desembolsoId: did });
    ok("conciliación manual (201)", x.s === 201);
    const dup = await llamar(cA, "post", apiA("tesoreria/conciliaciones"), { lineaId, desembolsoId: did });
    ok("conciliar dos veces la misma línea es rechazado", dup.s >= 400);
    ok("liquidación: Dr Tránsito / Cr Bancos; desembolso LIQUIDADO", (await m("1105")) === 0 && (await m("1101")) === -1000 && (await q("SELECT estado FROM tes_desembolsos WHERE id=?", [did]))[0].estado === "LIQUIDADO");

    // Mayor por HTTP (cuenta de Proveedores y de Bancos) + estados
    const cuentaProv = await cc(A, "2101"), cuentaBanco = await cc(A, "1101");
    const my = await llamar(cA, "get", apiA(`reportes/mayor?cuentaId=${cuentaProv}&desde=2026-12-01&hasta=2026-12-31`));
    ok("Mayor de Proveedores consultado por HTTP", my.s === 200 && JSON.stringify(my.j).includes("1000"));
    const mb = await llamar(cA, "get", apiA(`reportes/mayor?cuentaId=${cuentaBanco}&desde=2026-12-01&hasta=2026-12-31`));
    ok("Mayor de Bancos consultado por HTTP", mb.s === 200 && JSON.stringify(mb.j).includes("1000"));
    const bal = await llamar(cA, "get", apiA("reportes/balance?desde=2026-12-01&hasta=2026-12-31"));
    const tot = (bal.j as { totales?: { totalDebe: string | number; totalHaber: string | number } }).totales;
    ok("balance de comprobación cuadra (debe = haber)", bal.s === 200 && !!tot && Math.abs(Number(tot.totalDebe) - Number(tot.totalHaber)) < 0.005);
    // trazabilidad documento → asiento de pago
    ok("trazabilidad: recepción, obligación y pago enlazados", (await q("SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?", [did]))[0].cxp_pago_id !== null && (await conteo("cont_eventos", "origen_tipo='CXP_FACTURA' AND origen_id=" + f)) === 1);

    // ── Empresa B / entidad 20: 2345.67 (otra empresa, importes distintos, sin mezclar) ──
    const rb = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, codigo, fecha_requerimiento, entidad_requirente_id, estado, autorizado_en) VALUES (2,'RB-1','2026-12-01',20,'Autorizada','2026-12-02 08:00:00')"))[0].insertId);
    const lb = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, proveedor_id, serie_factura, numero_factura, total) VALUES (2,?,5,'B','7001','2345.67')", [rb]))[0].insertId);
    await state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (2,?,?,'BIEN_ACEPTADO','2026-12-05 09:00:00')", [rb, lb]);
    await state.pool!.query("INSERT INTO cxp_proveedor_fiscal VALUES(2,20,5,1)");
    const fbId = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, fecha_documento, total_documento, total_neto_pagar) VALUES (2,20,5,'B','7001','B','7001','2026-12-07','2345.67','2345.67')"))[0].insertId);
    await state.pool!.query("INSERT INTO cxp_factura_moneda_lab (empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES (2,20,?,'GTQ',91)", [fbId]);
    x = await llamar(cB, "post", apiB("operaciones/contabilizar"), { tipoEvento: "OP_COMPRA_RECEPCION", origenId: lb }); ok("B: recepción contabilizada", x.s === 201);
    x = await llamar(cB, "post", apiB("operaciones/cxp/obligacion"), { facturaId: fbId }); ok("B: obligación CxP", x.s === 201);
    const saldoB = async (cod: string) => Number((await q("SELECT COALESCE(SUM(det.debe-det.haber),0) s FROM cont_asiento_detalle det JOIN cont_asientos a ON a.id=det.asiento_id WHERE a.empresa_id=2 AND a.entidad_id=20 AND det.cuenta_id=?", [await cc(OTRA, cod)]))[0].s);
    ok("B: saldos propios (2345.67) sin mezclarse con A (1000.00)", (await saldoB("2101")) === -2345.67 && (await saldoB("5101")) === 2345.67 && (await m("2101")) === 0);

    // ── Negativas de aislamiento ──
    const ajeno = await llamar(cB, "post", apiB("operaciones/cxp/obligacion"), { facturaId: f });
    ok("B no puede contabilizar la factura de A", ajeno.s >= 400 && (await conteo("cont_eventos", "origen_tipo='CXP_FACTURA' AND origen_id=" + f)) === 1);
    const cruzada = await llamar(cA, "get", `${BASE}/api/empresas/qb/contabilidad/tesoreria/desembolsos?entidad=20`);
    ok("A no consulta Tesorería de la empresa B", cruzada.s >= 400);
    const entAjena = await llamar(cA, "get", apiA("tesoreria/desembolsos").replace("entidad=10", "entidad=20"));
    const escrAjena = await llamar(cA, "post", apiA("operaciones/cxp/obligacion").replace("entidad=10", "entidad=20"), { facturaId: fbId });
    ok("A no ve ni escribe en la entidad 20 (otra empresa): lectura vacía y escritura rechazada", (entAjena.s >= 400 || JSON.stringify(entAjena.j) === '{"desembolsos":[]}') && escrAjena.s >= 400 && (await conteo("cont_eventos", "origen_tipo='CXP_FACTURA' AND origen_id=" + fbId)) === 1, JSON.stringify([entAjena, escrAjena]));
    const sinB1 = await ctx(93, "u93", 1, "qa"); await state.pool!.query("INSERT INTO usuario_modulo VALUES (93,NULL,'contabilidad',1,0,1,0)");
    const rSinB1 = await llamar(sinB1, "post", apiA("operaciones/cxp/obligacion"), { facturaId: f });
    ok("sin autorización fiscal B1 no se contabiliza", rSinB1.s >= 400);
    ok("las negativas no dejaron efectos", (await conteo("cont_eventos")) === 6, String(await conteo("cont_eventos")));

    // ── Pantallas (capturas con datos reales) ──
    const pg = await cA.newPage();
    await pg.goto(`${BASE}/e/qa/contabilidad/tesoreria`, { waitUntil: "domcontentloaded", timeout: T });
    await pg.getByLabel("Entidad contable").waitFor({ timeout: 90000 }); await pg.getByLabel("Entidad contable").selectOption("10");
    await pg.getByRole("tab", { name: /Desembolsos/ }).click().catch(() => {});
    await pg.getByText("TRF-RE-A").first().waitFor({ timeout: 30000 }).catch(() => {});
    await foto(pg, "A-01-tesoreria-desembolso-liquidado");
    await pg.goto(`${BASE}/e/qa/contabilidad/cxp`, { waitUntil: "domcontentloaded", timeout: T });
    await pg.getByText(/9001/).first().waitFor({ timeout: 60000 }).catch(() => {});
    await foto(pg, "A-02-cxp-factura-pagada");
    await pg.goto(`${BASE}/e/qa/contabilidad/reportes`, { waitUntil: "domcontentloaded", timeout: T });
    await foto(pg, "A-03-reportes-contables");

    // ── P3: pantallas de Contabilidad operativa sobre los servicios existentes (numeraciones y catálogo por grupos 1–5) ──
    await state.pool!.query(readFileSync("sql/lab-2026-12-numeraciones-migrate.sql", "utf8"));
    for (const u of ["numeraciones/series", "estados/clasificacion"]) await cA.request.get(`${BASE}/api/empresas/qa/contabilidad/${u}?entidad=10`, { timeout: T });
    await cA.request.post(`${BASE}/api/empresas/qa/contabilidad/numeraciones/series?entidad=10`, { data: {}, timeout: T });
    const pn = await cA.newPage();
    await pn.goto(`${BASE}/e/qa/contabilidad/numeraciones`, { waitUntil: "domcontentloaded", timeout: T });
    await pn.getByLabel("Entidad fiscal").waitFor({ timeout: 90000 }); await pn.getByLabel("Entidad fiscal").selectOption("10");
    await pn.getByText("No hay series configuradas en esta entidad.").waitFor({ timeout: 60000 });
    await pn.getByRole("tab", { name: "Nueva serie" }).click();
    await pn.getByLabel("Código de la serie").fill("POL-DIARIO"); await pn.getByLabel("Nombre de la nueva serie").fill("Pólizas de diario"); await pn.getByLabel("Prefijo de la nueva serie").fill("PD-");
    await pn.getByRole("button", { name: "Crear serie" }).click();
    await pn.getByRole("cell", { name: "POL-DIARIO", exact: true }).waitFor({ timeout: 60000 });
    ok("P3: serie creada desde la pantalla y persistida", (await conteo("cont_numeraciones_lab", "empresa_id=1 AND entidad_id=10 AND codigo='POL-DIARIO'")) === 1);
    const r1 = await llamar(cA, "post", apiA("numeraciones/reservar"), { serie: "POL-DIARIO", referencia: "ASIENTO-A-1" });
    const r2 = await llamar(cA, "post", apiA("numeraciones/reservar"), { serie: "POL-DIARIO", referencia: "ASIENTO-A-1" });
    ok("P3: la reserva es correlativa y repetirla con la misma referencia devuelve el mismo número", r1.s === 201 && String(r1.j.texto) === "PD-000001" && String(r2.j.texto) === "PD-000001");
    const r3 = await llamar(cA, "post", apiA("numeraciones/reservar"), { serie: "POL-DIARIO", referencia: "TRF-RE-A" });
    ok("P3: la referencia bancaria es un dato aparte: obtiene su propio correlativo", String(r3.j.texto) === "PD-000002");
    await pn.getByRole("tab", { name: "Series" }).click();
    await pn.getByRole("button", { name: "Ver usos" }).first().click();
    await pn.getByRole("cell", { name: "TRF-RE-A" }).waitFor({ timeout: 60000 });
    await foto(pn, "P3-01-numeraciones-usos");
    const bajar = await llamar(cA, "put", apiA("numeraciones/series/1"), { siguiente: "1", version: 99 });
    ok("P3: bajar el siguiente número o usar una versión vieja es rechazado", bajar.s >= 400);
    const ajenaN = await llamar(cB, "get", apiB("numeraciones/series"));
    ok("P3: la empresa B no ve las series de A", ajenaN.s >= 400 || JSON.stringify(ajenaN.j) === '{"series":[]}');
    await pn.close();

    const pc = await cA.newPage();
    await pc.goto(`${BASE}/e/qa/contabilidad/catalogo-grupos`, { waitUntil: "domcontentloaded", timeout: T });
    await pc.getByLabel("Entidad fiscal").waitFor({ timeout: 90000 }); await pc.getByLabel("Entidad fiscal").selectOption("10");
    await pc.getByTestId("resumen-grupos").waitFor({ timeout: 60000 });
    const antes = await pc.getByTestId("resumen-grupos").innerText();
    ok("P3: el catálogo se agrupa por el primer dígito y detecta cuentas sin clasificar", /sin clasificar/.test(antes) && !/ 0 sin clasificar/.test(antes));
    await foto(pc, "P3-02-catalogo-grupos-antes");
    await pc.getByLabel("Sección a aplicar").fill("Operación");
    await pc.getByRole("button", { name: /Aplicar grupo 1–5 a las sin clasificar/ }).click();
    await pc.getByText(/Clasificación aplicada a/).waitFor({ timeout: 60000 });
    ok("P3: aplicar el grupo 1–5 clasifica Bancos (1101) como ACTIVO y no toca las ya clasificadas", (await q("SELECT k.grupo FROM cont_estado_clasificacion k JOIN cont_cuentas c ON c.id=k.cuenta_id WHERE c.empresa_id=1 AND c.entidad_id=10 AND c.codigo='1101'"))[0].grupo === "ACTIVO" && (await q("SELECT k.grupo FROM cont_estado_clasificacion k JOIN cont_cuentas c ON c.id=k.cuenta_id WHERE c.empresa_id=1 AND c.entidad_id=10 AND c.codigo='5101'"))[0].grupo === "GASTO");
    await foto(pc, "P3-03-catalogo-grupos-despues");
    await pc.close();
    const sinB1Cat = await llamar(sinB1, "put", apiA("estados/clasificacion"), { items: [{ cuentaId: await cc(A, "1105"), grupo: "PASIVO", seccion: "X" }] });
    ok("P3: sin autorización fiscal B1 no se modifica la clasificación", sinB1Cat.s >= 400 && (await q("SELECT COUNT(*) n FROM cont_estado_clasificacion k JOIN cont_cuentas c ON c.id=k.cuenta_id WHERE c.codigo='1105' AND k.grupo='PASIVO'"))[0].n === 0);
    resultado.dinero = { A: { gasto: await m("5101"), proveedores: await m("2101"), transito: await m("1105"), bancos: await m("1101") }, B: { gasto: await saldoB("5101"), proveedores: await saldoB("2101") } };
    resultado.ok = true;
  }, 900000);
});
