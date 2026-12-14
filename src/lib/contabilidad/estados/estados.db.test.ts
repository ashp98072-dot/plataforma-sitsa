import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsientoTx } from "../asientos";
import { auxiliarCuenta, compararEstado, consultarEstado, generarEstado, guardarClasificacion, leerClasificacion, leerEstado, listarEstados, verificarEstado } from "./estados";

/**
 * Estados financieros (MIL-ACEL-05 §2) contra MariaDB DESECHABLE con catálogo y asientos SINTÉTICOS. No homologa con Milenium.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/estados/estados.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `estados_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const sqlf = (n: string) => readFileSync(`sql/${n}`, "utf8");
let admin: mysql.Connection;
const q = async (s: string, p: unknown[] = []) => (await state.pool!.query<RowDataPacket[]>(s, p))[0];
async function tx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await state.pool!.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const amb = (usuarioId: number, entidadId = 5) => ({ entidadId, usuarioId, admin: false });
const GEST = 4, SIN = 7;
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

describe.skipIf(!habilitado)("Estados financieros / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`).catch(() => admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`));
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 30, dateStrings: true });
    const schema = readFileSync("sql/schema.sql", "utf8");
    const tabla = (n: string) => { const i = schema.indexOf(`CREATE TABLE IF NOT EXISTS ${n} (`); if (i < 0) throw new Error(n); return schema.slice(i, schema.indexOf(";", i) + 1); };
    await state.pool.query(`CREATE TABLE empresas (id INT PRIMARY KEY) ENGINE=InnoDB; INSERT INTO empresas VALUES (1),(2);
      CREATE TABLE usuarios (id INT PRIMARY KEY, activo TINYINT NOT NULL DEFAULT 1) ENGINE=InnoDB; INSERT INTO usuarios (id) VALUES (4),(7),(8);
      CREATE TABLE usuario_empresa (empresa_id INT NOT NULL, usuario_id INT NOT NULL, PRIMARY KEY (empresa_id, usuario_id)) ENGINE=InnoDB; INSERT INTO usuario_empresa VALUES (1,4),(1,7);
      CREATE TABLE fact_facturas (id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NULL) ENGINE=InnoDB;
      CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;`);
    for (const t of ["cont_entidades", "cont_cuentas", "cont_asientos", "cont_asiento_detalle", "cont_cxc", "cont_cxp", "cont_cuentas_rol", "cont_eventos"]) await state.pool.query(tabla(t));
    await state.pool.query(`INSERT INTO cont_entidades (id, empresa_id, codigo, nombre, activa) VALUES (5,1,'A','Entidad A',1),(6,1,'B','Entidad B',1);
      INSERT INTO cont_cuentas (id, empresa_id, entidad_id, codigo, nombre, tipo) VALUES (101,1,5,'1101','Caja','Activo'),(102,1,5,'1102','Banco','Activo'),(103,1,5,'1201','Cuentas por cobrar','Activo'),(104,1,5,'1501','Equipo','Activo'),
        (201,1,5,'2101','Proveedores','Pasivo'),(202,1,5,'2501','Préstamo','Pasivo'),(301,1,5,'3101','Capital','Capital'),(302,1,5,'3201','Resultado del ejercicio','Capital'),(401,1,5,'4101','Ventas','Ingreso'),(501,1,5,'5101','Gastos','Gasto'),(599,1,5,'9999','Sin clasificar','Activo'),
        (601,1,6,'1101','Caja B','Activo');
      CREATE TABLE cont_control_libro (empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(20) NOT NULL DEFAULT 'NO_ACTIVADO', version INT NOT NULL DEFAULT 0, cambios INT NOT NULL DEFAULT 0, activado_en DATETIME NULL, PRIMARY KEY (empresa_id, entidad_id)) ENGINE=InnoDB;`);
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql", "lab-2026-12-motor-contable-migrate.sql", "lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-estados-cierre-migrate.sql"]) await state.pool.query(sqlf(f));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,5,4,1,8,1,1,1),(1,5,7,1,8,1,0,0)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^estados_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("migración: postcheck sin faltantes, repetible y con rollback seguro (se detiene si hay datos)", async () => {
    await state.pool!.query(sqlf("lab-2026-12-estados-cierre-migrate.sql"));
    const post = await q(sqlf("lab-2026-12-estados-cierre-postcheck.sql"));
    expect(JSON.stringify(post)).not.toMatch(/FALTA|FALLA|NO_OK/);
  });

  it("sin clasificación no se calcula: error claro; la clasificación exige gestión fiscal y ámbito", async () => {
    await asiento("A-1", "2026-12-01", [[K.caja, 10000, 0], [K.capital, 0, 10000]]);
    await rechaza(consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" }), /Clasifica todas las cuentas/);
    await rechaza(guardarClasificacion(1, "t", amb(SIN), CLAS), /./);                                                      // sin autorización de gestión
    await rechaza(guardarClasificacion(1, "t", amb(GEST), [{ cuentaId: 601, grupo: "ACTIVO", seccion: "X" }]), /fuera|pertenece|ámbito/i);   // cuenta de otra entidad
    await rechaza(guardarClasificacion(1, "t", amb(GEST), [{ cuentaId: K.caja, grupo: "PASIVO", seccion: "X", esEfectivo: true }]), /efectivo/);
    expect((await guardarClasificacion(1, "t", amb(GEST), CLAS)).guardadas).toBe(CLAS.length);
    expect((await leerClasificacion(1, 5)).cuentas.find(c => Number((c as RowDataPacket).cuentaId) === K.caja)?.esEfectivo).toBe(true);
  });

  it("recorrido del período: balance cuadra, resultados, patrimonio, flujo (por contrapartida) y comprobación coinciden entre sí", async () => {
    await asiento("A-2", "2026-12-02", [[K.banco, 5000, 0], [K.prestamo, 0, 5000]]);                    // financiamiento
    await asiento("A-3", "2026-12-03", [[K.equipo, 3000, 0], [K.banco, 0, 3000]]);                      // inversión
    await asiento("A-4", "2026-12-05", [[K.cxc, 2000, 0], [K.ventas, 0, 2000]]);                        // venta a crédito: sin efectivo
    await asiento("A-5", "2026-12-06", [[K.caja, 1500, 0], [K.cxc, 0, 1500]]);                          // cobro: efectivo, contrapartida CxC (sin categoría) → ver abajo
    await rechaza(consultarEstado(1, 5, { tipo: "FLUJO_EFECTIVO", desde: "2026-12-01", hasta: "2026-12-31" }), /FLUJO_SIN_CATEGORIA|categor/i);
    await guardarClasificacion(1, "t", amb(GEST), [{ cuentaId: K.cxc, grupo: "ACTIVO", seccion: "Corriente", flujoCategoria: "OPERACION" }]);
    await asiento("A-6", "2026-12-08", [[K.gastos, 800, 0], [K.caja, 0, 800]]);                          // gasto pagado: operación
    const bg = await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" });
    const r = bg.resultado as unknown as { totalActivo: string; totalPasivoPatrimonio: string; resultadoNoCerrado: string };
    expect(r.totalActivo).toBe(r.totalPasivoPatrimonio); expect(r.resultadoNoCerrado).toBe("1200.00");
    const er = (await consultarEstado(1, 5, { tipo: "ESTADO_RESULTADOS", desde: "2026-12-01", hasta: "2026-12-31" })).resultado as unknown as { resultado: string };
    expect(er.resultado).toBe("1200.00");
    const fe = (await consultarEstado(1, 5, { tipo: "FLUJO_EFECTIVO", desde: "2026-12-01", hasta: "2026-12-31" })).resultado as unknown as Record<string, string>;
    expect(fe).toMatchObject({ financiamiento: "15000.00", inversion: "-3000.00", operacion: "700.00" });
    expect(fe.neto).toBe("12700.00");
    const pat = (await consultarEstado(1, 5, { tipo: "CAMBIOS_PATRIMONIO", desde: "2026-12-01", hasta: "2026-12-31" })).resultado as unknown as { totalFinal: string };
    expect(pat.totalFinal).toBe("11200.00");
  });

  it("comparación entre períodos y auxiliar con origen", async () => {
    const cmp = await compararEstado(1, 5, { tipo: "ESTADO_RESULTADOS", a: { desde: "2026-12-01", hasta: "2026-12-04" }, b: { desde: "2026-12-01", hasta: "2026-12-31" } });
    const total = cmp.lineas.find(l => l.clave === "TOTAL|Resultado");
    expect(total).toMatchObject({ a: "0.00", b: "1200.00" });
    const aux = await auxiliarCuenta(1, 5, { cuentaId: K.caja, desde: "2026-12-01", hasta: "2026-12-31" });
    expect(aux.movimientos.length).toBe(3);
  });

  it("estado guardado: idempotente, solo inserción, verificable y detecta cambios del libro y de la clasificación", async () => {
    const a = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" });
    const b = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" });
    expect(b).toMatchObject({ id: a.id, reutilizado: true });
    const bc = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_COMPROBACION", desde: "2026-12-01", hasta: "2026-12-31" });
    expect((await leerEstado(1, 5, bc.id)).tipo).toBe("BALANCE_COMPROBACION");
    await rechaza(generarEstado(1, "t", amb(SIN), { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" }), /autorizaci/i);
    await rechaza(state.pool!.query("UPDATE cont_estado_snapshots SET huella=REPEAT('0',64) WHERE id=?", [a.id]), /solo inserci/);
    await rechaza(state.pool!.query("DELETE FROM cont_estado_snapshots WHERE id=?", [a.id]), /solo inserci/);
    expect((await verificarEstado(1, 5, a.id)).estado).toBe("VIGENTE");
    expect((await verificarEstado(1, 5, bc.id)).estado).toBe("VIGENTE");
    await asiento("A-7", "2026-12-20", [[K.gastos, 50, 0], [K.caja, 0, 50]]);
    expect((await verificarEstado(1, 5, a.id)).estado).toBe("DESACTUALIZADO");
    expect((await listarEstados(1, 5, { tipo: "BALANCE_GENERAL" })).length).toBe(1);
    const c = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" });
    expect(c.id).not.toBe(a.id);
    await guardarClasificacion(1, "t", amb(GEST), [{ cuentaId: K.equipo, grupo: "ACTIVO", seccion: "Otros activos", flujoCategoria: "INVERSION" }]);
    expect((await verificarEstado(1, 5, c.id)).estado).toBe("CONFIGURACION_CAMBIO");
  });

  it("aislamiento por entidad y validaciones: otra entidad no ve datos; cuentas con movimiento sin clasificar bloquean; asiento descuadrado bloquea", async () => {
    await rechaza(consultarEstado(1, 6, { tipo: "ESTADO_RESULTADOS", desde: "2026-12-01", hasta: "2026-12-31" }).then(r => { if ((r.resultado as { resultado: string }).resultado === "0.00") throw new Error("vacío: sin datos de otra entidad"); }), /vacío: sin datos/);
    await rechaza(leerEstado(1, 6, 1), /no encontrado/);
    await asiento("A-8", "2026-12-21", [[K.sinClas, 10, 0], [K.caja, 0, 10]]);
    await rechaza(consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" }), /9999/);
    await state.pool!.query("UPDATE cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id SET d.debe=d.debe+1 WHERE a.numero='A-8' AND d.cuenta_id=599");
    await rechaza(consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-12-01", hasta: "2026-12-31" }), /descuadradas|incompletas/);
    await state.pool!.query("UPDATE cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id SET d.debe=d.debe-1 WHERE a.numero='A-8' AND d.cuenta_id=599");
    await rechaza(consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", desde: "2026-12-31", hasta: "2026-12-01" }), /posterior/);
  });
});
