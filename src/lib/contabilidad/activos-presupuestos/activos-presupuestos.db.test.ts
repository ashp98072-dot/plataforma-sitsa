import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { crearActivo, listarActivos, historialActivo, trasladarActivo, mejorarActivo, darDeBajaActivo, definirReglaDepreciacion, listarReglasDepreciacion, calcularDepreciacion, csvDepreciacion } from "./activos";
import { crearPresupuesto, listarPresupuestos, definirLineasPresupuesto, avanzarPresupuesto, ejecucionPresupuesto, csvEjecucion, lineasPresupuesto, trazabilidadPresupuesto } from "./presupuestos";
import { guardarClasificacion } from "@/lib/contabilidad/estados/estados";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `af_pres_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Activos fijos y presupuestos / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-monedas-migrate.sql", "lab-2026-12-activos-presupuestos-migrate.sql", "lab-2026-12-operaciones-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^af_pres_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let nAs = 0;
  /** Partida SINTÉTICA registrada con sus líneas; devuelve los ids de las líneas. */
  const partida = async (e: typeof A, fecha: string, lineas: { cuenta: string; debe?: string; haber?: string }[]) => {
    const [r] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, glosa, estado) VALUES (?,?,?,?,?, 'Registrado')", [e.empresaId, e.entidadId, fecha, `CC-${++nAs}`, "sintética"]);
    const ids: number[] = [];
    for (const l of lineas) ids.push(Number((await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (?,?,?,?,?,?)", [e.empresaId, e.entidadId, r.insertId, await cc(e, l.cuenta), l.debe ?? "0.00", l.haber ?? "0.00"]))[0].insertId));
    return { asientoId: Number(r.insertId), ids };
  };
  const ids: Record<string, number> = {};
  it("preparación: cuentas, clasificación y monedas sintéticas", async () => {
    await state.pool!.query(`INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'4101','Ventas','Ingreso'),(1,10,'5101','Gastos','Gasto'),(1,10,'1201','Clientes','Activo'),(1,11,'5101','Gastos B','Gasto')`);
    await guardarClasificacion(1, "t", CA, [{ cuentaId: await cc(A, "4101"), grupo: "INGRESO", seccion: "Operación" }, { cuentaId: await cc(A, "5101"), grupo: "GASTO", seccion: "Operación" }, { cuentaId: await cc(A, "1201"), grupo: "ACTIVO", seccion: "Corriente" }, { cuentaId: await cc(A, "1101"), grupo: "ACTIVO", seccion: "Corriente" }]);
    await guardarClasificacion(1, "t", CB, [{ cuentaId: await cc(B, "5101"), grupo: "GASTO", seccion: "Operación" }]);
    await state.pool!.query("INSERT INTO cont_monedas (empresa_id, entidad_id, codigo, nombre, decimales, activa, creado_por) VALUES (1,10,'GTQ','Quetzal',2,1,91),(1,10,'USD','Dólar',2,1,91),(1,10,'EUR','Euro',2,0,91)");
  });

  it("activos: alta, duplicado, moneda no catalogada, aislamiento por entidad y por usuario", async () => {
    const r = await crearActivo(1, 91, CA, { codigo: "af-1", descripcion: "Vehículo sintético", categoria: "Vehículos", ubicacion: "Bodega 1", fechaAdquisicion: "2026-01-15", costo: "120000.00", moneda: "gtq" });
    ids.a1 = r.id;
    await rechaza(crearActivo(1, 91, CA, { codigo: "AF-1", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-01-15", costo: "1", moneda: "GTQ" }), /CODIGO_DUPLICADO/);
    await rechaza(crearActivo(1, 91, CA, { codigo: "AF-2", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-01-15", costo: "1", moneda: "EUR" }), /MONEDA_NO_CATALOGADA/);
    await rechaza(crearActivo(1, 91, CA, { codigo: "AF-2", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-02-30", costo: "1", moneda: "GTQ" }), /FECHA_INVALIDA/);
    await rechaza(crearActivo(1, 91, CA, { codigo: "AF-2", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-01-15", costo: "1.005", moneda: "GTQ" }), /MONTO_INVALIDO/);
    await rechaza(crearActivo(1, 92, { entidadId: 10, usuarioId: 92, admin: false }, { codigo: "AF-9", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-01-15", costo: "1", moneda: "GTQ" }), /AUTORIZACION|FISCAL/i);
    expect((await listarActivos(1, CB)).length).toBe(0);
    await rechaza(historialActivo(1, CB, ids.a1), /ACTIVO_NO_ENCONTRADO/);
    await rechaza(trasladarActivo(1, 91, CB, ids.a1, { ubicacion: "Z", fecha: "2026-02-01" }), /ACTIVO_NO_ENCONTRADO/);
    expect(await conteo("cont_af_activos")).toBe(1);
  });

  it("activos: traslado, mejora (costo exacto), baja e historial inmutable", async () => {
    await trasladarActivo(1, 91, CA, ids.a1, { ubicacion: "Bodega 2", fecha: "2026-03-01" });
    await rechaza(trasladarActivo(1, 91, CA, ids.a1, { ubicacion: "Bodega 2", fecha: "2026-03-02" }), /SIN_CAMBIO/);
    await rechaza(trasladarActivo(1, 91, CA, ids.a1, { ubicacion: "Otra", fecha: "2025-12-31" }), /FECHA_INVALIDA/);
    expect((await mejorarActivo(1, 91, CA, ids.a1, { monto: "0.10", fecha: "2026-04-01", descripcion: "Llantas" })).costo).toBe("120000.10");
    expect((await mejorarActivo(1, 91, CA, ids.a1, { monto: "0.20", fecha: "2026-04-02", descripcion: "Batería" })).costo).toBe("120000.30");
    const h = await historialActivo(1, CA, ids.a1);
    expect(h.map(x => x.tipo)).toEqual(["ALTA", "TRASLADO", "MEJORA", "MEJORA"]);
    ids.a2 = (await crearActivo(1, 91, CA, { codigo: "AF-2", descripcion: "Equipo", categoria: "Cómputo", ubicacion: "Oficina", fechaAdquisicion: "2026-01-31", costo: "10000.00", moneda: "GTQ" })).id;
    ids.a3 = (await crearActivo(1, 91, CA, { codigo: "AF-3", descripcion: "Sin regla", categoria: "Mobiliario", ubicacion: "Oficina", fechaAdquisicion: "2026-02-01", costo: "500.00", moneda: "GTQ" })).id;
    await rechaza(darDeBajaActivo(1, 91, CA, ids.a3, { fecha: "2026-03-01", motivo: "x" }), /CAMPO_INVALIDO/);
    await darDeBajaActivo(1, 91, CA, ids.a3, { fecha: "2026-03-01", motivo: "Obsoleto" });
    await rechaza(mejorarActivo(1, 91, CA, ids.a3, { monto: "1", fecha: "2026-03-02", descripcion: "x" }), /ACTIVO_EN_BAJA/);
    await rechaza(q("DELETE FROM cont_af_activos WHERE id=?", [ids.a1]), /foreign key|constraint/i);
  });

  it("depreciación: regla configurable NO aprobada, centavos exactos, sin asientos ni cambio de costo", async () => {
    const asientos = await conteo("cont_asientos"), costo = (await q("SELECT costo FROM cont_af_activos WHERE id=?", [ids.a1]))[0].costo;
    await rechaza(definirReglaDepreciacion(1, 91, CA, { categoria: "Vehículos", metodo: "SALDO_DECRECIENTE", vidaMeses: 60, inicioEn: "MES_ADQUISICION" }), /METODO_INVALIDO/);
    const regla = await definirReglaDepreciacion(1, 91, CA, { categoria: "Vehículos", metodo: "LINEA_RECTA", vidaMeses: 60, residual: "0.30", inicioEn: "MES_ADQUISICION" });
    expect(regla.aprobada).toBe(false);
    await definirReglaDepreciacion(1, 91, CA, { categoria: "Cómputo", metodo: "LINEA_RECTA", vidaMeses: 36, inicioEn: "MES_SIGUIENTE" });
    expect((await listarReglasDepreciacion(1, CA)).every(r => !r.aprobada)).toBe(true);
    const d = await calcularDepreciacion(1, CA, "2026-12-31");
    const v = d.lineas.find(l => l.codigo === "AF-1")!;
    expect(v.baseDepreciable).toBe("120000.00"); expect(v.mesesTranscurridos).toBe(12);
    expect(v.depreciacionAcumulada).toBe("24000.00"); expect(v.valorEnLibros).toBe("96000.30");
    const e = d.lineas.find(l => l.codigo === "AF-2")!;
    expect(e.mesesTranscurridos).toBe(11); expect(e.depreciacionAcumulada).toBe("3055.55"); // ⌊1000000×11÷36⌋ centavos
    expect(d.sinRegla.length).toBe(0); // AF-3 dado de baja antes del corte
    expect((await calcularDepreciacion(1, CA, "2026-02-28")).sinRegla.map(s => s.codigo)).toEqual(["AF-3"]);
    expect(d.aviso).toMatch(/NO aprobadas/); expect(csvDepreciacion(d)).toMatch(/^# Cálculo de laboratorio con reglas/);
    expect(await conteo("cont_asientos")).toBe(asientos);
    expect((await q("SELECT costo FROM cont_af_activos WHERE id=?", [ids.a1]))[0].costo).toBe(costo);
    await rechaza(calcularDepreciacion(1, CA, "2026-13-01"), /FECHA_INVALIDA/);
    await rechaza(calcularDepreciacion(1, { entidadId: 10, usuarioId: 93, admin: false }, "2026-12-31"), /AUTORIZACION|FISCAL/i);
  });

  it("presupuestos: líneas validadas, estados, comparativo exacto y advertencia informativa", async () => {
    const p = await crearPresupuesto(1, 91, CA, { codigo: "pres-26", nombre: "Presupuesto 2026", ejercicio: 2026, control: "ADVERTENCIA" });
    ids.p = p.id;
    await rechaza(crearPresupuesto(1, 91, CA, { codigo: "PRES-26", nombre: "x", ejercicio: 2026 }), /CODIGO_DUPLICADO/);
    await rechaza(avanzarPresupuesto(1, CA, ids.p, "VIGENTE"), /SIN_LINEAS/);
    const gasto = await cc(A, "5101"), ingreso = await cc(A, "4101"), cliente = await cc(A, "1201");
    await rechaza(definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: cliente, mes: 1, monto: "10" }]), /CUENTA_NO_PRESUPUESTABLE/);
    await rechaza(definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: await cc(B, "5101"), mes: 1, monto: "10" }]), /CUENTA_NO_PRESUPUESTABLE/);
    await rechaza(definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: gasto, mes: 1, monto: "10" }, { cuentaId: gasto, mes: 1, monto: "5" }]), /LINEA_DUPLICADA/);
    await rechaza(definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: gasto, mes: 13, monto: "10" }]), /CAMPO_INVALIDO/);
    expect((await definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: gasto, mes: 1, monto: "100.10" }, { cuentaId: gasto, mes: 2, monto: "100.20" }, { cuentaId: ingreso, mes: 1, monto: "500.00" }])).total).toBe("700.30");
    await partida(A, "2026-01-10", [{ cuenta: "5101", debe: "120.00" }, { cuenta: "1101", haber: "120.00" }]);
    await partida(A, "2026-01-12", [{ cuenta: "1101", debe: "500.05" }, { cuenta: "4101", haber: "500.05" }]);
    await partida(A, "2026-03-05", [{ cuenta: "5101", debe: "999.00" }, { cuenta: "1101", haber: "999.00" }]);
    await partida(B, "2026-01-10", [{ cuenta: "5101", debe: "7777.00" }, { cuenta: "1101", haber: "7777.00" }]);
    await avanzarPresupuesto(1, CA, ids.p, "VIGENTE");
    await rechaza(definirLineasPresupuesto(1, CA, ids.p, [{ cuentaId: gasto, mes: 1, monto: "1" }]), /PRESUPUESTO_NO_EDITABLE/);
    await rechaza(avanzarPresupuesto(1, CA, ids.p, "BORRADOR"), /TRANSICION_INVALIDA/);
    const e = await ejecucionPresupuesto(1, CA, ids.p, 2);
    const g = e.lineas.find(l => l.grupo === "GASTO")!, i = e.lineas.find(l => l.grupo === "INGRESO")!;
    expect([g.presupuestado, g.registrado, g.diferencia, g.excedido]).toEqual(["200.30", "120.00", "-80.30", false]);
    expect([i.presupuestado, i.registrado, i.diferencia]).toEqual(["500.00", "500.05", "0.05"]);
    expect(e.totales.presupuestado).toBe("700.30"); expect(e.advertencias).toEqual([]);
    // MIL-CONSOL-15B F (M01): trazabilidad — las partidas del mes suman exactamente lo registrado y no se ve otra entidad
    const tz = await trazabilidadPresupuesto(1, CA, ids.p, { cuentaId: gasto, mes: 1 });
    expect(tz.partidas.map(x => x.monto)).toEqual(["120.00"]); expect(tz.total).toBe("120.00"); expect(tz.grupo).toBe("GASTO");
    expect((await trazabilidadPresupuesto(1, CA, ids.p, { cuentaId: ingreso, mes: 1 })).total).toBe("500.05");
    expect((await trazabilidadPresupuesto(1, CA, ids.p, { cuentaId: gasto, mes: 3 })).total).toBe("999.00");
    await rechaza(trazabilidadPresupuesto(1, CA, ids.p, { cuentaId: gasto, mes: 13 }), /CAMPO_INVALIDO/);
    await rechaza(trazabilidadPresupuesto(1, CB, ids.p, { cuentaId: gasto, mes: 1 }), /PRESUPUESTO_NO_ENCONTRADO/);
    const e12 = await ejecucionPresupuesto(1, CA, ids.p, null);
    expect(e12.lineas.find(l => l.grupo === "GASTO")!.registrado).toBe("1119.00");
    expect(e12.advertencias.length).toBe(1); // 1119.00 > 200.30, solo informativo
    expect((await listarPresupuestos(1, CA))[0].total).toBe("700.30");
    expect((await lineasPresupuesto(1, CA, ids.p)).length).toBe(3);
    expect(csvEjecucion(e12)).toMatch(/TOTAL/);
    await rechaza(ejecucionPresupuesto(1, CB, ids.p, 1), /PRESUPUESTO_NO_ENCONTRADO/);
    await rechaza(ejecucionPresupuesto(1, CA, ids.p, 0), /CAMPO_INVALIDO/);
  });

  it("concurrencia: dos altas con el mismo código, una sola gana; sin interbloqueo", async () => {
    const rs = await Promise.allSettled(Array.from({ length: 6 }, () => crearActivo(1, 91, CA, { codigo: "AF-RACE", descripcion: "x", categoria: "V", ubicacion: "B", fechaAdquisicion: "2026-05-01", costo: "1.00", moneda: "GTQ" })));
    expect(rs.filter(r => r.status === "fulfilled").length).toBe(1);
    for (const r of rs) if (r.status === "rejected") expect(String((r.reason as { codigo?: string }).codigo)).toBe("CODIGO_DUPLICADO");
  });
});
