import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { registrarAsientoTx } from "./asientos";
import { consultarEstado, guardarClasificacion } from "./estados/estados";
import { cerrarEjercicio, cerrarMes, precierre, saldosApertura, verificarApertura } from "./cierre-contable";
import { importarSaldos, conciliarLote } from "./saldos-iniciales";
import { asignarRolMotorTx, contabilizarTx, definirReglaTx, type EventoEconomico } from "./motor";
import { libroDiario, libroMayor, balanceComprobacion } from "./reportes/reportes";
import { compararEstado, generarEstado, verificarEstado } from "./estados/estados";

/**
 * Recorrido contable integral (MIL-ACEL-05 §5) contra MariaDB DESECHABLE con catálogo y asientos SINTÉTICOS. No homologa con Milenium.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/recorrido-contable.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `recorr_${randomUUID().replaceAll("-", "")}`;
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
const asiento = (numero: string, fecha: string, lineas: [number, number, number][], entidad = 5) => tx(c => registrarAsientoTx(c, 1, "t", { numero, fecha, lineas: lineas.map(([cuentaId, debe, haber]) => ({ cuentaId, debe, haber })) }, amb(GEST, entidad), { escritorAutorizado: "MOTOR_EVENTOS" }));   // MIL-CONSOL-04: el recorrido simula al motor/saldos iniciales (escritores autorizados); un asiento manual contra una cuenta de control se rechaza (prueba G-CTRL)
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
const ev = (id: number, tipo: string, fecha: string, monto: string): EventoEconomico => ({ tipo, origen: { tipo: "SINT_DOC", id }, fecha, moneda: "GTQ", importes: { MONTO: monto } });
const auto = (e: EventoEconomico) => tx(c => contabilizarTx(c, 1, "t", amb(GEST), e, { laboratorio: true }));
const L = (d: string, h: string) => [{ rol: d, lado: "DEBE" as const, concepto: "MONTO" }, { rol: h, lado: "HABER" as const, concepto: "MONTO" }];
const saldoCuenta = async (id: number, hasta = "9999-12-31") => (await q("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE d.cuenta_id=? AND a.estado='Registrado' AND a.fecha<=?", [id, hasta]))[0].s as string;

describe.skipIf(!habilitado)("Recorrido prioritario: catálogo → reglas → operaciones → asientos → libros → estados → cierre → apertura → integridad", () => {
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
    
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^recorr_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const bruto = async (cuentaId: number, hasta: string) => (await q("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.id=d.asiento_id WHERE d.cuenta_id=? AND a.estado='Registrado' AND a.fecha<=?", [cuentaId, hasta]))[0].s as string;
  const ids: Record<string, number> = {};

  it("1. catálogo sintético y clasificación configurable", async () => {
    expect(await conteo("cont_cuentas", "entidad_id=5")).toBe(11);
    const r = await guardarClasificacion(1, "t", amb(GEST), CLAS.map(c => c.cuentaId === K.cxc ? { ...c, flujoCategoria: "OPERACION" } : c).concat([{ cuentaId: K.sinClas, grupo: "ACTIVO", seccion: "Tránsito", flujoCategoria: "OPERACION" } as never]));
    expect(r.guardadas).toBe(11);
  });

  it("2. roles contables y reglas del motor (laboratorio)", async () => {
    for (const [rol, cta] of [["BANCOS", K.banco], ["PROVEEDORES", K.prov]] as const) await tx(c => asignarRolMotorTx(c, 1, amb(GEST), rol, cta));       // roles del motor
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,rol,cuenta_id) VALUES (1,5,'CLIENTES',?),(1,5,'VENTAS_BIENES',?),(1,5,'TRANSITO_BANCARIO',?),(1,5,'RESULTADO_EJERCICIO',302)", [K.cxc, K.ventas, K.sinClas]);   // roles de Codex (cuentas-rol)
    for (const [tipo, d, h] of [["SINT_VENTA", "CLIENTES", "VENTAS_BIENES"], ["SINT_COBRO", "BANCOS", "CLIENTES"], ["SINT_DESEMBOLSO", "PROVEEDORES", "TRANSITO_BANCARIO"]] as const) await tx(c => definirReglaTx(c, 1, amb(GEST), { tipo, moneda: "GTQ", estado: "SINTETICA", lineas: L(d, h) }));
    expect(await conteo("cont_reglas", "estado='SINTETICA'")).toBe(3);
  });

  it("3-4. saldos iniciales, operaciones económicas y asientos automáticos", async () => {
    const lote = await importarSaldos(1, "t", amb(GEST), JSON.stringify({ formato: "SINTETICO-SALDOS-1", entidad: "A", moneda: "GTQ", fechaCorte: "2026-01-01", lineas: [{ cuenta: "1102", debe: "5000.00", haber: "0" }, { cuenta: "3101", debe: "0", haber: "5000.00" }] }));
    expect((await conciliarLote(1, 5, lote.loteId)).coincide).toBe(true);
    const v = await auto(ev(1, "SINT_VENTA", "2026-01-15", "10000.00")), c = await auto(ev(2, "SINT_COBRO", "2026-02-10", "6000.00"));
    await asiento("G-1", "2026-03-05", [[K.gastos, 2500, 0], [K.prov, 0, 2500]]);                               // compra a crédito (manual)
    const p = await auto(ev(3, "SINT_DESEMBOLSO", "2026-04-01", "1000.00"));
    ids.venta = v.asientoId; ids.cobro = c.asientoId; ids.desembolso = p.asientoId;
    expect([v, c, p].every(x => !x.reutilizado)).toBe(true);
    expect((await auto(ev(1, "SINT_VENTA", "2026-01-15", "10000.00"))).reutilizado).toBe(true);                  // reintento: no duplica
    expect(await conteo("cont_asientos", "numero NOT LIKE 'SI-%'")).toBe(4);
  });

  it("5. Libro Diario y Libro Mayor (reportes existentes) reflejan los asientos automáticos", async () => {
    const d = await libroDiario(1, 5, { desde: "2026-01-01", hasta: "2026-12-31" });
    expect(d.totalAsientos).toBe(5); expect(d.totalesRango).toMatchObject({ debe: d.totalesRango.haber, diferencia: "0.00", asientosDescuadrados: 0 });
    const m = await libroMayor(1, 5, K.cxc, { desde: "2026-01-01", hasta: "2026-12-31" });
    expect(m.totales.saldoFinal).toBe("4000.00"); expect(m.movimientos.length).toBe(2);
  });

  it("6. balance de comprobación, balance general y estado de resultados", async () => {
    const bc = await balanceComprobacion(1, 5, { desde: "2026-01-01", hasta: "2026-12-31" });
    expect(bc.totales.cuadra).toBe(true);
    const bg = (await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", ...R26 })).resultado as unknown as Record<string, string>;
    expect(bg).toMatchObject({ totalActivo: "14000.00", totalPasivoPatrimonio: "14000.00", resultadoNoCerrado: "7500.00", totalPasivo: "1500.00" });
    expect(((await consultarEstado(1, 5, { tipo: "ESTADO_RESULTADOS", ...R26 })).resultado as unknown as { resultado: string }).resultado).toBe("7500.00");
    const fl = (await consultarEstado(1, 5, { tipo: "FLUJO_EFECTIVO", ...R26 })).resultado as unknown as Record<string, string>;
    expect(fl).toMatchObject({ efectivoInicial: "0.00", efectivoFinal: "11000.00", neto: "11000.00" });     // 5 000 de apertura + 6 000 cobrados
  });

  it("7. cierre del ejercicio de laboratorio (mensual + anual) con precierre limpio", async () => {
    const mes = await cerrarMes(1, "t", amb(GEST), { desde: "2026-01-01", hasta: "2026-01-31" });
    expect(mes.reutilizado).toBe(false);
    const p = await precierre(1, 5, { tipo: "ANUAL", ...R26 });
    expect(p).toMatchObject({ puedeCerrar: true, resultado: "7500.00" });
    expect(p.advertencias.map(a => a.codigo)).toContain("OPERACIONES_EN_TRANSITO");                              // el desembolso emitido sin liquidar se informa, no bloquea
    const c = await cerrarEjercicio(1, "t", amb(GEST), R26);
    expect(c).toMatchObject({ resultado: "7500.00", reutilizado: false });
    expect(await bruto(K.ventas, "2026-12-31")).toBe("0.00"); expect(await bruto(K.gastos, "2026-12-31")).toBe("0.00"); expect(await bruto(K.resEj, "2026-12-31")).toBe("-7500.00");
    ids.cierre = c.id;
  });

  it("8. apertura del ejercicio siguiente: saldos derivados que cuadran y operación del 2027 encima", async () => {
    const ap = await saldosApertura(1, 5, "2027-01-01");
    expect(ap).toMatchObject({ cierreId: ids.cierre, totalDebe: ap.totalHaber });
    expect(ap.saldos.find(x => x.codigo === "1102")).toMatchObject({ debe: "11000.00", haber: "0.00" });
    await auto(ev(4, "SINT_VENTA", "2027-01-20", "2000.00"));
    expect(((await consultarEstado(1, 5, { tipo: "ESTADO_RESULTADOS", ...R27 })).resultado as unknown as { resultado: string }).resultado).toBe("2000.00");   // el 2027 arranca de cero
  });

  it("9. los saldos arrastrados coinciden: apertura = libro al corte = saldo inicial del Mayor del año siguiente", async () => {
    expect(await verificarApertura(1, 5, ids.cierre)).toMatchObject({ coincide: true, diferencias: [] });
    const mayor27 = await libroMayor(1, 5, K.banco, { desde: "2027-01-01", hasta: "2027-12-31" });
    expect(mayor27.saldoInicial).toBe("11000.00");
    const bg27 = (await consultarEstado(1, 5, { tipo: "BALANCE_GENERAL", ...R27 })).resultado as unknown as Record<string, string>;
    expect(bg27).toMatchObject({ resultadoNoCerrado: "2000.00" }); expect(bg27.totalActivo).toBe(bg27.totalPasivoPatrimonio);
  });

  it("10. integridad de los estados: guardados, verificables, estables tras el cierre y comparables entre años", async () => {
    const bg = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_GENERAL", ...R26 }), er = await generarEstado(1, "t", amb(GEST), { tipo: "ESTADO_RESULTADOS", ...R26 }), bc = await generarEstado(1, "t", amb(GEST), { tipo: "BALANCE_COMPROBACION", ...R26 });
    for (const x of [bg, er, bc]) expect((await verificarEstado(1, 5, x.id)).estado).toBe("VIGENTE");
    const cmp = await compararEstado(1, 5, { tipo: "ESTADO_RESULTADOS", a: R26, b: R27 });
    expect(cmp.lineas.find(l => l.clave === "TOTAL|Resultado")).toMatchObject({ a: "7500.00", b: "2000.00", diferencia: "-5500.00" });
    await state.pool!.query("INSERT INTO cont_control_libro (empresa_id,entidad_id,estado,activado_en) VALUES (1,5,'ACTIVO',NOW()) ON DUPLICATE KEY UPDATE estado='ACTIVO'");
    await state.pool!.query("INSERT INTO cont_periodos (empresa_id,entidad_id,fecha_inicio,fecha_fin,estado) VALUES (1,5,'2026-01-01','2026-12-31','CERRADO'),(1,5,'2027-01-01','2027-12-31','ABIERTO')");
    await rechaza(auto(ev(5, "SINT_VENTA", "2026-11-01", "1.00")), /PERIODO_NO_ABIERTO|no está abierto/);                       // el ejercicio cerrado ya no admite operaciones
    expect((await auto(ev(6, "SINT_VENTA", "2027-02-01", "1.00"))).reutilizado).toBe(false);                                     // el nuevo ejercicio sí
    const desc = await q("SELECT COUNT(*) n FROM cont_asientos a JOIN cont_asiento_detalle d ON d.asiento_id=a.id GROUP BY a.id HAVING SUM(d.debe)<>SUM(d.haber)");
    expect(desc.length).toBe(0);
  });
});
