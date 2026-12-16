import crypto, { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsiento } from "./asientos";
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { type Desembolso, crearDesembolso, solicitarDesembolso, autorizarDesembolso, emitirTransferencia, anularDesembolso } from "@/lib/tesoreria/desembolsos";
import { registrarIngresoTx } from "@/lib/tesoreria/ingresos";
import { prepararDesembolsoOrigenTx, autorizarDesembolsoOrigenTx, emitirDesembolsoOrigenTx } from "@/lib/tesoreria/desembolsos-origen";
import { ORIGENES_DESEMBOLSO } from "@/lib/tesoreria/desembolsos-origenes";
import { ORIGENES_INGRESO } from "@/lib/tesoreria/ingresos-origenes";
import { TIPO_EMITIDO, TIPO_LIQUIDADO } from "@/lib/tesoreria/contabilizacion";
import { definirReglaTx, asignarRolMotorTx } from "./motor";
import { operarPeriodo } from "./periodos";
import { CAPACIDADES_PERIODOS, permisoPeriodo } from "./periodos-contrato";
import { crearEjercicioConPeriodos } from "./calendario";
import { guardarClasificacion } from "./estados/estados";
import { cerrarEjercicio, revertirCierre } from "./cierre-contable";
import { sqlC3c2 } from "../../../scripts/ci/c3c2/migration.mjs";

