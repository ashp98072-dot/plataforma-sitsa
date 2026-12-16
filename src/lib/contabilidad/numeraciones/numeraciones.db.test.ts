import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));


import { crearNumeracion, actualizarNumeracion, listarNumeraciones, reservarNumero, reservarNumeroTx, usosDeNumeracion } from "./numeraciones";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `num_lab_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Numeraciones configurables (MIL-ACEL-19 P3) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql", "lab-2026-12-cierre-guarda-migrate.sql", "lab-2026-12-centros-costo-migrate.sql", "lab-2026-12-numeraciones-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^num_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });


  it("crear, listar y validar: código único por entidad, prefijo/relleno, aislamiento por entidad y sin B1", async () => {
    const s = await crearNumeracion(1, 91, "u91", CA, { codigo: "partida-diario", nombre: "Partidas de diario", prefijo: "PD-", relleno: 6 });
    expect(s).toMatchObject({ codigo: "PARTIDA-DIARIO", siguiente: "1", ejemplo: "PD-000001", activa: true });
    await rechaza(crearNumeracion(1, 91, "u91", CA, { codigo: "PARTIDA-DIARIO", nombre: "Otra" }), /CODIGO_DUPLICADO/);
    await rechaza(crearNumeracion(1, 91, "u91", CA, { codigo: "x", nombre: "p", prefijo: "no válido!" }), /CAMPO_INVALIDO/);
    await rechaza(crearNumeracion(1, 91, "u91", CA, { codigo: "x", nombre: "p", relleno: 13 }), /CAMPO_INVALIDO/);
    await crearNumeracion(1, 91, "u91", CB, { codigo: "PARTIDA-DIARIO", nombre: "Partidas B", prefijo: "B-" });   // mismo código en otra entidad: serie independiente
    expect((await listarNumeraciones(1, CA)).map(x => x.codigo)).toEqual(["PARTIDA-DIARIO"]);
    expect((await listarNumeraciones(1, CB))[0].prefijo).toBe("B-");
    await rechaza(listarNumeraciones(1, { entidadId: 10, usuarioId: 93, admin: false }), /SIN_AUTORIZACION_FISCAL/);
    await rechaza(crearNumeracion(1, 93, "u93", { entidadId: 10, usuarioId: 93, admin: false }, { codigo: "Z", nombre: "z" }), /autorización|SIN_AUTORIZACION/);
    await rechaza(listarNumeraciones(2, CA), /./);   // empresa ajena
  });

  it("reservar: secuencial, idempotente por referencia, atómico con la transacción del llamador y aislado por entidad", async () => {
    const a = await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0001"), a2 = await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0001"), b = await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0002");
    expect([a.texto, a.repetido, a2.texto, a2.repetido, b.texto]).toEqual(["PD-000001", false, "PD-000001", true, "PD-000002"]);
    expect((await reservarNumero(1, CB, "PARTIDA-DIARIO", "DOC-0001")).texto).toBe("B-1");           // la serie de otra entidad no se mezcla
    // el llamador deshace → el número se libera (sin huecos por fallos)
    await rechaza(tx(async c => { expect((await reservarNumeroTx(c, 1, CA, "PARTIDA-DIARIO", "DOC-FALLA")).texto).toBe("PD-000003"); throw new Error("fallo del llamador"); }), /fallo del llamador/);
    expect((await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0003")).texto).toBe("PD-000003");
    await rechaza(reservarNumero(1, CA, "NO-EXISTE", "DOC-9999"), /NUMERACION_NO_ENCONTRADA/);
    await rechaza(reservarNumero(1, CA, "PARTIDA-DIARIO", "x"), /REFERENCIA_INVALIDA/);
    await rechaza(reservarNumero(1, { entidadId: 10, usuarioId: 93, admin: false }, "PARTIDA-DIARIO", "DOC-0004"), /autorización|SIN_AUTORIZACION/);
    await rechaza(reservarNumero(2, CA, "PARTIDA-DIARIO", "DOC-0005"), /./);
    expect((await usosDeNumeracion(1, CA, (await listarNumeraciones(1, CA))[0].id)).map(u => u.texto)).toEqual(["PD-000003", "PD-000002", "PD-000001"]);
  });

  it("concurrencia: 20 reservas simultáneas dan números únicos y consecutivos; la misma referencia repetida en paralelo da un solo número", async () => {
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => reservarNumero(1, CA, "PARTIDA-DIARIO", `DOC-C${i}`)));
    const nums = r.map(x => Number(x.numero)).sort((x, y) => x - y);
    expect(new Set(nums).size).toBe(20); expect(nums[0]).toBe(4); expect(nums[19]).toBe(23);
    const mismas = await Promise.all(Array.from({ length: 6 }, () => reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-MISMA")));
    expect(new Set(mismas.map(x => x.numero)).size).toBe(1); expect(mismas.filter(x => !x.repetido).length).toBe(1);
  });

  it("actualizar: nunca reutiliza números; prefijo/relleno solo afectan reservas futuras; los usos son inmutables; desactivar bloquea", async () => {
    const id = (await listarNumeraciones(1, CA))[0].id;
    await rechaza(actualizarNumeracion(1, "u91", CA, id, { siguiente: 10 }), /NUMERO_YA_USADO/);
    const s = await actualizarNumeracion(1, "u91", CA, id, { prefijo: "PDX-", relleno: 3, siguiente: 100 });
    expect(s.ejemplo).toBe("PDX-100");
    expect((await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-NUEVO")).texto).toBe("PDX-100");
    expect((await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0001")).texto).toBe("PD-000001");     // lo ya reservado conserva su texto
    await rechaza(Promise.resolve(q("UPDATE cont_numeraciones_uso_lab SET texto='X' WHERE numero=1")), /inmutables/);
    await rechaza(Promise.resolve(q("DELETE FROM cont_numeraciones_uso_lab WHERE numero=1")), /inmutables/);
    await actualizarNumeracion(1, "u91", CA, id, { activa: false });
    await rechaza(reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-INACTIVA"), /NUMERACION_INACTIVA/);
    expect((await reservarNumero(1, CA, "PARTIDA-DIARIO", "DOC-0001")).repetido).toBe(true);          // idempotencia aun con la serie inactiva
    await rechaza(actualizarNumeracion(1, "u91", CB, id, { nombre: "intruso" }), /NUMERACION_NO_ENCONTRADA/);   // el id de otra entidad no se alcanza
    expect(Number((await q("SELECT COUNT(*) n FROM auditoria WHERE accion LIKE 'numeracion_%'"))[0].n)).toBeGreaterThanOrEqual(4);
  });
});
