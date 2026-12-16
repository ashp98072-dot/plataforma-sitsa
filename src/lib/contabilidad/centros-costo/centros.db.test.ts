import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { crearCentro, actualizarCentro, listarCentros, definirDistribucion, asignarLinea, copiarAsignacionesAReverso, reportePorCentro, xlsxReportePorCentro, repartir, listarDistribuciones, lineasAsignables, csvReportePorCentro } from "./centros";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `cc_costos_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Centros de costo contables / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^cc_costos_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let nAs = 0;
  /** Partida SINTÉTICA registrada con sus líneas; devuelve los ids de las líneas. */
  const partida = async (e: typeof A, fecha: string, lineas: { cuenta: string; debe?: string; haber?: string }[]) => {
    const [r] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado) VALUES (?,?,?,?,?, 'Registrado')", [e.empresaId, e.entidadId, fecha, `CC-${++nAs}`, "sintética"]);
    const ids: number[] = [];
    for (const l of lineas) ids.push(Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [e.empresaId, e.entidadId, r.insertId, await cc(e, l.cuenta), l.debe ?? "0.00", l.haber ?? "0.00"]))[0].insertId));
    return { asientoId: Number(r.insertId), ids };
  };
  let raiz: number, norte: number, sur: number, nieto: number, dist: number;

  it("preparación: cuentas sintéticas y clasificación", async () => {
    await state.pool!.query(`INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4101','Ventas','Ingreso'),(1,10,'5101','Gastos','Gasto'),(1,10,'1201','Clientes','Activo'),(1,11,'4101','Ventas B','Ingreso'),(1,11,'1201','Clientes B','Activo')`);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "4101"), grupo: "INGRESO", seccion: "Operación" }, { cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "1201"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "1101"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "1105"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "2101"), grupo: "PASIVO", seccion: "Corriente" }]);
    await guardarClasificacion(1, "t", CB, [{ cuentaId: await cc(B, "4101"), grupo: "INGRESO", seccion: "Operación" }, { cuentaId: await cc(B, "1201"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(B, "1101"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(B, "1105"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(B, "2101"), grupo: "PASIVO", seccion: "Corriente" }]);
  });

  it("catálogo: jerarquía por niveles, código único por entidad, aislamiento por entidad y vínculo lógico con RR. HH.", async () => {
    raiz = (await crearCentro(1, 91, CA, { codigo: "op", nombre: "Operaciones", rrhhCentroId: 1 })).id;
    norte = (await crearCentro(1, 91, CA, { codigo: "NORTE", nombre: "Zona norte", padreId: raiz })).id;
    sur = (await crearCentro(1, 91, CA, { codigo: "SUR", nombre: "Zona sur", padreId: raiz })).id;
    nieto = (await crearCentro(1, 91, CA, { codigo: "NORTE-1", nombre: "Ruta 1", padreId: norte })).id;
    expect((await q("SELECT codigo, nivel FROM cont_centros_costo WHERE id=?", [nieto]))[0]).toMatchObject({ codigo: "NORTE-1", nivel: 3 });
    expect((await q("SELECT codigo FROM cont_centros_costo WHERE id=?", [raiz]))[0].codigo).toBe("OP");
    await rechaza(crearCentro(1, 91, CA, { codigo: "OP", nombre: "Dup" }), /CODIGO_DUPLICADO/);
    await rechaza(crearCentro(1, 91, CA, { codigo: "X", nombre: "x", rrhhCentroId: 2 }), /RRHH_NO_ENCONTRADO/);          // centro RR. HH. de OTRA empresa
    const otro = (await crearCentro(1, 91, CB, { codigo: "OP", nombre: "Operaciones B" })).id;                           // el mismo código en otra entidad es válido
    await rechaza(crearCentro(1, 91, CA, { codigo: "H", nombre: "h", padreId: otro }), /CENTRO_NO_ENCONTRADO/);          // padre de otra entidad
    await rechaza(actualizarCentro(1, CA, otro, { nombre: "no" }), /CENTRO_NO_ENCONTRADO/);
    expect((await listarCentros(1, CA)).map(x => x.codigo)).toEqual(["OP", "NORTE", "SUR", "NORTE-1"]);
    expect((await listarCentros(1, CB)).map(x => x.codigo)).toEqual(["OP"]);
  });

  it("jerarquía: sin ciclos, nivel máximo 6, cambio de padre recalcula niveles; activar/desactivar con reglas", async () => {
    await rechaza(actualizarCentro(1, CA, raiz, { padreId: nieto }), /CICLO/);
    await rechaza(actualizarCentro(1, CA, raiz, { padreId: raiz }), /CICLO/);
    let p = nieto; for (let i = 4; i <= 6; i++) p = (await crearCentro(1, 91, CA, { codigo: `N${i}`, nombre: `Nivel ${i}`, padreId: p })).id;
    await rechaza(crearCentro(1, 91, CA, { codigo: "N7", nombre: "Nivel 7", padreId: p }), /NIVEL_EXCEDIDO/);
    await actualizarCentro(1, CA, norte, { padreId: null });                                                              // NORTE pasa a raíz: sus descendientes bajan un nivel
    expect((await q("SELECT codigo, nivel FROM cont_centros_costo WHERE empresa_id=1 AND entidad_id=10 AND codigo IN ('NORTE','NORTE-1','N6') ORDER BY codigo")).map(x => `${x.codigo}:${x.nivel}`)).toEqual(["N6:5", "NORTE:1", "NORTE-1:2"]);
    await actualizarCentro(1, CA, norte, { padreId: raiz });
    await rechaza(actualizarCentro(1, CA, norte, { activo: false }), /HIJOS_ACTIVOS/);
    const hoja = (await crearCentro(1, 91, CA, { codigo: "TMP", nombre: "Temporal", padreId: sur })).id;
    expect(await actualizarCentro(1, CA, hoja, { activo: false })).toMatchObject({ activo: false });
    await rechaza(crearCentro(1, 91, CA, { codigo: "TMP2", nombre: "t", padreId: hoja }), /PADRE_INACTIVO/);
  });

  it("distribuciones: porcentajes deben sumar exactamente 100, centros activos de la entidad, sin repetir", async () => {
    await rechaza(definirDistribucion(1, 91, CA, { codigo: "D0", nombre: "mal", lineas: [{ centroId: norte, porcentaje: "33.3333" }, { centroId: sur, porcentaje: "33.3333" }, { centroId: raiz, porcentaje: "33.3333" }] }), /PORCENTAJES_NO_SUMAN_100/);
    await rechaza(definirDistribucion(1, 91, CA, { codigo: "D0", nombre: "mal", lineas: [{ centroId: norte, porcentaje: "50" }, { centroId: norte, porcentaje: "50" }] }), /CENTRO_REPETIDO/);
    await rechaza(definirDistribucion(1, 91, CA, { codigo: "D0", nombre: "mal", lineas: [{ centroId: norte, porcentaje: "100.0001" }] }), /PORCENTAJE_INVALIDO/);
    await rechaza(definirDistribucion(1, 91, CB, { codigo: "D0", nombre: "ajena", lineas: [{ centroId: norte, porcentaje: "100" }] }), /CENTRO_NO_ENCONTRADO/);
    dist = (await definirDistribucion(1, 91, CA, { codigo: "D1", nombre: "Norte/Sur/Raíz", lineas: [{ centroId: norte, porcentaje: "33.3334" }, { centroId: sur, porcentaje: "33.3333" }, { centroId: raiz, porcentaje: "33.3333" }] })).id;
    await rechaza(actualizarCentro(1, CA, sur, { activo: false }), /HIJOS_ACTIVOS|EN_DISTRIBUCION_ACTIVA/);
  });

  it("repartir: la suma de las partes es SIEMPRE el total (mayor residuo), para totales y porcentajes arbitrarios", () => {
    let semilla = 12345; const al = (n: number) => { semilla = (semilla * 1103515245 + 12345) & 0x7fffffff; return semilla % n; };
    for (let i = 0; i < 500; i++) {
      const k = 1 + al(6); const cortes = Array.from({ length: k - 1 }, () => 1 + al(999_998)).sort((a, b) => a - b); const bordes = [0, ...cortes, 1_000_000];
      const partes = bordes.slice(1).map((b, j) => ({ centroId: j + 1, p: b - bordes[j] })).filter(x => x.p > 0);
      const total = BigInt(1 + al(10_000_000));
      expect(repartir(total, partes).reduce((s, x) => s + x.monto, BigInt(0))).toBe(total);
    }
  });

  it("asignar con distribución: reparte el importe exacto; reasignar REEMPLAZA (idempotente); montos explícitos deben sumar la línea", async () => {
    const p = await partida(A, "2026-12-10", [{ cuenta: "1201", debe: "100.01" }, { cuenta: "4101", haber: "100.01" }]);
    const r = await asignarLinea(1, 91, CA, p.ids[1], { distribucionId: dist });
    expect(r.asignaciones.reduce((s, x) => s + Math.round(Number(x.monto) * 100), 0)).toBe(10001);
    await asignarLinea(1, 91, CA, p.ids[1], { distribucionId: dist });
    expect(await conteo("cont_cc_asignaciones", `detalle_id=${p.ids[1]}`)).toBe(3);
    await rechaza(asignarLinea(1, 91, CA, p.ids[1], { asignaciones: [{ centroId: norte, monto: "50.00" }, { centroId: sur, monto: "50.00" }] }), /MONTOS_NO_SUMAN/);
    expect(await conteo("cont_cc_asignaciones", `detalle_id=${p.ids[1]}`)).toBe(3);                                     // el rechazo no destruyó la asignación previa
    await asignarLinea(1, 91, CA, p.ids[1], { asignaciones: [{ centroId: norte, monto: "60.01" }, { centroId: sur, monto: "40.00" }] });
    expect((await q("SELECT centro_id, monto FROM cont_cc_asignaciones WHERE detalle_id=? ORDER BY centro_id", [p.ids[1]])).map(x => [Number(x.centro_id), x.monto])).toEqual([[norte, "60.01"], [sur, "40.00"]]);
    const ajena = await partida(B, "2026-12-10", [{ cuenta: "1201", debe: "10.00" }, { cuenta: "4101", haber: "10.00" }]);
    await rechaza(asignarLinea(1, 91, CA, ajena.ids[1], { distribucionId: dist }), /LINEA_NO_ENCONTRADA/);
  });

  it("reporte por centro: acumulado por jerarquía, «sin asignar» y conciliación EXACTA con el Estado de Resultados", async () => {
    await state.pool!.query("DELETE FROM cont_cc_asignaciones");
    const v = await partida(A, "2026-12-11", [{ cuenta: "1201", debe: "1000.00" }, { cuenta: "4101", haber: "1000.00" }]);
    const g = await partida(A, "2026-12-12", [{ cuenta: "5101", debe: "400.00" }, { cuenta: "1201", haber: "400.00" }]);
    const sinAsignar = await partida(A, "2026-12-13", [{ cuenta: "5101", debe: "25.50" }, { cuenta: "1201", haber: "25.50" }]);
    await asignarLinea(1, 91, CA, v.ids[1], { asignaciones: [{ centroId: norte, monto: "700.00" }, { centroId: sur, monto: "300.00" }] });
    await asignarLinea(1, 91, CA, g.ids[0], { asignaciones: [{ centroId: nieto, monto: "150.00" }, { centroId: sur, monto: "250.00" }] });
    const rep = await reportePorCentro(1, CA, { desde: "2026-12-11", hasta: "2026-12-31" });
    const f = (id: number) => rep.centros.find(x => x.centroId === id)!;
    expect(f(norte).propio).toEqual({ ingresos: "700.00", gastos: "0.00", resultado: "700.00" });
    expect(f(nieto).propio.gastos).toBe("150.00");
    expect(f(norte).acumulado).toEqual({ ingresos: "700.00", gastos: "150.00", resultado: "550.00" });          // padre acumula a su hijo
    expect(f(raiz).acumulado).toEqual({ ingresos: "1000.00", gastos: "400.00", resultado: "600.00" });
    expect(rep.sinAsignar).toEqual({ ingresos: "0.00", gastos: "25.50", resultado: "-25.50" });
    expect(rep.totalReporte).toBe("574.50"); expect(rep.resultadoEstado).toBe("574.50"); expect(rep.conciliado).toBe(true);
    expect((await reportePorCentro(1, CB, { desde: "2026-12-11", hasta: "2026-12-31" })).totalReporte).toBe("0.00");   // otra entidad: sin mezcla
    // Excel desde la pantalla: mismo reporte, importes numéricos exactos, con la diferencia «sin asignar» visible y separada
    const wb = new (await import("exceljs")).default.Workbook(); await wb.xlsx.load((await xlsxReportePorCentro(rep)) as never);
    const ws = wb.getWorksheet("Resultados por centro")!; const filas = ws.getSheetValues().map(r => (Array.isArray(r) ? r.slice(1) : [])) as unknown[][];
    expect(filas.some(r => r[0] === "(sin asignar)" && r[4] === -25.5)).toBe(true);
    expect(filas.some(r => r[0] === "TOTAL REPORTE" && r[4] === 574.5)).toBe(true); expect(filas.some(r => r[0] === "RESULTADO DEL ESTADO" && r[4] === 574.5)).toBe(true);
    void sinAsignar;
  });

  it("reverso: copiar las asignaciones neutraliza el efecto por centro y el reporte sigue conciliado", async () => {
    const o = await partida(A, "2026-12-14", [{ cuenta: "1201", debe: "200.00" }, { cuenta: "4101", haber: "200.00" }]);
    await asignarLinea(1, 91, CA, o.ids[1], { asignaciones: [{ centroId: norte, monto: "200.00" }] });
    const antes = (await reportePorCentro(1, CA, { desde: "2026-12-14", hasta: "2026-12-14" })).totalReporte;
    expect(antes).toBe("200.00");
    const rv = await partida(A, "2026-12-14", [{ cuenta: "4101", debe: "200.00" }, { cuenta: "1201", haber: "200.00" }]);
    expect(await copiarAsignacionesAReverso(1, 91, CA, o.asientoId, rv.asientoId)).toEqual({ copiadas: 1 });
    const rep = await reportePorCentro(1, CA, { desde: "2026-12-14", hasta: "2026-12-14" });
    expect(rep.totalReporte).toBe("0.00"); expect(rep.conciliado).toBe(true); expect(rep.centros.find(x => x.centroId === norte)!.propio.ingresos).toBe("0.00");
  });

  it("MIL-ACEL-09: listados para la pantalla (distribuciones, líneas asignables) y CSV sin inyección de fórmulas", async () => {
    const ds = await listarDistribuciones(1, CA);
    expect(ds.length).toBeGreaterThan(0);
    expect(ds[0].lineas.reduce((a, l) => a + Math.round(Number(l.porcentaje) * 10000), 0)).toBe(1_000_000);
    expect(await listarDistribuciones(1, CB)).toEqual([]);
    const p = await partida(A, "2026-12-16", [{ cuenta: "1201", debe: "77.00" }, { cuenta: "4101", haber: "77.00" }]);
    let ls = await lineasAsignables(1, CA, { desde: "2026-12-16", hasta: "2026-12-16" });
    const l = ls.find(x => x.detalleId === p.ids[1])!;
    expect(l).toMatchObject({ importe: "77.00", asignado: "0.00", completa: false });
    expect(ls.every(x => ["Ingreso", "Gasto"].includes(x.grupo) || x.grupo)).toBe(true);
    await asignarLinea(1, 91, CA, p.ids[1], { asignaciones: [{ centroId: norte, monto: "77.00" }] });
    ls = await lineasAsignables(1, CA, { desde: "2026-12-16", hasta: "2026-12-16" });
    expect(ls.find(x => x.detalleId === p.ids[1])).toMatchObject({ asignado: "77.00", completa: true });
    expect((await lineasAsignables(1, CB, { desde: "2026-12-16", hasta: "2026-12-16" })).length).toBe(0);
    await rechaza(lineasAsignables(1, { entidadId: 10, usuarioId: 93, admin: false }, { desde: "2026-12-16", hasta: "2026-12-16" }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(lineasAsignables(1, CA, { desde: "x", hasta: "2026-12-16" }), /FECHA|inválid/i);
    const rep = await reportePorCentro(1, CA, { desde: "2026-12-16", hasta: "2026-12-16" });
    const csv = csvReportePorCentro({ ...rep, centros: rep.centros.map((c, i) => i === 0 ? { ...c, nombre: "=CMD()" } : c) });
    expect(csv).toContain("'=CMD()");
    expect(csv.split("\n")[0]).toMatch(/^#/);
  });

  it("período cerrado bloquea la reasignación; usuario sin autorización fiscal recibe 403 (lectura y escritura); empresa/entidad ajenas no se alcanzan", async () => {
    const p = await partida(A, "2026-11-20", [{ cuenta: "1201", debe: "10.00" }, { cuenta: "4101", haber: "10.00" }]);
    await rechaza(asignarLinea(1, 91, CA, p.ids[1], { asignaciones: [{ centroId: norte, monto: "10.00" }] }), /PERIODO_CERRADO/);
    const SIN = { entidadId: 10, usuarioId: 93, admin: false };
    await rechaza(crearCentro(1, 93, SIN, { codigo: "NO", nombre: "no" }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(listarCentros(1, SIN), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(reportePorCentro(1, SIN, { desde: "2026-12-01", hasta: "2026-12-31" }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(listarCentros(2, CA), /SIN_AUTORIZACION_FISCAL|NO_DISPONIBLE|no disponible/i);                         // la empresa 2 no es accesible con el ámbito de la entidad 10
  });

  it("concurrencia: 6 asignaciones simultáneas de la misma línea y cambios de padre cruzados, sin deadlock; la línea queda asignada por su importe exacto", async () => {
    const p = await partida(A, "2026-12-15", [{ cuenta: "1201", debe: "90.00" }, { cuenta: "4101", haber: "90.00" }]);
    const rs = await Promise.all([...Array.from({ length: 3 }, () => asignarLinea(1, 91, CA, p.ids[1], { distribucionId: dist }).then(x => x, e => e)),
      ...Array.from({ length: 3 }, () => asignarLinea(1, 91, CA, p.ids[1], { asignaciones: [{ centroId: norte, monto: "45.00" }, { centroId: sur, monto: "45.00" }] }).then(x => x, e => e))]);
    for (const r of rs) expect((r as { code?: string }).code ?? "", String(r)).not.toBe("ER_LOCK_DEADLOCK");
    expect((await q("SELECT SUM(monto) s FROM cont_cc_asignaciones WHERE detalle_id=?", [p.ids[1]]))[0].s).toBe("90.00");
    const dd = await Promise.all([actualizarCentro(1, CA, sur, { padreId: norte }).then(x => x, e => e), actualizarCentro(1, CA, norte, { padreId: sur }).then(x => x, e => e)]);
    // El orden en que se serializan decide el motivo del rechazo (CICLO si la otra ya colgó, NIVEL_EXCEDIDO si la subida pasaría de 6 niveles): lo invariable es que NUNCA ganan las dos.
    const rechazos = dd.filter(x => ["CICLO", "NIVEL_EXCEDIDO"].includes(String((x as { codigo?: string }).codigo)));
    expect(rechazos.length, JSON.stringify(dd.map(x => (x as { codigo?: string; code?: string }).codigo ?? (x as { code?: string }).code ?? "ok"))).toBe(1);
    expect(dd.some(x => (x as { code?: string }).code === "ER_LOCK_DEADLOCK")).toBe(false);
    expect(await conteo("cont_centros_costo", "empresa_id=1 AND entidad_id=10 AND padre_id=id")).toBe(0);
  });
});
