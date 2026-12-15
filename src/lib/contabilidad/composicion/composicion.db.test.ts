import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { crearCentro, listarCentros } from "@/lib/contabilidad/centros-costo/centros";
import { definirMoneda, registrarTipoCambio, listarMonedas } from "@/lib/contabilidad/monedas/monedas";
import { importarLote, previsualizar } from "@/lib/contabilidad/migracion/importador";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { divergenciaAutorizacion, monedasCxpSinCatalogo, ORDEN_BLOQUEOS_GLOBAL } from "./contrato";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `comp_cxp_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Composición con CxC/CxP (MIL-ACEL-09 §5) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-monedas-migrate.sql", "lab-2026-12-migracion-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
    // Réplica mínima del esquema que publica Codex (SHA df061877) SOLO para verificar la composición; no es su código ni su esquema completo.
    await state.pool.query(`CREATE TABLE cont_fiscal_autorizacion_lab (empresa_id INT NOT NULL, entidad_id INT NOT NULL, usuario_id INT NOT NULL, vigente TINYINT NOT NULL DEFAULT 1, actualizado_por INT NULL, PRIMARY KEY (empresa_id, entidad_id, usuario_id)) ENGINE=InnoDB;
      CREATE TABLE cxp_anticipo_lab (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, moneda CHAR(3) NOT NULL, referencia VARCHAR(120) NOT NULL DEFAULT 'x') ENGINE=InnoDB;
      CREATE TABLE usuario_modulo (usuario_id INT NOT NULL, empresa_id INT NULL, modulo VARCHAR(100) NOT NULL, puede_ver TINYINT NOT NULL DEFAULT 1, puede_editar TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB;
      INSERT INTO usuario_modulo VALUES (91,NULL,'cxp_pagos',1,1),(92,NULL,'cxp_pagos',1,1);`);
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^comp_cxp_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const asig = (u: number, c: number, g: number, a: number) => state.pool!.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,?,1,92,?,?,?) ON DUPLICATE KEY UPDATE vigente=1,puede_consultar=VALUES(puede_consultar),puede_gestionar=VALUES(puede_gestionar),puede_aprobar=VALUES(puede_aprobar)", [u, c, g, a]);

  it("contrato: el orden global de bloqueos publicado es el que documenta el código (empresa antes que entidad, autorización antes que período y asiento)", () => {
    const i = (t: string) => ORDEN_BLOQUEOS_GLOBAL.findIndex(x => x.includes(t));
    expect(i("documento")).toBe(0);
    expect(i("empresa")).toBeLessThan(i("entidad")); expect(i("entidad")).toBeLessThan(i("autorización fiscal"));
    expect(i("autorización fiscal")).toBeLessThan(i("período")); expect(i("período")).toBeLessThan(i("asiento"));
  });

  it("autorización: B1 y la autorización sintética de CxP son INDEPENDIENTES; la divergencia se detecta y la baja en B1 corta de inmediato nuestras operaciones aunque CxP siga vigente", async () => {
    await asig(91, 1, 1, 1);
    await state.pool!.query("INSERT INTO cont_fiscal_autorizacion_lab (empresa_id,entidad_id,usuario_id,vigente) VALUES (1,10,91,1),(1,10,93,1)");   // 93: solo CxP; 91: ambos
    await asig(92, 1, 0, 0);                                                                                                                         // 92: solo consulta en B1, sin CxP
    const d = await divergenciaAutorizacion(1, CA);
    expect(d.cxpLabInstalada).toBe(true);
    expect(d.divergencias).toEqual(expect.arrayContaining([
      expect.objectContaining({ usuarioId: 93, divergencia: "SOLO_CXP_LAB", b1Consulta: false }),
      expect.objectContaining({ usuarioId: 92, divergencia: "SOLO_B1", cxpLabVigente: false })]));
    expect(d.divergencias.find(x => x.usuarioId === 91)).toBeUndefined();
    await rechaza(divergenciaAutorizacion(1, { entidadId: 10, usuarioId: 93, admin: false }), /autorizaci/i);                                        // quien solo tiene CxP no puede ni consultar la divergencia
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE usuario_id=91 AND entidad_id=10");
    await rechaza(crearCentro(1, 91, CA, { codigo: "REV1", nombre: "Revocado" }), /SIN_AUTORIZACION_FISCAL/);
    expect(await conteo("cont_fiscal_autorizacion_lab", "usuario_id=91 AND vigente=1")).toBe(1);                                                    // CxP lab sigue «vigente»: es la brecha que el contrato obliga a cerrar
    expect((await divergenciaAutorizacion(1, { entidadId: 10, usuarioId: 92, admin: false })).divergencias.find(x => x.usuarioId === 91)).toMatchObject({ divergencia: "SOLO_CXP_LAB" });
    await asig(91, 1, 1, 1);
  });

  it("moneda: lo que CxP usa y el catálogo contable no tiene se detecta; no se convierte ni se corrige nada", async () => {
    await definirMoneda(1, 91, CA, { codigo: "GTQ", nombre: "Quetzal", decimales: 2 });
    await state.pool!.query("INSERT INTO cxp_anticipo_lab (empresa_id,entidad_id,moneda) VALUES (1,10,'GTQ'),(1,10,'USD'),(1,11,'EUR')");
    const r = await monedasCxpSinCatalogo(1, CA);
    expect(r.sinCatalogo).toEqual([{ tabla: "cxp_anticipo_lab", moneda: "USD" }]);                  // EUR es de OTRA entidad: no se mezcla
    expect(r.omitidas).toEqual(expect.arrayContaining(["cxp_anticipo_devolucion_lab", "cxp_factura_moneda_lab"]));
    await definirMoneda(1, 91, CA, { codigo: "USD", nombre: "Dólar", decimales: 2 });
    expect((await monedasCxpSinCatalogo(1, CA)).sinCatalogo).toEqual([]);
    expect(await conteo("cxp_anticipo_lab")).toBe(3);                                                // solo lectura
    await rechaza(monedasCxpSinCatalogo(1, { entidadId: 10, usuarioId: 93, admin: false }), /autorizaci/i);
  });

  /** Secuencia de bloqueos del escritor de CxP publicado (anticipos-lab.ts @ df061877) reproducida con SQL: READ COMMITTED; entidad → usuario → usuario_empresa → usuario_modulo → autorización lab (JOIN) → documento. */
  async function escritorCxpEmulado(usuario: number, retencionMs: number) {
    const c = await state.pool!.getConnection();
    try {
      await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED"); await c.beginTransaction();
      await c.query("SELECT id FROM cont_entidades WHERE empresa_id=1 AND id=10 AND activa=1 FOR UPDATE");
      await c.query("SELECT id FROM usuarios WHERE id=? AND activo=1 FOR UPDATE", [usuario]);
      await c.query("SELECT usuario_id FROM usuario_empresa WHERE usuario_id=? AND empresa_id=1 FOR UPDATE", [usuario]);
      await c.query("SELECT puede_ver,puede_editar FROM usuario_modulo WHERE usuario_id=? AND empresa_id IS NULL AND modulo='cxp_pagos' FOR UPDATE", [usuario]);
      await c.query("SELECT a.vigente FROM cont_fiscal_autorizacion_lab a JOIN usuarios u ON u.id=a.usuario_id AND u.activo=1 JOIN usuario_empresa ue ON ue.usuario_id=a.usuario_id AND ue.empresa_id=a.empresa_id JOIN cont_entidades e ON e.empresa_id=a.empresa_id AND e.id=a.entidad_id AND e.activa=1 WHERE a.empresa_id=1 AND a.entidad_id=10 AND a.usuario_id=? FOR UPDATE", [usuario]);
      await c.query("INSERT INTO cxp_anticipo_lab (empresa_id,entidad_id,moneda,referencia) VALUES (1,10,'USD','emulado')");
      await new Promise(r => setTimeout(r, retencionMs));
      await c.commit(); return { ok: true as const };
    } catch (e) { await c.rollback().catch(() => undefined); return { ok: false as const, code: (e as { code?: string }).code ?? String(e) }; } finally { c.release(); }
  }

  it("bloqueos: escritor de CxP (secuencia publicada) mezclado con nuestros lectores y escritores del MISMO usuario no produce denegaciones falsas ni estados parciales; los interbloqueos se clasifican", async () => {
    await state.pool!.query("DELETE FROM cxp_anticipo_lab WHERE referencia='emulado'");
    await asig(91, 1, 1, 1);
    const RONDAS = 12, ok = { cxp: 0, ours: 0 }, conflictos = { cxp: 0, ours: 0 }, otros: string[] = [];
    let nCentros = await conteo("cont_centros_costo");
    for (let r = 0; r < RONDAS; r++) {
      const ops = [
        escritorCxpEmulado(91, 15).then(x => x.ok ? (ok.cxp++, null) : x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_LOCK_WAIT_TIMEOUT" ? (conflictos.cxp++, null) : otros.push("cxp:" + x.code)),
        escritorCxpEmulado(91, 5).then(x => x.ok ? (ok.cxp++, null) : x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_LOCK_WAIT_TIMEOUT" ? (conflictos.cxp++, null) : otros.push("cxp:" + x.code)),
        ...Array.from({ length: 3 }, () => listarCentros(1, CA).then(() => ok.ours++, e => { if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string }).code ?? "")) conflictos.ours++; else otros.push("lector:" + ((e as { codigo?: string }).codigo ?? (e as Error).message)); })),
        listarMonedas(1, CA).then(() => ok.ours++, e => { if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string }).code ?? "")) conflictos.ours++; else otros.push("lector:" + ((e as { codigo?: string }).codigo ?? (e as Error).message)); }),
        crearCentro(1, 91, CA, { codigo: `C${r}`, nombre: `c${r}` }).then(() => { ok.ours++; nCentros++; }, e => { if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string }).code ?? "")) conflictos.ours++; else otros.push("escritor:" + ((e as { codigo?: string }).codigo ?? (e as Error).message)); }),
        registrarTipoCambio(1, 91, CA, { origen: "USD", destino: "GTQ", fecha: "2026-12-10", tasa: `7.${r + 10}`, tipoFuente: "SINTETICO", fuente: "composición" }).then(() => ok.ours++, e => { if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string }).code ?? "")) conflictos.ours++; else otros.push("escritor:" + ((e as { codigo?: string }).codigo ?? (e as Error).message)); }),
      ];
      await Promise.all(ops);
    }
    expect(otros, `resultados inesperados: ${JSON.stringify(otros.slice(0, 5))}`).toEqual([]);          // ninguna denegación falsa (403) ni error distinto de «conflicto»
    expect(conflictos, "con el orden global entidad → autorización NO debe haber conflictos entre el escritor de CxP y nuestras operaciones del mismo usuario").toEqual({ cxp: 0, ours: 0 });
    expect(await conteo("cont_centros_costo")).toBe(nCentros);                                           // cada éxito dejó exactamente su fila; cada conflicto, ninguna
    expect(await conteo("cxp_anticipo_lab", "referencia='emulado'")).toBe(ok.cxp);
    expect((await q("SELECT COUNT(*) n FROM information_schema.innodb_trx WHERE trx_state='LOCK WAIT'"))[0].n).toBe(0);   // nada quedó bloqueado
    process.stderr.write(`[composición] bloqueos ${JSON.stringify({ rondas: RONDAS, ok, conflictos })}\n`);
  }, 120000);

  it("período cerrado: la migración rechaza fechas de períodos cerrados en la vista previa y no escribe; un lote válido se importa en Borrador (sin contabilizar)", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'9001','Prueba','Activo'),(1,10,'9002','Prueba2','Pasivo')");
    const texto = "DOC,FECHA,CTA,DEBE,HABER\nZ1,2026-11-15,9001,10,0\nZ1,2026-11-15,9002,0,10\nZ2,2026-12-15,9001,5,0\nZ2,2026-12-15,9002,0,5\n";
    const p = await previsualizar(1, 91, CA, { formato: "SINT-PARTIDAS-1", texto, mapeo: { documento: "DOC", fecha: "FECHA", cuenta: "CTA", debe: "DEBE", haber: "HABER" } });
    expect(p).toMatchObject({ aceptados: 1, rechazados: 1 });
    expect(await importarLote(1, 91, CA, p.loteId)).toMatchObject({ repetido: false });
    expect(await conteo("cont_asientos", "numero='MIG-Z2' AND estado='Borrador'")).toBe(1);
    expect(await conteo("cont_asientos", "numero='MIG-Z1'")).toBe(0);
    void autorizarFiscalB1Tx;
  });
});
