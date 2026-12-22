import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { contabilizarObligacionCxp } from "./obligacion";
import { aplicarAnticipoCxpLab, devolverAnticipoCxpLab, listarAnticiposCxpLab, registrarAnticipoCxpLab, reversarAplicacionCxpLab, reversarDevolucionCxpLab } from "./anticipos-lab";
import { REGLA_INGRESO_SINTETICA, TIPO_INGRESO_DEVOLUCION } from "@/lib/tesoreria/contabilizacion";
import { pagarFacturasConDesembolsoCxp } from "./pago-tesoreria";
import { reversarPago } from "./pagos";
import { reversarOperacion, contabilizarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { crearChequera } from "@/lib/tesoreria/chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso } from "@/lib/tesoreria/desembolsos";
import { importarExtracto, listarLineas, conciliarManual } from "@/lib/tesoreria/conciliacion";
import { conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso } from "@/lib/tesoreria/conciliacion-ingresos";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { configurarRol, habilitarOperacion, sembrarReglasSinteticas } from "@/lib/contabilidad/operaciones/operaciones";
const REAL = process.env.TES_EXIGIR_11_8_9 === "SI";
// En CI (MariaDB 11.8.9) se usa el exigirLab REAL con el perfil de CI desechable; solo en local (otra versión) se omite la verificación de versión.
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => process.env.TES_EXIGIR_11_8_9 === "SI" ? await importOriginal() : { ...(await importOriginal<object>()), exigirLab: async () => {} });

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = REAL ? "mil_ci_sintetico" : `cxp_pagos_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Anticipos de proveedores: recorrido único con escritores reales / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
    await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    if (REAL) { await admin.query(`DROP USER IF EXISTS 'mil_ci_app'@'%'`); await admin.query(`CREATE USER 'mil_ci_app'@'%' IDENTIFIED BY 'ci-desechable'`); await admin.query(`GRANT ALL ON ${db}.* TO 'mil_ci_app'@'%'`); }
    state.pool = mysql.createPool({ ...conf(), user: REAL ? "mil_ci_app" : "root", password: REAL ? "ci-desechable" : "", database: db, multipleStatements: true, connectionLimit: 40, dateStrings: true });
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
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^(cxp_pagos_[a-f0-9]{32}|mil_ci_sintetico)$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); if (REAL) await admin.query("DROP USER IF EXISTS 'mil_ci_app'@'%'"); await admin.end(); } });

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
      CREATE TABLE compras_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, estado VARCHAR(20) NOT NULL, entidad_requirente_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE compras_requerimiento_lineas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, proveedor_id INT NOT NULL, serie_factura VARCHAR(100) NULL, numero_factura VARCHAR(100) NULL, total DECIMAL(12,2) NOT NULL) ENGINE=InnoDB;`);
    await state.pool!.query(readFileSync("scripts/cxp-m3b1-ddl.sql", "utf8"));
    for (const f of ["src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "src/lib/tesoreria/sql/tes-t4-laboratorio.sql"]) await state.pool!.query(readFileSync(f, "utf8"));
    for (const f of ["mil-cont07-anticipos-cxp-lab.sql", "mil-cxp-anticipo-devolucion-lab.sql", "mil-cxp-reversion-devolucion-lab.sql"]) await state.pool!.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'5101','Gastos','Gasto')");
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "2101"), grupo: "PASIVO", seccion: "Operación" }]);
    await configurarRol(1, CA, "GASTOS_OPERATIVOS", await cc(A, "5101")); await configurarRol(1, CA, "PROVEEDORES", await cc(A, "2101")); await configurarRol(1, CA, "BANCOS", await cc(A, "1101"));
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await sembrarReglasSinteticas(1, CA); await habilitarOperacion(1, CA, "CXP_OBLIGACION_DIRECTA", true);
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

  it("laboratorio: marca de CI, tablas de anticipos, reglas de ingreso por devolución y permisos", async () => {
    await state.pool!.query(`CREATE TABLE IF NOT EXISTS cont_lab_desechable (id INT PRIMARY KEY, token VARCHAR(40) NOT NULL) ENGINE=InnoDB; INSERT INTO cont_lab_desechable VALUES (1,'ci-desechable-v1') ON DUPLICATE KEY UPDATE token=VALUES(token);
      CREATE TABLE compras_proveedores (id INT PRIMARY KEY, empresa_id INT NOT NULL, nombre_comercial VARCHAR(120) NOT NULL) ENGINE=InnoDB; INSERT INTO compras_proveedores VALUES (5,1,'Proveedor 5');
      CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver TINYINT,puede_editar TINYINT) ENGINE=InnoDB;
      INSERT INTO usuario_modulo VALUES(91,NULL,'cxp_pagos',1,1),(91,NULL,'cxp_reversar_pago',1,1),(92,NULL,'cxp_pagos',1,1);`);
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql", "utf8"));
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql", "utf8"));
    await state.pool!.query(readFileSync("sql/mil-cxp-devolucion-tesoreria-lab.sql", "utf8"));
    const c = await state.pool!.getConnection();
    try { await c.beginTransaction(); await definirReglaTx(c, 1, CA, { tipo: TIPO_INGRESO_DEVOLUCION, moneda: "GTQ", estado: "SINTETICA", lineas: REGLA_INGRESO_SINTETICA }); await c.commit(); } finally { c.release(); }
    const e = { MIL07_CXP_ANTICIPOS_LAB: "si", NODE_ENV: "test", MIL06_ESTADOS_LAB: "si", MIL_LAB_PERFIL: "ci-desechable", GITHUB_ACTIONS: "true", CI: "true", DB_USER: "mil_ci_app", DB_NAME: "mil_ci_sintetico", DB_HOST: "127.0.0.1", DB_PORT: "3407" };
    for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v);
    expect(await conteo("cont_lab_desechable")).toBe(1);
  });

  const disp = async (anticipoId: number) => Number((await listarAnticiposCxpLab(1, 10, actor)).find(a => a.id === anticipoId)!.disponible);
  const saldoFactura = async (f: number) => Number((await q("SELECT f.total_neto_pagar - COALESCE((SELECT SUM(ap.monto) FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND ap.factura_id=f.id),0) - COALESCE((SELECT SUM(x.monto) FROM cxp_anticipo_aplicacion_lab x WHERE x.factura_id=f.id AND x.reversado_en IS NULL),0) s FROM cxp_facturas f WHERE f.id=?", [f]))[0].s);
  let F = 0, ANT = 0, APL1 = 0, DEV = 0, DES = 0;

  it("registro y disponibilidad del anticipo (sin efecto contable)", async () => {
    const ev = await conteo("cont_eventos");
    const r = await registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 5, fecha: "2026-12-05", monto: "1000.00", moneda: "GTQ", referencia: "ANT-QA-1", clave: "anticipo-recorrido-0001" });
    ANT = r.id; expect(r.repetido).toBe(false);
    expect(await registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 5, fecha: "2026-12-05", monto: "1000.00", moneda: "GTQ", referencia: "ANT-QA-1", clave: "anticipo-recorrido-0001" })).toEqual({ id: ANT, repetido: true });
    expect(await disp(ANT)).toBe(1000); expect(await conteo("cont_eventos")).toBe(ev);
    await rechaza(registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 5, fecha: "2026-12-05", monto: "999.00", moneda: "GTQ", referencia: "ANT-QA-1", clave: "anticipo-recorrido-0001" }), /CLAVE_REUTILIZADA/);
    await rechaza(registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 99, fecha: "2026-12-05", monto: "10.00", moneda: "GTQ", referencia: "X", clave: "anticipo-recorrido-0002" }), /PROVEEDOR_NO_DISPONIBLE/);
  });

  it("obligación → aplicación PARCIAL del anticipo → pago por Tesorería del resto → saldo 0; Mayor = subledger", async () => {
    F = await nuevaFactura("301", "600.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: F, sinRecepcion: true });
    expect(await saldoMayor("2101")).toBe(600);
    const a1 = await aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, facturaId: F, fecha: "2026-12-08", monto: "200.00", clave: "apl-recorrido-0001" }); APL1 = a1.id;
    expect(await aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, facturaId: F, fecha: "2026-12-08", monto: "200.00", clave: "apl-recorrido-0001" })).toEqual({ id: APL1, repetido: true });
    expect(await disp(ANT)).toBe(800); expect(await saldoFactura(F)).toBe(400);
    DES = (await emitido("400.00")).id;
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: DES, aplicaciones: [{ facturaId: F, monto: "400.00" }], claveIdempotencia: "pago-recorrido-0001" });
    expect(await saldoFactura(F)).toBe(0);
    expect(await saldoMayor("2101")).toBe(200);   // 600 − 400 emitidos; los 200 aplicados del anticipo no tocan el Mayor (no hubo asiento del anticipo en esta fase)
    await rechaza(aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, facturaId: F, fecha: "2026-12-08", monto: "1.00", clave: "apl-recorrido-0002" }), /SOBREAPLICACION|supera/);
  });

  it("aplicación TOTAL sobre otra factura y devolución del remanente con ingreso de Tesorería (1 evento, 1 asiento)", async () => {
    const F2 = await nuevaFactura("302", "300.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: F2, sinRecepcion: true });
    await aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, facturaId: F2, fecha: "2026-12-09", monto: "300.00", clave: "apl-recorrido-0003" });
    expect(await saldoFactura(F2)).toBe(0); expect(await disp(ANT)).toBe(500);
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), ing: await conteo("tes_ingresos_lab") };
    const d = await devolverAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "500.00", referencia: "DEV-QA-1", clave: "dev-recorrido-0001" });
    DEV = d.id;
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), ing: await conteo("tes_ingresos_lab") }).toEqual({ ev: antes.ev + 1, as: antes.as + 1, ing: antes.ing + 1 });
    expect(await disp(ANT)).toBe(0);
    await rechaza(devolverAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "0.01", referencia: "X", clave: "dev-recorrido-0002" }), /SOBREAPLICACION/);
    const b = await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle"); expect(Number(b[0].d)).toBe(Number(b[0].h));
  });

  it("conciliación del pago y conciliación REAL del ingreso por Tesorería; un ingreso conciliado impide revertir la devolución", async () => {
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "600.00", csv: `fecha,descripcion,referencia,monto\n2026-12-12,Transferencia,TRF-${kn},-400.00` });
    const [l] = await listarLineas(A, ex.id);
    await conciliarManual(A, U, { lineaId: l.id, desembolsoId: DES });
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [DES]))[0].estado).toBe("LIQUIDADO");
    expect(await saldoMayor("2101")).toBe(1000);   // 600+300 obligaciones − 400 pagados (la conciliación no toca Proveedores) + 500 devolución vigente
    // Conciliación REAL del ingreso de la devolución (MIL-ACEL-13): extracto sintético con el crédito y conciliación automática por referencia + importe + moneda. No crea eventos ni asientos.
    const exIng = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "600.00", saldoFinal: "1100.00", csv: `fecha,descripcion,referencia,monto\n2026-12-10,Deposito devolucion anticipo,DEV-QA-1,500.00` });
    const evAntes = await conteo("cont_eventos"), asAntes = await conteo("cont_asientos");
    expect((await conciliarIngresosAutomatico(A, U, exIng.id)).conciliadas).toBe(1);
    expect(await conteo("cont_eventos")).toBe(evAntes); expect(await conteo("cont_asientos")).toBe(asAntes);
    const ingId = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXP_DEVOLUCION_ANTICIPO' AND origen_id=?", [DEV]))[0].id);
    expect((await q("SELECT conciliacion FROM tes_ingresos_lab WHERE id=?", [ingId]))[0].conciliacion).toBe("CONCILIADO");
    const antes = await conteo("cont_eventos");
    await rechaza(reversarDevolucionCxpLab(1, 10, actor, DEV, "Prueba de guarda"), /INGRESO_CONCILIADO/);
    expect(await conteo("cont_eventos")).toBe(antes); expect(await disp(ANT)).toBe(0);
    const [k] = await historialConciliacionesIngreso(A, { ingresoId: ingId });
    await deshacerConciliacionIngreso(A, U, k.id, { motivo: "Desconciliación para revertir la devolución" });
    expect((await q("SELECT conciliacion FROM tes_ingresos_lab WHERE id=?", [ingId]))[0].conciliacion).toBe("PENDIENTE");
  });

  it("reversión en orden: devolución → disponibilidad restaurada; aplicación → saldo de factura restaurado; no se reversa la obligación mientras haya aplicaciones", async () => {
    await reversarDevolucionCxpLab(1, 10, actor, DEV, "Devolución anulada");
    expect(await disp(ANT)).toBe(500);
    expect((await q("SELECT estado FROM tes_ingresos_lab WHERE origen_id=? AND origen_tipo='CXP_DEVOLUCION_ANTICIPO'", [DEV]))[0].estado).toBe("REVERTIDO");
    expect(await reversarDevolucionCxpLab(1, 10, actor, DEV, "Devolución anulada")).toEqual({ id: DEV, repetido: true });
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: F, motivo: "Prueba", fecha: "2026-12-11" }), /aplicad|pagos|ANTICIPO|APLICACIONES/i);
    await reversarAplicacionCxpLab(1, 10, actor, APL1, "Aplicación corregida");
    expect(await disp(ANT)).toBe(700); expect(await saldoFactura(F)).toBe(200);
    expect(await reversarAplicacionCxpLab(1, 10, actor, APL1, "Aplicación corregida")).toEqual({ id: APL1, repetido: true });
    const b = await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle"); expect(Number(b[0].d)).toBe(Number(b[0].h));
  });

  it("concurrencia: 6 aplicaciones simultáneas con anticipo disponible para 2 → exactamente 2, sin deadlock ni sobreaplicación", async () => {
    const A2 = (await registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 5, fecha: "2026-12-05", monto: "100.00", moneda: "GTQ", referencia: "ANT-QA-2", clave: "anticipo-recorrido-0003" })).id;
    const fs: number[] = [];
    for (let i = 0; i < 6; i++) { const f = await nuevaFactura(`40${i}`, "50.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true }); fs.push(f); }
    const rs = await Promise.allSettled(fs.map((f, i) => aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: A2, facturaId: f, fecha: "2026-12-09", monto: "50.00", clave: `apl-conc-000${i}-xxxxx` })));
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(2);
    expect(rs.filter(r => r.status === "rejected").every(r => /SOBREAPLICACION|supera/i.test(String((r as PromiseRejectedResult).reason?.codigo ?? "") + String((r as PromiseRejectedResult).reason?.message ?? "")))).toBe(true);
    expect(await disp(A2)).toBe(0);
    const ds = await Promise.allSettled(Array.from({ length: 5 }, () => devolverAnticipoCxpLab(1, 10, actor, { anticipoId: ANT, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "20.00", referencia: "DEV-C", clave: "dev-conc-0001-xxxxx" })));
    expect(ds.every(r => r.status === "fulfilled")).toBe(true);
    expect(await conteo("tes_ingresos_lab", "referencia='DEV-C'")).toBe(1);
  });

  it("B1 revocada, entidad ajena y compuerta de laboratorio: rechazo sin efectos", async () => {
    const snap = async () => JSON.stringify([await conteo("cxp_anticipo_aplicacion_lab"), await conteo("cxp_anticipo_devolucion_lab"), await conteo("cont_eventos"), await conteo("tes_ingresos_lab")]);
    const f = await nuevaFactura("501", "80.00");
    const entrada = { anticipoId: ANT, facturaId: f, fecha: "2026-12-09", monto: "10.00", clave: "apl-b1-0001-xxxxxxx" };
    const antes = await snap();
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91");
    try { await rechaza(aplicarAnticipoCxpLab(1, 10, actor, entrada), /SIN_AUTORIZACION_FISCAL|autoriz/i); } finally { await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91"); }
    await rechaza(aplicarAnticipoCxpLab(1, 11, actor, entrada), /NO_ENCONTRAD|no disponible/i);
    expect(await snap()).toEqual(antes);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") {
      vi.stubEnv("MIL_LAB_PERFIL", "");
      try { await rechaza(aplicarAnticipoCxpLab(1, 10, actor, entrada), /Laboratorio no disponible/i); } finally { vi.stubEnv("MIL_LAB_PERFIL", "ci-desechable"); }
      await state.pool!.query("UPDATE cont_lab_desechable SET token='otro' WHERE id=1");
      try { await rechaza(aplicarAnticipoCxpLab(1, 10, actor, entrada), /Laboratorio no disponible/i); } finally { await state.pool!.query("UPDATE cont_lab_desechable SET token='ci-desechable-v1' WHERE id=1"); }
      expect(await snap()).toEqual(antes);
    }
  });

  it("cierre: Mayor de Proveedores = obligaciones − pagos emitidos + devolución vigente; partida doble cuadrada", async () => {
    // obligaciones 600+300+6×50 = 1200; pago emitido 400; devolución vigente DEV-C 20 (la de 500 fue revertida)
    expect(await saldoMayor("2101")).toBe(820);
    const b = await q("SELECT COALESCE(SUM(debe),0) d, COALESCE(SUM(haber),0) h FROM cont_asiento_detalle"); expect(Number(b[0].d)).toBe(Number(b[0].h));
  });
});
