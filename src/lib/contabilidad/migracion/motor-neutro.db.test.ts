import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { importarLote, rechazosDelLote, listarLotes, csvRechazos } from "./importador";
import { importarNeutro, previsualizarNeutro, revertirNeutro, conciliarNeutro, manifiestoNeutro, plantillaNeutra, type OpcionesNeutro } from "./motor-neutro";
import { tablaDesdeCsv, tablaDesdeXlsx } from "./adaptadores";
import { FORMATOS_NEUTROS, type FormatoNeutro } from "./formatos-neutros";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `mig_neut_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Migración NEUTRAL (MIL-ACEL-17 §A) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-migracion-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-migracion-neutra-migrate.sql", "lab-2026-12-agrupadoras-guarda-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mig_neut_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });
  // ── Fuentes SINTÉTICAS (provisionales): el mismo conjunto para las dos entidades; las diferencias esperadas vienen del estado propio de cada una (A tiene períodos y un cierre; B no). ──
  const FUENTES: Record<FormatoNeutro, string> = {
    "NEUTRO-CUENTAS-1": ["codigo,nombre,tipo,codigo_padre,imputable", "1,ACTIVO,Activo,,N", "11,CAJA Y BANCOS,Activo,1,N", "110101,Banco sintético,Activo,11,S", "110102,Caja chica sintética,Activo,11,S", "2,PASIVO,Pasivo,,N", "21,Pasivo corriente,Pasivo,2,N",
      "210101,Proveedores nacionales,Pasivo,21,S", "4,INGRESOS,Ingreso,,N", "410101,Ventas sintéticas,Ingreso,4,S", "9999,Hija de imputable,Gasto,110101,S", "8001,Ciclo A,Gasto,8002,N", "8002,Ciclo B,Gasto,8001,N", "110101,Repetida,Activo,,S",
      "7001,Sin padre,Gasto,NOEXISTE,S", "7002,Tipo raro,Z,,S", "1101,Ya existe,Activo,,S", "7003,Hija de existente,Gasto,1101,S"].join("\n") + "\n",
    "NEUTRO-CENTROS-1": ["codigo,nombre,codigo_padre,activo", "OP,Operaciones,,S", "OP-N,Norte,OP,S", "OP-S,Sur,OP,N", "ADM,Administración,,S", "OP,Repetido,,S", "X-1,Huérfano,NOPE,S"].join("\n") + "\n",
    "NEUTRO-PERIODOS-1": ["fecha_inicio,fecha_fin,estado", "2027-01-01,2027-01-31,ABIERTO", "2027-02-01,2027-02-28,ABIERTO", "2027-02-15,2027-03-15,ABIERTO", "2026-12-01,2026-12-31,ABIERTO", "2026-12-15,2027-01-05,ABIERTO", "2027-04-01,2027-03-01,ABIERTO", "2027-05-01,2027-05-31,CERRADO", "2027-13-01,2027-13-31,ABIERTO"].join("\n") + "\n",
    "NEUTRO-CLIENTES-1": ["codigo,nombre,nit,estado", "C001,Cliente uno,1234567,ACTIVO", "C002,Cliente dos,CF,ACTIVO", "C003,Cliente tres,1234567,ACTIVO", "C004,,111,ACTIVO", "C005,Cliente cinco,222,SUSPENDIDO", "C001,Repetido,333,ACTIVO"].join("\n") + "\n",
    "NEUTRO-PROVEEDORES-1": ["codigo,nombre,nit,estado", "P001,Proveedor uno,7654321,ACTIVO", "P002,Proveedor dos,,ACTIVO", "P003,Proveedor tres,7654321,ACTIVO"].join("\n") + "\n",
    "NEUTRO-SALDOS-BANCARIOS-1": ["cuenta,fecha_corte,saldo,moneda", '110101,2026-12-31,"1,500.25",GTQ', "110102,2026-12-31,-20.00,GTQ", "11,2026-12-31,10.00,GTQ", "999999,2026-12-31,5,GTQ", "110101,2026-12-31,9.00,GTQ", "110102,2027-01-31,5,USD", "110101,2026-13-31,5,GTQ", '110101,2026-11-30,"12,5",GTQ'].join("\n") + "\n",
    "NEUTRO-SALDOS-CONTABLES-1": ["cuenta,fecha_corte,saldo_deudor,saldo_acreedor", "110101,2026-12-31,1500.25,", "110102,2026-12-31,,20.00", "210101,2026-12-31,,1480.25", "110101,2026-11-30,10,", "210101,2026-11-30,,10", "110101,2026-10-31,5,", "210101,2026-10-31,,4.99",
      "11,2026-09-30,1,", "210101,2026-09-30,,1", "110101,2026-09-31,1,", "110101,2026-08-31,abc,", "210101,2026-08-31,,1"].join("\n") + "\n",
    "NEUTRO-CHEQUES-PENDIENTES-1": ["cuenta,numero,fecha_emision,monto,beneficiario,estado", "110101,1001,2026-12-20,250.00,Proveedor uno,EMITIDO_NO_COBRADO", "110101,1002,2026-12-21,100.50,,NO_ENTREGADO", "110102,2001,2026-12-22,50.00,,", "110101,1001,2026-12-23,1.00,,",
      "110101,1003,2026-12-24,0,,", "110101,1004,2026-12-24,10,,ANULADO", "210101,3001,2026-12-24,10,,"].join("\n") + "\n",
    "NEUTRO-CXP-ABIERTOS-1": ["proveedor,documento,fecha,vencimiento,saldo,moneda", "P001,F-100,2026-11-15,2026-12-15,800.00,GTQ", 'P001,F-101,2026-11-20,,"1,200.10",GTQ', "P002,F-900,2026-11-25,2026-11-01,5,GTQ", "P999,F-1,2026-11-25,,5,GTQ", "P002,F-901,2026-11-26,,0,GTQ", "P002,F-902,2026-11-26,,10,EUR"].join("\n") + "\n",
    "NEUTRO-CXC-ABIERTOS-1": ["cliente,documento,fecha,vencimiento,saldo,moneda", "C001,F-200,2026-11-15,2026-12-15,500.00,GTQ", 'C002,F-201,2026-11-20,2026-12-20,"1,250.10",GTQ', "C002,F-202,2026-11-25,,5,GTQ", "C999,F-1,2026-11-25,2026-12-25,5,GTQ",
      "C001,F-203,2026-11-26,2026-12-26,0,GTQ", "C001,F-204,2026-11-26,2026-11-01,5,GTQ", "C001,F-200,2026-11-15,2026-12-15,500.00,GTQ", "C001,F-205,2026-11-26,2026-12-26,5.005,GTQ", "C001,F-206,2026-11-26,2026-12-26,10,USD"].join("\n") + "\n",
  };
  type Esp = { ac: number; re: number; du: number; monto?: string; debe?: string };
  // Esperados por entidad. A (10) tiene el período 2026-12 y el 2026-11 CERRADO; B (11) no tiene períodos.
  const ESP: Record<"A" | "B", Record<FormatoNeutro, Esp>> = {
    A: { "NEUTRO-CUENTAS-1": { ac: 10, re: 6, du: 1 }, "NEUTRO-CENTROS-1": { ac: 4, re: 2, du: 0 }, "NEUTRO-PERIODOS-1": { ac: 2, re: 5, du: 1 }, "NEUTRO-CLIENTES-1": { ac: 2, re: 4, du: 0 }, "NEUTRO-PROVEEDORES-1": { ac: 2, re: 1, du: 0 },
      "NEUTRO-SALDOS-BANCARIOS-1": { ac: 2, re: 6, du: 0, monto: "1480.25" }, "NEUTRO-SALDOS-CONTABLES-1": { ac: 1, re: 5, du: 0, debe: "1500.25" }, "NEUTRO-CHEQUES-PENDIENTES-1": { ac: 3, re: 4, du: 0, monto: "400.50" }, "NEUTRO-CXP-ABIERTOS-1": { ac: 2, re: 4, du: 0, monto: "2000.10" }, "NEUTRO-CXC-ABIERTOS-1": { ac: 2, re: 7, du: 0, monto: "1750.10" } },
    B: { "NEUTRO-CUENTAS-1": { ac: 10, re: 6, du: 1 }, "NEUTRO-CENTROS-1": { ac: 4, re: 2, du: 0 }, "NEUTRO-PERIODOS-1": { ac: 3, re: 5, du: 0 }, "NEUTRO-CLIENTES-1": { ac: 2, re: 4, du: 0 }, "NEUTRO-PROVEEDORES-1": { ac: 2, re: 1, du: 0 },
      "NEUTRO-SALDOS-BANCARIOS-1": { ac: 2, re: 6, du: 0, monto: "1480.25" }, "NEUTRO-SALDOS-CONTABLES-1": { ac: 2, re: 4, du: 0, debe: "1510.25" }, "NEUTRO-CHEQUES-PENDIENTES-1": { ac: 3, re: 4, du: 0, monto: "400.50" }, "NEUTRO-CXP-ABIERTOS-1": { ac: 2, re: 4, du: 0, monto: "2000.10" }, "NEUTRO-CXC-ABIERTOS-1": { ac: 2, re: 7, du: 0, monto: "1750.10" } },
  };
  const AMB = { A: { e: 1, a: CA, id: 10 }, B: { e: 1, a: CB, id: 11 } } as const;
  const opts = (f: FormatoNeutro, extra: Partial<OpcionesNeutro> = {}): OpcionesNeutro => ({ formato: f, tabla: tablaDesdeCsv(FUENTES[f]), nombreOrigen: `sintetico-${f}.csv`, ...extra });
  type Corrida = Record<FormatoNeutro, { loteId: number; huellaContenido: string }>;
  async function ensayo(k: "A" | "B"): Promise<Corrida> {
    const { e, a, id } = AMB[k], salida = {} as Corrida;
    for (const f of FORMATOS_NEUTROS) {
      const p = await previsualizarNeutro(e, 91, a, opts(f)), esp = ESP[k][f];
      expect({ f, ac: p.aceptados, re: p.rechazados, du: p.duplicados }, `${k} ${f}`).toEqual({ f, ac: esp.ac, re: esp.re, du: esp.du });
      const antes = await conteo("cont_mig_registros", `lote_id=${p.loteId} AND destino_id IS NOT NULL`);
      expect(antes, "la previsualización no escribe en el destino").toBe(0);
      const imp = await importarNeutro(e, 91, a, p.loteId);
      expect(imp.repetido).toBe(false);
      expect(imp.conciliacion.conciliado, `${k} ${f} conciliado`).toBe(true);
      expect(imp.conciliacion.esperado.registros).toBe(esp.ac);
      if (esp.monto) expect(imp.conciliacion.enDestino?.monto).toBe(esp.monto);
      if (esp.debe) { expect(imp.conciliacion.enDestino?.debe).toBe(esp.debe); expect(imp.conciliacion.enDestino?.haber).toBe(esp.debe); }
      const m = await manifiestoNeutro(e, a, p.loteId);
      expect(m.estado).toBe("IMPORTADO"); expect(m.control.conciliado).toBe(true); expect(m.entidadId).toBe(id); expect(m.provisional).toBe(true);
      expect(m.conteos).toEqual({ total: p.totalFilas, aceptados: esp.ac, rechazados: esp.re, duplicados: esp.du });
      salida[f] = { loteId: p.loteId, huellaContenido: m.huellaContenido };
    }
    return salida;
  }
  const baseline = async () => ({
    cuentas: await conteo("cont_cuentas"), jer: await conteo("cont_cuentas_jerarquia_lab"), centros: await conteo("cont_centros_costo"), prep: await conteo("cont_mig_preparados_lab"),
    asientos: await conteo("cont_asientos"), detalle: await conteo("cont_asiento_detalle"),
  });
  let base0: Awaited<ReturnType<typeof baseline>>, e1: { A: Corrida; B: Corrida }, e2: { A: Corrida; B: Corrida };

  it("ensayo 1 con DOS entidades: los 10 formatos se previsualizan, importan y concilian; los rechazos, duplicados y referencias cruzadas se detectan; el destino coincide con lo esperado", async () => {
    base0 = await baseline();
    e1 = { A: await ensayo("A"), B: await ensayo("B") };
    const d = await baseline();
    // por entidad: cuentas 10, centros 4, preparados (periodos 2|3, clientes 2, proveedores 2, saldos 2, cheques 3, cxp 2), asientos de saldos iniciales 1|2
    expect(d.cuentas - base0.cuentas).toBe(20); expect(d.jer - base0.jer).toBe(20); expect(d.centros - base0.centros).toBe(8);
    expect(d.prep - base0.prep).toBe((2 + 2 + 2 + 2 + 3 + 2 + 2) + (3 + 2 + 2 + 2 + 3 + 2 + 2));
    expect(d.asientos - base0.asientos).toBe(3);
    // jerarquía y niveles
    const jer = await q("SELECT c.codigo, c.nivel, p.codigo padre, j.imputable FROM cont_cuentas c JOIN cont_cuentas_jerarquia_lab j ON j.cuenta_id=c.id AND j.empresa_id=c.empresa_id AND j.entidad_id=c.entidad_id LEFT JOIN cont_cuentas p ON p.id=j.padre_id WHERE c.entidad_id=10 ORDER BY c.codigo");
    const por = Object.fromEntries(jer.map(r => [r.codigo, r]));
    expect([por["1"].nivel, por["11"].nivel, por["110101"].nivel]).toEqual([1, 2, 3]);
    expect(por["110101"].padre).toBe("11"); expect(por["110101"].imputable).toBe(1); expect(por["11"].imputable).toBe(0); expect(por["7003"].padre).toBe("1101"); expect(por["7003"].nivel).toBe(2);
    expect((await q("SELECT COUNT(*) n FROM cont_cuentas WHERE entidad_id=10 AND codigo IN ('9999','8001','8002','7001','7002')"))[0].n).toBe(0);
    // el saldo contable de la entidad A solo entró el 31-dic (2026-11 está CERRADO en A y se rechazó); B recibió también el de noviembre
    expect((await q("SELECT numero FROM cont_asientos WHERE entidad_id=10 AND numero LIKE 'MIG-SI-%'")).map(r => r.numero)).toEqual(["MIG-SI-2026-12-31"]);
    expect((await q("SELECT numero FROM cont_asientos WHERE entidad_id=11 AND numero LIKE 'MIG-SI-%' ORDER BY numero")).map(r => r.numero)).toEqual(["MIG-SI-2026-11-30", "MIG-SI-2026-12-31"]);
    expect((await q("SELECT DISTINCT estado FROM cont_asientos WHERE numero LIKE 'MIG-SI-%'")).map(r => r.estado)).toEqual(["Borrador"]);
    // aislamiento: lo preparado de una entidad nunca aparece en la otra
    expect(await conteo("cont_mig_preparados_lab", "entidad_id=10 AND clase='PERIODO'")).toBe(2);
    expect(await conteo("cont_mig_preparados_lab", "entidad_id=11 AND clase='PERIODO'")).toBe(3);
  }, 120000);

  it("motivos de rechazo legibles y reporte de errores en CSV (clientes, cuentas y saldos contables)", async () => {
    const rc = await rechazosDelLote(1, CA, e1.A["NEUTRO-CUENTAS-1"].loteId), motivo = (clave: string) => rc.find(r => r.clave === clave)?.motivo ?? "";
    expect(motivo("9999")).toMatch(/padre es imputable/); expect(motivo("8001")).toMatch(/Ciclo|padre fue rechazada/); expect(motivo("7001")).toMatch(/padre no existe/); expect(motivo("7002")).toMatch(/sin equivalencia/);
    expect(rc.some(r => r.clave === "110101" && /repetido/i.test(r.motivo))).toBe(true); expect(rc.find(r => r.clave === "1101")?.estado).toBe("DUPLICADO");
    const rcl = await rechazosDelLote(1, CA, e1.A["NEUTRO-CLIENTES-1"].loteId);
    expect(rcl.map(r => r.motivo).join("|")).toMatch(/NIT repetido/); expect(rcl.map(r => r.motivo).join("|")).toMatch(/Nombre inválido/); expect(rcl.map(r => r.motivo).join("|")).toMatch(/Estado inválido/);
    const rs = await rechazosDelLote(1, CA, e1.A["NEUTRO-SALDOS-CONTABLES-1"].loteId), todos = rs.map(r => `${r.clave}:${r.motivo}`).join("\n");
    expect(todos).toMatch(/SI-2026-11-30:.*período contable cerrado/); expect(todos).toMatch(/SI-2026-10-31:.*no cuadra/); expect(todos).toMatch(/SI-2026-09-30:.*agrupadora/); expect(todos).toMatch(/Fecha de corte inválida/); expect(todos).toMatch(/SI-2026-08-31:.*importe inválido/);
    const csv = csvRechazos(e1.A["NEUTRO-CLIENTES-1"].loteId, rcl);
    expect(csv.split("\n")[1]).toBe("clave_origen,filas,estado,motivo"); expect(csv).toMatch(/NIT repetido/);
    const rb = (await rechazosDelLote(1, CA, e1.A["NEUTRO-SALDOS-BANCARIOS-1"].loteId)).map(r => r.motivo).join("|");
    expect(rb).toMatch(/agrupadora/); expect(rb).toMatch(/no existe/); expect(rb).toMatch(/GTQ/); expect(rb).toMatch(/Saldo inválido/);
    const rx = (await rechazosDelLote(1, CA, e1.A["NEUTRO-CXP-ABIERTOS-1"].loteId)).map(r => r.motivo).join("|"), rk = (await rechazosDelLote(1, CA, e1.A["NEUTRO-CHEQUES-PENDIENTES-1"].loteId)).map(r => r.motivo).join("|");
    expect(rx).toMatch(/proveedor «P999» no está preparado/); expect(rk).toMatch(/no tiene saldo bancario preparado/); expect(rk).toMatch(/Monto inválido/);
  });

  it("idempotencia: la misma fuente devuelve el mismo lote y repetir la importación no escribe nada", async () => {
    const antes = await baseline();
    for (const f of FORMATOS_NEUTROS) {
      const p = await previsualizarNeutro(1, 91, CA, opts(f));
      expect(p.repetido).toBe(true); expect(p.loteId).toBe(e1.A[f].loteId);
      const i = await importarNeutro(1, 91, CA, p.loteId);
      expect(i.repetido).toBe(true); expect(i.conciliacion.conciliado).toBe(true);
    }
    expect(await baseline()).toEqual(antes);
    expect(await conteo("cont_mig_lotes", "entidad_id=10")).toBe(FORMATOS_NEUTROS.length);
  });

  it("la misma fuente por CSV y por Excel produce la misma tabla y el mismo lote; las plantillas se leen sin errores y declaran sus columnas", async () => {
    const wb = new ExcelJS.Workbook(), h = wb.addWorksheet("Clientes");
    for (const fila of FUENTES["NEUTRO-CLIENTES-1"].trim().split("\n")) h.addRow(fila.split(","));
    const t = await tablaDesdeXlsx(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(t.huella).toBe(tablaDesdeCsv(FUENTES["NEUTRO-CLIENTES-1"]).huella);
    const p = await previsualizarNeutro(1, 91, CA, { formato: "NEUTRO-CLIENTES-1", tabla: t, nombreOrigen: "clientes.xlsx" });
    expect(p.repetido).toBe(true); expect(p.loteId).toBe(e1.A["NEUTRO-CLIENTES-1"].loteId);
    for (const f of FORMATOS_NEUTROS) {
      const csv = (await plantillaNeutra(f, "csv")) as string, x = await tablaDesdeXlsx((await plantillaNeutra(f, "xlsx")) as Uint8Array);
      expect(x.columnas).toEqual(tablaDesdeCsv(csv).columnas); expect(x.filas.length).toBe(1);
    }
  });

  it("mapeo de columnas con otros nombres y equivalencias de tipo; errores de mapeo explícitos", async () => {
    const t = tablaDesdeCsv("CUENTA,DESCRIPCION,CLASE\nM1,Mapeada uno,A\nM2,Mapeada dos,P\n");
    const mapeo = { codigo: "CUENTA", nombre: "DESCRIPCION", tipo: "CLASE" };
    const p = await previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo, mapaTipos: { A: "Activo", P: "Pasivo" } });
    expect(p).toMatchObject({ aceptados: 2, rechazados: 0 });
    await rechaza(previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo: { codigo: "CUENTA", nombre: "DESCRIPCION" } }), /MAPEO_INCOMPLETO|Falta la columna/);
    await rechaza(previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo: { ...mapeo, tipo: "NOEXISTE" } }), /COLUMNA_INEXISTENTE/);
    await rechaza(previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo: { ...mapeo, raro: "CLASE" } }), /MAPEO_INVALIDO/);
    await rechaza(previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo, mapaTipos: { A: "Inventado" } }), /MAPEO_INVALIDO/);
    await rechaza(previsualizarNeutro(1, 91, CB, { formato: "SINT-CUENTAS-1" as FormatoNeutro, tabla: t }), /FORMATO_INVALIDO/);
    // sin mapaTipos, «A» no tiene equivalencia definida y se rechaza (no se inventa)
    const sin = await previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t, mapeo });
    expect(sin).toMatchObject({ aceptados: 0, rechazados: 2 });
    await revertirNeutro(1, 91, CB, p.loteId).catch(() => null); // lote solo previsualizado: no se importó
  });

  it("seguridad y aislamiento: sin autorización no se previsualiza; un lote de otra entidad o empresa no se ve; las rutas heredadas no operan lotes neutrales", async () => {
    await rechaza(previsualizarNeutro(1, 93, { entidadId: 10, usuarioId: 93, admin: false }, opts("NEUTRO-CLIENTES-1", { nombreOrigen: "x" })), /autorizaci|permiso|gesti|SIN_/i);
    await rechaza(manifiestoNeutro(1, CB, e1.A["NEUTRO-CUENTAS-1"].loteId), /LOTE_NO_ENCONTRADO|no encontrado/);
    await rechaza(manifiestoNeutro(2, CO, e1.A["NEUTRO-CUENTAS-1"].loteId), /LOTE_NO_ENCONTRADO|no encontrado/);
    await rechaza(importarNeutro(1, 91, CB, e1.A["NEUTRO-CUENTAS-1"].loteId), /LOTE_NO_ENCONTRADO|no encontrado/);
    await rechaza(importarLote(1, 91, CA, e1.A["NEUTRO-CUENTAS-1"].loteId), /LOTE_NEUTRAL/);
    expect((await listarLotes(1, CA)).filter(l => l.formato.startsWith("NEUTRO-")).length).toBe(FORMATOS_NEUTROS.length);
  });

  it("reversión controlada: se bloquea con dependientes, movimientos o partidas fuera de Borrador; al revertir en orden inverso el destino vuelve al estado inicial y el historial queda", async () => {
    const L = e1.A;
    await rechaza(revertirNeutro(1, 91, CA, L["NEUTRO-PROVEEDORES-1"].loteId), /REVERSION_BLOQUEADA/);
    await rechaza(revertirNeutro(1, 91, CA, L["NEUTRO-SALDOS-BANCARIOS-1"].loteId), /REVERSION_BLOQUEADA/);
    await rechaza(revertirNeutro(1, 91, CA, L["NEUTRO-CUENTAS-1"].loteId), /REVERSION_BLOQUEADA/); // las partidas de saldos iniciales usan las cuentas
    // una partida contabilizada (fuera de Borrador) bloquea la reversión de saldos contables
    await q("UPDATE cont_asientos SET estado='Contabilizado' WHERE entidad_id=10 AND numero='MIG-SI-2026-12-31'").catch(() => null);
    const est = (await q("SELECT estado FROM cont_asientos WHERE entidad_id=10 AND numero='MIG-SI-2026-12-31'"))[0].estado;
    if (est !== "Borrador") { await rechaza(revertirNeutro(1, 91, CA, L["NEUTRO-SALDOS-CONTABLES-1"].loteId), /REVERSION_BLOQUEADA/); await q("UPDATE cont_asientos SET estado='Borrador' WHERE entidad_id=10 AND numero='MIG-SI-2026-12-31'"); }
    for (const k of ["A", "B"] as const) for (const f of [...FORMATOS_NEUTROS].reverse()) {
      const r = await revertirNeutro(1, 91, AMB[k].a, (k === "A" ? e1.A : e1.B)[f].loteId);
      expect(r.repetido).toBe(false);
      expect((await revertirNeutro(1, 91, AMB[k].a, (k === "A" ? e1.A : e1.B)[f].loteId)).repetido).toBe(true);
    }
    expect(await baseline()).toEqual(base0);
    expect(await conteo("cont_mig_lotes", "estado='REVERTIDO' AND formato LIKE 'NEUTRO-%' AND creado_por=91")).toBeGreaterThanOrEqual(FORMATOS_NEUTROS.length * 2);
    const m = await manifiestoNeutro(1, CA, e1.A["NEUTRO-CUENTAS-1"].loteId);
    expect(m.estado).toBe("REVERTIDO"); expect(m.trazabilidad.revertidoPor).toBe(91);
  }, 120000);

  it("ensayo 2: repite el ensayo completo y produce el MISMO resultado (misma huella de contenido por entidad y formato) con lotes nuevos", async () => {
    e2 = { A: await ensayo("A"), B: await ensayo("B") };
    for (const k of ["A", "B"] as const) for (const f of FORMATOS_NEUTROS) {
      expect(e2[k][f].loteId, `${k} ${f} lote nuevo`).not.toBe(e1[k][f].loteId);
      expect(e2[k][f].huellaContenido, `${k} ${f} repetible`).toBe(e1[k][f].huellaContenido);
    }
    const d = await baseline();
    expect(d.cuentas - base0.cuentas).toBe(20); expect(d.asientos - base0.asientos).toBe(3);
    // y la entidad A conserva su historial: lotes del ensayo 1 (REVERTIDO) y del ensayo 2 (IMPORTADO)
    const hist = await listarLotes(1, CA);
    expect(hist.filter(l => l.formato.startsWith("NEUTRO-") && l.estado === "REVERTIDO").length).toBeGreaterThanOrEqual(FORMATOS_NEUTROS.length);
    expect(hist.filter(l => l.formato.startsWith("NEUTRO-") && l.estado === "IMPORTADO").length).toBe(FORMATOS_NEUTROS.length);
  }, 120000);

  it("si el destino cambió tras la previsualización no se importa nada (todo o nada); 5 importaciones concurrentes del mismo lote escriben una sola vez", async () => {
    const t = tablaDesdeCsv("codigo,nombre,tipo\nZ1,Zeta uno,Activo\nZ2,Zeta dos,Activo\n");
    const p = await previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t });
    expect(p.aceptados).toBe(2);
    await q("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,11,'Z2','Colisión','Activo')");
    const antes = await baseline();
    await rechaza(importarNeutro(1, 91, CB, p.loteId), /LOTE_DESACTUALIZADO/);
    expect(await baseline()).toEqual(antes);
    expect((await q("SELECT estado FROM cont_mig_lotes WHERE id=?", [p.loteId]))[0].estado).toBe("PREVISUALIZADO");
    await q("DELETE FROM cont_cuentas WHERE entidad_id=11 AND codigo='Z2'");
    const t2 = tablaDesdeCsv("codigo,nombre,tipo\nY1,Ye uno,Activo\nY2,Ye dos,Activo\n"), p2 = await previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t2 });
    const rs = await Promise.allSettled(Array.from({ length: 5 }, () => importarNeutro(1, 91, CB, p2.loteId)));
    expect(rs.every(r => r.status === "fulfilled")).toBe(true);
    expect(rs.filter(r => r.status === "fulfilled" && !(r.value as { repetido: boolean }).repetido).length).toBe(1);
    expect(await conteo("cont_cuentas", "entidad_id=11 AND codigo IN ('Y1','Y2')")).toBe(2);
    expect((await conciliarNeutro(1, CB, p2.loteId)).conciliado).toBe(true);
  }, 120000);

  it("MIL-ACEL-18 B: una cuenta agrupadora (jerarquía importada) no admite movimientos por ningún escritor; las imputables sí; la guarda no afecta a otras entidades", async () => {
    const t = tablaDesdeCsv("codigo,nombre,tipo,codigo_padre,imputable\nG1,Grupo sintetico,Activo,,N\nG1-1,Hija imputable,Activo,G1,S\n");
    const p = await previsualizarNeutro(1, 91, CB, { formato: "NEUTRO-CUENTAS-1", tabla: t });
    if (p.aceptados === 2) await importarNeutro(1, 91, CB, p.loteId);
    const cta = async (cod: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=11 AND codigo=?", [cod]))[0]?.id);
    const g = await cta("G1"), h = await cta("G1-1");
    expect(Number((await q("SELECT imputable i FROM cont_cuentas_jerarquia_lab WHERE cuenta_id=?", [g]))[0].i)).toBe(0);
    const [a] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado, creado_por) VALUES (1,11,'2026-12-05','AGR-1','prueba agrupadora','Borrador','t')");
    const ins = (cuenta: number) => state.pool!.query("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (1,11,?,?,10,0)", [a.insertId, cuenta]);
    await rechaza(ins(g), /agrupadora/);
    await ins(h);   // imputable: admitida
    await rechaza(state.pool!.query("UPDATE cont_asiento_detalle SET cuenta_id=? WHERE asiento_id=?", [g, a.insertId]), /agrupadora/);
    // un padre con hijas queda protegido aunque su marca de imputable sea 1 (inconsistencia detectada por la propia guarda)
    await q("UPDATE cont_cuentas_jerarquia_lab SET imputable=1 WHERE cuenta_id=?", [g]);
    await rechaza(ins(g), /agrupadora/);
    await q("UPDATE cont_cuentas_jerarquia_lab SET imputable=0 WHERE cuenta_id=?", [g]);
    // el escritor de migración (saldos) tampoco la burla
    expect(await conteo("cont_asiento_detalle", `asiento_id=${a.insertId}`)).toBe(1);
    // otras entidades/cuentas sin jerarquía no se afectan
    const [b] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado, creado_por) VALUES (1,10,'2026-12-05','AGR-2','otra entidad','Borrador','t')");
    const libre = Number((await q("SELECT c.id FROM cont_cuentas c WHERE c.empresa_id=1 AND c.entidad_id=10 AND NOT EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab j WHERE j.entidad_id=10 AND (j.cuenta_id=c.id OR j.padre_id=c.id)) LIMIT 1"))[0].id);
    await state.pool!.query("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (1,10,?,?,5,0)", [b.insertId, libre]);
  }, 120000);
  // ───────── B08 P4: ENSAYO INTEGRAL — respaldo lógico → restauración en OTRA base → mismo contenido → reintento idempotente ─────────
  // Respaldo/restauración LÓGICOS por tabla (sin herramientas externas, determinista en CI); el respaldo físico mariadb-dump del esquema consolidado lo acredita el job R09.
  it("B08 P4 ensayo integral: lo migrado (10 formatos × 2 entidades) se respalda, se restaura en otra base con el MISMO contenido y repetir la importación sigue siendo idempotente", async () => {
    const TABLAS = ["cont_cuentas", "cont_cuentas_jerarquia_lab", "cont_centros_costo", "cont_asientos", "cont_asiento_detalle", ...(await q("SELECT table_name n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name LIKE 'cont_mig_%' ORDER BY 1")).map(r => String(r.n))];
    const huella = async (pool: Pool) => { const o: Record<string, string> = {}; for (const t of TABLAS) { const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${t}\` ORDER BY 1, 2, 3`); o[t] = `${rows.length}:${createHash("sha256").update(JSON.stringify(rows)).digest("hex")}`; } return o; };
    const origen = await huella(state.pool!);
    expect(Object.keys(origen).length).toBeGreaterThan(5);
    const lotesAntes = (await listarLotes(1, CA)).filter(l => l.formato.startsWith("NEUTRO-") && l.estado === "IMPORTADO");
    expect(lotesAntes.length).toBe(FORMATOS_NEUTROS.length);
    // respaldo + restauración en una base NUEVA (desechable)
    const db2 = `mig_rest_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${db2} CHARACTER SET utf8mb4`);
    const pool2 = mysql.createPool({ ...conf(), user: "root", password: "", database: db2, multipleStatements: true, connectionLimit: 10, dateStrings: true });
    try {
      const c = await pool2.getConnection();
      try {
        await c.query("SET FOREIGN_KEY_CHECKS=0");
        for (const t of ["empresas", "usuarios", "usuario_empresa", "cont_entidades", "cont_control_libro", "cont_periodos", "cont_fiscal_asignaciones", "auditoria", ...TABLAS]) {
          const [[cr]] = await state.pool!.query<RowDataPacket[]>(`SHOW CREATE TABLE \`${t}\``); await c.query(String((cr as Record<string, unknown>)["Create Table"]));   // con FOREIGN_KEY_CHECKS=0 las FK a tablas no copiadas no estorban
        }
        for (const t of ["empresas", "usuarios", "usuario_empresa", "cont_entidades", "cont_control_libro", "cont_periodos", "cont_fiscal_asignaciones", ...TABLAS]) {
          const [rows] = await state.pool!.query<RowDataPacket[]>(`SELECT * FROM \`${t}\``);
          for (let i = 0; i < rows.length; i += 200) { const ch = rows.slice(i, i + 200), cols = Object.keys(ch[0]); await c.query(`INSERT INTO \`${t}\` (${cols.map(x => `\`${x}\``).join(",")}) VALUES ?`, [ch.map(r => cols.map(k => { const v = r[k]; return v !== null && typeof v === "object" && !(v instanceof Date) && !Buffer.isBuffer(v) ? JSON.stringify(v) : v; }))]); }
        }
        await c.query("SET FOREIGN_KEY_CHECKS=1");
      } finally { c.release(); }
      // 1) contenido idéntico tabla por tabla
      expect(await huella(pool2)).toEqual(origen);
      // 2) sobre la base RESTAURADA: el lote ya importado es repetido y NO escribe; la misma fuente devuelve el mismo lote
      const orig = state.pool; state.pool = pool2;
      try {
        for (const l of lotesAntes) { const r = await importarNeutro(1, 91, CA, l.loteId); expect(r.repetido, `lote ${l.loteId} (${l.formato})`).toBe(true); }
        expect(await huella(pool2)).toEqual(origen);   // reintentar tras restaurar no cambió nada
      } finally { state.pool = orig; }
    } finally { await pool2.end(); await admin.query(`DROP DATABASE IF EXISTS ${db2}`); }
  }, 240000);
});
