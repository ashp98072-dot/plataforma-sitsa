import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { importarNeutro, previsualizarNeutro, revertirNeutro, type OpcionesNeutro } from "./motor-neutro";
import { PUERTOS, conciliarAuxiliarApertura, listarPreparados, promover, type Puertos } from "./promocion";
import { validarCalendarioContable } from "../calendario-schema";
import { tablaDesdeCsv } from "./adaptadores";
import type { FormatoNeutro } from "./formatos-neutros";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `mig_prom_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Promoción controlada de registros PREPARADOS y conciliación auxiliar-apertura (MIL-ACEL-18 A) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-migracion-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-migracion-neutra-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1),(1,10,93,1,92,1,1,0)");
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "utf8"));
    await state.pool.query("CREATE TABLE cont_ejercicios (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, codigo VARCHAR(40) NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'CONFIGURADO'); ALTER TABLE cont_periodos ADD COLUMN ejercicio_id INT NULL, MODIFY estado VARCHAR(12) NOT NULL");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mig_prom_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const CC = { entidadId: 10, usuarioId: 93, admin: false };
  const FUENTES: Partial<Record<FormatoNeutro, string>> = {
    "NEUTRO-CUENTAS-1": "codigo,nombre,tipo,codigo_padre,imputable\n1,ACTIVO,Activo,,N\n110101,Banco sintético,Activo,1,S\n2,PASIVO,Pasivo,,N\n210101,Proveedores,Pasivo,2,S\n",
    "NEUTRO-SALDOS-BANCARIOS-1": "cuenta,fecha_corte,saldo,moneda\n110101,2026-12-31,1500.00,GTQ\n",
    "NEUTRO-SALDOS-CONTABLES-1": "cuenta,fecha_corte,saldo_deudor,saldo_acreedor\n110101,2026-12-31,1500.00,\n210101,2026-12-31,,1500.00\n",
    "NEUTRO-PERIODOS-1": "fecha_inicio,fecha_fin,estado\n2027-01-01,2027-01-31,ABIERTO\n2027-02-01,2027-02-28,ABIERTO\n",
    "NEUTRO-CLIENTES-1": "codigo,nombre,nit,estado\nC001,Cliente uno,1234567,ACTIVO\nC002,Cliente dos,CF,ACTIVO\n",
    "NEUTRO-PROVEEDORES-1": "codigo,nombre,nit,estado\nP001,Proveedor uno,7654321,ACTIVO\n",
    "NEUTRO-CHEQUES-PENDIENTES-1": "cuenta,numero,fecha_emision,monto,beneficiario,estado\n110101,1001,2026-12-20,250.00,Proveedor uno,EMITIDO_NO_COBRADO\n",
    "NEUTRO-CXP-ABIERTOS-1": "proveedor,documento,fecha,vencimiento,saldo,moneda\nP001,F-1,2026-11-15,2026-12-15,1000.00,GTQ\nP001,F-2,2026-11-20,,400.00,GTQ\n",
  };
  const lotes: Record<string, number> = {};
  const importar = async (f: FormatoNeutro, a = CA) => { const p = await previsualizarNeutro(1, 91, a, { formato: f, tabla: tablaDesdeCsv(FUENTES[f]!), nombreOrigen: `s-${f}.csv` } as OpcionesNeutro); expect(p.rechazados, f).toBe(0); await importarNeutro(1, 91, a, p.loteId); lotes[f] = p.loteId; return p.loteId; };
  const clientesFake = new Map<string, string>(); const llamadas = { ejercicio: 0, cliente: 0, banco: 0 };
  const puertos: Puertos = {
    crearEjercicio: async (e, _u, a, input) => {
      llamadas.ejercicio++; const d = validarCalendarioContable(input);
      const [dup] = await state.pool!.query<RowDataPacket[]>("SELECT id FROM cont_ejercicios WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e, a.entidadId, d.codigo]);
      if (dup.length) throw new Error("Ya existe un ejercicio con ese código o con fechas que se solapan.");
      const [r] = await state.pool!.query<mysql.ResultSetHeader[]>("INSERT INTO cont_ejercicios (empresa_id, entidad_id, codigo, fecha_inicio, fecha_fin) VALUES (?,?,?,?,?)", [e, a.entidadId, d.codigo, d.fechaInicio, d.fechaFin]) as unknown as [mysql.ResultSetHeader];
      for (const p of d.periodos) await state.pool!.query("INSERT INTO cont_periodos (empresa_id, entidad_id, fecha_inicio, fecha_fin, estado, ejercicio_id) VALUES (?,?,?,?, 'CONFIGURADO', ?)", [e, a.entidadId, p.fechaInicio, p.fechaFin, r.insertId]);
      return { id: r.insertId };
    },
    crearCuentaBancaria: (...x) => { llamadas.banco++; return PUERTOS.crearCuentaBancaria(...x); },
    crearCliente: async (_e, d) => { llamadas.cliente++; clientesFake.set(d.codigo, d.nombre); },
    existeCliente: async (_c, _e, cod) => clientesFake.has(cod),
    promoverCxcAbierto: PUERTOS.promoverCxcAbierto,
    reversarCxcAbierto: PUERTOS.reversarCxcAbierto,
  };

  it("preparación: cargas sintéticas de la entidad A (cuentas, apertura, períodos, clientes, proveedores, cheques, CxP) y rol PROVEEDORES", async () => {
    await importar("NEUTRO-CUENTAS-1");
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) SELECT 1,10,id,'PROVEEDORES' FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo='210101'");
    for (const f of ["NEUTRO-SALDOS-CONTABLES-1", "NEUTRO-SALDOS-BANCARIOS-1", "NEUTRO-PERIODOS-1", "NEUTRO-CLIENTES-1", "NEUTRO-PROVEEDORES-1", "NEUTRO-CHEQUES-PENDIENTES-1", "NEUTRO-CXP-ABIERTOS-1"] as FormatoNeutro[]) await importar(f);
    const p = await listarPreparados(1, CA);
    expect(p.map(x => x.clase).sort()).toEqual(["CHEQUE_PENDIENTE", "CLIENTE", "CLIENTE", "DOC_CXP", "DOC_CXP", "PERIODO", "PERIODO", "PROVEEDOR", "SALDO_BANCARIO"]);
    expect(p.every(x => !x.promovido)).toBe(true);
    expect(p.find(x => x.clase === "DOC_CXP")!.promovible).toBe(false);
    expect(await listarPreparados(1, CB)).toEqual([]);   // aislado por entidad
  });

  it("autorización: exige autorizo=true y B1 «aprobación»; las clases sin política se rechazan con motivo y no escriben", async () => {
    const antes = { as: await conteo("cont_asientos"), pre: JSON.stringify(await q("SELECT id,promovido FROM cont_mig_preparados_lab ORDER BY id")) };
    await rechaza(promover(1, "u91", CA, "PERIODO", {}, puertos), /AUTORIZACION_EXPLICITA|autorizaci/);
    await rechaza(promover(1, "u93", CC, "PERIODO", { autorizo: true }, puertos), /SIN_AUTORIZACION|autorizaci/i);   // gestiona pero no aprueba
    for (const c of ["PROVEEDOR", "CHEQUE_PENDIENTE", "DOC_CXP"]) await rechaza(promover(1, "u91", CA, c, { autorizo: true }, puertos), /PROMOCION_NO_DISPONIBLE/);
    await rechaza(promover(1, "u91", CA, "INVENTADA", { autorizo: true }, puertos), /CLASE_INVALIDA|no disponible|inválida/i);
    expect(llamadas).toEqual({ ejercicio: 0, cliente: 0, banco: 0 });
    expect({ as: await conteo("cont_asientos"), pre: JSON.stringify(await q("SELECT id,promovido FROM cont_mig_preparados_lab ORDER BY id")) }).toEqual(antes);
  });

  it("períodos: se promueven por el escritor del calendario en estado CONFIGURADO; repetir no escribe; bloquea la reversión del lote", async () => {
    const r = await promover(1, "u91", CA, "PERIODO", { autorizo: true }, puertos);
    expect(r).toMatchObject({ promovidos: 2, yaExistian: 0, repetido: false });
    expect(await q("SELECT codigo, fecha_inicio, fecha_fin, estado FROM cont_ejercicios WHERE entidad_id=10")).toEqual([expect.objectContaining({ codigo: "MIG-2027", fecha_inicio: "2027-01-01", fecha_fin: "2027-02-28", estado: "CONFIGURADO" })]);
    expect(await conteo("cont_periodos", "entidad_id=10 AND estado='CONFIGURADO'")).toBe(2);
    expect((await promover(1, "u91", CA, "PERIODO", { autorizo: true }, puertos)).repetido).toBe(true);
    expect(llamadas.ejercicio).toBe(1);
    await rechaza(revertirNeutro(1, 91, CA, lotes["NEUTRO-PERIODOS-1"]), /promov|REVERSION_BLOQUEADA/i);
  });

  it("períodos: si el ejercicio ya existe idéntico se reconcilia sin duplicar; si difiere se rechaza", async () => {
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET promovido=0 WHERE clase='PERIODO'");   // simula una promoción interrumpida tras crear el ejercicio
    const r = await promover(1, "u91", CA, "PERIODO", { autorizo: true }, puertos);
    expect(r).toMatchObject({ promovidos: 0, yaExistian: 2 }); expect(await conteo("cont_ejercicios", "entidad_id=10")).toBe(1);
    await state.pool!.query("UPDATE cont_mig_preparados_lab SET promovido=0 WHERE clase='PERIODO'; UPDATE cont_ejercicios SET fecha_fin='2027-03-31' WHERE entidad_id=10");
    await rechaza(promover(1, "u91", CA, "PERIODO", { autorizo: true }, puertos), /EJERCICIO_EN_CONFLICTO/);
    await state.pool!.query("UPDATE cont_ejercicios SET fecha_fin='2027-02-28' WHERE entidad_id=10; UPDATE cont_mig_preparados_lab SET promovido=1 WHERE clase='PERIODO'");
  });

  it("clientes: promoción por el escritor de clientes; los existentes se reconocen sin crear de nuevo", async () => {
    clientesFake.set("C002", "Ya existía");
    const r = await promover(1, "u91", CA, "CLIENTE", { autorizo: true }, puertos);
    expect(r).toMatchObject({ promovidos: 1, yaExistian: 1 }); expect([...clientesFake.keys()].sort()).toEqual(["C001", "C002"]); expect(clientesFake.get("C002")).toBe("Ya existía");
    expect((await promover(1, "u91", CA, "CLIENTE", { autorizo: true }, puertos)).repetido).toBe(true); expect(llamadas.cliente).toBe(1);
  });

  it("saldos bancarios: crea la cuenta bancaria con el escritor de Tesorería solo con banco y alias indicados; el saldo no se asienta", async () => {
    const asientos = await conteo("cont_asientos");
    await rechaza(promover(1, "u91", CA, "SALDO_BANCARIO", { autorizo: true }, puertos), /DATOS_BANCO_FALTANTES/);
    expect(llamadas.banco).toBe(0);
    const r = await promover(1, "u91", CA, "SALDO_BANCARIO", { autorizo: true, bancos: { "110101": { banco: "Banco de prueba", alias: "Operativa" } } }, puertos);
    expect(r).toMatchObject({ promovidos: 1, yaExistian: 0 });
    expect(await q("SELECT banco, alias, moneda FROM cont_cuentas_bancarias WHERE entidad_id=10")).toEqual([expect.objectContaining({ banco: "Banco de prueba", alias: "Operativa", moneda: "GTQ" })]);
    expect((await promover(1, "u91", CA, "SALDO_BANCARIO", { autorizo: true }, puertos)).repetido).toBe(true);
    expect(await conteo("cont_asientos")).toBe(asientos);   // promover nunca contabiliza
    await rechaza(revertirNeutro(1, 91, CA, lotes["NEUTRO-SALDOS-BANCARIOS-1"]), /promov|REVERSION_BLOQUEADA|dependen/i);
  });

  it("conciliación auxiliares ↔ apertura: bancos cuadran, CxP muestra la diferencia como partida pendiente y NO se ajusta nada", async () => {
    const asientos = await conteo("cont_asientos"), lineas = await conteo("cont_asiento_detalle");
    const r = await conciliarAuxiliarApertura(1, CA, "2026-12-31");
    expect(r.aperturaDisponible).toBe(true);
    expect(r.bancos).toEqual([{ cuenta: "110101", auxiliar: "1500.00", apertura: "1500.00", diferencia: "0.00", cuadra: true }]);
    expect(r.cxp).toEqual({ cuentaRol: "210101", auxiliar: "1400.00", apertura: "1500.00", diferencia: "-100.00", cuadra: false });
    expect(r.cuadra).toBe(false); expect(r.aviso).toMatch(/no ajusta/i);
    expect(await conteo("cont_asientos")).toBe(asientos); expect(await conteo("cont_asiento_detalle")).toBe(lineas);
    const sin = await conciliarAuxiliarApertura(1, CA, "2026-01-31"); expect(sin.aperturaDisponible).toBe(false); expect(sin.cuadra).toBe(false);
    await rechaza(conciliarAuxiliarApertura(1, CA, "2026-13-45"), /CAMPO_INVALIDO|inválida/);
    expect((await conciliarAuxiliarApertura(1, CB, "2026-12-31")).aperturaDisponible).toBe(false);   // otra entidad: sin datos
  });
});
