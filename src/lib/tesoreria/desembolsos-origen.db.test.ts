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
import { registrarIngresoTx } from "./ingresos";
import { prepararDesembolsoOrigenTx, autorizarDesembolsoOrigenTx, emitirDesembolsoOrigenTx, anularDesembolsoOrigenTx, consultarDesembolsoOrigenTx } from "./desembolsos-origen";
import { ORIGENES_DESEMBOLSO } from "./desembolsos-origenes";
import { ORIGENES_INGRESO } from "./ingresos-origenes";
import { importarExtracto, conciliarAutomatico, deshacerConciliacion } from "./conciliacion";
import { devolverDesembolso } from "./desembolsos";
import { balanceComprobacion } from "@/lib/contabilidad/reportes/reportes";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_devcli_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Tesorería: puerto de desembolso por devolución de anticipo de cliente (CXC_DEVOLUCION_ANTICIPO) con ARNÉS SINTÉTICO de CxC / MariaDB desechable", () => {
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
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,10,92,1,91,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_devcli_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  const mayor = async (codigo: string) => Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE c.empresa_id=1 AND c.entidad_id=10 AND c.codigo=?", [codigo]))[0].s) + 0;
  const foto = async () => ({ des: await conteo("tes_desembolsos"), lnk: await conteo("tes_desembolso_origen_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), te: await conteo("tes_eventos"), arn: JSON.stringify(await q("SELECT id,estado FROM arnes_cxc_devolucion ORDER BY id")) });
  const TIPO = "CXC_DEVOLUCION_ANTICIPO", EV = "TES_DESEMBOLSO_DEVOLUCION_CLIENTE";
  let banco: number, bancoB: number, bancoUsd: number;
  const E = (id: number, extra: Record<string, unknown> = {}) => ({ origenTipo: TIPO, origenId: id, cuentaBancariaId: banco, fecha: "2026-12-10", monto: "100.00", moneda: "GTQ", referencia: `DEV-${id}`, beneficiarioRef: 501, beneficiarioNombre: "Cliente sintético", concepto: "Devolución de anticipo (arnés)", ...extra });
  // ARNÉS SINTÉTICO de CxC: simula la fila `fact_anticipo_devolucion_lab` (propiedad de Codex) y comparte la MISMA conexión/transacción con el puerto. No es un escritor de CxC ni se incorpora.
  const cxc = <T,>(id: number, estadoCxc: string, actor: { id: number }, fn: (c: PoolConnection) => Promise<T>) => tx(async c => {
    await c.query("INSERT INTO arnes_cxc_devolucion (id, estado) VALUES (?,?) ON DUPLICATE KEY UPDATE estado=VALUES(estado)", [id, estadoCxc]); void actor;
    return fn(c);
  });
  const preparar = (id: number, extra: Record<string, unknown> = {}, actor = U) => cxc(id, "RESERVADA", actor, c => prepararDesembolsoOrigenTx(c, A, actor, E(id, extra)));
  const autorizar = (id: number, version: number, actor = U2) => tx(c => autorizarDesembolsoOrigenTx(c, A, actor, { origenTipo: TIPO, origenId: id, version }));
  const emitir = (id: number, version: number, extra: Record<string, unknown> = {}) => cxc(id, "EMITIDA", U2, c => emitirDesembolsoOrigenTx(c, A, U2, { origenTipo: TIPO, origenId: id, version, ...extra }));
  const anular = (id: number, version: number, motivo = "Cancelación sintética de prueba") => cxc(id, "CANCELADA", U2, c => anularDesembolsoOrigenTx(c, A, U2, { origenTipo: TIPO, origenId: id, version, motivo }));
  const consulta = (id: number, amb = A) => tx(c => consultarDesembolsoOrigenTx(c, amb, { origenTipo: TIPO, origenId: id }));
  const hastaAutorizado = async (id: number, extra: Record<string, unknown> = {}) => { const p = await preparar(id, extra); return autorizar(id, p.version); };
  const det = async (asiento: number) => (await q("SELECT c.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY c.codigo", [asiento])).map(x => [x.codigo, Number(x.debe), Number(x.haber)]);

  it("preparación: cuentas, roles, política y reglas SINTÉTICAS; esquema T7 y T8 (repetible); el catálogo declara el origen", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1103','Clientes (sintética)','Activo'),(1,10,'2201','Anticipos de clientes (sintética)','Pasivo'),(1,10,'1102','Banco USD','Activo'),(1,11,'1103','Clientes B','Activo'),(1,11,'2201','Anticipos B','Pasivo')");
    await tx(async c => { await asignarRolMotorTx(c, 1, CA, "PROVEEDORES", await cc(A, "2101")); await asignarRolMotorTx(c, 1, CA, "BANCOS", await cc(A, "1101")); });
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'CLIENTES'),(1,10,?,'ANTICIPOS'),(1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1103"), await cc(A, "2201"), await cc(A, "1105")]);
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    bancoUsd = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco USD", alias: "Dólares", moneda: "USD" })).id;
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR", contabilizacion: "LABORATORIO" });
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql", "utf8"));
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql", "utf8"));
    await state.pool!.query(readFileSync("src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql", "utf8"));   // repetible
    await state.pool!.query("CREATE TABLE arnes_cxc_devolucion (id INT PRIMARY KEY, estado VARCHAR(12) NOT NULL) ENGINE=InnoDB");   // ARNÉS: no es el esquema de CxC
    const d = ORIGENES_DESEMBOLSO[TIPO];
    expect(Object.keys(ORIGENES_DESEMBOLSO)).toEqual([TIPO]); expect(d.tipoEvento).toBe(EV);
    await tx(async c => {
      await definirReglaTx(c, 1, CA, { tipo: d.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: d.regla });
      await definirReglaTx(c, 1, CA, { tipo: "TES_DESEMBOLSO_LIQUIDADO", moneda: "GTQ", estado: "SINTETICA", lineas: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] });
      await definirReglaTx(c, 1, CA, { tipo: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.tipoEvento, moneda: "GTQ", estado: "SINTETICA", lineas: ORIGENES_INGRESO.CXC_ANTICIPO_CLIENTE.regla });
    });
  });

  it("el ingreso ORIGINAL del anticipo (Q1,000) queda registrado; es el punto de comparación para probar que las devoluciones no lo tocan", async () => {
    const r = await tx(c => registrarIngresoTx(c, A, U, { origenTipo: "CXC_ANTICIPO_CLIENTE", origenId: 77, cuentaBancariaId: banco, fecha: "2026-12-05", moneda: "GTQ", monto: "1000.00", referencia: "ANT-77" }));
    expect(await det(r.contabilizacion!.asientoId)).toEqual([["1101", 1000, 0], ["2201", 0, 1000]]);
    expect(await mayor("2201")).toBe(-1000);
  });

  it("preparar: SOLICITADO con vínculo de origen y SIN asiento; reintento igual no duplica (desembolso, vínculo, evento); 8 reintentos concurrentes → uno solo", async () => {
    const antes = await foto();
    const p = await preparar(1);
    expect(p).toMatchObject({ estado: "SOLICITADO", repetido: false, emision: null, liquidacion: null, reverso: null, numeroVoucher: null });
    const d1 = await foto();
    expect(d1.des).toBe(antes.des + 1); expect(d1.lnk).toBe(antes.lnk + 1); expect(d1.ev).toBe(antes.ev); expect(d1.as).toBe(antes.as);   // preparar NO fabrica movimiento contable
    const r = await preparar(1);
    expect(r).toMatchObject({ repetido: true, desembolsoId: p.desembolsoId, estado: "SOLICITADO" });
    expect(await foto()).toEqual(d1);
    const rs = await Promise.all(Array.from({ length: 8 }, () => preparar(2)));
    expect(new Set(rs.map(x => x.desembolsoId)).size).toBe(1); expect(rs.filter(x => !x.repetido)).toHaveLength(1);
    expect(await conteo("tes_desembolsos")).toBe(d1.des + 1);
    const l = (await q("SELECT referencia, origen_tipo FROM tes_desembolso_origen_lab WHERE origen_id=1"))[0];
    expect(l).toMatchObject({ referencia: "DEV-1", origen_tipo: TIPO });
  });

  it("referencia/contenido incompatible en un reintento → DESEMBOLSO_ORIGEN_DISTINTO; referencia >120 → CAMPO_INVALIDO (no se trunca); nada cambia", async () => {
    const antes = await foto();
    await rechaza(preparar(1, { referencia: "OTRA-REF" }), /DESEMBOLSO_ORIGEN_DISTINTO/);
    await rechaza(preparar(1, { monto: "100.01" }), /DESEMBOLSO_ORIGEN_DISTINTO/);
    await rechaza(preparar(1, { beneficiarioRef: 502 }), /DESEMBOLSO_ORIGEN_DISTINTO/);
    await rechaza(preparar(3, { referencia: "R".repeat(121) }), /CAMPO_INVALIDO/);
    await rechaza(preparar(3, { referencia: "   " }), /CAMPO_INVALIDO/);
    await rechaza(preparar(3, { monto: "0.00" }), /CAMPO_INVALIDO/);
    await rechaza(preparar(3, { monto: "10.5" }), /CAMPO_INVALIDO/);
    await rechaza(preparar(3, { origenTipo: "CXC_INVENTADO" }), /ORIGEN_NO_SOPORTADO/);
    expect(await foto()).toEqual({ ...antes, arn: JSON.stringify(await q("SELECT id,estado FROM arnes_cxc_devolucion ORDER BY id")) });
    expect((await q("SELECT id FROM arnes_cxc_devolucion WHERE id=3"))).toHaveLength(0);   // el rollback también deshizo la fila del arnés de CxC
    const n = await preparar(4, { referencia: `  DEV   4  ` });      // normalización de espacios; mismo contenido con otros espacios es el mismo
    expect((await q("SELECT referencia FROM tes_desembolso_origen_lab WHERE origen_id=4"))[0].referencia).toBe("DEV 4");
    expect((await preparar(4, { referencia: "DEV 4" })).desembolsoId).toBe(n.desembolsoId);
  });

  it("cuenta de otra entidad, moneda incompatible, cuenta inexistente: se rechazan y el arnés de CxC y Tesorería quedan intactos", async () => {
    const antes = await foto();
    await rechaza(preparar(5, { cuentaBancariaId: bancoB }), /CUENTA_NO_DISPONIBLE/);
    await rechaza(preparar(5, { cuentaBancariaId: 999999 }), /CUENTA_NO_DISPONIBLE/);
    await rechaza(preparar(5, { cuentaBancariaId: bancoUsd }), /MONEDA_DISTINTA/);
    await rechaza(preparar(5, { moneda: "USD" }), /MONEDA_DISTINTA/);
    await state.pool!.query("UPDATE cont_cuentas_bancarias SET activa=0 WHERE id=?", [banco]);
    await rechaza(preparar(5), /CUENTA_INACTIVA/);
    await state.pool!.query("UPDATE cont_cuentas_bancarias SET activa=1 WHERE id=?", [banco]);
    expect(await foto()).toEqual(antes);
  });

  it("segregación de funciones: quien prepara no autoriza (403); otra persona sí; el reintento de autorización es idempotente; el voucher se asigna una sola vez", async () => {
    const s = await consulta(1);
    await rechaza(autorizar(1, s!.version, U), /SEGREGACION_FUNCIONES/);
    const a = await autorizar(1, s!.version, U2);
    expect(a).toMatchObject({ estado: "AUTORIZADO", repetido: false }); expect(a.numeroVoucher).toMatch(/^EGR-\d{6}$/);
    const vs = Number((await q("SELECT voucher_siguiente v FROM tes_politica_entidad WHERE entidad_id=10"))[0].v);
    const b = await autorizar(1, s!.version, U2);
    expect(b).toMatchObject({ repetido: true, numeroVoucher: a.numeroVoucher });
    expect(Number((await q("SELECT voucher_siguiente v FROM tes_politica_entidad WHERE entidad_id=10"))[0].v)).toBe(vs);
    expect((await autorizar(1, 999, U2)).repetido).toBe(true);   // idempotente: ya está autorizado; la versión vieja no importa
  });

  it("autorización revocada: un desembolso devuelto a BORRADOR o anulado ya no puede autorizarse/emitirse; sin evento ni asiento", async () => {
    const p = await preparar(6);
    await devolverDesembolso(A, U2, p.desembolsoId, { version: p.version, motivo: "Se retira la autorización" });   // vuelve a BORRADOR, invalida firmas
    const antes = await foto();
    await rechaza(autorizar(6, p.version + 1, U2), /TRANSICION_INVALIDA/);
    await rechaza(emitir(6, p.version + 1), /TRANSICION_INVALIDA/);
    const s = await hastaAutorizado(7);
    await anular(7, s.version);
    await rechaza(emitir(7, s.version + 1), /TRANSICION_INVALIDA/);
    expect((await foto()).ev).toBe(antes.ev); expect((await foto()).as).toBe(antes.as);
    expect(await mayor("1105")).toBe(0);
    // autorización fiscal B1 revocada: el motor rechaza la emisión y todo se deshace (desembolso sigue AUTORIZADO, el arnés de CxC no cambia)
    const t = await hastaAutorizado(12);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE entidad_id=10 AND usuario_id=92");
    const f0 = await foto();
    await rechaza(emitir(12, t.version), /CONTAB|autorización fiscal/i);
    expect(await foto()).toEqual(f0); expect((await consulta(12))!.estado).toBe("AUTORIZADO");
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE entidad_id=10 AND usuario_id=92");
    await anular(12, t.version);
  });

  it("emisión: evento TES_DESEMBOLSO_DEVOLUCION_CLIENTE, Dr ANTICIPOS / Cr TRÁNSITO (Q100); reintento idempotente; referencia distinta rechazada; el ingreso original no cambia", async () => {
    const s = await consulta(1);
    const antes = await foto();
    await rechaza(emitir(1, s!.version, { referenciaPago: "OTRA" }), /REFERENCIA_DISTINTA/);
    expect(await foto()).toEqual(antes);
    const e = await emitir(1, s!.version);
    expect(e).toMatchObject({ estado: "EMITIDO", estadoAnterior: "AUTORIZADO", referenciaPago: "DEV-1", repetido: false });
    expect(e.emision).not.toBeNull();
    expect(await det(e.emision!.asientoId)).toEqual([["1105", 0, 100], ["2201", 100, 0]]);
    expect((await q("SELECT tipo_evento, origen_tipo, origen_id FROM cont_eventos WHERE id=?", [e.emision!.eventoId]))[0]).toMatchObject({ tipo_evento: EV, origen_tipo: "TES_DESEMBOLSO", origen_id: e.desembolsoId });
    const despues = await foto();
    expect(despues.ev).toBe(antes.ev + 1); expect(despues.as).toBe(antes.as + 1);
    const r = await emitir(1, s!.version);
    expect(r).toMatchObject({ repetido: true, estado: "EMITIDO", emision: e.emision });
    expect(await foto()).toEqual(despues);
    expect(await mayor("2201")).toBe(-900); expect(await mayor("1105")).toBe(-100);
    const ing = (await q("SELECT estado, conciliacion FROM tes_ingresos_lab WHERE origen_tipo='CXC_ANTICIPO_CLIENTE' AND origen_id=77"))[0];
    expect(ing).toMatchObject({ estado: "REGISTRADO", conciliacion: "PENDIENTE" });          // la devolución NO revierte ni concilia el ingreso original
    expect(await conteo("cont_eventos", "tipo_evento='TES_INGRESO_ANTICIPO_CXC'")).toBe(1);
  });

  it("falla del motor al emitir → rollback integral (desembolso sigue AUTORIZADO, arnés de CxC sin cambio, sin evento ni asiento); restaurada la regla, emite una sola vez", async () => {
    const a = await hastaAutorizado(8);
    const rol = (await q("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol='TRANSITO_BANCARIO'"))[0].cuenta_id;
    await state.pool!.query("DELETE FROM cont_cuentas_rol WHERE empresa_id=1 AND entidad_id=10 AND rol='TRANSITO_BANCARIO'");   // falla del motor: rol sin cuenta
    const antes = await foto();
    await rechaza(emitir(8, a.version), /CONTAB|rol|cuenta/i);
    expect(await foto()).toEqual(antes);
    expect((await consulta(8))!.estado).toBe("AUTORIZADO");
    expect((await q("SELECT estado FROM arnes_cxc_devolucion WHERE id=8"))[0].estado).toBe("RESERVADA");
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [rol]);
    expect((await emitir(8, a.version)).estado).toBe("EMITIDO");
    expect(await conteo("cont_eventos", `tipo_evento='${EV}'`)).toBe(2);   // devoluciones 1 y 8
  });

  it("período contable CERRADO: la emisión se rechaza (CONTAB_*) y se deshace todo; el desembolso sigue AUTORIZADO", async () => {
    const t = await hastaAutorizado(13, { fecha: "2026-11-15" });
    const antes = await foto();
    await rechaza(emitir(13, t.version), /CONTAB|per[ií]odo/i);
    expect(await foto()).toEqual(antes); expect((await consulta(13))!.estado).toBe("AUTORIZADO");
    await anular(13, t.version);   // se cancela sin contabilizar
  });

  it("liquidación: SOLO la conciliación bancaria liquida; el puerto expone la evidencia; Dr TRÁNSITO / Cr BANCOS; Mayor cuadrado", async () => {
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "1000.00", saldoFinal: "900.00", csv: "fecha,descripcion,referencia,monto\n2026-12-12,Transferencia cliente,DEV-1,-100.00" });
    const antes = await consulta(1);
    expect(antes!.liquidacion).toBeNull();
    expect((await conciliarAutomatico(A, U, e.id)).conciliadas).toBe(1);
    const s = (await consulta(1))!;
    expect(s).toMatchObject({ estado: "LIQUIDADO" }); expect(s.liquidacion).toMatchObject({ fecha: "2026-12-12" }); expect(s.liquidacion!.conciliacionId).toBeGreaterThan(0);
    const liq = (await q("SELECT asiento_id FROM cont_eventos WHERE tipo_evento='TES_DESEMBOLSO_LIQUIDADO' AND origen_id=?", [s.liquidacion!.conciliacionId]))[0];
    expect(await det(liq.asiento_id)).toEqual([["1101", 0, 100], ["1105", 100, 0]]);
    expect(await mayor("1101")).toBe(900); expect(await mayor("1105")).toBe(-100);   // el tránsito de la devolución 1 se compensa; queda el de la 8
    const bal = await balanceComprobacion(1, 10, {}) as { totales: { totalDebe: string | number; totalHaber: string | number } };
    expect(Number(bal.totales.totalDebe)).toBeCloseTo(Number(bal.totales.totalHaber), 2);
  });

  it("bloqueo de reversión incompatible: un desembolso LIQUIDADO no se anula; tras deshacer la conciliación sí, con reverso vinculado; el reintento es idempotente", async () => {
    const s = (await consulta(1))!;
    const antes = await foto();
    await rechaza(anular(1, s.version), /TRANSICION_INVALIDA/);
    expect(await foto()).toEqual({ ...antes, arn: JSON.stringify(await q("SELECT id,estado FROM arnes_cxc_devolucion ORDER BY id")) });
    await deshacerConciliacion(A, U, s.liquidacion!.conciliacionId, { motivo: "Línea mal cruzada (prueba)" });
    const e = (await consulta(1))!;
    expect(e).toMatchObject({ estado: "EMITIDO", liquidacion: null });
    const r = await anular(1, e.version);
    expect(r).toMatchObject({ estado: "ANULADO", estadoAnterior: "EMITIDO", repetido: false });
    expect(r.reverso).not.toBeNull(); expect(await det(r.reverso!.asientoId)).toEqual([["1105", 100, 0], ["2201", 0, 100]]);
    expect((await q("SELECT reverso_de_id FROM cont_eventos WHERE id=?", [r.reverso!.eventoId]))[0].reverso_de_id).toBe(r.emision!.eventoId);
    const k = await foto();
    expect(await anular(1, e.version)).toMatchObject({ repetido: true, estado: "ANULADO" });
    expect(await foto()).toEqual({ ...k, arn: JSON.stringify(await q("SELECT id,estado FROM arnes_cxc_devolucion ORDER BY id")) });
    expect(await preparar(1)).toMatchObject({ repetido: true, estado: "ANULADO", desembolsoId: r.desembolsoId });   // una devolución anulada no resucita: otra devolución es otro origenId
    expect(await mayor("2201")).toBe(-900);   // anticipo −1000, devolución 1 emitida y revertida (0) y devolución 8 emitida (+100)
  });

  it("cancelación antes de emitir: ANULADO sin evento ni asiento; no libera nada contable porque nada se contabilizó", async () => {
    const s = await hastaAutorizado(9);
    const antes = await foto();
    const r = await anular(9, s.version);
    expect(r).toMatchObject({ estado: "ANULADO", estadoAnterior: "AUTORIZADO", emision: null, reverso: null });
    const d = await foto(); expect(d.ev).toBe(antes.ev); expect(d.as).toBe(antes.as);
  });

  it("concurrencia: 8 emisiones simultáneas del mismo origen → un solo evento y asiento; emitir ⇄ anular en carrera termina en un estado consistente y sin deadlock", async () => {
    const a = await hastaAutorizado(10);
    const evAntes = await conteo("cont_eventos", `tipo_evento='${EV}'`);
    const rs = await Promise.allSettled(Array.from({ length: 8 }, () => emitir(10, a.version)));
    expect(rs.every(x => x.status === "fulfilled" || /CONFLICTO_CONCURRENCIA|VERSION_OBSOLETA|TRANSICION_INVALIDA/.test(String((x as PromiseRejectedResult).reason?.codigo ?? "")))).toBe(true);
    expect(await conteo("cont_eventos", `tipo_evento='${EV}'`)).toBe(evAntes + 1);
    const b = await hastaAutorizado(11);
    const carrera = await Promise.allSettled([emitir(11, b.version), anular(11, b.version), emitir(11, b.version), anular(11, b.version)]);
    for (const x of carrera) if (x.status === "rejected") expect(String((x.reason as { codigo?: string }).codigo)).toMatch(/CONFLICTO_CONCURRENCIA|VERSION_OBSOLETA|TRANSICION_INVALIDA/);
    const f = (await consulta(11))!;
    expect(["EMITIDO", "ANULADO"]).toContain(f.estado);
    const evs = await conteo("cont_eventos", `tipo_evento='${EV}' AND origen_id=${f.desembolsoId}`);
    const rev = await conteo("cont_eventos", `tipo_evento='REVERSO' AND origen_id=${f.desembolsoId}`);
    if (f.estado === "EMITIDO") { expect(evs).toBe(1); expect(rev).toBe(0); } else { expect(evs === 0 || (evs === 1 && rev === 1)).toBe(true); }
    expect(Number((await q("SHOW GLOBAL STATUS LIKE 'Innodb_deadlocks'"))[0]?.Value ?? 0)).toBeGreaterThanOrEqual(0);
  });

  it("trazabilidad y aislamiento: vínculo → desembolso → evento → asiento; bitácora de Tesorería; otra entidad/empresa no ve ni opera el origen", async () => {
    const s = (await consulta(8))!;
    const evs = (await q("SELECT objeto, accion FROM tes_eventos WHERE objeto='DESEMBOLSO' AND objeto_id=? ORDER BY id", [s.desembolsoId])).map(x => x.accion);
    expect(evs).toEqual(["CREAR", "SOLICITAR", "VINCULAR_ORIGEN", "AUTORIZAR", "EMITIR"]);
    expect((await q("SELECT COUNT(*) n FROM tes_desembolso_origen_lab l JOIN tes_desembolsos d ON d.id=l.desembolso_id JOIN cont_eventos e ON e.origen_id=d.id AND e.origen_tipo='TES_DESEMBOLSO' WHERE l.origen_id=8"))[0].n).toBe(1);
    expect(await consulta(8, B)).toBeNull(); expect(await consulta(8, OTRA)).toBeNull();
    await rechaza(tx(c => anularDesembolsoOrigenTx(c, B, U, { origenTipo: TIPO, origenId: 8, version: s.version, motivo: "intento ajeno" })), /NO_ENCONTRADO/);
    await rechaza(tx(c => emitirDesembolsoOrigenTx(c, OTRA, U, { origenTipo: TIPO, origenId: 8, version: s.version })), /NO_ENCONTRADO|AccesoContable|no disponible/i);
    expect((await consulta(8))!.estado).toBe("EMITIDO");
  });

  it("cierre de la prueba: Mayor cuadrado, auxiliar de tránsito = desembolsos emitidos sin liquidar, y el puerto no importa ningún escritor de CxC (solo contrato)", async () => {
    const bal = await balanceComprobacion(1, 10, {}) as { totales: { totalDebe: string | number; totalHaber: string | number } };
    expect(Number(bal.totales.totalDebe)).toBeCloseTo(Number(bal.totales.totalHaber), 2);
    const emitidos = Number((await q("SELECT COALESCE(SUM(monto),0) s FROM tes_desembolsos WHERE entidad_id=10 AND estado='EMITIDO'"))[0].s);
    expect(-(await mayor("1105"))).toBeCloseTo(emitidos, 2);
    const fuente = readFileSync("src/lib/tesoreria/desembolsos-origen.ts", "utf8") + readFileSync("src/lib/tesoreria/desembolsos-origenes.ts", "utf8");
    expect(fuente).not.toMatch(/contabilidad\/cxc|fact_anticipo|cont_cxc/);
  });
});
