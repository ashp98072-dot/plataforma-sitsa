import { readFileSync } from "node:fs";
import { join } from "node:path";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * FACT-2 — validación contra una MariaDB REAL y DESECHABLE (opt-in).
 *
 * Se OMITE por completo salvo que exista FACT_TEST_DB_PORT. Ejecuta el código REAL de `facturas.ts` (no mocks) y
 * los archivos SQL REALES (`migrate-2026-08-fact-1…`, preflight y migración FACT-2), con:
 *   - base de datos fija «fact_test_fase1» en 127.0.0.1 y usuario root SIN contraseña: el `vi.mock` de «@/lib/db»
 *     NO lee .env ni ninguna otra configuración, así que es imposible que apunte a Hostinger o a producción;
 *   - se BORRA y se recrea «fact_test_fase1» en cada corrida.
 *
 * Cómo correrla (instancia MariaDB desechable en el puerto 3399):
 *   FACT_TEST_DB_PORT=3399 npx vitest run src/lib/facturacion/integracion-mariadb.test.ts
 *
 * El esquema base (empresas, auditoria, tms_*, clientes) se extrae de `sql/schema.sql`; `fact_*` viene del
 * archivo de migración de FACT-1. No hay datos reales.
 */

const PUERTO = Number(process.env.FACT_TEST_DB_PORT ?? 0);
const DB_NAME = "fact_test_fase1";

vi.mock("@/lib/db", async () => {
  const m = await import("mysql2/promise");
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const puerto = Number(process.env.FACT_TEST_DB_PORT ?? 0);
  let pool: Pool | null = null;
  const getPool = (): Pool => {
    if (!puerto) throw new Error("FACT_TEST_DB_PORT no está definido: la prueba de integración está desactivada.");
    pool ??= m.createPool({
      host: "127.0.0.1", port: puerto, user: "root", password: "", database: "fact_test_fase1",
      connectionLimit: 12, timezone: "local",
    });
    return pool;
  };
  return {
    getPool,
    query: async (sql: string, params: unknown[] = []) => (await (conexionFiscalActual() ?? getPool()).query(sql, params))[0],
    execute: async (sql: string, params: unknown[] = []) => (await (conexionFiscalActual() ?? getPool()).execute(sql, params as never))[0],
  };
});


import { getPool } from "@/lib/db";
import { asegurarSchemaClientes } from "@/lib/clientes/schema";
import { obtenerFactura } from "./facturas";
import { fact4Disponible } from "./contexto-factura";
import { resolverEntradaFact4 } from "./entrada-fact4";
import { instalarDependenciasFiscales, instalarTablasCxcParaLectura } from "./fixture-fiscal-db";

const RAIZ = process.cwd();
const E1 = 7; // empresa de la sesión
const E2 = 8; // otra empresa

let admin: Connection;
let seq = 0;
/** Factura Anulada con el comportamiento ANTERIOR a FACT-3 (sus líneas ya se habían borrado). */
let legacyAnuladaId = 0;

const sqlArchivo = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

function extraerCreate(sql: string, tabla: string): string {
  const m = new RegExp(`CREATE TABLE IF NOT EXISTS ${tabla} \\([\\s\\S]*?\\) ENGINE=InnoDB[^;]*;`).exec(sql);
  if (!m) throw new Error(`No se encontró CREATE TABLE ${tabla} en sql/schema.sql`);
  return m[0];
}

async function filas(sql: string, params: unknown[] = []): Promise<RowDataPacket[]> {
  const [rows] = await admin.query<RowDataPacket[]>(sql, params as never);
  return rows;
}

async function columnas(tabla: string): Promise<string[]> {
  return (await filas(`SHOW COLUMNS FROM ${tabla}`)).map((r) => String(r.Field));
}

