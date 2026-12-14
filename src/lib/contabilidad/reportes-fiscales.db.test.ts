import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { libroVentasEntidad, libroComprasEntidad, resumenIva, retencionesIva, conciliacionDocumentoPartida, csvRetenciones, csvConciliacion } from "./reportes-fiscales";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `rep_fisc_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Reportes fiscales por entidad (MIL-ACEL-08 §7) / MariaDB desechable", () => {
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
    for (const f of ["lab-2026-12-estados-cierre-migrate.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^rep_fisc_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const SIN = { entidadId: 10, usuarioId: 93, admin: false };
  let asiento = 0;
  const evento = async (e: number, fid: number, debe: string, estado = "Registrado") => {
    const [a] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, estado) VALUES (1,?,'2026-11-15',?,?)", [e, `RF-${++asiento}`, estado]);
    const c1 = Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='1101'", [e]))[0].id), c2 = Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=? AND codigo='2101'", [e]))[0].id);
    await state.pool!.query("INSERT INTO cont_asiento_detalle (empresa_id, entidad_id, asiento_id, cuenta_id, debe, haber) VALUES (1,?,?,?,?,0),(1,?,?,?,0,?)", [e, a.insertId, c1, debe, e, a.insertId, c2, debe]);
    const [v] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_eventos (empresa_id, entidad_id, factura_id, tipo_evento, asiento_id, clave_evento, huella, fecha_contable, datos_snapshot, creado_por) VALUES (1,?,?, 'FACTURA_EMITIDA', ?, ?, REPEAT('a',64), '2026-11-15', '{\"version\":1}', 91)", [e, fid, a.insertId, `K-${fid}`]);
    return Number(v.insertId);
  };
  const reverso = async (e: number, fid: number, evId: number) => {
    const [a] = await state.pool!.query<mysql.ResultSetHeader>("INSERT INTO cont_asientos (empresa_id, entidad_id, fecha, numero, estado) VALUES (1,?,'2026-11-16',?,'Registrado')", [e, `RF-${++asiento}`]);
    await state.pool!.query("INSERT INTO cont_eventos (empresa_id, entidad_id, factura_id, tipo_evento, asiento_id, clave_evento, huella, fecha_contable, datos_snapshot, creado_por, origen_tipo, origen_id, moneda, reverso_de_id) VALUES (1,?,NULL,'REVERSO',?,?,REPEAT('b',64),'2026-11-16','{\"version\":1}',91,'FACTURA',?, 'GTQ', ?)", [e, a.insertId, `R-${fid}`, fid, evId]);
  };

  it("preparación: documentos de dos entidades y otra empresa", async () => {
    await state.pool!.query(`ALTER TABLE fact_facturas ADD COLUMN numero_factura VARCHAR(60) NULL, ADD COLUMN fecha_emision DATE NULL, ADD COLUMN estado_admin VARCHAR(10) NOT NULL DEFAULT 'Borrador', ADD COLUMN cliente_nit_snapshot VARCHAR(40) NULL, ADD COLUMN cliente_nombre_snapshot VARCHAR(250) NULL,
      ADD COLUMN moneda CHAR(3) NOT NULL DEFAULT 'GTQ', ADD COLUMN subtotal DECIMAL(14,2) NULL, ADD COLUMN iva_monto DECIMAL(14,2) NULL, ADD COLUMN monto_total DECIMAL(14,2) NOT NULL DEFAULT 0, ADD COLUMN retencion_iva_pct TINYINT UNSIGNED NOT NULL DEFAULT 0, ADD COLUMN retencion_iva_monto DECIMAL(14,2) NOT NULL DEFAULT 0`);
    await state.pool!.query(`INSERT INTO fact_facturas (id, empresa_id, entidad_id, numero_factura, fecha_emision, estado_admin, cliente_nit_snapshot, cliente_nombre_snapshot, subtotal, iva_monto, monto_total, retencion_iva_pct, retencion_iva_monto) VALUES
      (1,1,10,'A-1','2026-11-05','Emitida','111','Cliente 1',100.00,12.00,112.00,0,0),
      (2,1,10,'A-2','2026-11-06','Emitida','=222','Cliente 2',200.00,24.00,224.00,15,3.60),
      (3,1,10,'A-3','2026-11-07','Anulada','111','Cliente 1',50.00,6.00,56.00,0,0),
      (4,1,10,'A-4','2026-11-08','Emitida','333','Sin asiento',10.00,1.20,11.20,0,0),
      (5,1,10,'A-5','2026-11-09','Emitida','444','Sin desglose',NULL,NULL,300.00,0,0),
      (6,1,10,'A-6','2026-11-10','Emitida','555','Con diferencia',100.00,12.00,112.00,0,0),
      (7,1,10,'A-7','2026-11-11','Anulada','666','Anulada sin reverso',20.00,2.40,22.40,0,0),
      (8,1,10,'A-8','2026-11-12','Emitida','777','Asiento borrador',10.00,1.20,11.20,0,0),
      (9,1,11,'B-1','2026-11-05','Emitida','999','OTRA ENTIDAD',1000.00,120.00,1120.00,15,18.00),
      (10,1,NULL,'N-1','2026-11-05','Emitida','888','Sin entidad',5.00,0.60,5.60,0,0),
      (11,2,20,'X-1','2026-11-05','Emitida','000','OTRA EMPRESA',7.00,0.84,7.84,0,0),
      (12,1,10,'A-9','2026-12-20','Emitida','1','Fuera de período',1.00,0.12,1.12,0,0)`);
    await state.pool!.query(`CREATE TABLE compras_proveedores (id INT PRIMARY KEY, empresa_id INT NOT NULL, nit VARCHAR(30) NULL, nombre VARCHAR(200) NOT NULL); INSERT INTO compras_proveedores VALUES (1,1,'7654321-0','Proveedor uno');
      CREATE TABLE cxp_facturas (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, proveedor_id INT NOT NULL, tipo_documento VARCHAR(20) NOT NULL, serie VARCHAR(40) NOT NULL DEFAULT '', numero VARCHAR(60) NOT NULL, fecha_documento DATE NOT NULL, base_neto DECIMAL(14,2) NOT NULL, iva_monto DECIMAL(14,2) NOT NULL, total_documento DECIMAL(14,2) NOT NULL, estado_admin VARCHAR(12) NOT NULL DEFAULT 'REGISTRADA');
      INSERT INTO cxp_facturas (empresa_id,entidad_id,proveedor_id,tipo_documento,serie,numero,fecha_documento,base_neto,iva_monto,total_documento,estado_admin) VALUES (1,10,1,'FACTURA','A','100','2026-11-03',200.00,24.00,224.00,'REGISTRADA'),(1,10,1,'FACTURA','A','102','2026-11-05',70.00,8.40,78.40,'ANULADA'),(1,11,1,'FACTURA','B','1','2026-11-05',1000.00,120.00,1120.00,'REGISTRADA')`);
    const e1 = await evento(10, 1, "112.00"), e2 = await evento(10, 2, "224.00"), e3 = await evento(10, 3, "56.00"), e6 = await evento(10, 6, "100.00"), e7 = await evento(10, 7, "22.40"); await evento(10, 8, "11.20", "Borrador");
    await reverso(10, 3, e3); void e1; void e2; void e6; void e7;
  });

  it("libro de ventas por entidad: solo la entidad del ámbito; anuladas en cero; sin desglose no suma; los documentos sin entidad se cuentan aparte", async () => {
    const l = await libroVentasEntidad(1, CA, "2026-11-01", "2026-11-30");
    expect(l.lineas.map(x => x.documento)).toEqual(["A-1", "A-2", "A-3", "A-4", "A-5", "A-6", "A-7", "A-8"]);
    expect(l.totales).toMatchObject({ base: "420.00", iva: "50.40", total: "770.40", anuladas: 2, sinDesglose: 1 });
    expect(l.sinEntidad).toBe(1);
    expect(l.lineas.find(x => x.documento === "A-5")!.marcas).toContain("SIN_DESGLOSE");
    expect((await libroVentasEntidad(1, CB, "2026-11-01", "2026-11-30")).lineas.map(x => x.documento)).toEqual(["B-1"]);
    expect((await libroVentasEntidad(2, CO, "2026-11-01", "2026-11-30")).lineas.map(x => x.documento)).toEqual(["X-1"]);
    await rechaza(libroVentasEntidad(1, CA, "2026-11-01", "2027-12-31"), /366/);
    await rechaza(libroVentasEntidad(1, CA, "2026-13-01", "2026-12-31"), /inválidas/);
  });

  it("libro de compras e IVA: mismo aislamiento; débito − crédito − retenciones con aritmética exacta", async () => {
    expect((await libroComprasEntidad(1, CA, "2026-11-01", "2026-11-30")).lineas.map(x => x.documento)).toEqual(["A-100", "A-102"]);
    const iva = await resumenIva(1, CA, "2026-11-01", "2026-11-30");
    expect(iva.ventas).toEqual({ base: "420.00", iva: "50.40", documentos: 6, sinDesglose: 1 });
    expect(iva.compras).toEqual({ base: "200.00", iva: "24.00", documentos: 1 });
    expect(iva).toMatchObject({ retencionesIvaRecibidas: "3.60", ivaPorPagarAntesDeRetenciones: "26.40", ivaPorPagarDespuesDeRetenciones: "22.80", sinEntidad: 1 });
    expect(iva.aviso).toMatch(/NO es una declaración/);
    expect((await resumenIva(1, CB, "2026-11-01", "2026-11-30")).ivaPorPagarDespuesDeRetenciones).toBe("-18.00");   // B: 120 − 120 (compras B) − 18 retención
  });

  it("retenciones de IVA: solo emitidas de la entidad con retención; CSV sin inyección de fórmulas", async () => {
    const r = await retencionesIva(1, CA, "2026-11-01", "2026-11-30");
    expect(r.lineas).toEqual([expect.objectContaining({ documento: "A-2", retencion: "3.60", porcentaje: 15, facturaId: 2 })]);
    expect(r.total).toBe("3.60");
    expect((await retencionesIva(1, CB, "2026-11-01", "2026-11-30")).total).toBe("18.00");
    const csv = csvRetenciones({ ...r, lineas: [{ ...r.lineas[0], nit: "=CMD()" }] });
    expect(csv).toContain("'=CMD()"); expect(csv.split("\n")[0]).toMatch(/NO es una declaración/);
  });

  it("conciliación documento↔partida: conciliado, sin asiento, asiento no registrado, diferencia de importe, reversada y anulada sin reverso", async () => {
    const c = await conciliacionDocumentoPartida(1, CA, "2026-11-01", "2026-11-30");
    const est = Object.fromEntries(c.lineas.map(l => [l.documento, l.estado]));
    expect(est).toEqual({ "A-1": "CONCILIADO", "A-2": "CONCILIADO", "A-3": "REVERSADA", "A-4": "SIN_ASIENTO", "A-5": "SIN_ASIENTO", "A-6": "DIFERENCIA_IMPORTE", "A-7": "ANULADA_SIN_REVERSO", "A-8": "ASIENTO_NO_REGISTRADO" });
    expect(c.lineas.find(l => l.documento === "A-6")).toMatchObject({ diferencia: "-12.00", totalAsiento: "100.00" });
    expect(c.conciliado).toBe(false);
    expect(c.resumen).toMatchObject({ CONCILIADO: 2, SIN_ASIENTO: 2, REVERSADA: 1 });
    expect(csvConciliacion(c)).toContain("ANULADA_SIN_REVERSO");
    expect((await conciliacionDocumentoPartida(1, CB, "2026-11-01", "2026-11-30")).lineas.map(l => l.documento)).toEqual(["B-1"]);
  });

  it("autorización fiscal: sin asignación vigente → 403 en TODOS los reportes; revocar la asignación corta el acceso; otra empresa inalcanzable", async () => {
    for (const f of [libroVentasEntidad, libroComprasEntidad, resumenIva, retencionesIva, conciliacionDocumentoPartida] as const) await rechaza(f(1, SIN, "2026-11-01", "2026-11-30"), /autorización fiscal/);
    await rechaza(libroVentasEntidad(2, CA, "2026-11-01", "2026-11-30"), /autorización fiscal/);
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=11 AND usuario_id=91");
    await rechaza(retencionesIva(1, CB, "2026-11-01", "2026-11-30"), /autorización fiscal/);
    expect((await retencionesIva(1, CA, "2026-11-01", "2026-11-30")).total).toBe("3.60");
    await state.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=11 AND usuario_id=91");
  });

  it("concurrencia: 20 consultas simultáneas de 4 reportes sin deadlock ni 403 espurio", async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => [libroVentasEntidad, resumenIva, retencionesIva, conciliacionDocumentoPartida][i % 4](1, CA, "2026-11-01", "2026-11-30").then(x => x, e => e)));
    for (const r of rs) expect(r instanceof Error ? String((r as Error).message) : "", "no debe fallar").toBe("");
  });
});
