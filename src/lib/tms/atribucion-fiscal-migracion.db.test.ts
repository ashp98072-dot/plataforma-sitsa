import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asignarEntidadFiscalViajeTx, autorizarViajeFiscalTx } from "./atribucion-fiscal-viaje";

const port = Number(process.env.LIQ_TEST_DB_PORT ?? 0);
const nombre = `viaje_fiscal_${randomUUID().replaceAll("-", "")}`;
let db: Connection;

describe.skipIf(!port)("migración aditiva de atribución fiscal del viaje", { timeout: 60000 }, () => {
  beforeAll(async () => {
    if (![3399, 3407].includes(port)) throw new Error("Puerto de laboratorio no permitido");
    db = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", multipleStatements: true });
    const [version] = await db.query<RowDataPacket[]>("SELECT VERSION() AS version");
    expect(String(version[0].version)).toContain("11.8.9");
    await db.query(`CREATE DATABASE ${nombre}`);
    await db.query(`USE ${nombre}`);
    await db.query(`CREATE TABLE usuarios(id INT PRIMARY KEY, activo TINYINT) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(empresa_id INT, usuario_id INT, PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(id INT, empresa_id INT, activa TINYINT, PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE tms_clientes(id INT, empresa_id INT, PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE tms_planes_viaje(id INT, empresa_id INT, cliente_id INT, codigo VARCHAR(80), estado VARCHAR(40), PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE cont_fiscal_asignaciones(empresa_id INT, entidad_id INT, usuario_id INT, vigente TINYINT, puede_gestionar TINYINT, PRIMARY KEY(empresa_id,entidad_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE fact_factura_viajes(plan_id INT) ENGINE=InnoDB;
      CREATE TABLE fact_factura_viajes_anuladas(plan_id INT) ENGINE=InnoDB;
      CREATE TABLE rep_reporte_lineas(id INT PRIMARY KEY,empresa_id INT,plan_id INT,vigente TINYINT,KEY(empresa_id,plan_id)) ENGINE=InnoDB;
      INSERT INTO usuarios VALUES(3,1);
      INSERT INTO usuario_empresa VALUES(7,3);
      INSERT INTO cont_entidades VALUES(1,7,1),(2,7,1),(3,8,1);
      INSERT INTO tms_clientes VALUES(11,7),(12,8);
      INSERT INTO cont_fiscal_asignaciones VALUES(7,1,3,1,1),(7,2,3,1,1);
      INSERT INTO tms_planes_viaje VALUES(1,7,11,'HISTORICO','Programado'),(2,8,12,'OTRO','Programado');`);
    const migracion = readFileSync("sql/migrate-2026-12-tms-atribucion-fiscal.sql", "utf8");
    await db.query(migracion);
    await db.query(migracion);
  });
  afterAll(async () => {
    if (db) {
      if (!/^viaje_fiscal_[a-f0-9]{32}$/.test(nombre)) throw new Error("Base no desechable");
      await db.query(`DROP DATABASE IF EXISTS ${nombre}`);
      await db.end();
    }
  });
  it("conserva viajes históricos sin atribuir y permite avanzar su estado operativo", async () => {
    await db.query("UPDATE tms_planes_viaje SET estado='Cerrado' WHERE empresa_id=7 AND id=1");
    const [rows] = await db.query<RowDataPacket[]>("SELECT entidad_fiscal_id, estado FROM tms_planes_viaje WHERE empresa_id=7 AND id=1");
    expect(rows[0]).toMatchObject({ entidad_fiscal_id: null, estado: "Cerrado" });
  });
  it("impide atribuir una entidad de otra empresa", async () => {
    await expect(db.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=3 WHERE empresa_id=7 AND id=1")).rejects.toThrow();
    await db.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=1 WHERE empresa_id=7 AND id=1");
  });
  it("exige que el vínculo explícito cliente–entidad pertenezca a la empresa", async () => {
    await expect(db.query("INSERT INTO tms_cliente_entidad_fiscal VALUES(7,11,3,1)")).rejects.toThrow();
    await expect(db.query("INSERT INTO tms_cliente_entidad_fiscal VALUES(7,12,1,1)")).rejects.toThrow();
    await db.query("INSERT INTO tms_cliente_entidad_fiscal VALUES(7,11,1,1)");
  });
  it("exige un cambio real, motivo y referencias del mismo ámbito en el historial", async () => {
    const insertar = (anterior: number | null, nueva: number | null, motivo: string) => db.query(
      "INSERT INTO tms_viaje_atribucion_fiscal_historial(empresa_id,plan_id,entidad_anterior_id,entidad_nueva_id,motivo,usuario_id) VALUES(7,1,?,?,?,3)", [anterior, nueva, motivo]);
    await expect(insertar(null, null, "sin cambio")).rejects.toThrow();
    await expect(insertar(null, 1, " ")).rejects.toThrow();
    await expect(insertar(1, 3, "ajuste")).rejects.toThrow();
    await insertar(null, 1, "asignación sintética");
    const [rows] = await db.query<RowDataPacket[]>("SELECT entidad_anterior_id,entidad_nueva_id,motivo,usuario_id,creado_en FROM tms_viaje_atribucion_fiscal_historial");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entidad_anterior_id: null, entidad_nueva_id: 1, usuario_id: 3 });
    expect(rows[0].creado_en).toBeTruthy();
  });
  it("asigna y revierte conjuntamente el viaje y su historial", async () => {
    await db.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=NULL WHERE empresa_id=7 AND id=1");
    await db.beginTransaction();
    await asignarEntidadFiscalViajeTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, entidadId: 1, motivo: "clasificación" });
    const [durante] = await db.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=7 AND id=1");
    expect(durante[0].entidad_fiscal_id).toBe(1);
    await db.rollback();
    const [despues] = await db.query<RowDataPacket[]>("SELECT entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=7 AND id=1");
    expect(despues[0].entidad_fiscal_id).toBeNull();
    const [historial] = await db.query<RowDataPacket[]>("SELECT id FROM tms_viaje_atribucion_fiscal_historial WHERE motivo='clasificación'");
    expect(historial).toHaveLength(0);
  });
  it("exige autorización sobre entidad anterior y nueva y vínculo vigente", async () => {
    const asignar = (entidadId: number) => asignarEntidadFiscalViajeTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, entidadId, motivo: "reclasificación" });
    await db.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=1 WHERE empresa_id=7 AND id=1");
    await db.query("INSERT INTO tms_cliente_entidad_fiscal VALUES(7,11,2,1)");
    await db.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3");
    await db.beginTransaction();
    await expect(asignar(2)).rejects.toMatchObject({ status: 403 });
    await db.rollback();
    await db.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3");
    await db.query("UPDATE tms_cliente_entidad_fiscal SET vigente=0 WHERE empresa_id=7 AND cliente_id=11 AND entidad_id=2");
    await db.beginTransaction();
    await expect(asignar(2)).rejects.toMatchObject({ status: 409 });
    await db.rollback();
    await db.query("UPDATE tms_cliente_entidad_fiscal SET vigente=1 WHERE empresa_id=7 AND cliente_id=11 AND entidad_id=2");
  });
  it("valida autorización y relación cliente–entidad para consultar la atribución", async () => {
    const leer = () => autorizarViajeFiscalTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, accion: "gestion" });
    await db.beginTransaction();
    await expect(leer()).resolves.toEqual({ entidadId: 1, clienteId: 11 });
    await db.rollback();
    await db.query("UPDATE tms_cliente_entidad_fiscal SET vigente=0 WHERE empresa_id=7 AND cliente_id=11 AND entidad_id=1");
    await db.beginTransaction();
    await expect(leer()).rejects.toMatchObject({ status: 403 });
    await db.rollback();
    await db.query("UPDATE tms_cliente_entidad_fiscal SET vigente=1 WHERE empresa_id=7 AND cliente_id=11 AND entidad_id=1");
  });
  it("bloquea cambios vinculados a facturas y reportes económicos", async () => {
    const asignar = () => asignarEntidadFiscalViajeTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, entidadId: 2, motivo: "reclasificación" });
    await db.query("INSERT INTO fact_factura_viajes_anuladas VALUES(1)");
    await db.beginTransaction();
    await expect(asignar()).rejects.toMatchObject({ status: 409 });
    await db.rollback();
    await db.query("DELETE FROM fact_factura_viajes_anuladas WHERE plan_id=1");
    await db.query("INSERT INTO rep_reporte_lineas VALUES(1,7,1,1)");
    await db.beginTransaction();
    await expect(asignar()).rejects.toMatchObject({ status: 409 });
    await db.rollback();
  });
  it("serializa una revocación con la asignación activa", async () => {
    await db.query("DELETE FROM rep_reporte_lineas WHERE id=1");
    const segunda = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", database: nombre });
    try {
      await db.beginTransaction();
      await asignarEntidadFiscalViajeTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, entidadId: 2, motivo: "prueba concurrente" });
      let revocada = false;
      const revocacion = segunda.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=2 AND usuario_id=3").then(() => { revocada = true; });
      try {
        await new Promise(r => setTimeout(r, 100));
        expect(revocada).toBe(false);
      } finally { await db.commit(); }
      await revocacion;
      await db.beginTransaction();
      await expect(autorizarViajeFiscalTx(db as unknown as PoolConnection, { empresaId: 7, usuarioId: 3, planId: 1, accion: "gestion" })).rejects.toMatchObject({ status: 403 });
      await db.rollback();
    } finally { await segunda.end(); }
  });
});
