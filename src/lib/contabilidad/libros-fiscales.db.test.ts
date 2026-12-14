import { randomUUID } from "node:crypto";
import mysql, { type Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: unknown[] = []) => (await state.pool!.query(s, p))[0] }));
import { libroACsv, libroCompras, libroVentas } from "./libros-fiscales";

/** Libros fiscales (formato interno sintético) contra MariaDB DESECHABLE: TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock | TES_DB_PORT=3411 (CI). */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `libros_${randomUUID().replaceAll("-", "")}`;
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
let admin: mysql.Connection;
const rechaza = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, x => x); expect(e).not.toBeNull(); expect(String((e as Error).message)).toMatch(re); };

describe.skipIf(!habilitado)("Libros fiscales (interno sintético) / MariaDB desechable", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`);
    state.pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, dateStrings: true });
    await state.pool.query(`
      CREATE TABLE fact_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, numero_factura VARCHAR(60) NULL, fecha_emision DATE NULL, estado_admin VARCHAR(10) NOT NULL, cliente_nit_snapshot VARCHAR(40) NULL,
        cliente_nombre_snapshot VARCHAR(250) NULL, moneda CHAR(3) NOT NULL DEFAULT 'GTQ', subtotal DECIMAL(14,2) NULL, iva_monto DECIMAL(14,2) NULL, monto_total DECIMAL(14,2) NOT NULL);
      INSERT INTO fact_facturas (empresa_id,numero_factura,fecha_emision,estado_admin,cliente_nit_snapshot,cliente_nombre_snapshot,subtotal,iva_monto,monto_total) VALUES
        (1,'V-1','2026-11-05','Emitida','1234567-8','Cliente uno',100.00,12.00,112.00),
        (1,'V-2','2026-11-10','Emitida','=CMD()','Cliente, "dos"',0.10,0.01,0.11),
        (1,'V-3','2026-11-12','Anulada','1234567-8','Cliente uno',500.00,60.00,560.00),
        (1,'V-4','2026-11-20','Emitida',NULL,'Sin desglose',NULL,NULL,300.00),
        (1,'V-5','2026-12-02','Emitida','9','Fuera del período',10.00,1.20,11.20),
        (1,NULL,'2026-11-21','Borrador',NULL,NULL,1.00,0.12,1.12),
        (2,'AJ-1','2026-11-06','Emitida','5','Otra empresa',999.00,119.88,1118.88);
      CREATE TABLE compras_proveedores (id INT PRIMARY KEY, empresa_id INT NOT NULL, nit VARCHAR(30) NULL, nombre VARCHAR(200) NOT NULL);
      INSERT INTO compras_proveedores VALUES (1,1,'7654321-0','Proveedor uno'),(2,1,NULL,'Proveedor sin NIT');
      CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, tipo_documento VARCHAR(20) NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL,
        fecha_documento DATE NOT NULL, base_neto DECIMAL(14,2) NOT NULL, iva_monto DECIMAL(14,2) NOT NULL, total_documento DECIMAL(14,2) NOT NULL, estado_admin VARCHAR(12) NOT NULL DEFAULT 'REGISTRADA');
      INSERT INTO cxp_facturas (empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,fecha_documento,base_neto,iva_monto,total_documento,estado_admin) VALUES
        (1,10,1,'FACTURA','A','100','2026-11-03',200.00,24.00,224.00,'REGISTRADA'),
        (1,10,2,'FACTURA_ESPECIAL','','101','2026-11-04',50.00,0.00,50.00,'REGISTRADA'),
        (1,10,1,'FACTURA','A','102','2026-11-05',70.00,8.40,78.40,'ANULADA'),
        (1,11,1,'FACTURA','B','1','2026-11-05',1000.00,120.00,1120.00,'REGISTRADA'),
        (2,10,1,'FACTURA','A','100','2026-11-03',5.00,0.60,5.60,'REGISTRADA');`);
  });
  afterAll(async () => { await state.pool?.end(); if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  it("ventas: solo la empresa y el período, anuladas en cero, sin desglose marcado y sin sumar bases inventadas", async () => {
    const l = await libroVentas(1, "2026-11-01", "2026-11-30");
    expect(l.formato).toBe("INTERNO-SINTETICO-1"); expect(l.aviso).toMatch(/NO es ASISTE LIBROS/);
    expect(l.lineas.map(x => x.documento)).toEqual(["V-1", "V-2", "V-3", "V-4"]);                       // sin borrador, sin otro mes, sin otra empresa
    expect(l.lineas[2]).toMatchObject({ base: "0.00", iva: "0.00", total: "0.00", marcas: ["ANULADA"] });
    expect(l.lineas[3].marcas).toEqual(expect.arrayContaining(["SIN_DESGLOSE", "SIN_NIT"]));
    expect(l.totales).toEqual({ base: "100.10", iva: "12.01", total: "412.11", documentos: 4, anuladas: 1, sinDesglose: 1 });   // total incluye la factura sin desglose; base/iva no
    expect((await libroVentas(2, "2026-11-01", "2026-11-30")).lineas.map(x => x.documento)).toEqual(["AJ-1"]);
  });
  it("compras: aislamiento empresa + entidad, factura especial marcada, anulada en cero", async () => {
    const l = await libroCompras(1, 10, "2026-11-01", "2026-11-30");
    expect(l.lineas.map(x => x.documento)).toEqual(["A-100", "101", "A-102"]);
    expect(l.lineas[1].marcas).toEqual(expect.arrayContaining(["FACTURA_ESPECIAL", "SIN_NIT"]));
    expect(l.totales).toEqual({ base: "250.00", iva: "24.00", total: "274.00", documentos: 3, anuladas: 1, sinDesglose: 0 });
    expect((await libroCompras(1, 11, "2026-11-01", "2026-11-30")).lineas.map(x => x.documento)).toEqual(["B-1"]);
    expect((await libroCompras(2, 11, "2026-11-01", "2026-11-30")).lineas).toEqual([]);                  // la entidad 11 no es de la empresa 2
  });
  it("valida el período y el CSV neutraliza fórmulas y comillas", async () => {
    await rechaza(libroVentas(1, "2026-02-30", "2026-03-01"), /inválida/);
    await rechaza(libroVentas(1, "2026-12-01", "2026-11-01"), /posterior/);
    await rechaza(libroVentas(1, "2025-01-01", "2026-12-31"), /366/);
    const csv = libroACsv(await libroVentas(1, "2026-11-01", "2026-11-30"));
    expect(csv.split("\n")[0]).toMatch(/^# Formato interno sintético: NO es ASISTE LIBROS/);
    expect(csv).toContain("'=CMD()");                       // no se interpreta como fórmula
    expect(csv).toContain('"Cliente, ""dos"""');
    expect(csv).toContain("TOTAL,4 documentos,,,,100.10,12.01,412.11");
  });
});
