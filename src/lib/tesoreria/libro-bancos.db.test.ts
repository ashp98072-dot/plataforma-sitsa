import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { guardarPolitica } from "./politica";
import { registrarIngresoTx, reversarIngresoTx } from "./ingresos";
import { crearChequera, consumirNumero, anularNumero } from "./chequeras";
import { CLAVES_MOVIMIENTO, chequesAnulados, csvChequesAnulados, csvLibroBancos, guardarTipotr, libroBancos, listarTipotr, xlsxChequesAnulados, xlsxLibroBancos } from "./libro-bancos";
import { comprobanteIngreso, comprobanteIngresoPdf, listarReimpresionesIngreso, reimprimirComprobanteIngreso } from "./comprobante-ingreso";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_libro_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Tesorería: libro de bancos neutral, TIPOTR configurable, cheques anulados y comprobante de ingreso (MIL-ACEL-17 C) / MariaDB desechable", () => {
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t7-ingresos-clientes-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t8-desembolsos-origen-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t10-libro-bancos-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t10-libro-bancos-laboratorio.sql", "utf8"));   // repetible
    await state.pool.query(readFileSync("sql/lab-2026-12-motor-contable-migrate.sql", "utf8"));
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(1,10,92,1,91,1,0,1),(1,11,92,1,91,1,0,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_libro_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number, chq: number;
  const estado = async () => ({ ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), des: await conteo("tes_desembolsos"), chq: await conteo("tes_cheques"), num: await conteo("tes_cheque_numeros"), mov: JSON.stringify(await q("SELECT id,estado,conciliacion FROM tes_ingresos_lab ORDER BY id")) });
  let seq = 0;
  const desembolso = async (e: { empresaId: number; entidadId: number }, cuenta: number, o: { estado: string; instrumento?: string; monto: string; fecha: string; voucher?: string | null; nombre?: string; ref?: string | null }) => {
    seq++;
    const [r] = await state.pool!.query<mysql.ResultSetHeader[]>("INSERT INTO tes_desembolsos (empresa_id, entidad_id, cuenta_bancaria_id, instrumento, numero_voucher, moneda, monto, fecha_documento, beneficiario_tipo, beneficiario_nombre, concepto, estado, referencia_pago, clave_idempotencia, huella, preparado_por, anulado_por, anulado_en, motivo_anulacion) VALUES (?,?,?,?,?,'GTQ',?,?,'PROVEEDOR','Proveedor sintético','Pago de prueba',?,?,?,?,91,?,?,?)",
      [e.empresaId, e.entidadId, cuenta, o.instrumento ?? "TRANSFERENCIA", o.voucher === undefined ? `V-${seq}` : o.voucher, o.monto, o.fecha, o.estado, o.ref ?? null, `k${seq}`.padEnd(64, "0"), `h${seq}`.padEnd(64, "0"), o.estado === "ANULADO" ? 91 : null, o.estado === "ANULADO" ? "2026-12-12 10:00:00" : null, o.estado === "ANULADO" ? "Anulado de prueba" : null]);
    return Number((r as unknown as mysql.ResultSetHeader).insertId);
  };
  const reg = (tipo: string, o: number, extra: Record<string, unknown> = {}) => tx(c => registrarIngresoTx(c, A, U, { origenTipo: tipo, origenId: o, cuentaBancariaId: banco, fecha: "2026-12-10", moneda: "GTQ", monto: "250.00", referencia: "DEP-" + o, ...extra }));

  it("preparación: cuentas bancarias, política sin contabilización y el catálogo de claves TIPOTR", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1103','Clientes (sintética)','Activo'),(1,10,'2201','Anticipos (sintética)','Pasivo')");
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await guardarPolitica(A, U, { voucherPrefijo: "EGR", numeracionCheque: "AL_EMITIR" });   // sin contabilización: el libro es una vista de Tesorería
    expect(CLAVES_MOVIMIENTO).toHaveLength(6);
  });

  it("libro de bancos: SIN clasificar por omisión; egresos EMITIDO/LIQUIDADO e ingresos REGISTRADO; excluye anulados/revertidos y los cuenta; acumulado exacto; saldo inicial NO acreditado", async () => {
    await desembolso(A, banco, { estado: "EMITIDO", monto: "100.00", fecha: "2026-12-05", ref: "TRF-1" });
    await desembolso(A, banco, { estado: "LIQUIDADO", monto: "40.50", fecha: "2026-12-06", ref: "TRF-2" });
    await desembolso(A, banco, { estado: "ANULADO", monto: "999.00", fecha: "2026-12-07", voucher: null });
    await desembolso(A, banco, { estado: "BORRADOR", monto: "888.00", fecha: "2026-12-08", voucher: null });
    await desembolso(A, banco, { estado: "EMITIDO", monto: "5.00", fecha: "2027-01-02" });   // fuera de rango
    await desembolso(B, bancoB, { estado: "EMITIDO", monto: "77.00", fecha: "2026-12-05" });   // otra entidad
    await reg("CXC_COBRO", 1); await reg("CXC_ANTICIPO_CLIENTE", 2, { monto: "10.00" });
    const rev = await reg("CXC_COBRO", 3, { monto: "60.00" });
    await tx(c => reversarIngresoTx(c, A, U, { origenTipo: "CXC_COBRO", origenId: 3, motivo: "Depósito rechazado por el banco" }));
    expect(rev.ingresoId).toBeGreaterThan(0);
    const antes = await estado();
    const r = await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31" });
    expect(await estado()).toEqual(antes);   // es una vista: no escribe nada
    expect(r.lineas.map(l => [l.fecha, l.clave, l.debe, l.haber, l.acumulado, l.estadoBanco, l.tipotr])).toEqual([
      ["2026-12-05", "EGRESO_TRANSFERENCIA", "0.00", "100.00", "-100.00", "EN_TRANSITO", "SIN CLASIFICAR"],
      ["2026-12-06", "EGRESO_TRANSFERENCIA", "0.00", "40.50", "-140.50", "CONCILIADO", "SIN CLASIFICAR"],
      ["2026-12-10", "INGRESO_CXC_COBRO", "250.00", "0.00", "109.50", "PENDIENTE", "SIN CLASIFICAR"],
      ["2026-12-10", "INGRESO_CXC_ANTICIPO_CLIENTE", "10.00", "0.00", "119.50", "PENDIENTE", "SIN CLASIFICAR"],
    ]);
    expect(r.totales).toMatchObject({ ingresos: "260.00", egresos: "140.50", neto: "119.50", egresosEnTransito: "100.00", ingresosPendientesDeConciliar: "260.00" });
    expect(r.saldoFinalCalculado).toBe("119.50"); expect(r.sinClasificar).toBe(4);
    expect(r.excluidos).toEqual({ desembolsosAnulados: { cantidad: 1, total: "999.00" }, ingresosRevertidos: { cantidad: 1, total: "60.00" } });
    expect(r.saldoInicial).toMatchObject({ valor: "0.00", acreditado: false });
    const d = await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31", saldoInicialDeclarado: "1000.00" });
    expect(d.saldoFinalCalculado).toBe("1119.50"); expect(d.saldoInicial).toMatchObject({ acreditado: false, origen: "DECLARADO_POR_EL_USUARIO" });
    await rechaza(libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-31", hasta: "2026-12-01" }), /CAMPO_INVALIDO|Rango/);
    await rechaza(libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31", saldoInicialDeclarado: "1,000" }), /CAMPO_INVALIDO|inválido/);
    await rechaza(libroBancos(A, { cuentaBancariaId: bancoB, desde: "2026-12-01", hasta: "2026-12-31" }), /no encontrad|NO_ENCONTRADO/i);   // la cuenta de otra entidad no es visible
    const b = await libroBancos(B, { cuentaBancariaId: bancoB, desde: "2026-12-01", hasta: "2026-12-31" });
    expect(b.lineas).toHaveLength(1); expect(b.totales.egresos).toBe("77.00");
  });

  it("TIPOTR configurable: versionado, idempotente, validado y aislado; el libro lo aplica sin inventar equivalencias; sin escribir en tes_eventos de objetos nuevos", async () => {
    await rechaza(guardarTipotr(A, U, { clave: "INVENTADA", tipotr: "X1" }), /CAMPO_INVALIDO|desconocida/);
    await rechaza(guardarTipotr(A, U, { clave: "EGRESO_CHEQUE", tipotr: "mal código!" }), /CAMPO_INVALIDO|inválido/);
    const a = await guardarTipotr(A, U, { clave: "EGRESO_TRANSFERENCIA", tipotr: "tr01", descripcion: "Provisional" });
    expect(a.reutilizado).toBe(false); expect(a.config.tipotr).toBe("TR01");
    expect((await guardarTipotr(A, U, { clave: "EGRESO_TRANSFERENCIA", tipotr: "TR01", descripcion: "Provisional" })).reutilizado).toBe(true);
    await guardarTipotr(A, U, { clave: "EGRESO_TRANSFERENCIA", tipotr: "TR02", descripcion: "Provisional" });
    await guardarTipotr(A, U, { clave: "INGRESO_CXC_COBRO", tipotr: "IN01" });
    const l = await listarTipotr(A);
    expect(l.vigentes.map(x => [x.clave, x.tipotr])).toEqual([["EGRESO_TRANSFERENCIA", "TR02"], ["INGRESO_CXC_COBRO", "IN01"]]);
    expect(l.historial.filter(x => x.clave === "EGRESO_TRANSFERENCIA").map(x => [x.tipotr, x.vigente])).toEqual([["TR01", false], ["TR02", true]]);   // el historial no se borra
    expect((await listarTipotr(B)).vigentes).toEqual([]);   // aislado por entidad
    const r = await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31" });
    expect(r.lineas.map(x => x.tipotr)).toEqual(["TR02", "TR02", "IN01", "SIN CLASIFICAR"]); expect(r.sinClasificar).toBe(1);
    await guardarTipotr(A, U, { clave: "EGRESO_TRANSFERENCIA", tipotr: null });   // «desconfigurar» vuelve a SIN CLASIFICAR
    expect((await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31" })).sinClasificar).toBe(3);
  });

  it("exportaciones CSV/Excel del libro de bancos: aviso, totales y neutralización de fórmulas", async () => {
    await desembolso(A, banco, { estado: "EMITIDO", monto: "1.00", fecha: "2026-12-20", ref: "=CMD()" });
    const r = await libroBancos(A, { cuentaBancariaId: banco, desde: "2026-12-01", hasta: "2026-12-31" });
    const csv = csvLibroBancos(r);
    expect(csv).toContain("# Libro de bancos de laboratorio"); expect(csv).toContain("TOTAL"); expect(csv).toContain("'=CMD()"); expect(csv).not.toMatch(/,=CMD/);
    const wb = new (await import("exceljs")).default.Workbook(); await wb.xlsx.load(await xlsxLibroBancos(r) as never);
    const ws = wb.getWorksheet("Libro de bancos")!; expect(ws.rowCount).toBe(6 + r.lineas.length + 1);
    expect(Number(ws.getRow(6 + r.lineas.length + 1).getCell(9).value)).toBe(Number(r.saldoFinalCalculado));
  });

  it("cheques anulados: cheque anulado con su documento y número inutilizado sin cheque; filtros, aislamiento, exportaciones", async () => {
    chq = (await crearChequera(A, U, { cuentaBancariaId: banco, serie: "A", numeroInicial: 100, numeroFinal: 110 })).id;
    const n1 = (await consumirNumero(A, U, chq, { referencia: "R1", claveIdempotencia: "clave-lab-0001" })).numero;
    const n2 = await inutilizarNumero_(chq);
    const des = await desembolso(A, banco, { estado: "ANULADO", instrumento: "CHEQUE", monto: "321.00", fecha: "2026-12-11", voucher: "V-CHQ" });
    await state.pool!.query("INSERT INTO tes_cheques (empresa_id, entidad_id, desembolso_id, cuenta_bancaria_id, chequera_id, numero_id, serie, numero, estado, fecha_cheque, emitido_por, impresiones, anulado_por, anulado_en, motivo_anulacion) VALUES (1,10,?,?,?,?,?,?, 'ANULADO','2026-12-11',91,2,92,'2026-12-12 09:00:00','Cheque dañado en la impresión')", [des, banco, chq, n1.id, n1.serie, n1.numero]);
    await anularNumero(A, U2, n1.id, { motivo: "Cheque dañado en la impresión" });
    const antes = await estado();
    const r = await chequesAnulados(A, {});
    expect(await estado()).toEqual(antes);
    expect(r.filas.map(x => [x.tipo, x.serie, x.numero, x.motivo, x.anuladoPor, x.voucher, x.monto, x.impresiones])).toEqual([
      ["CHEQUE_ANULADO", "A", 100, "Cheque dañado en la impresión", 92, "V-CHQ", "321.00", 2],
      ["NUMERO_INUTILIZADO", "A", 101, "Hoja inutilizada", 91, null, null, null],
    ]);
    expect(r.totales).toEqual({ cheques: 1, numerosInutilizados: 1, monto: "321.00", });
    expect((await chequesAnulados(A, { cuentaBancariaId: bancoB })).filas).toEqual([]);
    expect((await chequesAnulados(B, {})).filas).toEqual([]);   // otra entidad: nada
    expect((await chequesAnulados(A, { desde: "2099-01-01" })).filas).toEqual([]);
    expect(csvChequesAnulados(r)).toContain("NUMERO_INUTILIZADO");
    const wb = new (await import("exceljs")).default.Workbook(); await wb.xlsx.load(await xlsxChequesAnulados(r) as never);
    expect(wb.getWorksheet("Cheques anulados")!.rowCount).toBe(4 + 2 + 1);
    expect(n2).toBeGreaterThan(0);
  });
  async function inutilizarNumero_(chequera: number) { const { inutilizarNumero } = await import("./chequeras"); const r = await inutilizarNumero(A, U, chequera, { motivo: "Hoja inutilizada" }); return r.numero.id; }

  it("comprobante de ingreso: sale de fuentes persistentes, el PDF es sintético y nada se escribe al consultarlo", async () => {
    const id = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=1"))[0].id);
    const antes = await estado();
    const c = await comprobanteIngreso(A, id);
    expect(c.ingreso).toMatchObject({ numero: `ING-${id}`, monto: "250.00", moneda: "GTQ", estado: "REGISTRADO", origenTipo: "CXC_COBRO", referencia: "DEP-1" });
    expect(c.banco).toMatchObject({ banco: "Banco X" }); expect(c.historial.map(h => h.accion)).toContain("REGISTRAR");
    const pdf = await comprobanteIngresoPdf(c); expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(await estado()).toEqual(antes);
    await rechaza(comprobanteIngreso(B, id), /no encontrad|NO_ENCONTRADO/i);   // otra entidad
    await rechaza(comprobanteIngreso(OTRA, id), /no encontrad|NO_ENCONTRADO/i);
    const rev = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_id=3"))[0].id);
    expect((await comprobanteIngreso(A, rev)).ingreso).toMatchObject({ estado: "REVERTIDO", motivoReverso: "Depósito rechazado por el banco" });
  });

  it("reimpresión controlada: motivo obligatorio, secuencia, usuario, huella del original estable; NO crea ingreso, evento ni asiento; el registro es inmutable; concurrencia sin huecos", async () => {
    const id = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXC_COBRO' AND origen_id=1"))[0].id);
    await rechaza(reimprimirComprobanteIngreso(A, U, id, {}), /CAMPO_INVALIDO|obligatori|inválid|Motivo/i);
    await rechaza(reimprimirComprobanteIngreso(A, U, id, { motivo: "abc" }), /CAMPO_INVALIDO|al menos 5/);
    await rechaza(reimprimirComprobanteIngreso(B, U, id, { motivo: "Copia para auditoría" }), /no encontrad|NO_ENCONTRADO/i);
    const antes = await estado();
    const r1 = await reimprimirComprobanteIngreso(A, U, id, { motivo: "  Copia   para auditoría  " });
    expect(r1.reimpresion).toMatchObject({ secuencia: 1, ingresoId: id, motivo: "Copia para auditoría", usuarioId: 91 });
    expect(await estado()).toEqual(antes);   // ningún movimiento nuevo
    await q("UPDATE tes_ingresos_lab SET conciliacion='CONCILIADO' WHERE id=?", [id]);   // el estado posterior no cambia la identidad del original
    const r2 = await reimprimirComprobanteIngreso(A, U2, id, { motivo: "Entregar copia al cliente" });
    expect(r2.reimpresion.secuencia).toBe(2); expect(r2.reimpresion.huellaOriginal).toBe(r1.reimpresion.huellaOriginal); expect(r2.reimpresion.usuarioId).toBe(92);
    const pdf = await comprobanteIngresoPdf(r2.comprobante, r2.reimpresion); expect(pdf.toString("latin1")).toContain("PDF-"); expect(pdf.length).toBeGreaterThan(1000);
    const cc2 = await Promise.all([1, 2, 3, 4, 5].map(i => reimprimirComprobanteIngreso(A, U, id, { motivo: `Reimpresión concurrente ${i}` })));
    expect(cc2.map(x => x.reimpresion.secuencia).sort()).toEqual([3, 4, 5, 6, 7]);
    expect((await listarReimpresionesIngreso(A, id)).map(x => x.secuencia)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    await rechaza(listarReimpresionesIngreso(B, id), /no encontrad|NO_ENCONTRADO/i);
    await rechaza(q("UPDATE tes_comprobante_ingreso_reimpresiones_lab SET motivo='alterado' WHERE ingreso_id=?", [id]), /inmutable/);
    await rechaza(q("DELETE FROM tes_comprobante_ingreso_reimpresiones_lab WHERE ingreso_id=?", [id]), /inmutable/);
    await rechaza(q("INSERT INTO tes_comprobante_ingreso_reimpresiones_lab (empresa_id, entidad_id, ingreso_id, secuencia, huella_original, motivo, usuario_id) VALUES (1,10,?,99,'x','ab',91)", [id]), /ck_tesrei|constraint|CONSTRAINT/i);
    const e = await estado(); expect(e.ing).toBe(antes.ing); expect(e.ev).toBe(antes.ev);
  });
});
