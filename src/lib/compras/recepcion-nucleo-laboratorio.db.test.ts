import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, execute: vi.fn(), query: vi.fn() }));
import { registrarRecepcionEnLaboratorio } from "./recepcion-nucleo-laboratorio";
const db = `mil04_lab_${randomUUID().replaceAll("-", "")}`;
const op = { empresaId: 1, requerimientoId: 1, lineaId: 1, actorId: 1, version: 1, clave: "clave_real_sintetica_01", hecho: { tipo: "BIEN_ACEPTADO", receptor: "QA", cantidad: "1", unidad: "unidad" } };
let admin: Connection;
beforeAll(async () => {
  if (process.env.MIL04_LAB !== "aislado-3407") throw new Error("SOLO_LABORATORIO");
  process.env.MIL04_DB = db;
  admin = await mysql.createConnection({ host: "127.0.0.1", port: 3407, user: "root", password: "" });
  const [[v]] = await admin.query<RowDataPacket[]>("SELECT VERSION() v"); expect(String(v.v)).toContain("11.8.9");
  await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  state.pool = mysql.createPool({ host: "127.0.0.1", port: 3407, user: "root", password: "", database: db, connectionLimit: 5 });
  for (const sql of ["CREATE TABLE usuarios(id INT PRIMARY KEY) ENGINE=InnoDB", "CREATE TABLE compras_requerimientos(id INT,empresa_id INT,estado VARCHAR(20),version INT,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB", "CREATE TABLE compras_requerimiento_lineas(id INT,empresa_id INT,requerimiento_id INT,PRIMARY KEY(empresa_id,requerimiento_id,id)) ENGINE=InnoDB", "CREATE TABLE auditoria(id INT AUTO_INCREMENT PRIMARY KEY,empresa_id INT,usuario VARCHAR(100),accion VARCHAR(100),modulo VARCHAR(100),detalle TEXT) ENGINE=InnoDB", "INSERT INTO usuarios VALUES(1)", "INSERT INTO compras_requerimientos VALUES(1,1,'Autorizada',1)", "INSERT INTO compras_requerimiento_lineas VALUES(1,1,1)"]) await state.pool.query(sql);
  for (const sql of readFileSync("scripts/prototipos/mil-cont04/migracion-candidata-laboratorio.sql", "utf8").split(";").map(x => x.trim()).filter(Boolean)) await state.pool.query(sql);
}, 60000);
afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^mil04_lab_[a-f0-9]{32}$/.test(db)) throw Error("BD_INVALIDA"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } delete process.env.MIL04_DB; });
it("núcleo usa auditoría real y recupera respuesta perdida tras commit", async () => {
  const first = await registrarRecepcionEnLaboratorio(op);
  const retry = await registrarRecepcionEnLaboratorio(op);
  expect(retry).toEqual({ id: first.id, repetido: true });
  await expect(registrarRecepcionEnLaboratorio({ ...op, hecho: { ...op.hecho, cantidad: "2" } })).rejects.toThrow("IDEMPOTENCIA_CONFLICTO");
  await expect(registrarRecepcionEnLaboratorio({ ...op, hecho: { ...op.hecho, cantidad: "2" }, huella: Buffer.alloc(32) } as never)).rejects.toThrow("ENTRADA_INVALIDA");
  for (const tabla of ["mil04_eventos_lab", "mil04_idempotencia_lab", "auditoria"]) {
    const [[r]] = await state.pool!.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM ${tabla}`); expect(r.n).toBe(1);
  }
});
it("falla de reserva o auditoría revierte el evento y todas las escrituras", async () => {
  for (const tabla of ["mil04_idempotencia_lab", "auditoria"]) {
    await state.pool!.query(`RENAME TABLE ${tabla} TO temporal_test`);
    try { await expect(registrarRecepcionEnLaboratorio({ ...op, clave: `fallo_${tabla}_01` })).rejects.toThrow(); }
    finally { await state.pool!.query(`RENAME TABLE temporal_test TO ${tabla}`); }
    for (const t of ["mil04_eventos_lab", "mil04_idempotencia_lab", "auditoria"]) {
      const [[r]] = await state.pool!.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM ${t}`); expect(r.n).toBe(1);
    }
  }
});
