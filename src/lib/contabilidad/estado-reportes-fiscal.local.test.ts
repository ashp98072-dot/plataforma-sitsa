import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leerEstadoReportesFiscalTx, registrarEstadoReportesFiscalTx } from "./estado-reportes-fiscal";

const archivo = process.env.MIL_FISCAL_TX_LAB;
let pool: Pool, empresa: number, empresaConReporte: number, actor: number;
describe.skipIf(!archivo)("estado fiscal de Reportes en MariaDB real desechable", { timeout: 30000 }, () => {
  beforeAll(async () => {
    const e = JSON.parse(readFileSync(archivo!, "utf8")) as { db: string; token: string; empresa: number; usuario: number };
    if (!/^rep_sem_arnes_[a-f0-9]{12}$/.test(e.db) || !/^[a-f0-9]{32}$/.test(e.token)) throw new Error("Identidad de laboratorio inválida");
    pool = mysql.createPool({ host: "127.0.0.1", port: 3407, user: "root", password: "", database: e.db, connectionLimit: 2 });
    const [identidad] = await pool.query<RowDataPacket[]>("SELECT VERSION() version,@@datadir datadir,token FROM rep_arnes_identidad");
    if (!String(identidad[0]?.version).startsWith("11.8.9-") || !String(identidad[0]?.datadir).includes("mil-fiscal-tx01-mariadb") || identidad[0]?.token !== e.token) throw new Error("Servidor o base no autorizados");
    for (const sentencia of readFileSync("sql/migrate-2026-12-fiscal-estado-reportes.sql", "utf8").split(";").map(x => x.trim()).filter(Boolean)) await pool.query(sentencia);
    const sufijo = randomUUID().slice(0, 8); const [ins] = await pool.query<ResultSetHeader>("INSERT INTO empresas(codigo,nombre,slug) VALUES(?,?,?)", [`S${sufijo}`, "Empresa sintética", `s-${sufijo}`]);
    empresa = Number(ins.insertId); empresaConReporte = e.empresa; actor = e.usuario;
    await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES(?,?)", [actor, empresa]);
    await pool.query("INSERT INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES(?,?,1),(?,?,1) ON DUPLICATE KEY UPDATE activa=VALUES(activa)", [empresa, actor, empresaConReporte, actor]);
  });
  afterAll(async () => { await pool?.end(); });
  it("sin registro explícito falla cerrado", async () => {
    const c = await pool.getConnection(); try { await c.beginTransaction(); await expect(leerEstadoReportesFiscalTx(c, empresa)).rejects.toMatchObject({ codigo: "NO_VERIFICABLE" }); await c.rollback(); } finally { c.release(); }
  });
  it("registra estado explícito e historial en la misma transacción", async () => {
    const c = await pool.getConnection(); try {
      await c.beginTransaction(); expect(await registrarEstadoReportesFiscalTx(c, { empresaId: empresa, actorId: actor, estado: "DESHABILITADO", versionEsperada: 0, motivo: "Prueba sintética" })).toBe(1); await c.commit();
      const [rows] = await c.query<RowDataPacket[]>("SELECT estado_anterior,estado_nuevo,version,actor_id FROM cont_fiscal_estado_reportes_historial WHERE empresa_id=?", [empresa]);
      expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ estado_anterior: null, estado_nuevo: "DESHABILITADO", version: 1, actor_id: actor });
    } finally { c.release(); }
  });
  it("revierte estado e historial y rechaza versiones antiguas", async () => {
    const c = await pool.getConnection(); try {
      await c.beginTransaction(); await registrarEstadoReportesFiscalTx(c, { empresaId: empresa, actorId: actor, estado: "HABILITADO", versionEsperada: 1, motivo: "Reversión sintética" }); await c.rollback();
      await c.beginTransaction(); expect(await leerEstadoReportesFiscalTx(c, empresa)).toEqual({ estado: "DESHABILITADO", version: 1, integracionAcreditada: false });
      await expect(registrarEstadoReportesFiscalTx(c, { empresaId: empresa, actorId: actor, estado: "HABILITADO", versionEsperada: 0, motivo: "Versión antigua" })).rejects.toMatchObject({ codigo: "CONFLICTO" }); await c.rollback();
      const [rows] = await c.query<RowDataPacket[]>("SELECT id FROM cont_fiscal_estado_reportes_historial WHERE empresa_id=?", [empresa]); expect(rows).toHaveLength(1);
    } finally { c.release(); }
  });
  it("no deshabilita si ya existen reportes o vínculos", async () => {
    const c = await pool.getConnection(); try { await c.beginTransaction(); await expect(registrarEstadoReportesFiscalTx(c, { empresaId: empresaConReporte, actorId: actor, estado: "DESHABILITADO", versionEsperada: 0, motivo: "Prueba sintética" })).rejects.toMatchObject({ codigo: "CONFLICTO" }); await c.rollback(); } finally { c.release(); }
  });
  it("rechaza actores sin autoridad fiscal", async () => {
    const c = await pool.getConnection(); try { await c.beginTransaction(); await expect(registrarEstadoReportesFiscalTx(c, { empresaId: empresa, actorId: 2147483647, estado: "HABILITADO", versionEsperada: 1, motivo: "Intento sintético" })).rejects.toMatchObject({ codigo: "NO_AUTORIZADO" }); await c.rollback(); } finally { c.release(); }
  });
  it("detecta si un estado deshabilitado contradice reportes existentes", async () => {
    const c = await pool.getConnection(); try {
      await c.beginTransaction();
      await c.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES(?, 'DESHABILITADO',1,?)", [empresaConReporte, actor]);
      await expect(leerEstadoReportesFiscalTx(c, empresaConReporte)).rejects.toMatchObject({ codigo: "CONFLICTO" });
      await c.rollback();
    } finally { c.release(); }
  });
});
