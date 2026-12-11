import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autorizarFiscalB1Tx } from "./autorizacion-fiscal-b1";

const port = Number(process.env.LIQ_TEST_DB_PORT ?? 0);
const nombre = `fiscal_b1_${randomUUID().replaceAll("-", "")}`;
let admin: Connection;
let pool: Pool;
const req = { usuarioId: 3, empresaId: 7, accion: "consulta" as const };

describe.skipIf(!port)("proveedor fiscal B1: MariaDB desechable", { timeout: 60000 }, () => {
  beforeAll(async () => {
    if (![3399, 3407].includes(port)) throw new Error("Puerto de laboratorio no permitido");
    admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", multipleStatements: true });
    const [v] = await admin.query<RowDataPacket[]>("SELECT VERSION() AS version");
    expect(String(v[0].version)).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${nombre}`);
    await admin.query(`USE ${nombre}`);
    await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
      CREATE TABLE usuarios(id INT PRIMARY KEY, activo TINYINT NOT NULL) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(id INT,empresa_id INT,activa TINYINT NOT NULL,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      INSERT INTO empresas VALUES(7),(8); INSERT INTO usuarios VALUES(3,1),(4,1);
      INSERT INTO usuario_empresa VALUES(7,3),(7,4),(8,3);
      INSERT INTO cont_entidades VALUES(1,7,1),(2,7,1),(3,8,1);`);
    await admin.query(readFileSync("sql/migrate-2026-12-fiscal-fuente-preparada.sql", "utf8"));
    await admin.query(readFileSync("sql/migrate-2026-12-fiscal-version-asignacion.sql", "utf8"));
    await admin.query(readFileSync("sql/migrate-2026-12-fiscal-permisos-b1.sql", "utf8"));
    await admin.query(`INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar)
      VALUES(7,1,3,1,4,1,0,0),(7,2,3,1,4,1,1,0),(8,3,3,1,4,0,0,1)`);
    pool = mysql.createPool({ host: "127.0.0.1", port, user: "root", password: "", database: nombre, connectionLimit: 4 });
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) { if (!/^fiscal_b1_[a-f0-9]{32}$/.test(nombre)) throw Error("Base no desechable"); await admin.query(`DROP DATABASE ${nombre}`); await admin.end(); }
  });
  async function comprobar(s: Parameters<typeof autorizarFiscalB1Tx>[1]) {
    const c = await pool.getConnection();
    try { await c.beginTransaction(); return await autorizarFiscalB1Tx(c, s); }
    finally { await c.rollback(); c.release(); }
  }
  it("separa usuario, empresa, entidad y acciones", async () => {
    expect(await comprobar(req)).toEqual({ permitido: true, entidadIds: [1, 2] });
    expect(await comprobar({ ...req, entidadId: 1, accion: "gestion" })).toMatchObject({ permitido: false });
    expect(await comprobar({ ...req, entidadId: 2, accion: "gestion" })).toEqual({ permitido: true, entidadIds: [2] });
    expect(await comprobar({ ...req, entidadId: 3 })).toMatchObject({ permitido: false });
    expect(await comprobar({ ...req, usuarioId: 4 })).toMatchObject({ permitido: false });
    expect(await comprobar({ ...req, empresaId: 8, accion: "aprobacion" })).toEqual({ permitido: true, entidadIds: [3] });
    expect(await comprobar({ ...req, empresaId: 8 })).toMatchObject({ permitido: false });
  });
  it("serializa la revocación con la operación protegida y la aplica a la siguiente transacción", async () => {
    const lectura: PoolConnection = await pool.getConnection();
    const cambio: PoolConnection = await pool.getConnection();
    try {
      await lectura.beginTransaction();
      expect((await autorizarFiscalB1Tx(lectura, { ...req, entidadId: 1 })).permitido).toBe(true);
      await cambio.beginTransaction();
      let terminada = false;
      const revocar = cambio.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3").then(() => { terminada = true; });
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(terminada).toBe(false);
      await lectura.commit();
      await revocar;
      await cambio.commit();
      expect(await comprobar({ ...req, entidadId: 1 })).toMatchObject({ permitido: false });
    } finally { await lectura.rollback(); await cambio.rollback(); lectura.release(); cambio.release(); }
  });
});
