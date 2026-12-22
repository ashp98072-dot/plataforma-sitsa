import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { contabilizarObligacionCxp } from "./obligacion";
import { aplicarAnticipoCxpLab, registrarAnticipoCxpLab } from "./anticipos-lab";
import { pagarFacturasConDesembolsoCxp } from "./pago-tesoreria";
import { registrarNotaCreditoCxp, listarNotasCreditoCxp } from "./nota-credito";
import { obtenerEstadoCuentaCxp } from "./estado-cuenta";
import { listarAntiguedadCxp } from "./antiguedad";
import { reversarPago } from "./pagos";
import { reversarOperacion, contabilizarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { crearChequera } from "@/lib/tesoreria/chequeras";
import { type Desembolso, anularDesembolso, autorizarDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso } from "@/lib/tesoreria/desembolsos";
import { importarExtracto, listarLineas, conciliarManual } from "@/lib/tesoreria/conciliacion";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx } from "@/lib/contabilidad/motor";
import { configurarRol, habilitarOperacion, sembrarReglasSinteticas } from "@/lib/contabilidad/operaciones/operaciones";
vi.mock("@/lib/contabilidad/reportes/estados-lab", () => ({ exigirLab: async () => {} }));

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `cxp_ncr_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Operaciones → Contabilidad / MariaDB desechable", () => {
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
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^cxp_ncr_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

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
  const nuevaFactura = async (num: string, total: string, prov = 5, isr = "0.00", moneda = "GTQ") => { const id = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, total_documento, isr_monto, total_neto_pagar) VALUES (1,10,?,'C',?,'C',?,?,?,?)", [prov, num, num, total, isr, (Number(total) - Number(isr)).toFixed(2)]))[0].insertId); await state.pool!.query("INSERT INTO cxp_factura_moneda_lab (empresa_id,entidad_id,factura_id,moneda,creado_por) VALUES (1,10,?,?,91)", [id, moneda]); return id; };
  const emitido = async (monto: string, extra: Record<string, unknown> = {}) => {
    let d: Desembolso = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "Proveedor 5", concepto: "Pago a proveedor", claveIdempotencia: `pg-${++kn}-${randomUUID().slice(0, 8)}`, ...extra });
    d = await solicitarDesembolso(A, U, d.id, { version: d.version }); d = await autorizarDesembolso(A, U2, d.id, { version: d.version });
    return emitirTransferencia(A, U, d.id, { version: d.version, referenciaPago: `TRF-${kn}` });
  };
  const saldoMayor = async (codigo: string) => Number((await q("SELECT COALESCE(SUM(det.haber-det.debe),0) s FROM cont_asiento_detalle det JOIN cont_asientos a ON a.id=det.asiento_id WHERE a.entidad_id=10 AND det.cuenta_id=?", [await cc(A, codigo)]))[0].s);
  const saldoSub = async () => Number((await q("SELECT COALESCE(SUM(f.total_neto_pagar),0) - COALESCE((SELECT SUM(ap.monto) FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.id=ap.pago_id WHERE p.estado<>'REVERSADO' AND p.entidad_id=10),0) s FROM cxp_facturas f WHERE f.entidad_id=10 AND f.estado_admin='REGISTRADA' AND EXISTS (SELECT 1 FROM cont_op_atribuciones a WHERE a.origen_tipo='CXP_FACTURA' AND a.origen_id=f.id AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.reverso_de_id=a.evento_id))"))[0].s);

  it("preparación con Tesorería REAL, motor, Operaciones y CxP", async () => {
    await state.pool!.query(`CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver TINYINT,puede_editar TINYINT) ENGINE=InnoDB;
      INSERT INTO usuario_modulo VALUES(91,NULL,'cxp_pagos',1,1),(91,NULL,'cxp_reversar_pago',1,1);
      CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo TINYINT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB; INSERT INTO cxp_proveedor_fiscal VALUES(1,10,5,1);
      CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL DEFAULT '', serie_norm VARCHAR(100) NOT NULL, numero_norm VARCHAR(100) NOT NULL, fecha_documento DATE NOT NULL DEFAULT '2026-12-07', estado_admin VARCHAR(20) NOT NULL DEFAULT 'REGISTRADA', fecha_vencimiento DATE NULL, motivo_anulacion VARCHAR(500) NULL, iva_monto DECIMAL(14,2) NOT NULL DEFAULT 0, isr_monto DECIMAL(14,2) NOT NULL DEFAULT 0, total_documento DECIMAL(14,2) NOT NULL, total_neto_pagar DECIMAL(14,2) NOT NULL, UNIQUE KEY uq_ambito (empresa_id, entidad_id, id)) ENGINE=InnoDB;
      CREATE TABLE compras_proveedores (id INT PRIMARY KEY, empresa_id INT NOT NULL, nombre_comercial VARCHAR(200) NOT NULL, nit VARCHAR(30) NULL, dias_credito INT NULL) ENGINE=InnoDB; INSERT INTO compras_proveedores VALUES (5,1,'Proveedor 5','7654321-0',30);
      CREATE TABLE compras_requerimientos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, estado VARCHAR(20) NOT NULL, entidad_requirente_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE compras_requerimiento_lineas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, proveedor_id INT NOT NULL, serie_factura VARCHAR(100) NULL, numero_factura VARCHAR(100) NULL, total DECIMAL(12,2) NOT NULL) ENGINE=InnoDB;`);
    await state.pool!.query(readFileSync("scripts/cxp-m3b1-ddl.sql", "utf8"));
    for (const f of ["src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "src/lib/tesoreria/sql/tes-t4-laboratorio.sql"]) await state.pool!.query(readFileSync(f, "utf8"));
    for (const f of ["mil-cont07-anticipos-cxp-lab.sql", "mil-cxp-anticipo-devolucion-lab.sql", "mil-cxp-reversion-devolucion-lab.sql"]) await state.pool!.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool!.query(readFileSync("sql/lab-2026-12-cxp-complemento-migrate.sql", "utf8"));
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'5101','Gastos','Gasto'),(1,10,'2301','Retenciones por pagar','Pasivo')");
    await state.pool!.query("INSERT INTO cont_centros_costo (empresa_id, entidad_id, codigo, nombre, nivel, activo, creado_por) VALUES (1,10,'OP-1','Operaciones',1,1,91)");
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


  const centro = async () => Number((await q("SELECT id FROM cont_centros_costo WHERE empresa_id=1 AND entidad_id=10 AND codigo='OP-1'"))[0].id);
  const netoCentro = async () => Number((await q("SELECT COALESCE(SUM(a.monto*IF(d.debe>0,1,-1)),0) s FROM cont_cc_asignaciones a JOIN cont_asiento_detalle d ON d.id=a.detalle_id WHERE a.centro_id=?", [await centro()]))[0].s);
  const nc = (facturaId: number, monto: string, numero: string, extra: Record<string, unknown> = {}) => registrarNotaCreditoCxp(1, CA, { facturaId, fecha: "2026-12-12", monto, serie: "NC", numero, motivo: "Descuento acordado", claveIdempotencia: `nc-${numero}-clave-001`, ...extra });

  it("laboratorio: si la base no está marcada como laboratorio no se escribe", async () => {
    const f = await nuevaFactura("190", "10.00");
    await state.pool!.query("RENAME TABLE cont_motor_laboratorio TO cont_motor_laboratorio_oculta");   // la base deja de estar marcada como laboratorio
    await rechaza(registrarNotaCreditoCxp(1, CA, { facturaId: f, fecha: "2026-12-12", monto: "1.00", numero: "L0", motivo: "sin lab", claveIdempotencia: "nc-sinlab-0001" }), /LABORATORIO_NO_DISPONIBLE/);
    await state.pool!.query("RENAME TABLE cont_motor_laboratorio_oculta TO cont_motor_laboratorio");
    vi.stubEnv("MIL07_CXP_ANTICIPOS_LAB", "si");
  });

  it("retención con regla SINTÉTICA: bloqueada hasta que Contabilidad habilite la variante; luego bruto = neto + retención y el pago es por el neto", async () => {
    await configurarRol(1, CA, "RETENCIONES_PROVEEDOR_POR_PAGAR", await cc(A, "2301"));
    const f = await nuevaFactura("200", "1000.00", 5, "50.00");
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true }), /OPERACION_NO_HABILITADA/);
    expect(await conteo("cont_op_atribuciones", `origen_id=${f} AND origen_tipo='CXP_FACTURA'`)).toBe(0);
    await habilitarOperacion(1, CA, "CXP_OBLIGACION_DIRECTA_RET", true);
    const r = await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    expect(r.tipoEvento).toBe("CXP_OBLIGACION_DIRECTA_RET");
    const ls = await q("SELECT d.cuenta_id, d.debe, d.haber FROM cont_asiento_detalle d WHERE d.asiento_id=? ORDER BY d.id", [r.asientoId]);
    expect(ls.map(x => [Number(x.debe), Number(x.haber)])).toEqual([[1000, 0], [0, 950], [0, 50]]);
    expect(await saldoMayor("2101")).toBeGreaterThanOrEqual(950);
    const d = await emitido("950.00");
    const p = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "950.00" }], claveIdempotencia: "ret-pago-0001" });
    expect(p.repetido).toBe(false);
    const ya = await emitido("50.00");
    await rechaza(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: ya.id, aplicaciones: [{ facturaId: f, monto: "50.00" }], claveIdempotencia: "ret-pago-0002" }), /SOBREAPLICACION/);   // la retención NO se paga al proveedor
    await rechaza(nc(f, "10.00", "R1"), /NC_FACTURA_CON_RETENCION/);
  });

  it("nota de crédito: reduce la factura, un evento, subledger = Mayor, centro de costo, idempotencia y duplicado", async () => {
    const f = await nuevaFactura("300", "600.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true, centroId: await centro() });
    const gasto0 = await saldoMayor("5101");
    await habilitarOperacion(1, CA, "CXP_NOTA_CREDITO_DIRECTA", true);
    const antes = { ev: await conteo("cont_eventos"), nc: await conteo("cxp_nota_credito_lab") };
    const n = await nc(f, "100.00", "1", { centroId: await centro() });
    expect(n.repetido).toBe(false);
    expect(await conteo("cont_eventos")).toBe(antes.ev + 1);   // UN evento por nota
    expect(await saldoMayor("5101") - gasto0).toBe(100);       // el gasto baja 100 (saldo acreedor = haber − debe sube 100 en esa convención)
    const ls = await q("SELECT d.debe, d.haber, c.codigo FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY d.id", [n.asientoId]);
    expect(ls.map(x => [x.codigo, Number(x.debe), Number(x.haber)])).toEqual([["2101", 100, 0], ["5101", 0, 100]]);
    const rep = await nc(f, "100.00", "1", { centroId: await centro() });
    expect(rep).toMatchObject({ repetido: true, notaId: n.notaId });
    expect(await conteo("cont_eventos")).toBe(antes.ev + 1);
    await rechaza(nc(f, "100.00", "1", { claveIdempotencia: "otra-clave-0001" }), /NC_DUPLICADA/);
    await rechaza(registrarNotaCreditoCxp(1, CA, { facturaId: f, fecha: "2026-12-12", monto: "99.00", serie: "NC", numero: "1b", motivo: "x distinto", claveIdempotencia: "nc-1-clave-001" }), /CLAVE_REUTILIZADA/);
    expect(await netoCentro()).toBeGreaterThan(0);
    expect((await listarNotasCreditoCxp(1, CA)).find(x => x.id === n.notaId)).toMatchObject({ monto: "100.00", factura: "C-300" });
    // el saldo de CxP (que usan pagos, estado de cuenta y antigüedad) ya descuenta la nota
    const d = await emitido("500.00");
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "500.00" }], claveIdempotencia: "nc-pago-0001" });   // 600 − 100 = 500 pagaderos
    await rechaza(nc(f, "1.00", "2"), /NC_EXCEDE_SALDO/);   // factura saldada: otra nota generaría saldo a favor (decisión #6 B)
  });

  it("estado de cuenta y antigüedad: la nota vigente reduce el saldo y se muestra aparte; al reversarla el saldo se restituye", async () => {
    const f = await nuevaFactura("330", "900.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const filaEc = async () => (await obtenerEstadoCuentaCxp(1, 10, { proveedorId: 5, moneda: "GTQ", incluirPagadas: true, incluirAnuladas: false }, { verPagos: true, verFiscal: false }, "2026-12-31")).filas.find(x => x.documento?.includes("330") || x.numero === "330");
    const antig = async () => (await listarAntiguedadCxp(1, 10, { moneda: "GTQ", proveedorId: 5 } as never, "2026-12-31")).filas.find(x => JSON.stringify(x).includes("330"));
    expect(Number((await filaEc())?.saldo)).toBe(900);
    const n = await nc(f, "250.00", "E1");
    const ec = await filaEc();
    expect(ec).toMatchObject({ saldo: "650.00", notaCreditoAplicada: "250.00" });
    expect(Number((await antig())?.saldo)).toBe(650);
    await reversarOperacion(1, CA, { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: n.notaId, fecha: "2026-12-12", motivo: "se anula la nota" });
    expect(Number((await filaEc())?.saldo)).toBe(900);
    expect(Number((await antig())?.saldo)).toBe(900);
  });

  it("nota de crédito: bloqueos sin efectos (recepción sin política, USD, anulada, fecha anterior, sin obligación, sin B1) y reverso en orden", async () => {
    const f = await nuevaFactura("310", "400.00"), usd = await nuevaFactura("311", "100.00", 5, "0.00", "USD"), sinOb = await nuevaFactura("312", "50.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const efectos = async () => JSON.stringify([await conteo("cont_eventos"), await conteo("cxp_nota_credito_lab"), await conteo("cont_asientos")]);
    const antes = await efectos();
    await rechaza(nc(usd, "10.00", "U1"), /MONEDA_NO_SOPORTADA/);
    await rechaza(nc(sinOb, "10.00", "S1"), /OBLIGACION_NO_CONTABILIZADA/);
    await rechaza(nc(f, "10.00", "F0", { fecha: "2026-12-01" }), /NC_FECHA_ANTERIOR_FACTURA/);
    await rechaza(nc(f, "500.00", "F1"), /NC_EXCEDE_SALDO/);
    await rechaza(nc(f, "0.001", "F2"), /CAMPO_INVALIDO/);
    await rechaza(nc(999999, "10.00", "F3"), /DOCUMENTO_NO_ENCONTRADO/);
    await rechaza(registrarNotaCreditoCxp(1, { entidadId: 10, usuarioId: 94, admin: false }, { facturaId: f, fecha: "2026-12-12", monto: "10.00", numero: "F4", motivo: "sin B1", claveIdempotencia: "nc-sinb1-0001" }), /403|autoriz/i);
    await state.pool!.query("UPDATE cxp_facturas SET estado_admin='ANULADA' WHERE id=?", [sinOb]);
    await rechaza(nc(sinOb, "10.00", "S2"), /FACTURA_ANULADA/);
    expect(await efectos()).toBe(antes);
    const n = await nc(f, "40.00", "F5");
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-12", motivo: "x" }), /FACTURA_CON_APLICACIONES/);   // con una nota vigente la obligación no se reversa
    const s0 = await saldoMayor("2101");
    await reversarOperacion(1, CA, { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: n.notaId, fecha: "2026-12-12", motivo: "nota emitida por error" });
    expect(await saldoMayor("2101")).toBe(s0 + 40);   // el contra-asiento restituye el pasivo
    expect((await q("SELECT reversado_en IS NOT NULL r FROM cxp_nota_credito_lab WHERE id=?", [n.notaId]))[0].r).toBe(1);
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "CXP_NOTA_CREDITO_DIRECTA", origenId: n.notaId, fecha: "2026-12-12", motivo: "otra vez" }), /OPERACION_REVERSADA/);
    await reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-12", motivo: "ya sin notas vigentes" });
  });

  it("nota de crédito sobre obligación por RECEPCIÓN: bloqueada (contrapartida sin política, pregunta #13) y sin efectos", async () => {
    await state.pool!.query("CREATE TABLE mil04_eventos_lab (id BIGINT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, requerimiento_id INT NOT NULL, linea_id INT NOT NULL, tipo VARCHAR(30) NOT NULL, registrado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB");
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'2401','Recepciones por facturar','Pasivo')");
    await configurarRol(1, CA, "RECEPCIONES_POR_FACTURAR", await cc(A, "2401"));
    for (const t of ["OP_COMPRA_RECEPCION", "CXP_OBLIGACION"]) await habilitarOperacion(1, CA, t, true);
    const rq = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimientos (empresa_id, estado, entidad_requirente_id) VALUES (1,'Autorizada',10)"))[0].insertId);
    const ln = Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO compras_requerimiento_lineas (empresa_id, requerimiento_id, proveedor_id, serie_factura, numero_factura, total) VALUES (1,?,5,'C','350',700.00)", [rq]))[0].insertId);
    await state.pool!.query("INSERT INTO mil04_eventos_lab (empresa_id, requerimiento_id, linea_id, tipo, registrado_en) VALUES (1,?,?,'BIEN_ACEPTADO','2026-12-05 09:00:00')", [rq, ln]);
    await contabilizarOperacion(1, CA, { tipoEvento: "OP_COMPRA_RECEPCION", origenId: ln });
    const f = await nuevaFactura("350", "700.00");
    expect((await contabilizarObligacionCxp(1, CA, { facturaId: f })).tipoEvento).toBe("CXP_OBLIGACION");
    const ev = await conteo("cont_eventos");
    await rechaza(nc(f, "10.00", "RC1"), /NC_CONTRAPARTIDA_SIN_POLITICA/);
    expect(await conteo("cont_eventos")).toBe(ev);
    expect(await conteo("cxp_nota_credito_lab", `factura_id=${f}`)).toBe(0);
  });

  it("concurrencia sin interbloqueos: notas de crédito entre sí y notas contra pagos de Tesorería sobre la misma factura nunca sobreaplican", async () => {
    const f = await nuevaFactura("320", "400.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const rs = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => nc(f, "150.00", `K${i}`)));
    expect(rs.filter(r => r.status === "fulfilled")).toHaveLength(2);   // 2 × 150 ≤ 400 < 3 × 150
    expect(rs.filter(r => r.status === "rejected").every(r => /NC_EXCEDE_SALDO/.test(String((r as PromiseRejectedResult).reason?.codigo)))).toBe(true);
    const g = await nuevaFactura("321", "500.00"); await contabilizarObligacionCxp(1, CA, { facturaId: g, sinRecepcion: true });
    const d = await emitido("400.00");
    const mezcla = await Promise.allSettled([nc(g, "150.00", "M1"), pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: g, monto: "400.00" }], claveIdempotencia: "mezcla-pago-001" })]);
    expect(mezcla.filter(r => r.status === "fulfilled")).toHaveLength(1);   // 150 + 400 > 500
    expect(mezcla.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason?.codigo))[0]).toMatch(/NC_EXCEDE_SALDO|SOBREAPLICACION/);
  });

  it("multimoneda sin conversiones: USD conserva su moneda original; no se contabiliza, no se paga y no se acredita; el anticipo USD aplica sin asientos y solo contra USD", async () => {
    const usd = await nuevaFactura("400", "100.00", 5, "0.00", "USD"), gtq = await nuevaFactura("401", "100.00");
    await rechaza(contabilizarObligacionCxp(1, CA, { facturaId: usd, sinRecepcion: true }), /MONEDA_NO_SOPORTADA/);
    const ant = (await registrarAnticipoCxpLab(1, 10, actor, { proveedorId: 5, fecha: "2026-12-01", monto: "60.00", moneda: "USD", referencia: "ANT-USD", clave: "clave-anticipo-usd-1" })).id;
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") };
    await aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ant, facturaId: usd, fecha: "2026-12-10", monto: "25.50", clave: "aplica-usd-0000001" });
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") }).toEqual(antes);
    expect((await q("SELECT moneda, monto FROM cxp_anticipo_aplicacion_lab WHERE factura_id=?", [usd]))[0]).toMatchObject({ moneda: "USD", monto: "25.50" });
    await rechaza(aplicarAnticipoCxpLab(1, 10, actor, { anticipoId: ant, facturaId: gtq, fecha: "2026-12-10", monto: "10.00", clave: "aplica-usd-0000002" }), /MONEDA|moneda/);
    const d = await emitido("10.00");
    await rechaza(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: usd, monto: "10.00" }], claveIdempotencia: "usd-pago-0001" }), /OBLIGACION_NO_CONTABILIZADA|MONEDA_NO_SOPORTADA/);
  });
});
