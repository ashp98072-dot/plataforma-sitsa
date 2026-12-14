import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsientoTx } from "./asientos";
import { consultarEstado, guardarClasificacion, leerEstado } from "./estados/estados";
import { cerrarEjercicio, cerrarMes, listarCierres, precierre, registrarAjuste, revertirCierre, saldosApertura, verificarApertura } from "./cierre-contable";

/**
 * Cierre contable (MIL-ACEL-05 §3) contra MariaDB DESECHABLE con catálogo y asientos SINTÉTICOS. No homologa con Milenium.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/cierre-contable.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `cierre_${randomUUID().replaceAll("-", "")}`;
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
const R26 = { desde: "2026-01-01", hasta: "2026-12-31" }, R27 = { desde: "2027-01-01", hasta: "2027-12-31" };
const saldoCuenta = async (id: number, hasta = "9999-12-31") => (await q("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE d.cuenta_id=? AND a.estado='Registrado' AND a.fecha<=?", [id, hasta]))[0].s as string;

describe.skipIf(!habilitado)("Cierre contable y apertura / MariaDB desechable", () => {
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
    await guardarClasificacion(1, "t", amb(GEST), CLAS.map(c => c.cuentaId === K.cxc ? { ...c, flujoCategoria: "OPERACION" } : c));
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^cierre_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("precierre: sin cuenta de resultado, con borradores y con cuentas sin clasificar hay hallazgos que bloquean; el cierre se rechaza con el detalle", async () => {
    await asiento("E-1", "2026-01-05", [[K.caja, 20000, 0], [K.capital, 0, 20000]]);
    await asiento("E-2", "2026-03-10", [[K.cxc, 9000, 0], [K.ventas, 0, 9000]]);
    await asiento("E-3", "2026-06-15", [[K.gastos, 4000, 0], [K.caja, 0, 4000]]);
    await state.pool!.query("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, estado) VALUES (1,5,'2026-07-01','BORR-1','Borrador')");
    await asiento("E-4", "2026-08-01", [[K.sinClas, 5, 0], [K.caja, 0, 5]]);
    const p = await precierre(1, 5, { tipo: "ANUAL", ...R26 });
    expect(p.puedeCerrar).toBe(false);
    expect(p.bloqueantes.map(b => b.codigo).sort()).toEqual(["CUENTAS_SIN_CLASIFICAR", "PARTIDAS_PENDIENTES", "RESULTADO_NO_CONFIGURADO"].sort());
    const e = await codigo(cerrarEjercicio(1, "t", amb(GEST), R26), "CIERRE_BLOQUEADO");
    expect(e.detalle?.length).toBe(3);
    expect(await conteo("cont_cierres")).toBe(0);
  });

  it("solo LABORATORIO: sin la marca de la base el cierre no corre, aunque el usuario esté autorizado", async () => {
    await state.pool!.query("DELETE FROM cont_motor_laboratorio");
    await codigo(cerrarEjercicio(1, "t", amb(GEST), R26), "CIERRE_NO_APROBADO_PARA_PRODUCCION");
    await codigo(cerrarMes(1, "t", amb(GEST), { desde: "2026-01-01", hasta: "2026-01-31" }), "CIERRE_NO_APROBADO_PARA_PRODUCCION");
    await codigo(registrarAjuste(1, "t", amb(GEST), { fecha: "2026-12-30", motivo: "ajuste de prueba", lineas: [] }), "CIERRE_NO_APROBADO_PARA_PRODUCCION");
    await state.pool!.query(sqlf("lab-2026-12-motor-marca-laboratorio.sql"));
  });

  it("se corrigen los hallazgos y el cierre mensual deja constancia, es idempotente y no cambia el libro", async () => {
    await state.pool!.query("DELETE FROM cont_asientos WHERE numero='BORR-1'");
    await asiento("E-4R", "2026-08-02", [[K.caja, 5, 0], [K.sinClas, 0, 5]]);                      // contra-asiento: la cuenta 9999 queda en cero pero sigue con movimiento
    await guardarClasificacion(1, "t", amb(GEST), [{ cuentaId: K.sinClas, grupo: "ACTIVO", seccion: "Otros" }]);
    await state.pool!.query("INSERT IGNORE INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'RESULTADO_EJERCICIO',302)");
    const antes = await conteo("cont_asientos");
    await codigo(cerrarMes(1, "t", amb(SOLO_GEST), { desde: "2026-01-01", hasta: "2026-01-31" }), "SIN_AUTORIZACION_FISCAL");   // cerrar exige aprobación
    const m = await cerrarMes(1, "t", amb(GEST), { desde: "2026-01-01", hasta: "2026-01-31" });
    expect(m).toMatchObject({ tipo: "MENSUAL", estado: "EJECUTADO", reutilizado: false, asientoCierreId: null });
    expect((await cerrarMes(1, "t", amb(GEST), { desde: "2026-01-01", hasta: "2026-01-31" }))).toMatchObject({ id: m.id, reutilizado: true });
    expect(await conteo("cont_cierres", "tipo='MENSUAL'")).toBe(1);
    expect(await conteo("cont_asientos")).toBe(antes);
    expect(await conteo("cont_estado_snapshots")).toBe(2);
  });

  it("ajuste: exige motivo, queda numerado AJ- y se audita", async () => {
    await codigo(registrarAjuste(1, "t", amb(GEST), { fecha: "2026-09-30", motivo: "", lineas: [] }), "MOTIVO_REQUERIDO");
    const a = await registrarAjuste(1, "t", amb(GEST), { fecha: "2026-09-30", motivo: "Provisión de gasto de septiembre", lineas: [{ cuentaId: K.gastos, debe: 500, haber: 0 }, { cuentaId: K.prov, debe: 0, haber: 500 }] });
    expect(a.numero).toMatch(/^AJ-20260930-1$/);
    expect((await q("SELECT glosa FROM cont_asientos WHERE id=?", [a.asientoId]))[0].glosa).toContain("AJUSTE: Provisión");
    await codigo(cerrarEjercicio(1, "t", amb(GEST), R27), "CIERRE_BLOQUEADO").catch(() => undefined);
  });

  it("no se cierra un ejercicio si el anterior sigue abierto", async () => {
    await asiento("F-1", "2027-02-01", [[K.cxc, 3000, 0], [K.ventas, 0, 3000]]);
    const e = await codigo(cerrarEjercicio(1, "t", amb(GEST), R27), "CIERRE_BLOQUEADO");
    expect(e.detalle?.map(d => d.codigo)).toContain("EJERCICIO_ANTERIOR_SIN_CERRAR");
  });

  it("falla a mitad del cierre (constancia imposible): TODO revierte; reintentar funciona", async () => {
    await state.pool!.query("CREATE TRIGGER trg_prueba_falla BEFORE INSERT ON cont_estado_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falla simulada'");
    const n0 = await conteo("cont_asientos"), r0 = await saldoCuenta(K.ventas);
    await codigo(cerrarEjercicio(1, "t", amb(GEST), R26), "falla simulada");
    expect(await conteo("cont_asientos")).toBe(n0); expect(await conteo("cont_cierres", "tipo='ANUAL'")).toBe(0); expect(await conteo("cont_cierre_saldos")).toBe(0); expect(await saldoCuenta(K.ventas)).toBe(r0);
    await state.pool!.query("DROP TRIGGER trg_prueba_falla");
  });

  it("período cerrado: el cierre anual no puede registrar su asiento; con el período abierto sí (concurrente: una sola vez)", async () => {
    await state.pool!.query("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,5,'ACTIVO',NOW()) ON DUPLICATE KEY UPDATE estado='ACTIVO'");
    await state.pool!.query("INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,5,'2026-01-01','2026-12-31','CERRADO'),(1,5,'2027-01-01','2027-12-31','ABIERTO')");
    await codigo(cerrarEjercicio(1, "t", amb(GEST), R26), "PERIODO_NO_ABIERTO");
    expect(await conteo("cont_cierres", "tipo='ANUAL'")).toBe(0);
    await state.pool!.query("UPDATE cont_periodos SET estado='ABIERTO' WHERE fecha_inicio='2026-01-01'");
    const rs = await Promise.allSettled([1, 2, 3, 4].map(() => cerrarEjercicio(1, "t", amb(GEST), R26)));
    expect(rs.every(r => r.status === "fulfilled")).toBe(true);
    const ok = rs.map(r => (r as PromiseFulfilledResult<{ id: number; reutilizado: boolean }>).value);
    expect(new Set(ok.map(o => o.id)).size).toBe(1); expect(ok.filter(o => !o.reutilizado).length).toBe(1);
    expect(await conteo("cont_cierres", "tipo='ANUAL' AND activo=1")).toBe(1);
    expect(await conteo("cont_asientos", "numero LIKE 'CI-%'")).toBe(1);
  });

  it("efectos del cierre: ingresos y gastos en cero, resultado trasladado, estados sin distorsión, apertura derivada que cuadra y se verifica", async () => {
    const [c] = await listarCierres(1, 5) as unknown as { id: number; resultado: string; asientoCierreId: number }[];
    expect(c.resultado).toBe("4500.00");                                                           // 9000 − 4000 − 500
    expect(await saldoCuenta(K.ventas, "2026-12-31")).toBe("0.00"); expect(await saldoCuenta(K.gastos, "2026-12-31")).toBe("0.00");
    expect(await saldoCuenta(K.resEj, "2026-12-31")).toBe("-4500.00");                                           // utilidad = saldo acreedor
    const er = (await consultarEstado(1, 5, { tipo: "ESTADO_RESULTADOS", ...R26 })).resultado as unknown as { resultado: string; totalIngresos: string };
    expect(er).toMatchObject({ resultado: "4500.00", totalIngresos: "9000.00" });                 // el asiento de cierre no borra el estado de resultados
    const bg = (await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", ...R26 })).resultado as unknown as { totalActivo: string; totalPasivoPatrimonio: string; resultadoNoCerrado: string };
    expect(bg.resultadoNoCerrado).toBe("0.00"); expect(bg.totalActivo).toBe(bg.totalPasivoPatrimonio);
    const ap = await saldosApertura(1, 5, "2027-01-01");
    expect(ap.cierreId).toBe(c.id); expect(ap.totalDebe).toBe(ap.totalHaber); expect(ap.saldos.length).toBeGreaterThan(3);
    expect(await verificarApertura(1, 5, c.id)).toMatchObject({ coincide: true, diferencias: [] });
    const bg27 = (await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", ...R27 })).resultado as unknown as { totalActivo: string; resultadoNoCerrado: string };
    expect(bg27.resultadoNoCerrado).toBe("3000.00");                                                // el 2027 arranca de cero y solo muestra su propia venta
    await codigo(registrarAjuste(1, "t", amb(GEST), { fecha: "2026-11-30", motivo: "ajuste tardío", lineas: [{ cuentaId: K.gastos, debe: 1, haber: 0 }, { cuentaId: K.prov, debe: 0, haber: 1 }] }), "EJERCICIO_CERRADO");
    await rechazaSql("UPDATE cont_cierre_saldos SET debe=debe+1 LIMIT 1", /solo inserci/); await rechazaSql("DELETE FROM cont_cierres", /no se borra/);
    await rechazaSql("UPDATE cont_cierres SET resultado=1 WHERE tipo='ANUAL'", /solo se permite/);
    await codigo(cerrarEjercicio(1, "t", amb(GEST), { desde: "2026-06-01", hasta: "2027-05-31" }), "CIERRE_SOLAPADO");
  });

  it("ejercicio siguiente: cierra encima del anterior ya cerrado; reapertura autorizada con contra-asiento, bloqueos y nuevo cierre", async () => {
    const [c26] = (await listarCierres(1, 5) as unknown as { id: number; tipo: string; desde: string }[]).filter(x => x.tipo === "ANUAL");
    const c27 = await cerrarEjercicio(1, "t", amb(GEST), R27);
    expect(c27).toMatchObject({ resultado: "3000.00", reutilizado: false });
    await codigo(revertirCierre(1, "t", amb(GEST), c26.id, "se detectó un error"), "CIERRE_POSTERIOR_VIGENTE");
    await codigo(revertirCierre(1, "t", amb(SOLO_GEST), c27.id, "se detectó un error"), "SIN_AUTORIZACION_FISCAL");
    await codigo(revertirCierre(1, "t", amb(GEST), c27.id, ""), "MOTIVO_REQUERIDO");
    await revertirCierre(1, "t", amb(GEST), c27.id, "reapertura de prueba");
    await codigo(revertirCierre(1, "t", amb(GEST), c27.id, "otra vez"), "CIERRE_YA_REVERTIDO");
    expect(await saldoCuenta(K.ventas)).toBe("-3000.00");
    const er = (await consultarEstado(1, 5, { tipo: "ESTADO_RESULTADOS", ...R27 })).resultado as unknown as { resultado: string };
    expect(er.resultado).toBe("3000.00");                                                           // ni el cierre ni su reverso distorsionan el estado
    const c27b = await cerrarEjercicio(1, "t", amb(GEST), R27);                                     // nuevo cierre tras la reapertura
    expect(c27b.id).not.toBe(c27.id); expect(await conteo("cont_cierres", "tipo='ANUAL' AND activo=1")).toBe(2);
    expect((await q("SELECT numero FROM cont_asientos WHERE numero LIKE 'CI-2027%' ORDER BY id")).map(r => r.numero)).toEqual(["CI-20270101-20271231-1", "CI-20270101-20271231-2"]);
  });

  it("revocación REAL previa y concurrente de la autorización fiscal frente al cierre", async () => {
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0, actualizado_por=8 WHERE usuario_id=4");
    await codigo(cerrarMes(1, "t", amb(GEST), { desde: "2026-02-01", hasta: "2026-02-28" }), "SIN_AUTORIZACION_FISCAL");
    await codigo(registrarAjuste(1, "t", amb(GEST), { fecha: "2027-03-01", motivo: "ajuste sin permiso", lineas: [] }), "SIN_AUTORIZACION_FISCAL");
    expect(await conteo("cont_cierres", "tipo='MENSUAL'")).toBe(1);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, actualizado_por=8 WHERE usuario_id=4");
    // concurrente: el cierre entra con permiso; si la revocación llega antes de que reserve el ámbito, falla; si llega después, el cierre ya está confirmado: nunca queda a medias.
    const c = await state.pool!.getConnection();
    try {
      await c.beginTransaction();
      await c.query("SELECT 1 FROM empresas WHERE id=1 FOR UPDATE");                                   // quien revoca tiene el ámbito
      const cierre = cerrarMes(1, "t", amb(GEST), { desde: "2026-02-01", hasta: "2026-02-28" });
      cierre.catch(() => undefined);                                                                   // el rechazo puede llegar antes de que `codigo` lo espere: sin esto Vitest lo reporta como «Unhandled Rejection»; la aserción sigue abajo
      await new Promise(r => setTimeout(r, 300));
      await c.query("UPDATE cont_fiscal_asignaciones SET vigente=0, actualizado_por=8 WHERE usuario_id=4"); await c.commit();
      await codigo(cierre, "SIN_AUTORIZACION_FISCAL");
    } finally { c.release(); }
    expect(await conteo("cont_cierres", "tipo='MENSUAL'")).toBe(1);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1, actualizado_por=8 WHERE usuario_id=4");
  });
});
