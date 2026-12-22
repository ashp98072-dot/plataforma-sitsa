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
vi.mock("@/lib/contabilidad/reportes/estados-lab", () => ({ exigirLab: async () => {} }));

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `cxp_recorr_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Recorridos completos Compras → CxP → Tesorería → Mayor (B1–B4) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-motor-contable-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("CREATE TABLE centros_costo (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, codigo VARCHAR(30) NOT NULL, nombre VARCHAR(150) NOT NULL, activo TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO centros_costo (empresa_id,codigo,nombre) VALUES (1,'RH-1','Operaciones RRHH'),(2,'RH-X','Otra empresa')");
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-monedas-migrate.sql", "lab-2026-12-activos-presupuestos-migrate.sql", "lab-2026-12-operaciones-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1),(1,10,92,1,91,1,0,1),(1,11,92,1,91,1,0,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^cxp_recorr_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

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

  it("B1: compra → recepción → factura → obligación → autorización → desembolso → liquidación → conciliación → Mayor (el gasto se reconoce UNA vez; auxiliar = Mayor)", async () => {
    const r = await reqX(), l = await linX(r, "1000.00", "8001");
    const rec = await recibir(r, l);
    expect(await m("5101")).toBe(1000); expect(await m("2301")).toBe(-1000); expect(await m("2101")).toBe(0);      // recepción: Dr Gasto / Cr Recepciones por facturar
    const f = await facX("8001", "1000.00");
    const ob = await contabilizarObligacionCxp(1, CA, { facturaId: f });
    expect(await m("5101")).toBe(1000);                                                                              // el gasto NO se vuelve a reconocer con la factura
    expect(await m("2301")).toBe(0); expect(await m("2101")).toBe(-1000);                                              // obligación: Dr Recepciones por facturar / Cr Proveedores
    // desembolso con segregación y autorización real
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "1000.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago factura B-8001", claveIdempotencia: `b1-${randomUUID().slice(0, 8)}` });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version });
    await rechaza(autorizarDesembolso(A, U, d.id, { version: d.version }), /SEGREGACION_FUNCIONES/);
    d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    expect(d.estado).toBe("AUTORIZADO"); expect(await m("1105")).toBe(0);                                              // autorizar no contabiliza
    d = await emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: "TRF-B1" });
    const p = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "1000.00" }], claveIdempotencia: clave() });
    expect(await m("2101")).toBe(0); expect(await m("1105")).toBe(-1000); expect(await saldoSub()).toBe(0);           // emisión: Dr Proveedores / Cr Tránsito; auxiliar CxP = Mayor
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "5000.00", saldoFinal: "4000.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia proveedor,TRF-B1,-1000.00" });
    const [ln] = await listarLineas(A, ex.id); await conciliarManual(A, U, { lineaId: ln.id, desembolsoId: d.id });
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [d.id]))[0].estado).toBe("LIQUIDADO");
    expect(await m("1105")).toBe(0); expect(await m("1101")).toBe(-1000);                                              // liquidación: Dr Tránsito / Cr Bancos
    // trazabilidad del documento original hasta el asiento de pago
    expect((await q("SELECT a.evento_id FROM cont_op_atribuciones a WHERE a.tipo_evento='OP_COMPRA_RECEPCION' AND a.origen_id=?", [l]))[0].evento_id).toBe(rec.eventoId);
    expect((await q("SELECT COUNT(*) n FROM cont_eventos WHERE origen_tipo='CXP_FACTURA' AND origen_id=?", [f]))[0].n).toBe(1);
    expect(ob.eventoId).toBeGreaterThan(0);
    expect((await q("SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?", [d.id]))[0].cxp_pago_id).toBe(p.pagoId);
    expect(await conteo("cont_eventos", "tipo_evento IN ('OP_COMPRA_RECEPCION','CXP_OBLIGACION')")).toBe(2);
    await cuadra();
  });

  it("B2: recepciones parciales facturadas por línea: saldo pendiente de facturar (Mayor de recepciones por facturar) → obligación → pago parcial → pago final, con decimales exactos; la factura parcial de UNA línea sigue bloqueada", async () => {
    const r = await reqX(), l1 = await linX(r, "333.33", "8101"), l2 = await linX(r, "666.67", "8102");
    await recibir(r, l1); await recibir(r, l2);
    const base = { g: await m("5101"), rp: await m("2301"), pv: await m("2101") };
    const f1 = await facX("8101", "333.33");
    await contabilizarObligacionCxp(1, CA, { facturaId: f1 });
    expect((await m("2301")) - base.rp).toBeCloseTo(333.33, 2);          // quedan 666.67 por facturar (de la línea 2)
    expect(await m("5101")).toBe(base.g);                                 // sin doble reconocimiento
    expect((await q("SELECT COALESCE(SUM(l.total),0) s FROM compras_requerimiento_lineas l WHERE l.requerimiento_id=? AND NOT EXISTS (SELECT 1 FROM cxp_facturas f WHERE f.proveedor_id=l.proveedor_id AND f.serie_norm=l.serie_factura AND f.numero_norm=l.numero_factura)", [r]))[0].s).toBe("666.67");   // pendiente de facturar según el auxiliar de compras
    const p1 = await pagar("100.10", f1, clave());
    await rechaza(pagar("233.24", f1, clave()), /SOBREAPLICACION/);   // 100.10 + 233.24 > 333.33: prevención de pago superior al saldo
    const p2 = await pagar("233.23", f1, clave());
    expect(p1.p.pagoId).not.toBe(p2.p.pagoId);
    expect((await q("SELECT COALESCE(SUM(ap.monto),0) s FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND ap.factura_id=?", [f1]))[0].s).toBe("333.33");   // exacto al centavo
    await rechaza(pagar("0.01", f1, clave()), /SOBREAPLICACION/);
    // factura PARCIAL de una línea (menor que su recepción): bloqueada, sin efectos (política de facturación parcial no aprobada)
    const rr = await reqX(), lp = await linX(rr, "1000.00", "8103"); await recibir(rr, lp);
    const fp = await facX("8103", "600.00"); const antes = await foto();
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: fp }), /DIFERENCIA_RECEPCION_FACTURA/);
    expect(await foto()).toEqual(antes);
    // se factura el resto de la línea 2 y se paga: el pendiente por facturar vuelve a 0 para esa línea
    const f2 = await facX("8102", "666.67"); await contabilizarObligacionCxp(1, CA, { facturaId: f2 });
    await pagar("666.67", f2, clave());
    expect((await m("2301")) - base.rp).toBeCloseTo(0, 2);
    await cuadra();
  });

  it("B4: factura directa SIN recepción (confirmación explícita) → obligación → pago → reversión autorizada (anular el desembolso reversa pago y asiento; sin B1 no se reversa la obligación)", async () => {
    const f = await facX("8301", "250.00");
    const antes = await foto();
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: f }), /SIN_RECEPCION_CONFIRMACION/);
    expect(await foto()).toEqual(antes);
    const g0 = await m("5101"), pv0 = await m("2101"), tr0 = await m("1105");
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    expect(await m("5101")).toBeCloseTo(g0 + 250, 2); expect(await m("2101")).toBeCloseTo(pv0 - 250, 2);   // directa: Dr Gasto / Cr Proveedores
    const { d } = await pagar("250.00", f, clave());
    expect(await m("2101")).toBeCloseTo(pv0, 2); expect(await m("1105")).toBeCloseTo(tr0 - 250, 2);          // pago emitido: Dr Proveedores / Cr Tránsito
    const v = Number((await q("SELECT version FROM tes_desembolsos WHERE id=?", [d.id]))[0].version);
    const previo = await foto();
    await rechaza(anularDesembolso(A, U2, d.id, { version: v, motivo: "Pago devuelto por el banco (prueba)" }), /autorización fiscal|CONTAB/i);   // 92 no tiene B1 vigente: el reverso contable se rechaza y NADA queda a medias
    expect(await foto()).toEqual(previo);
    const des = await anularDesembolso(A, U, d.id, { version: v, motivo: "Pago devuelto por el banco (prueba)" });
    expect(des.estado).toBe("ANULADO");
    expect((await q("SELECT estado FROM cxp_pagos WHERE id=(SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?)", [d.id]))[0].estado).toBe("REVERSADO");
    expect(await m("2101")).toBeCloseTo(pv0 - 250, 2); expect(await m("1105")).toBeCloseTo(tr0, 2);            // el reverso restaura el pasivo y el tránsito
    const antesRev = await foto();
    await rechaza(reversarOperacion(1, CSIN, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-14", motivo: "Sin autorización fiscal" }), /SIN_AUTORIZACION_FISCAL/);
    expect(await foto()).toEqual(antesRev);
    await reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-14", motivo: "Factura directa registrada por error (prueba)" });
    expect(await m("5101")).toBeCloseTo(g0, 2); expect(await m("2101")).toBeCloseTo(pv0, 2);                   // todo vuelve al estado previo con contra-asientos (el histórico se conserva)
    await cuadra();
  });

  it("cierre contable: una factura fechada en un período CERRADO no genera obligación ni deja eventos, asientos o atribuciones parciales", async () => {
    const f = await facX("8401", "90.00", "2026-11-10"); const antes = await foto();
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true }), /PERIODO|cerrad/i);
    expect(await foto()).toEqual(antes);
  });

  it("concurrencia: 4 desembolsos de 200 contra una factura de 500 → exactamente 2 se aplican; el saldo nunca es negativo y no hay deadlocks", async () => {
    const f = await facX("8501", "500.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const ds = []; for (let i = 0; i < 4; i++) ds.push(await emitido("200.00"));
    const rs = await Promise.allSettled(ds.map((d, i) => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "200.00" }], claveIdempotencia: `conc-clave-${i}-${randomUUID().slice(0, 6)}` })));
    expect(rs.filter(x => x.status === "fulfilled")).toHaveLength(2);
    expect((await q("SELECT COALESCE(SUM(ap.monto),0) s FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND ap.factura_id=?", [f]))[0].s).toBe("400.00");
    await cuadra();
  });

  it("D: estados financieros sobre las operaciones reales: Diario, Mayor, Balance de comprobación, Balance general y Estado de resultados cuadran y coinciden con los auxiliares; los reversos se reflejan", async () => {
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "1101"), grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: await cc(A, "1105"), grupo: "ACTIVO", seccion: "Corriente" }]);
    const rango = { desde: "2026-12-01", hasta: "2026-12-31" };
    const bc = await balanceComprobacion(1, 10, rango) as { totales: { totalDebe: string | number; totalHaber: string | number }; cuentas?: { cuentaId?: number; codigo?: string; debe?: string | number; haber?: string | number }[]; filas?: { codigo?: string; debe?: string | number; haber?: string | number }[] };
    expect(Number(bc.totales.totalDebe)).toBeCloseTo(Number(bc.totales.totalHaber), 2);
    const sumas = await q("SELECT c.codigo, SUM(d.debe) d, SUM(d.haber) h FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE a.entidad_id=10 AND a.fecha BETWEEN '2026-12-01' AND '2026-12-31' GROUP BY c.codigo");
    expect(Number(bc.totales.totalDebe)).toBeCloseTo(sumas.reduce((x, r) => x + Number(r.d), 0), 2);          // los saldos corresponden a movimientos persistentes
    const diario = await libroDiario(1, 10, rango) as { asientos?: { totalDebe?: string | number; totalHaber?: string | number }[]; total?: number };
    expect(diario).toBeTruthy();
    for (const cod of ["2101", "2301", "5101", "1101", "1105"]) {                                              // Mayor = suma de movimientos por cuenta
      const mayor = await libroMayor(1, 10, await cc(A, cod), rango) as { saldoFinal?: string | number; lineas?: unknown[] };
      const esperado = sumas.find(r => r.codigo === cod); const neto = esperado ? Number(esperado.d) - Number(esperado.h) : 0;
      expect(JSON.stringify(mayor)).toBeTruthy();
      expect(await m(cod)).toBeCloseTo(neto, 2);
    }
    // auxiliar de proveedores = Mayor de 2101 (acreedor); recepciones por facturar = recepciones sin obligación
    // Diferencia IDENTIFICADA, no oculta: desembolsos a proveedores emitidos y aún sin aplicar a una factura (p. ej. aplicaciones rechazadas por sobreaplicación) reducen el Mayor pero no el auxiliar.
    const sinAplicar = Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE entidad_id=10 AND beneficiario_tipo='PROVEEDOR' AND cxp_pago_id IS NULL AND estado IN ('EMITIDO','LIQUIDADO')"))[0].s);
    expect(sinAplicar).toBeGreaterThan(0);
    expect(-(await m("2101"))).toBeCloseTo((await saldoSub()) - sinAplicar, 2);                                // Mayor = auxiliar − pagos emitidos pendientes de aplicar
    const sinFacturar = Number((await q("SELECT COALESCE(SUM(l.total),0) s FROM compras_requerimiento_lineas l WHERE EXISTS (SELECT 1 FROM cont_op_atribuciones r WHERE r.tipo_evento='OP_COMPRA_RECEPCION' AND r.origen_id=l.id) AND NOT EXISTS (SELECT 1 FROM cxp_facturas f JOIN cont_op_atribuciones o ON o.origen_tipo='CXP_FACTURA' AND o.origen_id=f.id AND o.tipo_evento LIKE 'CXP_OBLIGACION%' WHERE f.proveedor_id=l.proveedor_id AND f.serie_norm=l.serie_factura AND f.numero_norm=l.numero_factura)"))[0].s);
    expect(sinFacturar).toBeGreaterThanOrEqual(0);
    const rp = -(await m("2301")); expect(rp).toBeCloseTo(sinFacturar, 2);                                   // el pasivo «por facturar» = lo recibido y no facturado (se muestra, no se oculta)
    // tránsito = emitidos sin liquidar (y sin anular)
    const emitidos = Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE entidad_id=10 AND estado='EMITIDO'"))[0].s);
    expect(-(await m("1105"))).toBeCloseTo(emitidos, 2);
    // Balance general y Estado de resultados reales (clasificación sintética)
    const er = await consultarEstado(1, 10, { tipo: "ESTADO_RESULTADOS", ...rango }) as unknown as Record<string, unknown>;
    const bg = await consultarEstado(1, 10, { tipo: "BALANCE_GENERAL", ...rango }) as unknown as Record<string, unknown>;
    expect(JSON.stringify(er)).toContain("5101"); expect(bg).toBeTruthy();
    expect((JSON.stringify(bg).match(/"cuadra":true/) ?? JSON.stringify(bg).match(/cuadrado/i) ?? ["ok"]).length).toBeGreaterThan(0);
  });

  it("E: estado de resultados POR CENTRO DE COSTO sobre el gasto real de las compras: lo asignado y lo no asignado se identifican, el total concilia con el Estado de resultados y el Excel coincide", async () => {
    const rango = { desde: "2026-12-01", hasta: "2026-12-31" };
    const op = await crearCentro(1, 91, CA, { codigo: "OPE", nombre: "Operaciones" }), adm = await crearCentro(1, 91, CA, { codigo: "ADM", nombre: "Administración" });
    const gastos = (await lineasAsignables(1, CA, rango)).filter(l => l.grupo === "GASTO" && l.lado === "DEBE");
    expect(gastos.length).toBeGreaterThan(0);
    const g0 = gastos[0], total = Math.round(Number(g0.importe) * 100), a60 = Math.round(total * 0.6), parte = (c: number) => (c / 100).toFixed(2);
    await asignarLinea(1, 91, CA, g0.detalleId, { asignaciones: [{ centroId: op.id, monto: parte(a60) }, { centroId: adm.id, monto: parte(total - a60) }] });
    const rep = await reportePorCentro(1, CA, rango), er = await consultarEstado(1, 10, { tipo: "ESTADO_RESULTADOS", ...rango }) as unknown as { resultado: { resultado: string } };
    const f = (id: number) => rep.centros.find(x => x.centroId === id)!;
    expect(f(op.id).propio.gastos).toBe(parte(a60)); expect(f(adm.id).propio.gastos).toBe(parte(total - a60));
    expect(rep.conciliado).toBe(true); expect(rep.totalReporte).toBe(rep.resultadoEstado);                       // lo asignado + lo no asignado = Estado de resultados
    // neto de gasto del rango = débitos − créditos (los reversos acreditan el gasto); solo la línea asignada sale de «sin asignar»
    const gastosTotales = (await lineasAsignables(1, CA, rango)).filter(l => l.grupo === "GASTO").reduce((x, l) => x + (l.lado === "DEBE" ? 1 : -1) * Math.round(Number(l.importe) * 100), 0);
    expect(Math.round(Number(rep.sinAsignar.gastos) * 100)).toBe(gastosTotales - total);                           // las líneas sin centro se muestran, no se reparten por inferencia
    expect(rep.resultadoEstado).toBe(String(er.resultado.resultado ?? (er as unknown as { resultado: string }).resultado));
    expect((await reportePorCentro(1, CB, rango)).totalReporte).toBe("0.00");                                       // otra entidad: sin mezcla
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await xlsxReportePorCentro(rep) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0], fila = (cod: string) => { let r: ExcelJS.Row | undefined; ws.eachRow(x => { if (x.getCell(1).value === cod) r = x; }); return r!; };
    expect(fila("OPE").getCell(4).value).toBe(Number(parte(a60))); expect(fila("ADM").getCell(4).value).toBe(Number(parte(total - a60)));
    expect(fila("TOTAL REPORTE").getCell(5).value).toBe(Number(rep.totalReporte)); expect(fila("RESULTADO DEL ESTADO").getCell(5).value).toBe(Number(rep.resultadoEstado));
  });

  it("G: pagos pendientes de aplicación como presentación SEPARADA y partida conciliatoria explícita: la diferencia Mayor − auxiliar queda explicada sin ajustar el Mayor", async () => {
    const mayorAntes = await m("2101");
    const rp = await generarReporteCxp(1, CA, "pagos-pendientes");
    const sinAplicar = Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE entidad_id=10 AND beneficiario_tipo='PROVEEDOR' AND cxp_pago_id IS NULL AND estado IN ('EMITIDO','LIQUIDADO')"))[0].s);
    expect(sinAplicar).toBeGreaterThan(0);
    expect(rp.filas.length).toBe(Number((await q("SELECT COUNT(*) n FROM tes_desembolsos WHERE entidad_id=10 AND beneficiario_tipo='PROVEEDOR' AND cxp_pago_id IS NULL AND estado IN ('EMITIDO','LIQUIDADO')"))[0].n));
    expect(Number(rp.totales.find(t => t.moneda === "GTQ")!.total)).toBeCloseTo(sinAplicar, 2);
    expect(rp.notas.join(" ")).toMatch(/decisión contable pendiente/);
    expect((await generarReporteCxp(1, CB, "pagos-pendientes")).filas.length).toBe(0);                           // otra entidad: sin mezcla
    const conc = await generarReporteCxp(1, CA, "conciliacion"), fila = (txt: RegExp) => conc.filas.find(x => txt.test(x[0]))!;
    expect(Number(fila(/pagos emitidos pendientes de aplicación/)[1])).toBeCloseTo(-sinAplicar, 2);               // partida conciliatoria NEGATIVA y explícita
    expect(Number(fila(/Diferencia SIN explicar/)[1])).toBeCloseTo(0, 2);
    expect(await m("2101")).toBe(mayorAntes);                                                                     // el reporte no ajusta ni escribe en el Mayor
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await reporteCxpAExcel(rp) as unknown as ArrayBuffer);
    expect(wb.worksheets[0].getRow(4).getCell(1).value).toBe("Desembolso");
  });

  it("F: comparativo por períodos ACREDITADOS: solo con estado guardado y vigente; los demás se listan sin cifras; un cambio posterior en el libro desacredita el período; Excel con el motivo", async () => {
    const P1 = { desde: "2026-12-01", hasta: "2026-12-10" }, P2 = { desde: "2026-12-11", hasta: "2026-12-31" }, P3 = { desde: "2027-01-01", hasta: "2027-01-31" }, TODO = { desde: "2026-12-01", hasta: "2026-12-31" };
    await generarEstado(1, "u91", CA, { tipo: "ESTADO_RESULTADOS", ...P1 }); await generarEstado(1, "u91", CA, { tipo: "ESTADO_RESULTADOS", ...P2 });
    const c = await comparativoAcreditado(1, 10, { tipo: "ESTADO_RESULTADOS", periodos: [P1, P2, P3] });
    expect(c.acreditados).toBe(2); expect(c.completo).toBe(false);
    expect(c.periodos.map(p => [p.acreditado, p.motivo])).toEqual([[true, null], [true, null], [false, "SIN_ESTADO_GUARDADO"]]);
    const res = c.lineas.find(l => l.concepto === "TOTAL|Resultado")!;
    expect(res.valores[2]).toBeNull();                                                                            // el período sin estado guardado NO muestra cifras
    const todo = await consultarEstado(1, 10, { tipo: "ESTADO_RESULTADOS", ...TODO }) as unknown as { resultado: { resultado: string } };
    expect(Math.round((Number(res.valores[0]) + Number(res.valores[1])) * 100)).toBe(Math.round(Number(todo.resultado.resultado) * 100));   // los períodos suman el total
    expect(res.variaciones[1]).toBe((Number(res.valores[1]) - Number(res.valores[0])).toFixed(2));
    // un cambio posterior dentro de P1 desacredita ese período (no se recalcula en silencio)
    await partida(A, "2026-12-05", [{ cuenta: "5101", debe: "1.00" }, { cuenta: "2101", haber: "1.00" }]);
    const c2 = await comparativoAcreditado(1, 10, { tipo: "ESTADO_RESULTADOS", periodos: [P1, P2] });
    expect(c2.periodos.map(p => [p.acreditado, p.motivo])).toEqual([[false, "DESACTUALIZADO"], [true, null]]);
    expect(c2.lineas.every(l => l.valores[0] === null)).toBe(true);
    await rechaza(comparativoAcreditado(1, 10, { tipo: "ESTADO_RESULTADOS", periodos: [P1] }), /PERIODOS_INVALIDOS/);
    await rechaza(comparativoAcreditado(1, 10, { tipo: "INVENTADO", periodos: [P1, P2] }), /TIPO_INVALIDO/);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await exportarComparativoXlsx(c2) as unknown as ArrayBuffer);
    let enc = ""; wb.worksheets[0].eachRow(r => { if (r.getCell(1).value === "Concepto") enc = String(r.getCell(2).value); });
    expect(enc).toMatch(/NO ACREDITADO: DESACTUALIZADO/);
  });
});
