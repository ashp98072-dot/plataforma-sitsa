import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsientoTx } from "./asientos";
import { consultarEstado, guardarClasificacion } from "./estados/estados";
import { conciliarLote, importarSaldos, leerLote, listarLotes, previsualizarSaldos, revertirLote } from "./saldos-iniciales";

/**
 * Importación de saldos iniciales (MIL-ACEL-05 §4) contra MariaDB DESECHABLE con catálogo y asientos SINTÉTICOS. No homologa con Milenium.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/saldos-iniciales.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `saldos_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const amb = (usuarioId: number, entidadId = 5) => ({ entidadId, usuarioId, admin: false });
const GEST = 4, SOLO_GEST = 6, SIN = 7;
const K = { caja: 101, banco: 102, cxc: 103, equipo: 104, prov: 201, prestamo: 202, capital: 301, resEj: 302, ventas: 401, gastos: 501, sinClas: 599 };
const rechaza = async (p: Promise<unknown>, re: RegExp | string) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); const m = String((e as Error).message); expect(re instanceof RegExp ? re.test(m) : m.includes(re), m).toBe(true); };
const asiento = (numero: string, fecha: string, lineas: [number, number, number][], entidad = 5) => tx(c => registrarAsientoTx(c, 1, "t", { numero, fecha, lineas: lineas.map(([cuentaId, debe, haber]) => ({ cuentaId, debe, haber })) }, amb(GEST, entidad)));
const CLAS = [
  { cuentaId: K.caja, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true }, { cuentaId: K.banco, grupo: "ACTIVO", seccion: "Corriente", esEfectivo: true },
  { cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: K.equipo, grupo: "ACTIVO", seccion: "No corriente", flujoCategoria: "INVERSION" },
  { cuentaId: K.prov, grupo: "PASIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }, { cuentaId: K.prestamo, grupo: "PASIVO", seccion: "No corriente", flujoCategoria: "FINANCIAMIENTO" },
  { cuentaId: K.capital, grupo: "PATRIMONIO", seccion: "Capital", flujoCategoria: "FINANCIAMIENTO" }, { cuentaId: K.resEj, grupo: "PATRIMONIO", seccion: "Resultados" },
  { cuentaId: K.ventas, grupo: "INGRESO", seccion: "Operación", flujoCategoria: "OPERACION" }, { cuentaId: K.gastos, grupo: "GASTO", seccion: "Operación", flujoCategoria: "OPERACION" },
];


const ERR = async (p: Promise<unknown>) => (await p.then(() => null, x => x)) as (Error & { codigo?: string; detalle?: { codigo: string }[] }) | null;
const codigo = async (p: Promise<unknown>, cod: string) => { const e = await ERR(p); expect(e, "debía rechazar").not.toBeNull(); expect(e!.codigo ?? e!.message, e!.message).toContain(cod); return e!; };
const conteo = async (t: string, w = "1=1") => Number((await q(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`))[0].n);
const rechazaSql = (s: string, re: RegExp) => rechaza(state.pool!.query(s), re);
const arch = (lineas: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ formato: "SINTETICO-SALDOS-1", entidad: "A", moneda: "GTQ", fechaCorte: "2026-01-01", lineas, ...extra });
const BUENO = [{ cuenta: "1101", debe: "12000.00", haber: "0" }, { cuenta: "1102", debe: "8000.00", haber: "0" }, { cuenta: "2101", debe: "0", haber: "5000.00" }, { cuenta: "3101", debe: "0", haber: "15000.00" }];

describe.skipIf(!habilitado)("Saldos iniciales / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id) VALUES (4),(6),(7),(8);
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(1,6),(1,7);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (101,1,5,'1101','Caja','Activo'),(102,1,5,'1102','Banco','Activo'),(103,1,5,'1201','Cuentas por cobrar','Activo'),(104,1,5,'1501','Equipo','Activo'),
        (201,1,5,'2101','Proveedores','Pasivo'),(202,1,5,'2501','Préstamo','Pasivo'),(301,1,5,'3101','Capital','Capital'),(302,1,5,'3201','Resultado del ejercicio','Capital'),(401,1,5,'4101','Ventas','Ingreso'),(501,1,5,'5101','Gastos','Gasto'),(599,1,5,'9999','Sin clasificar','Activo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios BIGINT NOT NULL DEFAULT 0, operadores_version INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;
      CREATE TABLE cont_periodos (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, fecha_inicio DATE NOT NULL, fecha_fin DATE NOT NULL, estado VARCHAR(10) NOT NULL, version INT NOT NULL DEFAULT 0, revision_cierre INT NOT NULL DEFAULT 0) ENGINE=InnoDB;`);
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql", "lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql"]) await state.pool.query(sqlf(f));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,5,6,1,8,1,1,0),(1,5,7,1,8,1,0,0)");
    await guardarClasificacion(1, "t", amb(GEST), CLAS);
    await state.pool.query("UPDATE cont_cuentas SET activa=0 WHERE id=599");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^saldos_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("vista previa: valida formato, entidad, moneda, cuentas, importes, duplicados y cuadre SIN escribir", async () => {
    await codigo(previsualizarSaldos(1, 5, "no es json"), "ARCHIVO_INVALIDO");
    await codigo(previsualizarSaldos(1, 5, JSON.stringify({ formato: "MILENIUM-REAL", lineas: [] })), "FORMATO_NO_RECONOCIDO");
    const p0 = await previsualizarSaldos(1, 5, arch(BUENO));
    expect(p0).toMatchObject({ puedeImportar: true, aceptadas: 4, rechazadas: 0, cuadra: true, totalDebe: "20000.00", totalHaber: "20000.00" });
    expect(p0.lineas[0]).toMatchObject({ cuenta: "1101", estado: "ACEPTADA", nombre: "Caja" });
    expect((await previsualizarSaldos(1, 5, arch(BUENO, { entidad: "B" }))).bloqueantes.map(b => b.codigo)).toContain("ENTIDAD_NO_COINCIDE");
    expect((await previsualizarSaldos(1, 5, arch(BUENO, { moneda: "USD" }))).bloqueantes.map(b => b.codigo)).toContain("MONEDA_NO_SOPORTADA");
    const sucio = await previsualizarSaldos(1, 5, arch([...BUENO, { cuenta: "7777", debe: "1", haber: "0" }, { cuenta: "9999", debe: "1", haber: "0" }, { cuenta: "1101", debe: "5", haber: "0" }, { cuenta: "1102", debe: "1", haber: "1" }, { cuenta: "1102", debe: "x", haber: "0" }, { cuenta: "1102", debe: "0", haber: "0" }]));
    expect(sucio.lineas.filter(l => l.estado === "RECHAZADA").map(l => l.motivo)).toEqual(["CUENTA_INEXISTENTE", "CUENTA_INACTIVA", "CUENTA_DUPLICADA", "AMBOS_LADOS", "IMPORTE_INVALIDO", "IMPORTE_CERO"]);
    expect(sucio).toMatchObject({ rechazadas: 6, cuadra: true, puedeImportar: true });
    const desc = await previsualizarSaldos(1, 5, arch([{ cuenta: "1101", debe: "10", haber: "0" }, { cuenta: "3101", debe: "0", haber: "9" }]));
    expect(desc.bloqueantes.map(b => b.codigo)).toContain("DESCUADRADO");
    expect(await conteo("cont_lotes_saldos")).toBe(0); expect(await conteo("cont_asientos")).toBe(0);
  });

  it("importación: exige permiso; con rechazadas pide confirmación explícita; deja asiento, lote y líneas (aceptadas y rechazadas); concilia", async () => {
    await codigo(importarSaldos(1, "t", amb(SIN), arch(BUENO)), "SIN_AUTORIZACION_FISCAL");
    const conRech = arch([...BUENO, { cuenta: "7777", debe: "1", haber: "0" }]);
    await codigo(importarSaldos(1, "t", amb(GEST), conRech), "HAY_RECHAZADAS");
    expect(await conteo("cont_lotes_saldos")).toBe(0);
    const r = await importarSaldos(1, "t", amb(SOLO_GEST), conRech, { aceptarRechazadas: true });      // importar exige gestión, no aprobación
    expect(r).toMatchObject({ reutilizado: false, aceptadas: 4, rechazadas: 1 });
    const l = await leerLote(1, 5, r.loteId);
    expect(l.detalle.map(d => d.estado)).toEqual(["ACEPTADA", "ACEPTADA", "ACEPTADA", "ACEPTADA", "RECHAZADA"]);
    expect(l.detalle[4]).toMatchObject({ cuenta: "7777", motivo: "CUENTA_INEXISTENTE" });
    expect((await q("SELECT numero, DATE_FORMAT(fecha,'%Y-%m-%d') f FROM cont_asientos WHERE id=?", [(l as RowDataPacket).asientoId]))[0]).toMatchObject({ numero: "SI-20260101-1", f: "2026-01-01" });
    expect(await conciliarLote(1, 5, r.loteId)).toMatchObject({ coincide: true, cuentas: 4, diferencias: [] });
    await rechaza(state.pool!.query("UPDATE cont_lotes_saldos_lineas SET debe=1 WHERE lote_id=?", [r.loteId]), /solo inserci/);
    await rechaza(state.pool!.query("DELETE FROM cont_lotes_saldos WHERE id=?", [r.loteId]), /no se borra/);
    const bg = (await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-01-01", hasta: "2026-01-31" })).resultado as unknown as { totalActivo: string; totalPasivoPatrimonio: string; totalPatrimonio: string };
    expect(bg).toMatchObject({ totalActivo: "20000.00", totalPasivoPatrimonio: "20000.00", totalPatrimonio: "15000.00" });
  });

  it("idempotente (mismo archivo, incluso en paralelo) y sin duplicar por fecha de corte ni por movimientos previos", async () => {
    const conRech = arch([...BUENO, { cuenta: "7777", debe: "1", haber: "0" }]);
    const rs = await Promise.all([1, 2, 3].map(() => importarSaldos(1, "t", amb(GEST), conRech, { aceptarRechazadas: true })));
    expect(rs.every(x => x.reutilizado)).toBe(true); expect(new Set(rs.map(x => x.loteId)).size).toBe(1);
    expect(await conteo("cont_lotes_saldos")).toBe(1); expect(await conteo("cont_asientos")).toBe(1);
    expect((await previsualizarSaldos(1, 5, conRech))).toMatchObject({ yaImportado: true, puedeImportar: false });
    const otro = arch(BUENO.map(b => b.cuenta === "1101" ? { ...b, debe: "12001.00" } : b).map(b => b.cuenta === "3101" ? { ...b, haber: "15001.00" } : b));
    await codigo(importarSaldos(1, "t", amb(GEST), otro), "IMPORTACION_BLOQUEADA");
    expect((await previsualizarSaldos(1, 5, otro)).bloqueantes.map(b => b.codigo)).toContain("LOTE_CORTE_EXISTENTE");
    await asiento("M-1", "2026-02-01", [[K.caja, 100, 0], [K.capital, 0, 100]]);
    expect((await previsualizarSaldos(1, 5, arch(BUENO, { fechaCorte: "2026-03-01" }))).bloqueantes.map(b => b.codigo)).toContain("LIBRO_CON_MOVIMIENTOS");
  });

  it("falla a mitad de la importación: no queda asiento, lote ni líneas; reintentar funciona", async () => {
    await state.pool!.query("CREATE TRIGGER trg_prueba_falla BEFORE INSERT ON cont_lotes_saldos_lineas FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada'");
    const archivo = arch(BUENO, { fechaCorte: "2025-06-30" });
    const a0 = await conteo("cont_asientos"), l0 = await conteo("cont_lotes_saldos");
    await codigo(importarSaldos(1, "t", amb(GEST), archivo), "falla simulada");
    expect(await conteo("cont_asientos")).toBe(a0); expect(await conteo("cont_lotes_saldos")).toBe(l0);
    await state.pool!.query("DROP TRIGGER trg_prueba_falla");
    expect((await importarSaldos(1, "t", amb(GEST), archivo)).reutilizado).toBe(false);
    const lotes = await listarLotes(1, 5); expect(lotes.length).toBe(2);
  });

  it("reverso controlado: exige aprobación, motivo y deja el libro en cero; permite reimportar; el reverso no se repite", async () => {
    const [nuevo] = (await listarLotes(1, 5)) as unknown as { id: number; fechaCorte: string }[];
    await codigo(revertirLote(1, "t", amb(SOLO_GEST), nuevo.id, "carga equivocada"), "SIN_AUTORIZACION_FISCAL");
    await codigo(revertirLote(1, "t", amb(GEST), nuevo.id, ""), "MOTIVO_REQUERIDO");
    const rv = await revertirLote(1, "t", amb(GEST), nuevo.id, "carga equivocada");
    expect(rv.estado).toBe("REVERTIDO");
    await codigo(revertirLote(1, "t", amb(GEST), nuevo.id, "otra vez"), "LOTE_YA_REVERTIDO");
    expect((await q("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s, COALESCE(SUM(d.debe),0) d FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE a.fecha='2025-06-30'"))[0].s).toBe("0.00");
    expect((await conciliarLote(1, 5, nuevo.id)).estado).toBe("REVERTIDO");
    expect((await importarSaldos(1, "t", amb(GEST), arch(BUENO, { fechaCorte: "2025-06-30" }))).reutilizado).toBe(false);      // tras revertir se puede cargar de nuevo
    expect(await conteo("cont_lotes_saldos", "activo=1")).toBe(2); expect(await conteo("cont_lotes_saldos", "estado='REVERTIDO'")).toBe(1);
  });

  it("solo laboratorio y revocación real previa/concurrente", async () => {
    await state.pool!.query("DELETE FROM cont_motor_laboratorio");
    await codigo(importarSaldos(1, "t", amb(GEST), arch(BUENO, { fechaCorte: "2025-01-01" })), "IMPORTACION_NO_APROBADA_PARA_PRODUCCION");
    await state.pool!.query(sqlf("lab-2026-12-motor-marca-laboratorio.sql"));
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0, actualizado_por=8 WHERE usuario_id=6");
    await codigo(importarSaldos(1, "t", amb(SOLO_GEST), arch(BUENO, { fechaCorte: "2025-01-01" })), "SIN_AUTORIZACION_FISCAL");
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, actualizado_por=8 WHERE usuario_id=6");
    const c = await state.pool!.getConnection();
    try {
      await c.beginTransaction(); await c.query("SELECT 1 FROM empresas WHERE id=1 FOR UPDATE");
      const imp = importarSaldos(1, "t", amb(SOLO_GEST), arch(BUENO, { fechaCorte: "2025-01-01" }));
      imp.catch(() => undefined); // el rechazo puede ocurrir antes de que `codigo` lo observe (más rápido en 11.8.9): evita un rechazo no manejado
      await new Promise(r => setTimeout(r, 300));
      await c.query("UPDATE cont_fiscal_asignaciones SET vigente=0, actualizado_por=8 WHERE usuario_id=6"); await c.commit();
      await codigo(imp, "SIN_AUTORIZACION_FISCAL");
    } finally { c.release(); }
    expect(await conteo("cont_lotes_saldos", "DATE_FORMAT(fecha_corte,'%Y')='2025' AND estado='IMPORTADO' AND fecha_corte='2025-01-01'")).toBe(0);
  });
});
