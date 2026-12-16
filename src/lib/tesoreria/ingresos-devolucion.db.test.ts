import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0], execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p))[0] }));
import { crearCuentaBancaria } from "./cuentas";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { guardarPolitica } from "./politica";
import { TIPO_INGRESO_DEVOLUCION, REGLA_INGRESO_SINTETICA } from "./contabilizacion";
import { registrarIngresoDevolucionTx, reversarIngresoDevolucionTx, ORIGEN_DEVOLUCION_CXP } from "./ingresos-devolucion";
import { importarExtracto } from "./conciliacion";
import { conciliarIngresosAutomatico, deshacerConciliacionIngreso, historialConciliacionesIngreso } from "./conciliacion-ingresos";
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
    await state.pool.query(readFileSync("src/lib/tesoreria/sql/tes-t6-conciliacion-ingresos-laboratorio.sql", "utf8"));
    await state.pool.query(readFileSync("sql/lab-2026-12-motor-contable-migrate.sql", "utf8"));
    for (const f of ["lab-2026-12-roles-unificados-migrate.sql", "lab-2026-12-motor-marca-laboratorio.sql", "migrate-2026-12-fiscal-fuente-preparada.sql", "migrate-2026-12-fiscal-version-asignacion.sql", "migrate-2026-12-fiscal-permisos-b1.sql"]) await state.pool.query(readFileSync(`sql/${f}`, "utf8"));
    await state.pool.query("INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (1,10,91,1,92,1,1,1),(1,11,91,1,92,1,1,1),(2,20,91,1,92,1,1,1)");
  }, 120000);
  afterAll(async () => { await state.pool?.end(); if (admin) { if (!/^tes_ingreso_[a-f0-9]{32}$/.test(db)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${db}`); await admin.end(); } });

  const cc = async (e: { empresaId: number; entidadId: number }, codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND codigo=?", [e.empresaId, e.entidadId, codigo]))[0].id);
  let banco: number, bancoB: number, bancoUsd: number;
  const E = (o: number, extra: Record<string, unknown> = {}) => ({ origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: o, cuentaBancariaId: banco, fecha: "2026-12-10", moneda: "GTQ", monto: "250.00", referencia: "DEV-" + o, ...extra });
  const estado = async () => ({ ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos"), as: await conteo("cont_asientos"), te: await conteo("tes_eventos") });

  /** Conciliación REAL (MIL-ACEL-13): extracto sintético con un crédito que coincide en monto y referencia, y conciliación automática de Tesorería. Devuelve el id de la conciliación vigente. */
  const conciliarReal = async (origen: number, monto = "250.00", fecha = "2026-12-10") => {
    const e = await importarExtracto(A, U, { cuentaBancariaId: banco, saldoInicial: "0.00", saldoFinal: monto, csv: `fecha,descripcion,referencia,monto\n${fecha},Deposito devolucion,DEV-${origen},${monto}` });
    expect((await conciliarIngresosAutomatico(A, U, e.id)).conciliadas).toBe(1);
    const ingresoId = Number((await q("SELECT id FROM tes_ingresos_lab WHERE origen_id=?", [origen]))[0].id);
    return (await historialConciliacionesIngreso(A, { ingresoId })).find(k => k.activa)!.id;
  };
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
    const k2 = await conciliarReal(2);
    await rechaza(tx(c => reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: 2, motivo: "Devolución anulada" })), /INGRESO_CONCILIADO/);
    await deshacerConciliacionIngreso(A, U, k2, { motivo: "Desconciliación de prueba" });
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

  /**
   * Escritor SINTÉTICO con la forma del contrato MIL-CONT-07A (el escritor real de CxP es de Codex y no se toca aquí): empresa → entidad → anticipo → devolución → Tesorería (cuenta → ingreso → motor).
   * Demuestra atomicidad y orden de bloqueos: la disponibilidad del anticipo cambia SOLO si el ingreso y el asiento (o su reverso) se confirmaron en la misma transacción.
   */
  describe("integración con un escritor de devoluciones (contrato de atomicidad y orden de bloqueos)", () => {
    const disp = async (id: number) => Number((await q("SELECT disponible d FROM sint_anticipo WHERE id=?", [id]))[0].d);
    const devolver = (anticipo: number, dev: number, monto = "100.00", fecha = "2026-12-10") => tx(async c => {
      await bloquearAmbito(c, 1, CA, true);                                                                    // empresa → entidad (primero, como exige el contrato)
      const [a] = await c.query<RowDataPacket[]>("SELECT disponible FROM sint_anticipo WHERE id=? FOR UPDATE", [anticipo]);   // anticipo
      if (Number(a[0].disponible) < Number(monto)) throw new Error("SIN_DISPONIBLE");
      await c.query("INSERT IGNORE INTO sint_devolucion (id, anticipo_id, monto, estado) VALUES (?,?,?, 'ACTIVA')", [dev, anticipo, monto]);   // devolución
      const ing = await registrarIngresoDevolucionTx(c, A, U, E(dev, { monto, fecha }));                      // Tesorería: cuenta → ingreso → motor
      if (!ing.reutilizado) await c.query("UPDATE sint_anticipo SET disponible = disponible - ? WHERE id=?", [monto, anticipo]);
      return ing;
    });
    const revertir = (anticipo: number, dev: number, motivo = "Devolución revertida") => tx(async c => {
      await bloquearAmbito(c, 1, CA, true);
      const [d] = await c.query<RowDataPacket[]>("SELECT monto, estado FROM sint_devolucion WHERE id=? FOR UPDATE", [dev]);
      await c.query("SELECT disponible FROM sint_anticipo WHERE id=? FOR UPDATE", [anticipo]);
      const r = await reversarIngresoDevolucionTx(c, A, U, { origenTipo: ORIGEN_DEVOLUCION_CXP, origenId: dev, motivo });
      if (!r.reutilizado) { await c.query("UPDATE sint_anticipo SET disponible = disponible + ? WHERE id=?", [d[0].monto, anticipo]); await c.query("UPDATE sint_devolucion SET estado='REVERTIDA' WHERE id=?", [dev]); }
      return r;
    });
    beforeAll(async () => {
      await state.pool!.query("CREATE TABLE sint_anticipo (id INT PRIMARY KEY, disponible DECIMAL(14,2) NOT NULL) ENGINE=InnoDB; CREATE TABLE sint_devolucion (id INT PRIMARY KEY, anticipo_id INT NOT NULL, monto DECIMAL(14,2) NOT NULL, estado VARCHAR(10) NOT NULL) ENGINE=InnoDB; INSERT INTO sint_anticipo VALUES (1,1000.00),(2,1000.00),(3,1000.00)");
    });

    it("devolver: disponibilidad, devolución, ingreso, evento y asiento cambian juntos; el reintento no descuenta ni contabiliza dos veces", async () => {
      const ev0 = await conteo("cont_eventos"), as0 = await conteo("cont_asientos");
      await devolver(1, 101);
      expect(await disp(1)).toBe(900); expect(await conteo("cont_eventos")).toBe(ev0 + 1); expect(await conteo("cont_asientos")).toBe(as0 + 1);
      await devolver(1, 101);
      expect(await disp(1)).toBe(900); expect(await conteo("cont_eventos")).toBe(ev0 + 1); expect(await conteo("tes_ingresos_lab", "origen_id=101")).toBe(1);
    });

    it("si falla el ingreso o el asiento (período cerrado), NO se descuenta la disponibilidad ni queda devolución", async () => {
      const antes = { d: await disp(2), dev: await conteo("sint_devolucion"), ing: await conteo("tes_ingresos_lab"), ev: await conteo("cont_eventos") };
      await rechaza(devolver(2, 102, "100.00", "2026-11-15"), /CONTAB_|PERIODO|cerrado/i);
      await rechaza(devolver(2, 103, "100.00", "2026-12-10").then(() => tx(c => registrarIngresoDevolucionTx(c, A, U, E(104, { cuentaBancariaId: 999 })))), /CUENTA_NO_DISPONIBLE/);
      expect(await disp(2)).toBe(antes.d - 100);              // la 103 sí se devolvió; la 102 y la 104 no dejaron rastro
      expect(await conteo("sint_devolucion", "id IN (102,104)")).toBe(0);
      expect(await conteo("tes_ingresos_lab", "origen_id IN (102,104)")).toBe(0);
    });

    it("revertir: la disponibilidad se restaura SOLO si el contra-asiento se registra; si el reverso falla (ingreso conciliado) todo se deshace", async () => {
      await devolver(3, 301);
      const d0 = await disp(3), ev0 = await conteo("cont_eventos");
      const k301 = await conciliarReal(301, "100.00");
      await rechaza(revertir(3, 301), /INGRESO_CONCILIADO/);
      expect(await disp(3)).toBe(d0); expect((await q("SELECT estado FROM sint_devolucion WHERE id=301"))[0].estado).toBe("ACTIVA"); expect(await conteo("cont_eventos")).toBe(ev0);
      await deshacerConciliacionIngreso(A, U, k301, { motivo: "Desconciliación de prueba" });
      await revertir(3, 301);
      expect(await disp(3)).toBe(d0 + 100); expect(await conteo("cont_eventos")).toBe(ev0 + 1);          // un solo contra-asiento
      await revertir(3, 301);                                                                              // reintento: nada cambia
      expect(await disp(3)).toBe(d0 + 100); expect(await conteo("cont_eventos")).toBe(ev0 + 1);
    });

    it("concurrencia: devoluciones iguales y distintas, y devolución contra reversión, sin deadlock ni doble descuento ni doble asiento", async () => {
      await state.pool!.query("INSERT INTO sint_anticipo VALUES (4, 1000.00)");
      await devolver(4, 401);
      const rs = await Promise.all([...Array.from({ length: 5 }, () => devolver(4, 402).then(x => x, e => e)), ...Array.from({ length: 3 }, (_, k) => devolver(4, 410 + k).then(x => x, e => e)), revertir(4, 401).then(x => x, e => e)]);
      for (const r of rs) expect((r as { codigo?: string; code?: string }).code ?? "", String(r)).not.toBe("ER_LOCK_DEADLOCK");
      expect(await conteo("tes_ingresos_lab", "origen_id=402")).toBe(1);
      // 1000 - 100 (401) - 100 (402) - 300 (410..412) + 100 (401 revertida) = 600
      expect(await disp(4)).toBe(600);
      expect(await conteo("cont_eventos", "origen_id=402 AND tipo_evento='TES_INGRESO_DEVOLUCION_CXP'")).toBe(1);
    });
  });
});
