import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Connection, type Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const holder = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => holder.pool, query: async (sql: string, params: unknown[] = []) => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  return (await (conexionFiscalActual() ?? holder.pool!).query(sql, params))[0];
} }));
import { conFacturaFiscalConsulta } from "./factura-autorizacion-fiscal";
import { conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { listarFacturas } from "./facturas";
import { exigirAccesoTx } from "./anticipos-lab";
import { query } from "@/lib/db";

const port = Number(process.env.LIQ_TEST_DB_PORT ?? 0);
const database = `fact_fiscal_${randomUUID().replaceAll("-", "")}`;
let admin: Connection;
describe.skipIf(!port)("lectura fiscal de factura en MariaDB local", { timeout: 60000 }, () => {
  beforeAll(async () => {
    if (![3399, 3407].includes(port)) throw new Error("Puerto no permitido");
    admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "", multipleStatements: true });
    const [version] = await admin.query<mysql.RowDataPacket[]>("SELECT VERSION() AS v");
    expect(String(version[0].v)).toContain("11.8.9");
    await admin.query(`CREATE DATABASE ${database}`); await admin.query(`USE ${database}`);
    await admin.query(`CREATE TABLE empresas(id INT PRIMARY KEY) ENGINE=InnoDB;
      CREATE TABLE usuarios(id INT PRIMARY KEY,activo TINYINT) ENGINE=InnoDB;
      CREATE TABLE usuario_empresa(empresa_id INT,usuario_id INT,PRIMARY KEY(empresa_id,usuario_id)) ENGINE=InnoDB;
      CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(100),puede_ver TINYINT,puede_editar TINYINT) ENGINE=InnoDB;
      CREATE TABLE cont_entidades(id INT,empresa_id INT,activa TINYINT,PRIMARY KEY(empresa_id,id)) ENGINE=InnoDB;
      CREATE TABLE clientes(id INT PRIMARY KEY,empresa_id INT,nombre VARCHAR(80)) ENGINE=InnoDB;
      CREATE TABLE fact_facturas(id INT PRIMARY KEY,empresa_id INT,entidad_id INT NULL,cliente_id INT,numero_factura VARCHAR(30),fecha_emision DATE,
        monto_total DECIMAL(14,2) DEFAULT 100,estado_admin VARCHAR(20) DEFAULT 'Emitida',observaciones TEXT NULL,creado_por INT DEFAULT 3,
        creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,actualizado_por INT NULL,actualizado_en DATETIME NULL,moneda CHAR(3) DEFAULT 'GTQ',subtotal DECIMAL(14,2) NULL,
        iva_monto DECIMAL(14,2) NULL,porcentaje_iva INT NULL,precio_incluye_iva TINYINT NULL,cliente_nombre_snapshot VARCHAR(100) NULL,
        cliente_nit_snapshot VARCHAR(50) NULL,cliente_direccion_snapshot VARCHAR(100) NULL) ENGINE=InnoDB;
      CREATE TABLE fact_pagos(factura_id INT,monto DECIMAL(14,2),empresa_id INT,fecha_pago DATE) ENGINE=InnoDB;
      CREATE TABLE fact_cobros(id INT PRIMARY KEY,estado VARCHAR(15),fecha_cobro DATE) ENGINE=InnoDB;
      CREATE TABLE fact_cobro_aplicaciones(factura_id INT,monto DECIMAL(14,2),empresa_id INT,cobro_id INT) ENGINE=InnoDB;
      INSERT INTO empresas VALUES(7),(8); INSERT INTO usuarios VALUES(3,1),(4,1);
      INSERT INTO usuario_empresa VALUES(7,3),(7,4),(8,3);
      INSERT INTO usuario_modulo VALUES(3,NULL,'cxc_cobros',1,1);
      INSERT INTO cont_entidades VALUES(1,7,1),(2,7,1),(3,8,1);
      INSERT INTO clientes VALUES(31,7,'Sintético'),(32,8,'Ajeno');
      INSERT INTO fact_facturas(id,empresa_id,entidad_id,cliente_id,numero_factura) VALUES(11,7,1,31,'A'),(12,7,2,31,'B'),(13,8,3,32,'C'),(14,7,NULL,31,'D'),(15,7,1,32,'CLIENTE-AJENO');`);
    for (const f of ["migrate-2026-12-fiscal-fuente-preparada", "migrate-2026-12-fiscal-version-asignacion", "migrate-2026-12-fiscal-permisos-b1"]) await admin.query(readFileSync(`sql/${f}.sql`, "utf8"));
    await admin.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar) VALUES(7,1,3,1,4,1)");
    holder.pool = mysql.createPool({ host: "127.0.0.1", port, user: "root", password: "", database, connectionLimit: 5 });
  });
  afterAll(async () => {
    await holder.pool?.end();
    if (admin) { if (!/^fact_fiscal_[a-f0-9]{32}$/.test(database)) throw Error("Base no desechable"); await admin.query(`DROP DATABASE ${database}`); await admin.end(); }
  });
  it("anticipos de laboratorio usa consulta y gestión fiscal independientes", async () => {
    const c = await holder.pool!.getConnection();
    const actor = { empresaId: 7, usuarioId: 3, usuario: "sintético" };
    try {
      await c.beginTransaction();
      await expect(exigirAccesoTx(c, actor, 1, false)).resolves.toBeUndefined();
      await expect(exigirAccesoTx(c, actor, 1, true)).rejects.toMatchObject({ status: 403 });
      await c.rollback();
    } finally { c.release(); }
  });
  it("comparte la conexión fiscal y termina con un pool de dos conexiones", async () => {
    const anterior = holder.pool!;
    const pequeno = mysql.createPool({ host: "127.0.0.1", port, user: "root", password: "", database, connectionLimit: 2, waitForConnections: true });
    const a = await pequeno.getConnection(), b = await pequeno.getConnection();
    await a.query("SET SESSION innodb_lock_wait_timeout=1"); await b.query("SET SESSION innodb_lock_wait_timeout=1");
    a.release(); b.release(); holder.pool = pequeno;
    let desbloquear!: () => void, avisar!: () => void;
    const listo = new Promise<void>(r => { avisar = r; });
    const puerta = new Promise<void>(r => { desbloquear = r; });
    const solicitud = { empresaId: 7, usuarioId: 3, entidadId: 1 };
    try {
      const primera = conConsultaFiscalB1(solicitud, async () => { avisar(); await puerta; await query("SELECT 1"); return true; });
      await listo;
      const segunda = conConsultaFiscalB1(solicitud, async () => true).catch(() => false);
      await new Promise(r => setTimeout(r, 100));
      desbloquear();
      expect(await segunda).toBe(true);
      expect(await primera).toBe(true);
    } finally { holder.pool = anterior; await pequeno.end(); }
  });
  it("revierte errores y libera la conexión fiscal para la siguiente operación", async () => {
    const solicitud = { empresaId: 7, usuarioId: 3, entidadId: 1 };
    await expect(conConsultaFiscalB1(solicitud, async () => {
      await query("UPDATE fact_facturas SET numero_factura='NO DEBE PERSISTIR' WHERE id=11");
      throw new Error("error sintético");
    })).rejects.toThrow("error sintético");
    const resultado = await conConsultaFiscalB1(solicitud, async () => query<mysql.RowDataPacket[]>("SELECT numero_factura FROM fact_facturas WHERE id=11"));
    expect(resultado[0].numero_factura).toBe("A");
  });
  it("serializa la revocación concurrente y la aplica en la siguiente operación", async () => {
    const solicitud = { empresaId: 7, usuarioId: 3, entidadId: 1 };
    let avisar!: () => void, terminar!: () => void;
    const dentro = new Promise<void>(r => { avisar = r; });
    const puerta = new Promise<void>(r => { terminar = r; });
    const lectura = conConsultaFiscalB1(solicitud, async () => { avisar(); await puerta; return query("SELECT 1"); });
    await dentro;
    let revocada = false;
    const revocacion = admin.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3").then(() => { revocada = true; });
    try {
      await new Promise(r => setTimeout(r, 100));
      expect(revocada).toBe(false);
    } finally { terminar(); }
    await lectura;
    await revocacion;
    await expect(conConsultaFiscalB1(solicitud, async () => true)).rejects.toThrow();
    await admin.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3");
  });
  it("protege relaciones por usuario, empresa, entidad y revocación", async () => {
    const leer = vi.fn().mockResolvedValue("dato permitido");
    expect(await conFacturaFiscalConsulta({ empresaId: 7, usuarioId: 3, facturaId: 11 }, leer)).toBe("dato permitido");
    for (const ambito of [{ empresaId: 7, usuarioId: 3, facturaId: 12 }, { empresaId: 7, usuarioId: 3, facturaId: 13 }, { empresaId: 7, usuarioId: 3, facturaId: 14 }, { empresaId: 7, usuarioId: 4, facturaId: 11 }]) {
      await expect(conFacturaFiscalConsulta(ambito, leer)).rejects.toThrow();
    }
    await admin.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=7 AND entidad_id=1 AND usuario_id=3");
    await expect(conFacturaFiscalConsulta({ empresaId: 7, usuarioId: 3, facturaId: 11 }, leer)).rejects.toThrow();
    expect(leer).toHaveBeenCalledTimes(1);
  });
  it("el listado y su total conservan el mismo alcance sin depender de la página", async () => {
    const primera = await listarFacturas(7, { entidadesPermitidas: [1], page: 1, pageSize: 1 });
    expect(primera.totalReal).toBe(1);
    expect(primera.items.map(f => f.id)).toEqual([11]);
    expect((await listarFacturas(7, { entidadesPermitidas: [1], page: 2, pageSize: 1 })).totalReal).toBe(1);
    expect((await listarFacturas(7, { entidadesPermitidas: [] })).totalReal).toBe(0);
    expect((await listarFacturas(8, { entidadesPermitidas: [1] })).totalReal).toBe(0);
  });
});