async function crearPlan(over: Record<string, unknown> = {}): Promise<number> {
  const n = ++seq;
  const base: Record<string, unknown> = {
    empresa_id: E1, codigo: `P-${n}`, cliente_id: 501, lugar_carga_id: 11, lugar_descarga_id: 12, fecha_plan: "2026-08-27",
    tarifa_comercial: 1000, ruta_codigo_historico: "RUTA-01", lugar_descarga_historico: "Xela", tarifa_moneda_historico: "GTQ",
    estado: "Cerrado", ...over,
  };
  const cols = Object.keys(base);
  const [res] = await admin.query<mysql.ResultSetHeader>(
    `INSERT INTO tms_planes_viaje (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    cols.map((c) => base[c]) as never,
  );
  return res.insertId;
}

async function ejecutarArchivo(rel: string): Promise<unknown> {
  const [r] = await admin.query(sqlArchivo(rel));
  return r;
}

const conteo = async (sql: string, p: unknown[] = []) => Number((await filas(sql, p))[0]?.n ?? 0);

beforeAll(async () => {
  if (!PUERTO) return;
  admin = await mysql.createConnection({ host: "127.0.0.1", port: PUERTO, user: "root", password: "", multipleStatements: true });
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin.query(`CREATE DATABASE ${DB_NAME} CHARACTER SET utf8mb4`);
  await admin.query(`USE ${DB_NAME}`);

  const schema = sqlArchivo("sql/schema.sql");
  // cont_entidades / cont_cuentas (C2B ya aplicado en producción): FACT-4 les referencia con FKs compuestas.
  for (const t of ["empresas", "usuarios", "usuario_empresa", "auditoria", "tms_clientes", "tms_lugares", "tms_unidades", "tms_personal", "tms_planes_viaje", "clientes", "cont_entidades", "cont_cuentas"]) {
    await admin.query(extraerCreate(schema, t));
  }
  // El código de la app completa columnas de `clientes` (rtu, condicion_credito…) con su propio asegurador.
  await asegurarSchemaClientes();
  // fact_* tal como existe hoy en producción (migración de FACT-1, ya aplicada allí).
  // fact_cliente_perfil (FACT-4 la altera) viene de esta migración, previa a FACT-1 en producción.
  await ejecutarArchivo("sql/migrate-2026-08-clientes-facturacion.sql");
  await ejecutarArchivo("sql/migrate-2026-08-fact-1-facturas-pagos.sql");
  // Las lecturas actuales de saldos incluyen aplicaciones CxC, también para facturas históricas.
  // Crear sus dos tablas desde la migración real, sin adelantar FACT-2/3/4 ni la migración de confirmaciones.
  await instalarTablasCxcParaLectura(async sql => { await admin.query(sql); });
  await instalarDependenciasFiscales(async archivo => { await ejecutarArchivo(archivo); }, { reportes: true, atribucionViaje: true });

  await admin.query(`INSERT INTO empresas (id, codigo, nombre, slug) VALUES (${E1}, 'E7', 'Empresa 7', 'e7'), (${E2}, 'E8', 'Empresa 8', 'e8')`);
  await admin.query(`INSERT INTO tms_clientes (id, empresa_id, nombre) VALUES (501, ${E1}, 'Cliente X'), (502, ${E1}, 'Cliente Y'), (601, ${E2}, 'Cliente Z')`);
  await admin.query(
    `INSERT INTO clientes (id, empresa_id, nombre, razon_social, nit, direccion, tms_cliente_id) VALUES
       (20, ${E1}, 'Comercial X', 'Cliente X, S.A.', '1234567-8', 'Zona 1', 501),
       (21, ${E1}, 'Comercial Y', NULL, NULL, NULL, 502),
       (30, ${E2}, 'Comercial Z', NULL, NULL, NULL, 601)`,
  );
  await admin.query(
    `INSERT INTO tms_lugares (id, empresa_id, nombre) VALUES
       (11, ${E1}, 'Guatemala'), (12, ${E1}, 'Quetzaltenango'), (13, ${E1}, '   '), (14, ${E2}, 'Lugar de otra empresa')`,
  );
}, 60_000);

afterAll(async () => {
  if (!PUERTO) return;
  await getPool().end().catch(() => undefined);
  // Se elimina la base desechable: otras suites (arnés REP-SEM) se niegan a operar si el servidor contiene bases ajenas.
  await admin?.query(`DROP DATABASE IF EXISTS ${DB_NAME}`).catch(() => undefined);
  await admin?.end().catch(() => undefined);
});

describe.skipIf(!PUERTO)("MariaDB real — A/B/C: preflight, migración e idempotencia", () => {
  let legacyFacturaId = 0;

  it("A) el preflight se ejecuta sin error y muestra que las columnas nuevas AÚN no existen", async () => {
    expect(await columnas("fact_facturas")).not.toContain("iva_monto");
    expect(await columnas("fact_factura_viajes")).not.toContain("descripcion");
    await expect(ejecutarArchivo("sql/preflight-2026-10-fact-2-borrador-snapshots-iva.sql")).resolves.toBeDefined();
    const idx = await filas("SHOW INDEX FROM fact_factura_viajes WHERE Key_name = 'uq_factviaje_plan' AND Non_unique = 0");
    expect(idx).toHaveLength(1); // la garantía anti doble facturación existe
  });

  it("datos ANTERIORES a FACT-2 (una factura Borrador con su línea, creada con el esquema viejo)", async () => {
    const plan = await crearPlan({ codigo: "LEGACY-1" });
    const [f] = await admin.query<mysql.ResultSetHeader>(
      `INSERT INTO fact_facturas (empresa_id, cliente_id, monto_total, estado_admin, creado_por) VALUES (${E1}, 20, 750.00, 'Borrador', 1)`,
    );
    legacyFacturaId = f.insertId;
    await admin.query(`INSERT INTO fact_factura_viajes (factura_id, plan_id, monto_asignado) VALUES (${legacyFacturaId}, ${plan}, 750.00)`);
  });

  it("B) la migración se ejecuta sin error y agrega TODAS las columnas previstas", async () => {
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql")).resolves.toBeDefined();
    const f = await columnas("fact_facturas");
    for (const c of ["moneda", "subtotal", "iva_monto", "porcentaje_iva", "precio_incluye_iva", "cliente_nombre_snapshot", "cliente_nit_snapshot", "cliente_direccion_snapshot"]) {
      expect(f, c).toContain(c);
    }
    const v = await columnas("fact_factura_viajes");
    for (const c of ["codigo_viaje_snapshot", "fecha_viaje_snapshot", "ruta_codigo_snapshot", "origen_snapshot", "destino_snapshot", "descripcion", "cantidad", "base_monto", "iva_monto", "total_linea"]) {
      expect(v, c).toContain(c);
    }
  });

  it("C) ejecutar la migración por SEGUNDA vez es inocuo: mismas columnas, mismos datos, mismo índice UNIQUE", async () => {
    const antesF = await columnas("fact_facturas");
    const antesV = await columnas("fact_factura_viajes");
    const filasAntes = await conteo("SELECT COUNT(*) AS n FROM fact_facturas");
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-2-borrador-snapshots-iva.sql")).resolves.toBeDefined();
    expect(await columnas("fact_facturas")).toEqual(antesF);
    expect(await columnas("fact_factura_viajes")).toEqual(antesV);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_facturas")).toBe(filasAntes);
    expect(await filas("SHOW INDEX FROM fact_factura_viajes WHERE Key_name = 'uq_factviaje_plan' AND Non_unique = 0")).toHaveLength(1);
  });

  it("la factura anterior a FACT-2 sobrevive intacta: moneda GTQ por defecto, snapshots NULL, monto original", async () => {
    const d = await obtenerFactura(E1, legacyFacturaId);
    expect(d?.factura).toMatchObject({
      montoTotal: 750, moneda: "GTQ", subtotal: null, iva: null, porcentajeIva: null, precioIncluyeIva: null, clienteNit: null,
      cliente: "Comercial X", // sin snapshot → nombre vivo
    });
    expect(d?.viajes[0]).toMatchObject({ montoAsignado: 750, descripcion: null, base: null, iva: null, total: null, cantidad: 1, codigo: "LEGACY-1" });
  });

  it("FACT-3 A) el preflight se ejecuta; la tabla del histórico AÚN no existe y UNIQUE(plan_id) sigue vigente", async () => {
    expect(await filas("SHOW TABLES LIKE 'fact_factura_viajes_anuladas'")).toHaveLength(0);
    await expect(ejecutarArchivo("sql/preflight-2026-10-fact-3-anuladas-historico.sql")).resolves.toBeDefined();
    expect(await filas("SHOW INDEX FROM fact_factura_viajes WHERE Key_name = 'uq_factviaje_plan' AND Non_unique = 0")).toHaveLength(1);
  });

  it("datos ANTERIORES a FACT-3: una factura Anulada que ya perdió sus líneas con el comportamiento viejo", async () => {
    const [f] = await admin.query<mysql.ResultSetHeader>(
      `INSERT INTO fact_facturas (empresa_id, cliente_id, monto_total, subtotal, iva_monto, porcentaje_iva, moneda, estado_admin, creado_por)
       VALUES (${E1}, 20, 212.00, 189.29, 22.71, 12, 'GTQ', 'Anulada', 1)`,
    );
    legacyAnuladaId = f.insertId;
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes WHERE factura_id = ?", [legacyAnuladaId])).toBe(0);
  });

  it("FACT-3 B) la migración crea la tabla del histórico con sus columnas, FKs e índices", async () => {
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-3-anuladas-historico.sql")).resolves.toBeDefined();
    const cols = await columnas("fact_factura_viajes_anuladas");
    for (const c of ["factura_id", "plan_id", "monto_asignado", "codigo_viaje_snapshot", "fecha_viaje_snapshot", "ruta_codigo_snapshot", "origen_snapshot",
      "destino_snapshot", "descripcion", "cantidad", "precio_incluye_iva", "porcentaje_iva", "base_monto", "iva_monto", "total_linea", "linea_creada_en", "anulada_en", "anulada_por"]) {
      expect(cols, c).toContain(c);
    }
    const fks = await filas(
      `SELECT CONSTRAINT_NAME AS nombre, DELETE_RULE AS regla, REFERENCED_TABLE_NAME AS tabla
       FROM information_schema.REFERENTIAL_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'fact_factura_viajes_anuladas' ORDER BY CONSTRAINT_NAME`,
    );
    expect(fks.map((r) => [r.nombre, r.regla, r.tabla])).toEqual([
      ["fk_factviajeanul_factura", "CASCADE", "fact_facturas"],
      ["fk_factviajeanul_plan", "SET NULL", "tms_planes_viaje"],
    ]);
    // UNIQUE(factura_id, plan_id) sí; UNIQUE(plan_id) a propósito NO (un viaje puede estar en varias anuladas)
    const unicos = await filas("SHOW INDEX FROM fact_factura_viajes_anuladas WHERE Non_unique = 0 AND Key_name <> 'PRIMARY'");
    expect(unicos.map((r) => r.Column_name)).toEqual(["factura_id", "plan_id"]);
  });

  it("FACT-3 C) ejecutar la migración por SEGUNDA vez es inocua: misma tabla, mismos datos, UNIQUE(plan_id) activo intacto", async () => {
    const antes = await columnas("fact_factura_viajes_anuladas");
    const facturas = await conteo("SELECT COUNT(*) AS n FROM fact_facturas");
    const activas = await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes");
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-3-anuladas-historico.sql")).resolves.toBeDefined();
    expect(await columnas("fact_factura_viajes_anuladas")).toEqual(antes);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_facturas")).toBe(facturas);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes")).toBe(activas);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes_anuladas")).toBe(0);
    expect(await filas("SHOW INDEX FROM fact_factura_viajes WHERE Key_name = 'uq_factviaje_plan' AND Non_unique = 0")).toHaveLength(1);
    // el esquema de fact_factura_viajes NO cambió con FACT-3 (nada de columnas «activo»)
    expect(await columnas("fact_factura_viajes")).not.toContain("activo");
  });

  it("la Anulada ANTERIOR a FACT-3 sigue sin detalle: la migración no la reconstruye ni inventa líneas", async () => {
    const d = await obtenerFactura(E1, legacyAnuladaId);
    expect(d?.factura).toMatchObject({ estadoAdmin: "Anulada", montoTotal: 212, subtotal: 189.29, iva: 22.71 });
    expect(d?.viajes).toEqual([]);
    expect(d?.anulacion).toBeNull(); // sin auditoría de anulación para esa factura sintética
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes_anuladas WHERE factura_id = ?", [legacyAnuladaId])).toBe(0);
  });
});

describe.skipIf(!PUERTO)("MariaDB real — FACT-4: migración (preflight, tablas, idempotencia y datos anteriores)", () => {
  let entMON = 0;
  let legacyBorradorId = 0;
  beforeAll(async () => {
    entMON = (await admin.query<mysql.ResultSetHeader>("INSERT INTO cont_entidades (empresa_id, codigo, nombre) VALUES (?, 'MON', 'Logiservicios Mónaco')", [E1]))[0].insertId;
  });
  const linea = (planIds: number[]) => ({ planIds, cantidad: 1, descripcion: "Servicio de transporte", precioUnitario: 1000, clasificacion: "SERVICIO" as const, precioIncluyeIva: true });

  it("ANTES de la migración: el modelo anterior se lee sin romper y el borde HTTP bloquea con 503 sin tocar nada", async () => {
    expect(await filas("SHOW TABLES LIKE 'fact_factura_lineas'")).toHaveLength(0);
    // Dato anterior a FACT-4 sembrado por SQL: los escritores VIGENTES exigen entidad y autorización fiscal (FEL-2a/FACT-4),
    // por lo que ya no pueden crear el modelo anterior; su comportamiento vigente se prueba en integracion-vigente.db.test.ts.
    const p0 = await crearPlan({ codigo: "F4-LEG" });
    const [f] = await admin.query<mysql.ResultSetHeader>(`INSERT INTO fact_facturas (empresa_id, cliente_id, monto_total, estado_admin, creado_por) VALUES (${E1}, 20, 1000, 'Borrador', 1)`);
    legacyBorradorId = f.insertId;
    await admin.query("INSERT INTO fact_factura_viajes (factura_id, plan_id, monto_asignado) VALUES (?, ?, 1000)", [legacyBorradorId, p0]);
    const pn = await crearPlan({ codigo: "F4-NUEVO" });
    const antes = await conteo("SELECT COUNT(*) AS n FROM fact_facturas");
    // borde HTTP (resolverEntradaFact4) con la base REAL sin migración: bloquea con 503, con payload FACT-4 y con el anterior
    expect(await fact4Disponible()).toBe(false);
    for (const entrada of [
      { lineas: [linea([pn])], entidadId: 1, condicionPago: "CREDITO" as const },
      {},
    ]) {
      expect(await resolverEntradaFact4({ slug: "e7", empresaId: E1, clienteId: 20, entrada })).toMatchObject({ ok: false, status: 503 });
    }
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_facturas")).toBe(antes);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_viajes WHERE plan_id = ?", [pn])).toBe(0);
    // el borrador anterior NO cambió (no hubo mutación parcial)
    const [antesBorrador] = await filas(`SELECT monto_total, estado_admin FROM fact_facturas WHERE id = ${legacyBorradorId}`);
    expect([Number(antesBorrador.monto_total), antesBorrador.estado_admin]).toEqual([1000, "Borrador"]);
    // la lectura tolera el esquema pendiente
    const d = await obtenerFactura(E1, legacyBorradorId);
    expect(d?.contabilidad).toMatchObject({ modeloLineas: false, esquemaPendiente: true });
    expect(d?.lineas).toHaveLength(1);
  });

  it("A) el preflight de FACT-4 se ejecuta sin error y confirma las bases (entidades, cuentas y UNIQUE(plan_id))", async () => {
    await expect(ejecutarArchivo("sql/preflight-2026-10-fact-4-lineas-contado-retencion.sql")).resolves.toBeDefined();
    expect(await filas("SHOW INDEX FROM cont_entidades WHERE Key_name = 'uq_cont_entidad_empresa_id'")).not.toHaveLength(0);
    expect(await filas("SHOW INDEX FROM cont_cuentas WHERE Key_name = 'uq_cont_cuenta_ambito'")).not.toHaveLength(0);
  });

  it("B) la migración se ejecuta sin error y crea tablas, columnas y FKs previstas", async () => {
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-4-lineas-contado-retencion.sql")).resolves.toBeDefined();
    for (const t of ["cont_cuentas_bancarias", "fact_entidad_config", "fact_factura_lineas", "fact_factura_linea_viajes"]) {
      expect(await filas(`SHOW TABLES LIKE '${t}'`), t).toHaveLength(1);
    }
    const f = await columnas("fact_facturas");
    for (const c of ["entidad_id", "modelo_lineas", "condicion_pago", "cuenta_bancaria_id", "cuenta_bancaria_snapshot", "retencion_iva_pct", "retencion_iva_cliente_pct", "retencion_iva_monto"]) {
      expect(f, c).toContain(c);
    }
    expect(await columnas("fact_cliente_perfil")).toContain("retencion_iva_pct");
    const fks = await filas(
      `SELECT CONSTRAINT_NAME AS n, DELETE_RULE AS r FROM information_schema.REFERENTIAL_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME IN ('fact_factura_lineas', 'fact_factura_linea_viajes') ORDER BY CONSTRAINT_NAME`,
    );
    const porNombre = new Map(fks.map((r) => [String(r.n), String(r.r)]));
    expect(porNombre.get("fk_factlinea_factura")).toBe("CASCADE");
    // el vínculo a viaje se pone en NULL si el viaje desaparece: nunca bloquea ni borra la línea
    expect([...porNombre.values()]).toContain("SET NULL");
  });

  it("C) ejecutar la migración por SEGUNDA vez es inocuo y UNIQUE(plan_id) de fact_factura_viajes sigue vigente", async () => {
    const antesF = await columnas("fact_facturas");
    const antesL = await columnas("fact_factura_lineas");
    const facturas = await conteo("SELECT COUNT(*) AS n FROM fact_facturas");
    await expect(ejecutarArchivo("sql/migrate-2026-10-fact-4-lineas-contado-retencion.sql")).resolves.toBeDefined();
    expect(await columnas("fact_facturas")).toEqual(antesF);
    expect(await columnas("fact_factura_lineas")).toEqual(antesL);
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_facturas")).toBe(facturas);
    expect(await filas("SHOW INDEX FROM fact_factura_viajes WHERE Key_name = 'uq_factviaje_plan' AND Non_unique = 0")).toHaveLength(1);
    // las tablas de líneas NO llevan UNIQUE(plan_id) (un viaje puede estar en flete + descarga)
    const u = await filas("SHOW INDEX FROM fact_factura_linea_viajes WHERE Non_unique = 0 AND Key_name <> 'PRIMARY'");
    expect(u.map((r) => r.Column_name)).toEqual(["linea_id", "plan_id"]);
  });

  it("tras la migración: fact4Disponible=true y el borde HTTP acepta el payload FACT-4 pero sigue rechazando el anterior (400)", async () => {
    expect(await fact4Disponible()).toBe(true);
    const ok = await resolverEntradaFact4({
      slug: "e7", empresaId: E1, clienteId: 20, entrada: { lineas: [linea([1])], entidadId: entMON, condicionPago: "CREDITO" },
    });
    expect(ok).toMatchObject({ ok: true, datos: { entidadId: entMON, condicionPago: "CREDITO", retencionIvaPct: 0 } });
    expect(await resolverEntradaFact4({ slug: "e7", empresaId: E1, clienteId: 20, entrada: {} })).toMatchObject({ ok: false, status: 400 });
  });

  it("la factura anterior a FACT-4 sobrevive intacta: modelo anterior, una línea implícita por viaje, sin retención", async () => {
    const d = await obtenerFactura(E1, legacyBorradorId);
    expect(d?.contabilidad).toMatchObject({
      modeloLineas: false, condicionPago: null, cuentaBancaria: null, esquemaPendiente: false,
      retencionIva: { aplicadaPct: 0, monto: 0 },
    });
    expect(d?.lineas).toHaveLength(1);
    expect(d?.lineas[0]).toMatchObject({ cantidad: 1, clasificacion: null, viajes: [{ codigo: "F4-LEG" }] });
    expect(await conteo("SELECT COUNT(*) AS n FROM fact_factura_lineas")).toBe(0);
  });
});