/**
 * MIL-ACEL-06 §5: el cierre anual y el CONTROL EFECTIVO DE PERÍODOS (migraciones reales C3C1/C3C2 y `operarPeriodo` real de Codex, sin modificarlos) funcionan juntos;
 * nada incompatible entra después del cierre; concurrencia cierre ↔ escritores; el libro acumulativo no duplica saldos.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/cierre-periodos.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `c3c1_lab_${crypto.randomBytes(16).toString("hex")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
const amb = (usuarioId: number) => ({ entidadId: 5, usuarioId, admin: false });
const ctx = (id = 4) => ({ empresaId: 1, entidadId: 5, actor: { id, username: `u${id}` } });
const op = () => ({ operacion: randomUUID(), motivo: "Motivo de laboratorio ficticio y verificable" });
const TA = { empresaId: 1, entidadId: 5 }, T4 = { id: 4 }, T8 = { id: 8 };
let banco = 0;
const K = { caja: 101, capital: 301, resEj: 302, ventas: 401, gastos: 501 };
const espera = (ms: number) => new Promise(r => setTimeout(r, ms));
const codigo = async (p: Promise<unknown>, cod: string | RegExp) => { const e = (await p.then(() => null, x => x)) as (Error & { codigo?: string }) | null; expect(e, "debía rechazar").not.toBeNull(); const m = `${e!.codigo ?? ""} ${e!.message}`; expect(cod instanceof RegExp ? cod.test(m) : m.includes(cod), m).toBe(true); };
const asiento = (numero: string, fecha: string, ls: [number, number, number][]) => registrarAsiento(1, "t", { numero, fecha, lineas: ls.map(([cuentaId, debe, haber]) => ({ cuentaId, debe, haber })) }, amb(4));
const periodo = async (codigoP: string) => (await q("SELECT id, version, estado FROM cont_periodos WHERE codigo=?", [codigoP]))[0] as { id: number; version: number; estado: string };
const cerrarPeriodo = async (c: string) => { const p = await periodo(c); return operarPeriodo(ctx(), { ...op(), accion: "cerrar", periodoId: p.id, version: p.version }); };
const reabrirPeriodo = async (c: string) => { const p = await periodo(c); const s = await operarPeriodo(ctx(4), { ...op(), accion: "reabrir_solicitar", periodoId: p.id, version: p.version }); return operarPeriodo(ctx(8), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: true }); };

describe.skipIf(!habilitado)("Cierres y reaperturas con los escritores REALES de Tesorería y el motor (operarPeriodo real) / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY, activa TINYINT NOT NULL DEFAULT 1, modulos_json TEXT) ENGINE=InnoDB; INSERT INTO empresas VALUES (1,1,'["contabilidad"]');
      CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(100), rol_global VARCHAR(40) DEFAULT 'Contabilidad', activo TINYINT NOT NULL DEFAULT 1, acceso_todas_empresas TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO usuarios (id, username) VALUES (4,'u4'),(8,'u8'),(6,'u6');
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(1,8),(1,6);
      CREATE TABLE usuario_modulo (usuario_id INT, empresa_id INT NULL, modulo VARCHAR(80), puede_ver TINYINT) ENGINE=InnoDB;
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (101,1,5,'1101','Caja','Activo'),(301,1,5,'3101','Capital','Capital'),(302,1,5,'3201','Resultado','Capital'),(401,1,5,'4101','Ventas','Ingreso'),(501,1,5,'5101','Gastos','Gasto');`);
    for (const s of sqlC3c2(process.cwd(), db, "mariadb") as string[]) await state.pool.query(s);                       // migraciones REALES C3C1 + C3C2
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql", "lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql"]) await state.pool.query(sqlf(f));
    expect(JSON.stringify(await q(sqlf("lab-2026-12-cierre-guarda-postcheck.sql")))).not.toMatch(/"ok":0/);
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,5,8,1,4,1,1,1),(1,5,6,1,8,1,1,0)");
    await state.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'RESULTADO_EJERCICIO',302)");
    for (const uid of [4, 8]) for (const cap of ["contabilidad_calendario_ver", ...CAPACIDADES_PERIODOS.map(permisoPeriodo)]) await state.pool.query("INSERT INTO usuario_modulo VALUES (?,NULL,?,1)", [uid, cap]);
    await state.pool.query("INSERT INTO cont_control_libro(empresa_id,entidad_id) VALUES (1,5)");
    for (const uid of [4, 8]) for (const cap of CAPACIDADES_PERIODOS) await state.pool.query("INSERT INTO cont_periodos_operadores(empresa_id,entidad_id,usuario_id,capacidad,activo,otorgado_por) VALUES (1,5,?,?,1,?)", [uid, cap, uid === 4 ? 8 : 4]);
    await crearEjercicioConPeriodos(1, "u4", amb(4), { codigo: "E2026", fechaInicio: "2026-01-01", fechaFin: "2026-12-31", periodos: [{ codigo: "P26A", fechaInicio: "2026-01-01", fechaFin: "2026-06-30" }, { codigo: "P26B", fechaInicio: "2026-07-01", fechaFin: "2026-12-31" }] });
    await crearEjercicioConPeriodos(1, "u4", amb(4), { codigo: "E2027", fechaInicio: "2027-01-01", fechaFin: "2027-12-31", periodos: [{ codigo: "P27", fechaInicio: "2027-01-01", fechaFin: "2027-12-31" }] });
    for (const c of ["P26A", "P26B", "P27"]) { const p = await periodo(c); await operarPeriodo(ctx(4), { ...op(), accion: "abrir", periodoId: p.id, version: p.version }); }
    const d = await operarPeriodo(ctx(4), { ...op(), accion: "diagnosticar" });
    const s = await operarPeriodo(ctx(4), { ...op(), accion: "activar_solicitar", diagnosticoId: d.diagnosticoId, aceptaHistoria: true });
    await operarPeriodo(ctx(8), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: true });
    expect((await q("SELECT estado FROM cont_control_libro WHERE entidad_id=5"))[0].estado).toBe("ACTIVO");
    await guardarClasificacion(1, "t", amb(4), [{ cuentaId: K.caja, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: K.capital, grupo: "PATRIMONIO", seccion: "Capital", flujoCategoria: "FINANCIAMIENTO" }, { cuentaId: K.resEj, grupo: "PATRIMONIO", seccion: "Resultados" }, { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.gastos, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" }]);
    await asiento("A-1", "2026-01-05", [[K.caja, 10000, 0], [K.capital, 0, 10000]]);
    await asiento("A-2", "2026-03-10", [[K.caja, 4000, 0], [K.ventas, 0, 4000]]);
    await asiento("A-3", "2026-08-10", [[K.gastos, 1500, 0], [K.caja, 0, 1500]]);

    // ── Tesorería de laboratorio (T1–T8) sobre el MISMO libro y calendario (entidad 5) ──
    await state.pool.query(`CREATE TABLE cont_cuentas_bancarias (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, cuenta_id INT NOT NULL, banco VARCHAR(120) NOT NULL, alias VARCHAR(120) NOT NULL,
      referencia VARCHAR(60) NULL DEFAULT NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', activa TINYINT(1) NOT NULL DEFAULT 1, creado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cont_cuenta_bancaria (empresa_id, entidad_id, cuenta_id), UNIQUE KEY uq_cont_cb_ambito (empresa_id, entidad_id, id),
      CONSTRAINT fk_cont_cb_entidad FOREIGN KEY (empresa_id, entidad_id) REFERENCES cont_entidades(empresa_id, id) ON DELETE RESTRICT,
      CONSTRAINT fk_cont_cb_cuenta FOREIGN KEY (empresa_id, entidad_id, cuenta_id) REFERENCES cont_cuentas(empresa_id, entidad_id, id) ON DELETE RESTRICT) ENGINE=InnoDB;`);
    for (const f of ["tes-t1-laboratorio", "tes-t2t3-laboratorio", "tes-t4-laboratorio", "tes-t5-ingresos-laboratorio", "tes-t6-conciliacion-ingresos-laboratorio", "tes-t7-ingresos-clientes-laboratorio", "tes-t8-desembolsos-origen-laboratorio"]) await state.pool.query(readFileSync(`src/lib/tesoreria/sql/${f}.sql`, "utf8"));
    await state.pool.query("INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (105,1,5,'1105','Tránsito (sintética)','Activo'),(211,1,5,'2101','Proveedores (sintética)','Pasivo'),(221,1,5,'2201','Anticipos de clientes (sintética)','Pasivo'),(113,1,5,'1103','Clientes (sintética)','Activo'),(111,1,5,'1111','Banco operativo (sintética)','Activo')");
    await state.pool.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,5,105,'TRANSITO_BANCARIO'),(1,5,221,'ANTICIPOS'),(1,5,113,'CLIENTES')");
    const cm = { entidadId: 5, usuarioId: 4, admin: false };
    const cx = await state.pool.getConnection();
    try {
      await cx.beginTransaction();
      await asignarRolMotorTx(cx, 1, cm, "PROVEEDORES", 211); await asignarRolMotorTx(cx, 1, cm, "BANCOS", 111);
      await definirReglaTx(cx, 1, cm, { tipo: TIPO_EMITIDO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "PROVEEDORES", lado: "DEBE", concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(cx, 1, cm, { tipo: TIPO_LIQUIDADO, moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(cx, 1, cm, { tipo: ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_DESEMBOLSO.CXC_DEVOLUCION_ANTICIPO.regla });
      await definirReglaTx(cx, 1, cm, { tipo: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.regla });
      await cx.commit();
    } finally { cx.release(); }
    banco = (await crearCuentaBancaria(TA, T4, { cuentaContableId: 111, banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    await guardarPolitica(TA, T4, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
  }, 180000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^c3c1_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS \`${db}\``); await admin.end(); } });


  const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
  const foto = async () => ({ ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), det: await conteo("cont_asiento_detalle"), ing: await conteo("tes_ingresos_lab"), des: JSON.stringify(await q("SELECT id,estado,version FROM tes_desembolsos ORDER BY id")), te: await conteo("tes_eventos") });
  const tx = async <T,>(fn: (c: PoolConnection) => Promise<T>) => { const c = await state.pool!.getConnection(); try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); } };
  let nd = 0;
  const preparado = async (monto: string, fecha: string) => { let d: Desembolso = await crearDesembolso(TA, T4, { cuentaBancariaId: banco, instrumento: "TRANSFERENCIA", moneda: "GTQ", monto, fechaDocumento: fecha, beneficiarioTipo: "PROVEEDOR", beneficiarioRef: 7, beneficiarioNombre: "Proveedor 7", concepto: "Pago (cierre)", claveIdempotencia: `cierre-${++nd}-${randomUUID().slice(0, 8)}` }); d = await solicitarDesembolso(TA, T4, d.id, { version: d.version }); return autorizarDesembolso(TA, T8, d.id, { version: d.version }); };
  const ing = (id: number, fecha = "2026-12-10") => tx(c => registrarIngresoTx(c, TA, T4, { origenTipo: "CXC_ANTICIPO_CLIENTE", origenId: id, cuentaBancariaId: banco, fecha, moneda: "GTQ", monto: "75.00", referencia: `ANT-${id}` }));
  const hist = async () => conteo("cont_periodos_historial");

  it("período ABIERTO: ingreso, emisión de desembolso y devolución de anticipo se contabilizan con los escritores reales", async () => {
    await ing(1);
    const d = await preparado("40.00", "2026-12-10"); await emitirTransferencia(TA, T4, d.id, { version: d.version, referenciaPago: "TRF-C1" });
    const p = await tx(c => prepararDesembolsoOrigenTx(c, TA, T4, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 1, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "25.00", moneda: "GTQ", referencia: "DEV-C1", beneficiarioRef: 9, beneficiarioNombre: "Cliente", concepto: "Devolución" }));
    const a = await tx(c => autorizarDesembolsoOrigenTx(c, TA, T8, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 1, version: p.version }));
    const e = await tx(c => emitirDesembolsoOrigenTx(c, TA, T4, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 1, version: a.version }));
    expect(e.estado).toBe("EMITIDO"); expect(await conteo("cont_eventos", "tipo_evento IN ('TES_INGRESO_ANTICIPO_CXC','TES_DESEMBOLSO_EMITIDO','TES_DESEMBOLSO_DEVOLUCION_CLIENTE')")).toBe(3);
  });

  it("validación previa y CIERRE del período con operarPeriodo real: deja evidencia y revisión 1; el historial registra la operación", async () => {
    const h0 = await hist();
    const diag = await operarPeriodo(ctx(4), { ...op(), accion: "diagnosticar" });
    expect(diag.bloqueantes ?? []).toEqual([]);
    const r = await cerrarPeriodo("P26B");
    expect(r).toMatchObject({ estado: "CERRADO", antes: "ABIERTO" });
    const [c] = await q("SELECT revision, actor_id FROM cont_periodos_cierres ORDER BY id DESC LIMIT 1");
    expect(c).toMatchObject({ revision: 1, actor_id: 4 });
    expect(await hist()).toBeGreaterThan(h0);
  });

  it("período CERRADO: ingreso, emisión, devolución de anticipo y reverso se rechazan y NO dejan documentos, eventos ni asientos parciales", async () => {
    const dPend = await preparado("30.00", "2026-12-11");               // preparar/autorizar no contabiliza: se permite
    const pPend = await tx(c => prepararDesembolsoOrigenTx(c, TA, T4, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 2, cuentaBancariaId: banco, fecha: "2026-12-11", monto: "10.00", moneda: "GTQ", referencia: "DEV-C2", beneficiarioRef: 9, beneficiarioNombre: "Cliente", concepto: "Devolución" }));
    const aPend = await tx(c => autorizarDesembolsoOrigenTx(c, TA, T8, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 2, version: pPend.version }));
    const antes = await foto();
    const rech = async (p: Promise<unknown>) => { const e = (await p.then(() => null, x => x)) as { codigo?: string; message?: string } | null; expect(e, "debía rechazar").not.toBeNull(); expect(`${e!.codigo} ${e!.message}`).toMatch(/CONTAB|PERIODO|per[ií]odo/i); };
    await rech(ing(2));
    await rech(emitirTransferencia(TA, T4, dPend.id, { version: dPend.version, referenciaPago: "TRF-C2" }));
    await rech(tx(c => emitirDesembolsoOrigenTx(c, TA, T4, { origenTipo: "CXC_DEVOLUCION_ANTICIPO", origenId: 2, version: aPend.version })));
    const emitidos = (await q("SELECT id, version FROM tes_desembolsos WHERE estado='EMITIDO' ORDER BY id LIMIT 1"))[0];
    await rech(anularDesembolso(TA, T4, emitidos.id, { version: emitidos.version, motivo: "Intento en período cerrado", fechaReverso: "2026-12-20" }));
    expect(await foto()).toEqual(antes);
  });

  it("permisos y aislamiento: sin capacidad o sin operador no se cierra ni reabre; no hay autoaprobación; otro libro no se opera", async () => {
    const p = await periodo("P26B");
    await codigo(operarPeriodo(ctx(6), { ...op(), accion: "reabrir_solicitar", periodoId: p.id, version: p.version }), /SIN_PERMISO|SIN_OPERADOR/);
    const s = await operarPeriodo(ctx(4), { ...op(), accion: "reabrir_solicitar", periodoId: p.id, version: p.version });
    await codigo(operarPeriodo(ctx(4), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: true }), /AUTOAPROBACION/);
    await codigo(operarPeriodo({ empresaId: 1, entidadId: 99, actor: { id: 4, username: "u4" } }, { ...op(), accion: "cerrar", periodoId: p.id, version: p.version }), /./);
    expect((await periodo("P26B")).estado).toBe("CERRADO");
    await operarPeriodo(ctx(8), { ...op(), accion: "resolver", solicitudId: s.solicitudId, version: 0, aprobar: false });   // se rechaza la solicitud: el período sigue cerrado
    expect((await periodo("P26B")).estado).toBe("CERRADO");
  });

  it("REAPERTURA autorizada (dos personas): lo rechazado antes ahora entra una sola vez; nuevo cierre con revisión 2 y el histórico no se altera", async () => {
    const h0 = await hist();
    const hist0 = await q("SELECT id, estado FROM cont_asientos ORDER BY id");
    await reabrirPeriodo("P26B");
    expect((await periodo("P26B")).estado).toBe("ABIERTO");
    const pend = (await q("SELECT id, version FROM tes_desembolsos WHERE estado='AUTORIZADO' ORDER BY id LIMIT 1"))[0];
    await emitirTransferencia(TA, T4, pend.id, { version: pend.version, referenciaPago: "TRF-C2" });
    await ing(2);
    const n1 = await conteo("cont_eventos");
    await ing(2); expect(await conteo("cont_eventos")).toBe(n1);        // idempotente: no duplica
    expect((await q("SELECT id, estado FROM cont_asientos WHERE id IN (?)", [hist0.map(h => h.id)])).map(x => [x.id, x.estado])).toEqual(hist0.map(h => [h.id, h.estado]));   // asientos históricos intactos
    await cerrarPeriodo("P26B");
    const [c] = await q("SELECT revision FROM cont_periodos_cierres ORDER BY id DESC LIMIT 1");
    expect(c.revision).toBe(2);
    expect(await hist()).toBeGreaterThan(h0);
    expect((await q("SELECT COUNT(*) n FROM cont_periodos_cierres WHERE periodo_id=?", [(await periodo("P26B")).id]))[0].n).toBe(2);   // historial de cierres conservado
  });

  it("concurrencia: cierre ⇄ emisiones de desembolsos; cada emisión queda dentro del período antes del cierre o es rechazada; nunca un desembolso EMITIDO sin evento ni un evento sin desembolso", async () => {
    await reabrirPeriodo("P26B");
    const ds = []; for (let i = 0; i < 5; i++) ds.push(await preparado("5.00", "2026-12-12"));
    const rs = await Promise.allSettled([...ds.map((d, i) => emitirTransferencia(TA, T4, d.id, { version: d.version, referenciaPago: `TRF-K${i}` })), cerrarPeriodo("P26B")]);
    for (const r of rs.slice(0, 5)) if (r.status === "rejected") expect(String((r.reason as { codigo?: string }).codigo ?? "")).toMatch(/CONTAB|CONFLICTO/);
    expect(rs[5].status).toBe("fulfilled");
    expect((await periodo("P26B")).estado).toBe("CERRADO");
    const emitidos = await q("SELECT id FROM tes_desembolsos WHERE id IN (?) AND estado='EMITIDO'", [ds.map(d => d.id)]);
    for (const d of ds) {
      const em = emitidos.some(x => x.id === d.id), ev = await conteo("cont_eventos", `tipo_evento='TES_DESEMBOLSO_EMITIDO' AND origen_tipo='TES_DESEMBOLSO' AND origen_id=${d.id}`);
      expect(ev).toBe(em ? 1 : 0);
    }
    const [c] = await q("SELECT COUNT(*) n FROM cont_asientos a WHERE NOT EXISTS (SELECT 1 FROM cont_asiento_detalle d WHERE d.asiento_id=a.id)");
    expect(c.n).toBe(0);                                                  // ningún asiento sin partidas
    const [b] = await q("SELECT CAST(SUM(debe) AS CHAR) d, CAST(SUM(haber) AS CHAR) h FROM cont_asiento_detalle");
    expect(b.d).toBe(b.h);                                                // el libro sigue cuadrado
  });
});
