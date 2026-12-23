import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * MIL-CONSOL-17 P0-B — el puerto compartido de Tesorería (conTxTes con conexión existente) NO delega la autorización fiscal B1 en el llamador:
 * la exige dentro de la MISMA transacción, tras bloquear empresa y entidad. Sin autorización (sin asignación, revocada, otra entidad, otra empresa) → 403 y el llamador revierte TODO.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/puerto-compartido-b1.db.test.ts     (CI: TES_DB_PORT=3411, 11.8.9)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_pb1_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p as never))[0] }));
import { conTxTes } from "./nucleo";

let admin: Connection, pool: Pool;
const amb = (empresaId: number, entidadId: number) => ({ empresaId, entidadId });
const q = async (s: string, a: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, a))[0];

describe.skipIf(!habilitado)("B1 en el puerto compartido de Tesorería / MariaDB desechable", { timeout: 60000 }, () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db}`); await admin.query(`USE ${db}`);
    await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
      CREATE TABLE usuarios(id INT PRIMARY KEY, activo TINYINT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(id INT,empresa_id INT,activa TINYINT NOT NULL,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE marca_efecto(id INT AUTO_INCREMENT PRIMARY KEY, detalle VARCHAR(40)) ENGINE=InnoDB;
      INSERT INTO empresas VALUES(7),(8); INSERT INTO usuarios VALUES(3,1),(4,1),(5,1);
      INSERT INTO usuario_empresa VALUES(7,3),(7,4),(7,5); INSERT INTO cont_entidades VALUES(1,7,1),(2,7,1),(1,8,1);`);
    for (const f of ["fiscal-fuente-preparada", "fiscal-version-asignacion", "fiscal-permisos-b1"]) await admin.query(readFileSync(`sql/migrate-2026-12-${f}.sql`, "utf8"));
    await admin.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES(7,1,3,1,4,1,1,1),(7,1,5,0,4,1,1,1)");
    pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, connectionLimit: 8 }); state.pool = pool;
  });
  afterEach(async () => { delete process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1; await q("DELETE FROM marca_efecto"); });
  afterAll(async () => { await pool?.end(); if (admin) { if (!/^tes_pb1_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const dentro = async (actor: number, a: { empresaId: number; entidadId: number }, extra?: () => Promise<void>) => {
    const c = await pool.getConnection();
    try {
      await c.beginTransaction();
      await c.query("INSERT INTO marca_efecto(detalle) VALUES('antes')");
      await conTxTes(a, { id: actor, usuario: `u${actor}` } as never, async cx => { await cx.query("INSERT INTO marca_efecto(detalle) VALUES('dentro')"); await extra?.(); }, c);
      await c.commit();
    } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  };

  it("usuario con autorización vigente: opera dentro de la transacción del llamador", async () => {
    await dentro(3, amb(7, 1));
    expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(2);
  });
  it.each([["sin asignación", 4, amb(7, 1)], ["asignación revocada", 5, amb(7, 1)], ["otra entidad", 3, amb(7, 2)], ["otra empresa", 3, amb(8, 1)]])("%s: 403 y el llamador revierte TODO", async (_n, u, a) => {
    await expect(dentro(u as number, a as { empresaId: number; entidadId: number })).rejects.toMatchObject({ status: 403 });
    expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(0);
  });
  it("revocación entre dos operaciones: la segunda se rechaza", async () => {
    await dentro(3, amb(7, 1));
    await q("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE usuario_id=3 AND entidad_id=1");
    await expect(dentro(3, amb(7, 1))).rejects.toMatchObject({ status: 403 });
    await q("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE usuario_id=3 AND entidad_id=1");
  });
  it("un fallo posterior dentro del puerto revierte la operación completa del llamador", async () => {
    await expect(dentro(3, amb(7, 1), async () => { throw new Error("fallo posterior"); })).rejects.toThrow("fallo posterior");
    expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(0);
  });
  it("concurrencia: dos llamadores sobre la misma entidad se serializan sin autorizar de más ni perder efectos", async () => {
    const r = await Promise.allSettled([dentro(3, amb(7, 1)), dentro(3, amb(7, 1)), dentro(4, amb(7, 1))]);
    expect(r.filter(x => x.status === "fulfilled").length).toBe(2);
    expect((r[2] as PromiseRejectedResult).reason).toMatchObject({ status: 403 });
    expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(4);
  });
  it("esquema B1 ausente en una instalación consolidada: falla cerrada aunque MIL_PERFIL_RESTRINGIDO_SIN_B1 esté puesta por accidente (producción)", async () => {
    const prev = process.env.NODE_ENV; await admin.query("RENAME TABLE cont_fiscal_asignaciones TO cont_fiscal_asignaciones_x");
    try {
      process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1 = "SI"; (process.env as Record<string, string>).NODE_ENV = "production";
      await expect(dentro(3, amb(7, 1))).rejects.toBeDefined();
      expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(0);
    } finally { (process.env as Record<string, string | undefined>).NODE_ENV = prev; await admin.query("RENAME TABLE cont_fiscal_asignaciones_x TO cont_fiscal_asignaciones"); }
  });
  it("instalación consolidada INCOMPLETA en CI: con la variable puesta y GitHub Actions, si faltan las asignaciones pero existen otras tablas fiscales, NO se omite B1", async () => {
    await admin.query("RENAME TABLE cont_fiscal_asignaciones TO cont_fiscal_asignaciones_x");
    const prev = { ga: process.env.GITHUB_ACTIONS, ci: process.env.CI };
    try {
      process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1 = "SI"; process.env.GITHUB_ACTIONS = "true"; process.env.CI = "true";
      await expect(dentro(3, amb(7, 1))).rejects.toBeDefined();   // hay cont_fiscal_autoridades: instalación consolidada, no un esquema mínimo de prueba
      expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(0);
      await admin.query("RENAME TABLE cont_fiscal_autoridades TO cont_fiscal_autoridades_x"); await admin.query("RENAME TABLE cont_fiscal_eventos TO cont_fiscal_eventos_x");
      await admin.query("RENAME TABLE cont_fiscal_estado_reportes TO cont_fiscal_estado_reportes_x").catch(() => undefined);
      await dentro(3, amb(7, 1));   // esquema mínimo sin NINGUNA tabla fiscal: el perfil restringido sí aplica
      expect((await q("SELECT COUNT(*) n FROM marca_efecto"))[0].n).toBe(2);
    } finally {
      for (const [a, b] of [["cont_fiscal_autoridades_x", "cont_fiscal_autoridades"], ["cont_fiscal_eventos_x", "cont_fiscal_eventos"], ["cont_fiscal_estado_reportes_x", "cont_fiscal_estado_reportes"]]) await admin.query(`RENAME TABLE ${a} TO ${b}`).catch(() => undefined);
      await admin.query("RENAME TABLE cont_fiscal_asignaciones_x TO cont_fiscal_asignaciones"); process.env.GITHUB_ACTIONS = prev.ga; process.env.CI = prev.ci;
    }
  });
});
