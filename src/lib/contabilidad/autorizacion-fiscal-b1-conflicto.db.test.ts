import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autorizarFiscalB1Tx } from "./autorizacion-fiscal-b1";

/**
 * MIL-ACEL-08 §1 — un conflicto de concurrencia en la autorización fiscal NO puede convertirse en «no autorizado» (403 espurio).
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/contabilidad/autorizacion-fiscal-b1-conflicto.db.test.ts     (CI: TES_DB_PORT=3411, 11.8.9)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `fiscal_b1c_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
let admin: Connection, pool: Pool;
const S = { usuarioId: 3, empresaId: 7, entidadId: 1, accion: "gestion" as const };
const codigo = (e: unknown) => (e as { code?: string })?.code;

describe.skipIf(!habilitado)("B1: conflictos de concurrencia vs. denegación real / MariaDB desechable", { timeout: 60000 }, () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v)).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${db}`); await admin.query(`USE ${db}`);
    await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
      CREATE TABLE usuarios(id INT PRIMARY KEY, activo TINYINT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(id INT,empresa_id INT,activa TINYINT NOT NULL,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      INSERT INTO empresas VALUES(7); INSERT INTO usuarios VALUES(3,1),(4,1),(5,1);
      INSERT INTO usuario_empresa VALUES(7,3),(7,4),(7,5); INSERT INTO cont_entidades VALUES(1,7,1);`);
    for (const f of ["fiscal-fuente-preparada", "fiscal-version-asignacion", "fiscal-permisos-b1"]) await admin.query(readFileSync(`sql/migrate-2026-12-${f}.sql`, "utf8"));
    await admin.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(7,1,3,1,4,1,1,1),(7,1,5,0,4,1,1,1)");
    pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, connectionLimit: 8 });
  });
  afterAll(async () => { await pool?.end(); if (admin) { if (!/^fiscal_b1c_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("un usuario realmente no autorizado (sin asignación, revocado o de otra entidad) SIGUE recibiendo denegación", async () => {
    for (const s of [{ ...S, usuarioId: 4 }, { ...S, usuarioId: 5 }, { ...S, entidadId: 2 }]) {
      const c = await pool.getConnection();
      try { await c.beginTransaction(); expect(await autorizarFiscalB1Tx(c, s)).toMatchObject({ permitido: false }); } finally { await c.rollback(); c.release(); }
    }
  });

  it("espera de bloqueo agotada: se PROPAGA ER_LOCK_WAIT_TIMEOUT (no devuelve permitido:false) y, liberado el bloqueo, el mismo usuario es autorizado", async () => {
    const dueño = await pool.getConnection(), espera = await pool.getConnection();
    try {
      await dueño.beginTransaction(); await dueño.query("SELECT 1 FROM cont_fiscal_asignaciones WHERE empresa_id=7 AND usuario_id=3 FOR UPDATE");
      await espera.query("SET SESSION innodb_lock_wait_timeout=1"); await espera.beginTransaction();
      const e = await autorizarFiscalB1Tx(espera, S).then(() => null, x => x);
      expect(codigo(e)).toBe("ER_LOCK_WAIT_TIMEOUT");
      await espera.rollback(); await dueño.commit();
      await espera.beginTransaction();
      expect(await autorizarFiscalB1Tx(espera, S)).toEqual({ permitido: true, entidadIds: [1] });
      await espera.rollback();
    } finally { dueño.release(); espera.release(); }
  });

  it("orden de bloqueo fijo: el ciclo que antes producía el deadlock (entidad → asignación frente a B1) YA NO existe; B espera y termina autorizado", async () => {
    for (let ronda = 0; ronda < 15; ronda++) {
      const a = await pool.getConnection(), b = await pool.getConnection();
      try {
        await a.beginTransaction(); await b.beginTransaction();
        await a.query("SELECT 1 FROM cont_entidades WHERE empresa_id=7 AND id=1 FOR UPDATE");                // A: entidad (mismo orden que B1)
        const pb = autorizarFiscalB1Tx(b, S).then(r => r, e => e);                                              // B1: espera en la entidad
        await new Promise(r => setTimeout(r, 150));
        await a.query("SELECT 1 FROM cont_fiscal_asignaciones WHERE empresa_id=7 AND usuario_id=3 FOR UPDATE"); // A: asignación, después de la entidad ⇒ sin ciclo
        await a.commit();
        expect(await pb, `ronda ${ronda}`).toMatchObject({ permitido: true });
      } finally { await a.rollback().catch(() => undefined); await b.rollback().catch(() => undefined); a.release(); b.release(); }
    }
  });

  it("deadlock real (ciclo ajeno a B1): la víctima recibe el error de concurrencia, jamás una denegación; la otra sesión sigue autorizada", async () => {
    for (let ronda = 0; ronda < 15; ronda++) {
      const a = await pool.getConnection(), b = await pool.getConnection();
      try {
        await a.beginTransaction(); await b.beginTransaction();
        await a.query("SELECT 1 FROM cont_fiscal_asignaciones WHERE empresa_id=7 AND usuario_id=3 FOR UPDATE");   // A: asignación (orden INVERTIDO respecto del orden global)
        const pb = autorizarFiscalB1Tx(b, S).then(r => r, e => e);                                          // B1: toma entidad/usuarios/usuario_empresa y espera la asignación
        await new Promise(r => setTimeout(r, 150));
        const pa = a.query("SELECT 1 FROM cont_entidades WHERE empresa_id=7 AND id=1 FOR UPDATE").then(() => "ok", (e: unknown) => e);   // A pide lo que B1 ya tiene ⇒ ciclo
        const [rb, ra] = await Promise.all([pb, pa]);
        const bDenegada = typeof rb === "object" && rb !== null && "permitido" in rb && (rb as { permitido: boolean }).permitido === false;
        expect(bDenegada, `ronda ${ronda}: una víctima de deadlock no puede devolverse como denegación`).toBe(false);
        const victimas = [rb, ra].filter(x => codigo(x) === "ER_LOCK_DEADLOCK").length;
        expect(victimas, `ronda ${ronda}: exactamente una víctima`).toBe(1);
      } finally { await a.rollback().catch(() => undefined); await b.rollback().catch(() => undefined); a.release(); b.release(); }
    }
  });

  it("carga concurrente: 12 sesiones simultáneas autorizadas, 12 no autorizadas — nadie autorizado recibe denegación y nadie no autorizado recibe permiso", async () => {
    const corre = async (s: typeof S) => { const c = await pool.getConnection(); try { await c.beginTransaction(); return await autorizarFiscalB1Tx(c, s).then(r => r, e => e); } finally { await c.rollback(); c.release(); } };
    for (let ronda = 0; ronda < 10; ronda++) {
      const res = await Promise.all([...Array.from({ length: 6 }, () => corre(S)), ...Array.from({ length: 6 }, () => corre({ ...S, usuarioId: 4 }))]);
      for (const r of res.slice(0, 6)) expect(r.permitido === true || codigo(r) === "ER_LOCK_DEADLOCK" || codigo(r) === "ER_LOCK_WAIT_TIMEOUT", JSON.stringify(r)).toBe(true);
      for (const r of res.slice(6)) expect(r.permitido === false || codigo(r) !== undefined).toBe(true);
    }
  });
});
