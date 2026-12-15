import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
vi.mock('@/lib/contabilidad/reportes/estados-lab',()=>({exigirLab:async()=>{}}));
import { devolverAnticipoCxpLab, reversarDevolucionCxpLab } from './anticipos-lab';
import { crearCuentaBancaria } from "@/lib/tesoreria/cuentas";
import { guardarPolitica } from "@/lib/tesoreria/politica";
import { TIPO_INGRESO_DEVOLUCION, REGLA_INGRESO_SINTETICA } from "@/lib/tesoreria/contabilizacion";
import { registrarIngresoDevolucionTx, reversarIngresoDevolucionTx, ORIGEN_DEVOLUCION_CXP } from "@/lib/tesoreria/ingresos-devolucion";
import { definirReglaTx, asignarRolMotorTx } from "@/lib/contabilidad/motor";

/**
 * Recorrido económico completo (MIL-ACEL-04 §4) contra MariaDB DESECHABLE: Desembolso autorizado → transferencia/cheque → evento económico → partida → Mayor → balance de comprobación,
 * con las tablas REALES de contabilidad (sql/schema.sql + migración de laboratorio del motor) y las de Tesorería de laboratorio. Reglas y cuentas SINTÉTICAS.
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/tesoreria-motor.db.test.ts      (CI: TES_DB_PORT=3411)
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const db = `tes_ingreso_${randomUUID().replaceAll("-", "")}`;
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

describe.skipIf(!habilitado)("Tesorería: ingreso por devolución de anticipo CxP / MariaDB desechable", () => {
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t1-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t2t3-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t4-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("sql/lab-2026-12-motor-contable-migrate.sql", "utf8"));
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");

    await state.pool!.query(`CREATE TABLE usuario_modulo(usuario_id INT,empresa_id INT NULL,modulo VARCHAR(80),puede_ver TINYINT,puede_editar TINYINT) ENGINE=InnoDB;
      INSERT INTO usuario_modulo VALUES(91,NULL,'cxp_pagos',1,1),(91,NULL,'cxp_reversar_pago',1,1);
      CREATE TABLE cont_fiscal_autorizacion_lab(empresa_id INT,entidad_id INT,usuario_id INT,vigente TINYINT,PRIMARY KEY(empresa_id,entidad_id,usuario_id)) ENGINE=InnoDB;
      INSERT INTO cont_fiscal_autorizacion_lab VALUES(1,10,91,1);
      CREATE TABLE cxp_proveedor_fiscal(empresa_id INT,entidad_id INT,proveedor_id INT,activo TINYINT,PRIMARY KEY(empresa_id,entidad_id,proveedor_id)) ENGINE=InnoDB;
      INSERT INTO cxp_proveedor_fiscal VALUES(1,10,31,1);
      CREATE TABLE cxp_facturas(empresa_id INT,entidad_id INT,id INT,PRIMARY KEY(empresa_id,entidad_id,id)) ENGINE=InnoDB;`);
    for(const f of ['mil-cont07-anticipos-cxp-lab.sql','mil-cxp-anticipo-devolucion-lab.sql','mil-cxp-reversion-devolucion-lab.sql','mil-cxp-devolucion-tesoreria-lab.sql'])await state.pool!.query(readFileSync('sql/'+f,'utf8'));
    await state.pool!.query(`ALTER TABLE cxp_anticipo_devolucion_lab AUTO_INCREMENT=1000;
      INSERT INTO cxp_anticipo_lab(empresa_id,entidad_id,proveedor_id,fecha,monto,moneda,referencia,clave,huella,creado_por) VALUES(1,10,31,'2026-12-01',1000,'GTQ','SINT','clave-anticipo-real',REPEAT('a',64),91)`);
    vi.stubEnv('MIL07_CXP_ANTICIPOS_LAB','si');
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_ingreso_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number, bancoUsd: number;
  const E = (o: number, extra: Record<string, unknown> = {}) => ({ origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: o, cuentaBancariaId: banco, fecha: "2026-12-10", moneda: "GTQ", monto: "250.00", referencia: "DEV-" + o, ...extra });
  const estado = async () => ({ ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), te: await conteo("tes_eventos") });

  it("preparación", async () => {
    await state.pool!.query("INSERT INTO cont_cuentas_rol (empresa_id,entidad_id,cuenta_id,rol) VALUES (1,10,?,'TRANSITO_BANCARIO')", [await cc(A, "1105")]);
    await tx(async c => { await asignarRolMotorTx(c, 1, CA, "PROVEEDORES", await cc(A, "2101")); await asignarRolMotorTx(c, 1, CA, "BANCOS", await cc(A, "1101")); });
    banco = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1101"), banco: "Banco X", alias: "Operativa", moneda: "GTQ" })).id;
    bancoB = (await crearCuentaBancaria(B, U, { cuentaContableId: await cc(B, "1101"), banco: "Banco B", alias: "Operativa B", moneda: "GTQ" })).id;
    await state.pool!.query("INSERT INTO cont_cuentas (empresa_id, entidad_id, codigo, nombre, tipo) VALUES (1,10,'1102','Banco USD','Activo')");
    bancoUsd = (await crearCuentaBancaria(A, U, { cuentaContableId: await cc(A, "1102"), banco: "Banco USD", alias: "Dólares", moneda: "USD" })).id;
    await guardarPolitica(A, U, { contabilizacion: "LABORATORIO" });
  });

  it("sin regla: el ingreso se deshace completo (ni ingreso, ni evento, ni asiento, ni bitácora)", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(1))), /CONTAB_REGLA_INEXISTENTE/);
    expect(await estado()).toEqual(antes);
    await tx(c => definirReglaTx(c, 1, CA, { tipo: TIPO_INGRESO_DEVOLUCION, moneda: "GTQ", estado: "SINTETICA", lineas: REGLA_INGRESO_SINTETICA }));
  });

  it("registra: 1 ingreso + 1 evento + 1 asiento cuadrado (Dr Bancos / Cr Proveedores), moneda original, pendiente de conciliar", async () => {
    const r = await tx(c => registrarIngresoDevolucionTx(c, A, U, E(1)));
    expect(r).toMatchObject({ reutilizado: false, contabilizacion: { reutilizado: false } });
    const ing = (await q("SELECT * FROM tes_ingresos_lab WHERE id=?", [r.ingresoId]))[0];
    expect(ing).toMatchObject({ estado: "REGISTRADO", conciliacion: "PENDIENTE", moneda: "GTQ", monto: "250.00", evento_id: r.contabilizacion!.eventoId });
    const det = await q("SELECT c.codigo, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.asiento_id=? ORDER BY c.codigo", [r.contabilizacion!.asientoId]);
    expect(det.map(x => [x.codigo, Number(x.debe), Number(x.haber)])).toEqual([["1101", 250, 0], ["2101", 0, 250]]);
  });

  it("reintento y 8 reintentos concurrentes: el mismo ingreso, sin segundo movimiento ni asiento", async () => {
    const antes = await estado();
    const rs = await Promise.all(Array.from({ length: 8 }, () => tx(c => registrarIngresoDevolucionTx(c, A, U, E(1)))));
    expect(new Set(rs.map(x => x.ingresoId)).size).toBe(1);
    expect(rs.every(x => x.reutilizado && x.contabilizacion?.reutilizado)).toBe(true);
    expect(await estado()).toEqual(antes);
  });

  it("concurrencia sobre un origen NUEVO: exactamente 1 ingreso y 1 asiento, sin deadlock", async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => tx(c => registrarIngresoDevolucionTx(c, A, U, E(2))).then(x => x, (e: unknown) => e)));
    expect(rs.filter(x => (x as { ingresoId?: number }).ingresoId).length).toBe(6);
    expect(await conteo("tes_ingresos_lab", "origen_id=2")).toBe(1);
    expect(await conteo("cont_eventos", "origen_id=2 AND tipo_evento='TES_INGRESO_DEVOLUCION_CXP'")).toBe(1);
  });

  it("mismo origen con contenido distinto, cuenta de otra entidad, moneda distinta y origen no soportado se rechazan sin efectos", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(1, { monto: "251.00" }))), /INGRESO_DISTINTO/);
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(3, { cuentaBancariaId: bancoB }))), /CUENTA_NO_DISPONIBLE/);
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(3, { cuentaBancariaId: bancoUsd }))), /MONEDA_DISTINTA/);
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(3, { origenTipo: "OTRO" }))), /ORIGEN_NO_SOPORTADO/);
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(3, { monto: "0.00" }))), /CAMPO_INVALIDO/);
    expect(await estado()).toEqual(antes);
  });

  it("USD en cuenta USD: no se convierte; el libro (GTQ) lo rechaza y todo se deshace", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(4, { cuentaBancariaId: bancoUsd, moneda: "USD" }))), /CONTAB_MONEDA_NO_SOPORTADA/);
    expect(await estado()).toEqual(antes);
  });

  it("período cerrado: se rechaza y se deshace", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(5, { fecha: "2026-11-15" }))), /CONTAB_|PERIODO|cerrado/i);
    expect(await estado()).toEqual(antes);
  });

  it("actor sin autorización fiscal vigente: rechazado", async () => {
    const antes = await estado();
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, { id: 93 }, E(6))), /CONTAB_|autoriz/i);
    expect(await estado()).toEqual(antes);
  });

  it("conciliado no se revierte; revertido: un solo contra-asiento, reintento idempotente, no se puede volver a registrar", async () => {
    await state.pool!.query("UPDATE tes_ingresos_lab SET conciliacion='CONCILIADO' WHERE origen_id=2");
    await rechaza(tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 2, motivo: "Devolución anulada" })), /INGRESO_CONCILIADO/);
    await state.pool!.query("UPDATE tes_ingresos_lab SET conciliacion='PENDIENTE' WHERE origen_id=2");
    const r = await tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 1, motivo: "Devolución anulada", fecha: "2026-12-12" }));
    expect(r).toMatchObject({ reutilizado: false, reverso: { reutilizado: false } });
    const antes = await estado();
    expect(await tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 1, motivo: "Devolución anulada" }))).toMatchObject({ reutilizado: true });
    expect(await estado()).toEqual(antes);
    expect((await q("SELECT estado FROM tes_ingresos_lab WHERE origen_id=1"))[0].estado).toBe("REVERTIDO");
    await rechaza(tx(c => registrarIngresoDevolucionTx(c, A, U, E(1))), /INGRESO_REVERTIDO/);
    const b = await q("SELECT COALESCE(SUM(d.debe),0) d, COALESCE(SUM(d.haber),0) h FROM cont_asiento_detalle d");
    expect(Number(b[0].d)).toBe(Number(b[0].h));
  });
  it("CxP confirma devoluci?n e ingreso con un ?nico asiento y revierte todo con contra-asiento", async()=>{
    const actor={id:91,username:'u91'};
    const entrada={anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'125',referencia:'CXP-DEV',clave:'clave-cxp-dev-real-01'};
    const antes=await estado();
    const resultado=await devolverAnticipoCxpLab(1,10,actor,entrada);
    expect(await devolverAnticipoCxpLab(1,10,actor,entrada)).toEqual({id:resultado.id,repetido:true});
    const ingreso=(await q("SELECT estado,evento_id FROM tes_ingresos_lab WHERE origen_tipo='CXP_DEVOLUCION_ANTICIPO' AND origen_id=?",[resultado.id]))[0];
    expect(ingreso.estado).toBe('REGISTRADO');expect(Number(ingreso.evento_id)).toBeGreaterThan(0);
    const despues=await estado();expect(despues.ing).toBe(antes.ing+1);expect(despues.ev).toBe(antes.ev+1);expect(despues.as).toBe(antes.as+1);
    const [saldo]=(await q("SELECT SUM(monto) total FROM cxp_anticipo_devolucion_lab WHERE anticipo_id=1 AND reversado_en IS NULL"));expect(Number(saldo.total)).toBe(125);
    await reversarDevolucionCxpLab(1,10,actor,resultado.id,'Correcci?n sint?tica');
    expect((await q('SELECT estado FROM tes_ingresos_lab WHERE id=?',[Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_tipo='CXP_DEVOLUCION_ANTICIPO' AND origen_id=?",[resultado.id]))[0].id)]))[0].estado).toBe('REVERTIDO');
    expect(Number((await q('SELECT COUNT(*) n FROM cxp_anticipo_devolucion_lab WHERE id=? AND reversado_en IS NOT NULL',[resultado.id]))[0].n)).toBe(1);
    expect(Number((await q('SELECT COALESCE(SUM(debe),0)-COALESCE(SUM(haber),0) diferencia FROM cont_asiento_detalle'))[0].diferencia)).toBe(0);
  });
  it("CxP revierte el registro si la cuenta bancaria no pertenece a la entidad",async()=>{
    const antes=await estado();const n=await conteo('cxp_anticipo_devolucion_lab');
    await expect(devolverAnticipoCxpLab(1,10,{id:91,username:'u91'},{anticipoId:1,cuentaBancariaId:bancoB,fecha:'2026-12-10',monto:'10',referencia:'X',clave:'clave-cxp-dev-real-02'})).rejects.toThrow();
    expect(await estado()).toEqual(antes);expect(await conteo('cxp_anticipo_devolucion_lab')).toBe(n);
  });
  it("CxP revierte todo si no hay contabilización o si el período está cerrado",async()=>{
    const entrada={anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'10',referencia:'X',clave:'clave-cxp-dev-real-03'};
    const antes=await estado();const n=await conteo('cxp_anticipo_devolucion_lab');
    await state.pool!.query("UPDATE tes_politica_entidad SET contabilizacion=NULL WHERE empresa_id=1 AND entidad_id=10");
    try {await expect(devolverAnticipoCxpLab(1,10,{id:91,username:'u91'},entrada)).rejects.toMatchObject({codigo:'CONTABILIZACION_NO_DISPONIBLE'});}
    finally {await state.pool!.query("UPDATE tes_politica_entidad SET contabilizacion='LABORATORIO' WHERE empresa_id=1 AND entidad_id=10");}
    await state.pool!.query("UPDATE cont_periodos SET estado='CERRADO' WHERE empresa_id=1 AND entidad_id=10 AND fecha_inicio='2026-12-01'");
    try {await expect(devolverAnticipoCxpLab(1,10,{id:91,username:'u91'},entrada)).rejects.toThrow();}
    finally {await state.pool!.query("UPDATE cont_periodos SET estado='ABIERTO' WHERE empresa_id=1 AND entidad_id=10 AND fecha_inicio='2026-12-01'");}
    expect(await estado()).toEqual(antes);expect(await conteo('cxp_anticipo_devolucion_lab')).toBe(n);
  });
  it("CxP no restaura saldo mientras el ingreso esté conciliado",async()=>{
    const actor={id:91,username:'u91'}, entrada={anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'15',referencia:'X',clave:'clave-cxp-dev-real-04'};
    const dev=await devolverAnticipoCxpLab(1,10,actor,entrada);
    await state.pool!.query("UPDATE tes_ingresos_lab SET conciliacion='CONCILIADO' WHERE origen_tipo='CXP_DEVOLUCION_ANTICIPO' AND origen_id=?",[dev.id]);
    const antes=await estado();
    await expect(reversarDevolucionCxpLab(1,10,actor,dev.id,'Corrección sintética')).rejects.toMatchObject({codigo:'INGRESO_CONCILIADO'});
    expect(Number((await q('SELECT COUNT(*) n FROM cxp_anticipo_devolucion_lab WHERE id=? AND reversado_en IS NULL',[dev.id]))[0].n)).toBe(1);
    expect(await estado()).toEqual(antes);
  });
  it("CxP serializa reintentos concurrentes y registra un solo ingreso y asiento",async()=>{
    const antes=await estado(),actor={id:91,username:'u91'};
    const entrada={anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'12',referencia:'X',clave:'clave-cxp-dev-real-05'};
    const resultados=await Promise.all(Array.from({length:5},()=>devolverAnticipoCxpLab(1,10,actor,entrada)));
    expect(new Set(resultados.map(x=>x.id)).size).toBe(1);expect(resultados.filter(x=>!x.repetido)).toHaveLength(1);
    const despues=await estado();expect(despues.ing).toBe(antes.ing+1);expect(despues.ev).toBe(antes.ev+1);expect(despues.as).toBe(antes.as+1);
  });
  it("CxP no restaura disponibilidad si el período impide el contra-asiento",async()=>{
    const actor={id:91,username:'u91'};
    const dev=await devolverAnticipoCxpLab(1,10,actor,{anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'8',referencia:'X',clave:'clave-cxp-dev-real-06'});
    const antes=await estado();
    await state.pool!.query("UPDATE cont_periodos SET estado='CERRADO' WHERE empresa_id=1 AND entidad_id=10 AND fecha_inicio='2026-12-01'");
    try {await expect(reversarDevolucionCxpLab(1,10,actor,dev.id,'Corrección sintética')).rejects.toThrow();}
    finally {await state.pool!.query("UPDATE cont_periodos SET estado='ABIERTO' WHERE empresa_id=1 AND entidad_id=10 AND fecha_inicio='2026-12-01'");}
    expect(Number((await q('SELECT COUNT(*) n FROM cxp_anticipo_devolucion_lab WHERE id=? AND reversado_en IS NULL',[dev.id]))[0].n)).toBe(1);
    expect((await q("SELECT estado FROM tes_ingresos_lab WHERE origen_tipo='CXP_DEVOLUCION_ANTICIPO' AND origen_id=?",[dev.id]))[0].estado).toBe('REGISTRADO');
    expect(await estado()).toEqual(antes);
  });
  it("CxP revierte la devolución si se revoca B1 antes de contabilizar",async()=>{
    const antes=await estado(),n=await conteo('cxp_anticipo_devolucion_lab');
    await state.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');
    try {await expect(devolverAnticipoCxpLab(1,10,{id:91,username:'u91'},{anticipoId:1,cuentaBancariaId:banco,fecha:'2026-12-10',monto:'7',referencia:'X',clave:'clave-cxp-dev-real-07'})).rejects.toThrow();}
    finally {await state.pool!.query('UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=1 AND entidad_id=10 AND usuario_id=91');}
    expect(await estado()).toEqual(antes);expect(await conteo('cxp_anticipo_devolucion_lab')).toBe(n);
  });

});
