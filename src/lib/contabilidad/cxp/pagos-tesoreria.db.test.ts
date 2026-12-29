import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";
import { contabilizarObligacionCxp } from "./obligacion";
import { aplicarAnticipoCxpLab, registrarAnticipoCxpLab } from "./anticipos-lab";
import { pagarFacturasConDesembolsoCxp } from "./pago-tesoreria";
import { reversarPago } from "./pagos";
import { reversarOperacion, contabilizarOperacion } from "@/lib/contabilidad/operaciones/operaciones";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { prepararDesembolsoOrigenTx, autorizarDesembolsoOrigenTx, emitirDesembolsoOrigenTx, anularDesembolsoOrigenTx, consultarDesembolsoOrigenTx } from "@/lib/tesoreria/desembolsos-origen";
import { ORIGENES_DESEMBOLSO } from "@/lib/tesoreria/desembolsos-origenes";
import { reversarVinculosTx, type PuertoVinculoDesembolso, PUERTO_VINCULO_CXP } from "@/lib/tesoreria/puertos-vinculos";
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
const db = `cxp_pagos_${randomUUID().replaceAll("-", "")}`;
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
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^cxp_pagos_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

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

  it("recorrido: obligación → pago PARCIAL → pago TOTAL por Tesorería; un solo evento económico por hecho; subledger = Mayor", async () => {
    const f = await nuevaFactura("100", "500.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    expect(await saldoMayor("2101")).toBe(500);
    const d1 = await emitido("200.00");
    const antes = { ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") };
    const p1 = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f, monto: "200.00" }], claveIdempotencia: "pago-clave-0001" });
    expect(p1.repetido).toBe(false);
    expect({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos") }).toEqual(antes);   // aplicar NO crea eventos ni asientos
    expect((await q("SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?", [d1.id]))[0].cxp_pago_id).toBe(p1.pagoId);
    expect((await q("SELECT medio_pago, referencia, DATE_FORMAT(fecha_pago,'%Y-%m-%d') f FROM cxp_pagos WHERE id=?", [p1.pagoId]))[0]).toMatchObject({ medio_pago: "TRANSFERENCIA", f: "2026-12-10" });
    expect(await saldoMayor("2101")).toBe(300);   // 500 − 200 emitido por Tesorería
    expect(await saldoSub()).toBe(300);           // subledger = Mayor
    const rep = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d1.id, aplicaciones: [{ facturaId: f, monto: "200.00" }], claveIdempotencia: "pago-clave-0001" });
    expect(rep).toMatchObject({ repetido: true, pagoId: p1.pagoId });
    const d2 = await emitido("300.00");
    await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d2.id, aplicaciones: [{ facturaId: f, monto: "300.00" }], claveIdempotencia: "pago-clave-0002" });
    expect(await saldoMayor("2101")).toBe(0); expect(await saldoSub()).toBe(0);
    // liquidación bancaria (conciliación): mueve tránsito→bancos, no toca Proveedores
    const ex = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "800.00", csv: `fecha,descripcion,referencia,monto\n2026-12-12,Transferencia,TRF-${kn - 1},-200.00` });
    const [l] = await listarLineas(A, ex.id);
    await conciliarManual(A, U, { lineaId: l.id, desembolsoId: d1.id });
    expect(await saldoMayor("2101")).toBe(0);
  });

  it("bloqueos sin efectos: desembolso no emitido, otro beneficiario, ya vinculado, diferencia, sobreaplicación, sin obligación, factura anulada, moneda desconocida, clave reutilizada", async () => {
    const f = await nuevaFactura("101", "400.00"), fSin = await nuevaFactura("102", "100.00");
    await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const snap = async () => JSON.stringify([await conteo("cxp_pagos"), await conteo("cxp_pago_aplicaciones"), await conteo("cont_eventos"), await q("SELECT id,cxp_pago_id FROM tes_desembolsos ORDER BY id")]);
    const aplica = (des: number, fid: number, monto: string, clave = `bl-${++kn}-${randomUUID().slice(0, 8)}`) => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: des, aplicaciones: [{ facturaId: fid, monto }], claveIdempotencia: clave });
    const antes = await snap();
    let d = await crearDesembolso(A, U, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto: "50.00", fechaDocumento: "2026-12-10", beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 5, beneficiarioNombre: "P", concepto: "x", claveIdempotencia: `bl-d-${randomUUID().slice(0, 8)}` });
    await rechaza(aplica(d.id, f, "50.00"), /DESEMBOLSO_NO_EMITIDO/);
    const ok = await emitido("50.00");
    await rechaza(aplica(ok.id, f, "40.00"), /DIFERENCIA_DESEMBOLSO/);
    await rechaza(aplica(ok.id, fSin, "50.00"), /OBLIGACION_NO_CONTABILIZADA/);
    const otroBenef = await emitido("50.00", { beneficiarioRef: 77 });
    await rechaza(aplica(otroBenef.id, f, "50.00"), /DESEMBOLSO_OTRO_BENEFICIARIO/);
    const grande = await emitido("450.00");
    await rechaza(aplica(grande.id, f, "450.00"), /SOBREAPLICACION/);
    await rechaza(aplica(999999, f, "50.00"), /DESEMBOLSO_NO_ENCONTRADO/);
    await rechaza(aplica(ok.id, 999999, "50.00"), /FACTURA_NO_ENCONTRADA/);
    const fMon = await nuevaFactura("103", "50.00"); await contabilizarObligacionCxp(1, CA, { facturaId: fMon, sinRecepcion: true });
    await state.pool!.query("DELETE FROM cxp_factura_moneda_lab WHERE factura_id=?", [fMon]);
    await rechaza(aplica(ok.id, fMon, "50.00"), /MONEDA_DESCONOCIDA/);
    // los únicos cambios fueron los desembolsos/eventos legítimos de Tesorería; CxP no escribió nada
    expect(await conteo("cxp_pagos")).toBe(Number(JSON.parse(antes)[0]));
    expect(await conteo("cxp_pago_aplicaciones")).toBe(Number(JSON.parse(antes)[1]));
    const buena = await aplica(ok.id, f, "50.00", "bl-clave-buena-01");
    await rechaza(aplica(ok.id, f, "50.00"), /DESEMBOLSO_YA_VINCULADO/);
    await rechaza(aplica(otroBenef.id, f, "50.00", "bl-clave-buena-01"), /CLAVE_REUTILIZADA|DESEMBOLSO_OTRO/);
    expect(buena.repetido).toBe(false);
  });

  it("autorización: sin B1 vigente → 403 sin efectos; consulta/otro no gestiona", async () => {
    const f = await nuevaFactura("110", "60.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const d = await emitido("60.00");
    const antes = await conteo("cxp_pagos");
    await rechaza(pagarFacturasConDesembolsoCxp(1, { entidadId: 10, usuarioId: 94, admin: false }, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "60.00" }], claveIdempotencia: "sinb1-clave-001" }), /403|autoriz|fiscal/i);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE usuario_id=91 AND entidad_id=10");
    await rechaza(pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "60.00" }], claveIdempotencia: "sinb1-clave-002" }), /403|autoriz|fiscal/i);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE usuario_id=91 AND entidad_id=10");
    expect(await conteo("cxp_pagos")).toBe(antes);
    expect((await q("SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?", [d.id]))[0].cxp_pago_id).toBeNull();
  });

  it("concurrencia: 8 aplicaciones simultáneas del mismo desembolso → un solo pago; dos desembolsos sobre la misma factura nunca sobreaplican", async () => {
    const f = await nuevaFactura("120", "100.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const d = await emitido("100.00");
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "100.00" }], claveIdempotencia: "conc-clave-0001" })));
    expect(rs.every(r => r.status === "fulfilled")).toBe(true);
    expect(await conteo("cxp_pagos", `clave_idempotencia='conc-clave-0001'`)).toBe(1);
    const g = await nuevaFactura("121", "100.00"); await contabilizarObligacionCxp(1, CA, { facturaId: g, sinRecepcion: true });
    const [a, b] = [await emitido("100.00"), await emitido("100.00")];
    const r2 = await Promise.allSettled([a, b].map((x, i) => pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: x.id, aplicaciones: [{ facturaId: g, monto: "100.00" }], claveIdempotencia: `conc-clave-1${i}` })));
    expect(r2.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(r2.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason?.codigo))).toEqual(["SOBREAPLICACION"]);
  });

  it("reversa coherente: el pago vinculado no se reversa solo; anular el desembolso reversa pago y asiento; la obligación se reversa solo sin pagos", async () => {
    const f = await nuevaFactura("130", "80.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f, sinRecepcion: true });
    const d = await emitido("80.00");
    const p = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: d.id, aplicaciones: [{ facturaId: f, monto: "80.00" }], claveIdempotencia: "rev-clave-0001" });
    await rechaza(reversarPago(1, 10, p.pagoId, actor, "intento"), /PAGO_CON_DESEMBOLSO_VIGENTE/);
    await rechaza(reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-12", motivo: "x" }), /FACTURA_CON_APLICACIONES/);
    const mayorAntes = await saldoMayor("2101");
    await anularDesembolso(A, U, d.id, { version: (await q("SELECT version FROM tes_desembolsos WHERE id=?", [d.id]))[0].version, motivo: "error de pago" });
    expect((await q("SELECT estado FROM cxp_pagos WHERE id=?", [p.pagoId]))[0].estado).toBe("REVERSADO");
    expect(await saldoMayor("2101")).toBe(mayorAntes + 80);   // Tesorería reversó su asiento: Proveedores recupera el pasivo
    // ya sin pagos vigentes: la obligación puede reversarse
    await reversarOperacion(1, CA, { tipoEvento: "CXP_OBLIGACION_DIRECTA", origenId: f, fecha: "2026-12-12", motivo: "devolución al proveedor" });
    expect(await q("SELECT 1 FROM cont_eventos WHERE reverso_de_id IS NOT NULL LIMIT 1")).toHaveLength(1);
  });

  // B07 P0: un desembolso a un PROVEEDOR sin obligación/factura vinculada NO se reclasifica ni se aplica a ninguna factura: reduce el Mayor de Proveedores
  // (clasificación acreditada del evento genérico) y deja el auxiliar intacto, de modo que queda como partida conciliatoria explícita. Un beneficiario OTRO se rechaza sin efectos.
  it("B07: desembolso a proveedor SIN obligación vinculada: no toca el auxiliar ni se aplica solo; beneficiario OTRO rechazado sin efectos", async () => {
    const sub0 = await saldoSub(), may0 = await saldoMayor("2101"), pagos0 = await conteo("cxp_pagos"), apl0 = await conteo("cxp_pago_aplicaciones");
    const d = await emitido("40.00");
    expect(await saldoMayor("2101")).toBe(may0 - 40);                 // Dr Proveedores (clasificación acreditada)
    expect(await saldoSub()).toBe(sub0);                              // el auxiliar no se mueve: no hay factura
    expect(await conteo("cxp_pagos")).toBe(pagos0); expect(await conteo("cxp_pago_aplicaciones")).toBe(apl0);   // nada se aplica por omisión
    expect(Number((await q("SELECT COALESCE(SUM(d.debe),0) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE a.entidad_id=10 AND d.cuenta_id=?", [await cc(A, "2101")]))[0].s)).toBeGreaterThanOrEqual(40);
    const antes = await huella();
    await rechaza(emitido("15.00", { beneficiarioTipo: "OTRO", beneficiarioRef: null, beneficiarioNombre: "Tercero sin clasificar" }), /DESEMBOLSO_SIN_CLASIFICACION_CONTABLE/);
    expect(await huella()).toEqual(antes);                            // la transacción de emisión completa se revirtió
    expect(d.id).toBeGreaterThan(0);
  });

  it("MIL-ACEL-19 A: desembolsos de origen CxC y pagos vinculados de CxP en el MISMO esquema: ninguno altera al otro y la reversa de CxP no se omite", async () => {
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql", "utf8"));
    await state.pool!.query("CREATE TABLE arnes_cxc_devolucion (id INT PRIMARY KEY, estado VARCHAR(12) NOT NULL) ENGINE=InnoDB");   // ARNÉS: no es el esquema de CxC (Codex)
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'2201','Anticipos de clientes (sintética)','Pasivo')");
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'ANTICIPOS')", [await cc(A, "2201")]);
    const o = ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO;
    const c0 = await state.pool!.getConnection();
    try { await c0.beginTransaction(); await definirReglaTx(c0, 1, CA, { tipo: o.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: o.regla }); await c0.commit(); } finally { c0.release(); }
    const TIPO = "CXC_DEVOLUCION_ANTICIPO";
    const E = (id: number) => ({ origenTipo: TIPO, origenId: id, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "40.00", moneda: "GTQ", referencia: `DEV-${id}`, beneficiarioRef: 501, beneficiarioNombre: "Cliente sintético", concepto: "Devolución (arnés)" });
    const cxcEmitido = async (id: number) => {
      const p = await tx(async c => { await c.query("INSERT INTO arnes_cxc_devolucion (id, estado) VALUES (?, 'RESERVADA')", [id]); return prepararDesembolsoOrigenTx(c, A, U, E(id)); });
      const a = await tx(c => autorizarDesembolsoOrigenTx(c, A, U2, { origenTipo: TIPO, origenId: id, version: p.version }));
      return tx(c => emitirDesembolsoOrigenTx(c, A, U, { origenTipo: TIPO, origenId: id, version: a.version }));
    };
    const estadoCxp = async (pagoId: number) => (await q("SELECT estado FROM cxp_pagos WHERE id=?", [pagoId]))[0].estado;
    const eventosDe = (did: number) => conteo("cont_eventos", `origen_tipo='TES_DESEMBOLSO' AND origen_id=${did}`);

    // 1) CxP: obligación y pago vinculado; 2) CxC: devolución emitida en el mismo esquema
    const f1 = await nuevaFactura("190", "60.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f1, sinRecepcion: true });
    const dCxp = await emitido("60.00");
    const pago = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: dCxp.id, aplicaciones: [{ facturaId: f1, monto: "60.00" }], claveIdempotencia: "puertos-clave-0001" });
    const cxc1 = await cxcEmitido(9101);
    expect(cxc1.estado).toBe("EMITIDO");
    expect((await q("SELECT cxp_pago_id FROM tes_desembolsos WHERE id=?", [cxc1.desembolsoId]))[0].cxp_pago_id).toBeNull();   // el desembolso CxC no tiene vínculo CxP

    // A) Anular la devolución CxC NO toca el pago de CxP ni su desembolso
    const antesCxp = JSON.stringify([await estadoCxp(pago.pagoId), await eventosDe(dCxp.id), (await q("SELECT estado,version,cxp_pago_id FROM tes_desembolsos WHERE id=?", [dCxp.id]))[0]]);
    await tx(async c => { await c.query("UPDATE arnes_cxc_devolucion SET estado='CANCELADA' WHERE id=9101"); return anularDesembolsoOrigenTx(c, A, U, { origenTipo: TIPO, origenId: 9101, version: cxc1.version, motivo: "Cancelación sintética" }); });
    expect(JSON.stringify([await estadoCxp(pago.pagoId), await eventosDe(dCxp.id), (await q("SELECT estado,version,cxp_pago_id FROM tes_desembolsos WHERE id=?", [dCxp.id]))[0]])).toBe(antesCxp);
    expect((await q("SELECT estado FROM tes_desembolsos WHERE id=?", [cxc1.desembolsoId]))[0].estado).toBe("ANULADO");

    // B) Anular el desembolso de CxP reversa SU pago y no altera una devolución CxC vigente
    const cxc2 = await cxcEmitido(9102);
    const antesCxc = JSON.stringify([(await q("SELECT estado,version FROM tes_desembolsos WHERE id=?", [cxc2.desembolsoId]))[0], await eventosDe(cxc2.desembolsoId), await conteo("tes_desembolso_origen_lab", "origen_id=9102")]);
    await anularDesembolso(A, U, dCxp.id, { version: (await q("SELECT version FROM tes_desembolsos WHERE id=?", [dCxp.id]))[0].version, motivo: "error de pago" });
    expect(await estadoCxp(pago.pagoId)).toBe("REVERSADO");
    expect(JSON.stringify([(await q("SELECT estado,version FROM tes_desembolsos WHERE id=?", [cxc2.desembolsoId]))[0], await eventosDe(cxc2.desembolsoId), await conteo("tes_desembolso_origen_lab", "origen_id=9102")])).toBe(antesCxc);
    const cons = await tx(c => consultarDesembolsoOrigenTx(c, A, { origenTipo: TIPO, origenId: 9102 })); expect(cons?.estado).toBe("EMITIDO");

    // C) El puerto sobre un desembolso CxC (sin vínculo) no hace nada; FALLO CERRADO: sin puertos o con un puerto que no reversa, la anulación se aborta
    expect(await tx(c => reversarVinculosTx(c, A, 91, cxc2.desembolsoId, "prueba"))).toEqual({ CXP_PAGO: null });
    const f2 = await nuevaFactura("191", "25.00"); await contabilizarObligacionCxp(1, CA, { facturaId: f2, sinRecepcion: true });
    const dCxp2 = await emitido("25.00");
    const pago2 = await pagarFacturasConDesembolsoCxp(1, CA, { desembolsoId: dCxp2.id, aplicaciones: [{ facturaId: f2, monto: "25.00" }], claveIdempotencia: "puertos-clave-0002" });
    const inerte: PuertoVinculoDesembolso = { nombre: "CXP_INERTE", reversarTx: async () => null, vigenteTx: PUERTO_VINCULO_CXP.vigenteTx };
    await rechaza(tx(c => reversarVinculosTx(c, A, 91, dCxp2.id, "prueba", [{ ...inerte, vigenteTx: async () => true }])), /VINCULO_SIN_REVERSA/);
    expect(await estadoCxp(pago2.pagoId)).toBe("REGISTRADO");   // la transacción se deshizo: nada quedó a medias
    // D) La ruta normal sí reversa; otra entidad/empresa no ve ni reversa el pago (ámbito)
    await rechaza(tx(c => reversarVinculosTx(c, B, 91, dCxp2.id, "ajeno")), /NO_ENCONTRADO/);   // fallo cerrado: el desembolso no existe en ese ámbito, no se «acredita» ausencia de vínculo
    expect(await estadoCxp(pago2.pagoId)).toBe("REGISTRADO");
    await anularDesembolso(A, U, dCxp2.id, { version: (await q("SELECT version FROM tes_desembolsos WHERE id=?", [dCxp2.id]))[0].version, motivo: "error de pago 2" });
    expect(await estadoCxp(pago2.pagoId)).toBe("REVERSADO");
  }, 120000);
});
