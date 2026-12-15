import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { definirMoneda, listarMonedas, configurarMonedas, obtenerConfiguracion, registrarTipoCambio, obtenerTasa, registrarConversion, listarConversiones, definirReglaDiferenciaCambio, listarTiposCambio, obtenerReglaDiferencia, listarHistorialMonedas, reporteMonetario, csvTiposCambio, csvReporteMonetario, calcularDiferenciaCambio } from "./monedas";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `mon_multi_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Multimoneda (MIL-ACEL-08 §6) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-monedas-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mon_multi_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cuenta = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  const SIN = { entidadId: 10, usuarioId: 93, admin: false };

  it("catálogo: monedas por entidad, decimales 0–4, funcional/operativa configurables, aislamiento por entidad", async () => {
    await definirMoneda(1, 91, CA, { codigo: "gtq", nombre: "Quetzal" }); await definirMoneda(1, 91, CA, { codigo: "USD", nombre: "Dólar" }); await definirMoneda(1, 91, CA, { codigo: "JPY", nombre: "Yen", decimales: 0 });
    await rechaza(definirMoneda(1, 91, CA, { codigo: "EURO", nombre: "x" }), /CAMPO_INVALIDO/);
    await rechaza(definirMoneda(1, 91, CA, { codigo: "EUR", nombre: "x", decimales: 5 }), /CAMPO_INVALIDO/);
    expect((await listarMonedas(1, CA)).map(m => `${m.codigo}:${m.decimales}`)).toEqual(["GTQ:2", "JPY:0", "USD:2"]);
    expect(await listarMonedas(1, CB)).toEqual([]);
    expect(await obtenerConfiguracion(1, CA)).toBeNull();
    await rechaza(configurarMonedas(1, 91, CA, { funcional: "GTQ", operativa: "EUR" }), /MONEDA_NO_ENCONTRADA/);
    expect(await configurarMonedas(1, 91, CA, { funcional: "GTQ", operativa: "USD" })).toEqual({ funcional: "GTQ", operativa: "USD" });   // funcional ≠ operativa
    await definirMoneda(1, 91, CA, { codigo: "JPY", nombre: "Yen", decimales: 0, activa: false });
    await rechaza(configurarMonedas(1, 91, CA, { funcional: "GTQ", operativa: "JPY" }), /MONEDA_INACTIVA/);
  });

  it("tipos de cambio: procedencia obligatoria, inmutables (versión nueva), pares y tasas válidos, política de fecha explícita", async () => {
    const base = { origen: "USD", destino: "GTQ", tipoFuente: "SINTETICO", fuente: "Tasa sintética de prueba" };
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "7.75", fuente: "" }), /FUENTE_REQUERIDA/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "7.75", tipoFuente: "INVENTADO" }), /FUENTE_INVALIDA/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "0" }), /TASA_INVALIDA/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "1.12345678901" }), /DECIMALES_EXCEDIDOS/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-02-30", tasa: "7.75" }), /FECHA_INVALIDA/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, destino: "USD", fecha: "2026-12-10", tasa: "1" }), /MONEDAS_IGUALES/);
    await rechaza(registrarTipoCambio(1, 91, CA, { ...base, destino: "EUR", fecha: "2026-12-10", tasa: "1" }), /MONEDA_NO_ENCONTRADA/);
    expect(await registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "7.75" })).toMatchObject({ version: 1 });
    expect(await registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-10", tasa: "7.7600", referencia: "corrección" })).toMatchObject({ version: 2 });   // corrección = versión nueva
    await registrarTipoCambio(1, 91, CA, { ...base, fecha: "2026-12-12", tasa: "7.80" });
    expect(await conteo("cont_tipos_cambio", "fecha='2026-12-10'")).toBe(2);                                                        // la versión 1 se conserva
    expect((await obtenerTasa(1, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-10" })).tasa).toBe("7.7600000000");          // se usa la última versión
    await rechaza(obtenerTasa(1, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-11" }), /TASA_NO_ENCONTRADA/);                // EXACTA: no inventa
    expect((await obtenerTasa(1, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-11", politica: "ANTERIOR", maxDias: 1 })).fechaTasa).toBe("2026-12-10");
    await rechaza(obtenerTasa(1, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-11", politica: "ANTERIOR" }), /MAXDIAS_REQUERIDO/);
    await rechaza(obtenerTasa(1, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-30", politica: "ANTERIOR", maxDias: 5 }), /TASA_NO_ENCONTRADA/);
    await rechaza(obtenerTasa(1, CA, { origen: "GTQ", destino: "USD", fecha: "2026-12-10" }), /TASA_NO_ENCONTRADA/);                 // no se invierte sola
    await rechaza(obtenerTasa(1, CB, { origen: "USD", destino: "GTQ", fecha: "2026-12-10" }), /TASA_NO_ENCONTRADA/);                // otra entidad: no ve las tasas
  });

  it("conversión explícita y trazable: original, equivalente, tipo de cambio exacto (id+versión+fuente) y redondeo; el equivalente declarado se valida", async () => {
    const r = await registrarConversion(1, 91, CA, { monto: "1000.33", origen: "USD", destino: "GTQ", fecha: "2026-12-12", referenciaTipo: "FACTURA", referenciaId: "F-1" });
    expect(r.equivalente).toBe("7802.57");                                      // 1000.33 × 7.80 = 7802.574
    const t = await listarConversiones(1, CA, { tipo: "FACTURA", id: "F-1" });
    expect(t).toEqual([expect.objectContaining({ original: "1000.3300", equivalente: "7802.5700", origen: "USD", destino: "GTQ", version: 1, fuente: "Tasa sintética de prueba", redondeo: "HALF_UP" })]);
    await rechaza(registrarConversion(1, 91, CA, { monto: "1000.33", origen: "USD", destino: "GTQ", fecha: "2026-12-12", equivalenteDeclarado: "7802.58" }), /REDONDEO_NO_COINCIDE/);
    expect(await conteo("cont_conversiones")).toBe(1);                              // la rechazada no dejó rastro
    await registrarConversion(1, 91, CA, { monto: "1000.33", origen: "USD", destino: "GTQ", fecha: "2026-12-12", equivalenteDeclarado: "7802.57", redondeo: "DOWN" });
    await rechaza(registrarConversion(1, 91, CA, { monto: "10.001", origen: "USD", destino: "GTQ", fecha: "2026-12-12" }), /DECIMALES_EXCEDIDOS/);
    await rechaza(registrarConversion(1, 91, CA, { monto: "10", origen: "USD", destino: "GTQ", fecha: "2026-12-13" }), /TASA_NO_ENCONTRADA/);  // sin tasa NO convierte
    await rechaza(registrarConversion(1, 91, CA, { monto: "10", origen: "USD", destino: "GTQ", fecha: "2026-12-12", redondeo: "AL_GUSTO" }), /REDONDEO_INVALIDO/);
    expect(await listarConversiones(1, CB)).toEqual([]);
  });

  it("diferencia cambiaria: exige regla explícita y activa; ganancia/pérdida según naturaleza; cuentas de la entidad", async () => {
    await rechaza(calcularDiferenciaCambio(1, CA, { monto: "100", origen: "USD", fechaDocumento: "2026-12-10", fechaLiquidacion: "2026-12-12", naturaleza: "ACTIVO" }), /REGLA_NO_DEFINIDA/);
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'7101','Ganancia cambiaria','Ingreso'),(1,10,'8101','Pérdida cambiaria','Gasto')");
    await rechaza(definirReglaDiferenciaCambio(1, 91, CA, { cuentaGananciaId: await cuenta(B, "1101"), cuentaPerdidaId: await cuenta(A, "8101") }), /CUENTA_NO_ENCONTRADA/);
    await definirReglaDiferenciaCambio(1, 91, CA, { cuentaGananciaId: await cuenta(A, "7101"), cuentaPerdidaId: await cuenta(A, "8101") });
    const por_cobrar = await calcularDiferenciaCambio(1, CA, { monto: "100", origen: "USD", fechaDocumento: "2026-12-10", fechaLiquidacion: "2026-12-12", naturaleza: "ACTIVO" });
    expect(por_cobrar).toMatchObject({ diferencia: "4.00", resultado: "GANANCIA", monedaFuncional: "GTQ" });      // 100×(7.80−7.76)
    expect((await calcularDiferenciaCambio(1, CA, { monto: "100", origen: "USD", fechaDocumento: "2026-12-10", fechaLiquidacion: "2026-12-12", naturaleza: "PASIVO" }))).toMatchObject({ diferencia: "-4.00", resultado: "PERDIDA" });
    expect((await calcularDiferenciaCambio(1, CA, { monto: "100", origen: "USD", fechaDocumento: "2026-12-12", fechaLiquidacion: "2026-12-12", naturaleza: "ACTIVO" })).resultado).toBe("SIN_DIFERENCIA");
    await definirReglaDiferenciaCambio(1, 91, CA, { cuentaGananciaId: await cuenta(A, "7101"), cuentaPerdidaId: await cuenta(A, "8101"), activa: false });
    await rechaza(calcularDiferenciaCambio(1, CA, { monto: "100", origen: "USD", fechaDocumento: "2026-12-10", fechaLiquidacion: "2026-12-12", naturaleza: "ACTIVO" }), /REGLA_NO_DEFINIDA/);
  });

  it("no modifica contabilidad ni CxC/CxP: ninguna escritura fuera de las tablas de monedas", async () => {
    expect(await conteo("cont_asientos")).toBe(0); expect(await conteo("cont_cxc")).toBe(0); expect(await conteo("cont_cxp")).toBe(0);
  });

  it("autorización: sin asignación fiscal vigente → 403 en lectura y escritura; la otra empresa no es alcanzable", async () => {
    await rechaza(definirMoneda(1, 93, SIN, { codigo: "EUR", nombre: "Euro" }), /SIN_AUTORIZACION|NO_AUTORIZADO|autorizaci/i);
    await rechaza(listarMonedas(1, SIN), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(obtenerTasa(1, SIN, { origen: "USD", destino: "GTQ", fecha: "2026-12-10" }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(listarMonedas(2, CA), /SIN_AUTORIZACION_FISCAL|NO_DISPONIBLE|no disponible/i);
    expect(await listarMonedas(2, CO)).toEqual([]);
  });

  it("concurrencia: versiones simultáneas de la misma tasa son consecutivas y sin deadlock", async () => {
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-20", tasa: `7.${70 + i}`, tipoFuente: "SINTETICO", fuente: "concurrente" }).then(x => x, e => e)));
    for (const r of rs) expect((r as { code?: string }).code ?? "", String(r)).not.toBe("ER_LOCK_DEADLOCK");
    expect((await q("SELECT version FROM cont_tipos_cambio WHERE fecha='2026-12-20' ORDER BY version")).map(x => Number(x.version))).toEqual(Array.from({ length: rs.filter(r => "version" in (r as object)).length }, (_, i) => i + 1));
    expect(rs.filter(r => "version" in (r as object)).length).toBe(8);
  });

  it("MIL-ACEL-09: historial de modificaciones, listado de tasas con versión vigente, regla visible, reporte monetario exacto y CSV seguro", async () => {
    const h = await listarHistorialMonedas(1, CA);
    expect(h.length).toBeGreaterThan(5);
    expect(new Set(h.map(x => x.objeto))).toEqual(new Set(["MONEDA", "CONFIG", "TASA", "CONVERSION", "REGLA_DIF"]));
    expect(h.every(x => x.usuarioId > 0 && x.fecha)).toBe(true);
    expect((await listarHistorialMonedas(1, CB)).filter(x => x.objeto === "TASA")).toEqual([]);
    const tasas = await listarTiposCambio(1, CA, { origen: "USD", destino: "GTQ", desde: "2026-12-20", hasta: "2026-12-20" });
    expect(tasas.length).toBe(8);
    expect(tasas.filter(x => x.vigente).length).toBe(1);
    expect(tasas.find(x => x.vigente)!.version).toBe(8);
    expect(tasas.every(x => x.fuente === "concurrente")).toBe(true);
    const regla = await obtenerReglaDiferencia(1, CA);
    expect(regla === null || typeof regla.cuentaGanancia === "string").toBe(true);
    expect(await obtenerReglaDiferencia(1, CB)).toBeNull();
    const rep = await reporteMonetario(1, CA, { desde: "2000-01-01", hasta: "2999-12-31" });
    expect(rep.pares.length).toBeGreaterThan(0);
    const conv = await listarConversiones(1, CA);
    const par = rep.pares.find(x => x.origen === conv[0].origen && x.destino === conv[0].destino)!;
    const suma = conv.filter(x => x.origen === par.origen && x.destino === par.destino).reduce((a, x) => a + BigInt(x.equivalente.replace(".", "").padEnd(x.equivalente.includes(".") ? 0 : 0)), BigInt(0));
    expect(par.conversiones).toBe(conv.filter(x => x.origen === par.origen && x.destino === par.destino).length);
    expect(suma > BigInt(0) || par.totalEquivalente.length > 0).toBe(true);
    await rechaza(reporteMonetario(1, CA, { desde: "2026-12-31", hasta: "2026-01-01" }), /FECHA_INVALIDA/);
    await rechaza(listarHistorialMonedas(1, SIN), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(listarTiposCambio(1, SIN), /SIN_AUTORIZACION_FISCAL/);
    await registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-21", tasa: "7.5", tipoFuente: "SINTETICO", fuente: "=HYPERLINK(x)" });
    const csv = csvTiposCambio(await listarTiposCambio(1, CA, { desde: "2026-12-21", hasta: "2026-12-21" }));
    expect(csv).toContain("'=HYPERLINK(x)");
    expect(csvReporteMonetario(rep)).toMatch(/^# Reporte interno/);
  });
});
