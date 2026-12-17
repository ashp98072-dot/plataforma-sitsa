import { randomUUID } from "node:crypto";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desembolsoVigenteDePagoTx, reversarPagoVinculadoTx } from "@/lib/contabilidad/cxp/reversa-vinculada";
import { PUERTO_VINCULO_CXP, reversarVinculosTx, type PuertoVinculoDesembolso } from "./puertos-vinculos";

/**
 * MIL-ACEL-19A-FIX-01 — FALLO CERRADO del puerto de vínculos desembolso ⇄ pago de CxP contra MariaDB DESECHABLE (CI: 11.8.9). Cada escenario usa su propio esquema mínimo
 * (solo lo que el puerto lee/escribe) para poder retirar tablas y columnas sin tocar otras pruebas. La reversa de una devolución CxC y la reversa real de un pago de CxP con el
 * esquema completo se prueban en cxp/pagos-tesoreria.db.test.ts (MIL-ACEL-19 A).
 *   TES_ARNES_DESTRUCTIVO=SI TES_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/tesoreria/puertos-vinculos-fallo-cerrado.db.test.ts
 */
const habilitado = process.env.TES_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.TES_DB_SOCKET || process.env.TES_DB_PORT);
const conf = () => process.env.TES_DB_SOCKET ? { socketPath: process.env.TES_DB_SOCKET } : { host: "127.0.0.1", port: Number(process.env.TES_DB_PORT) };
const A = { empresaId: 1, entidadId: 10 };
let admin: mysql.Connection; const bases: string[] = []; const pools: Pool[] = [];

type Opc = { columna?: boolean; cxp?: boolean; pagosSin?: string };
async function esquema(o: Opc = {}): Promise<Pool> {
  const db = `pvf_${randomUUID().replaceAll("-", "")}`; bases.push(db);
  await admin.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4`);
  const pool = mysql.createPool({ ...conf(), user: "root", password: "", database: db, multipleStatements: true, connectionLimit: 5, dateStrings: true }); pools.push(pool);
  const quita = (cols: string) => cols.split(",").filter(c => !o.pagosSin || !c.trim().startsWith(o.pagosSin)).join(",");
  await pool.query(`CREATE TABLE usuarios (id INT PRIMARY KEY, username VARCHAR(50)) ENGINE=InnoDB; INSERT INTO usuarios VALUES (91,'u91');
    CREATE TABLE auditoria (id INT AUTO_INCREMENT PRIMARY KEY, empresa_id INT, usuario VARCHAR(100), accion VARCHAR(100), modulo VARCHAR(100), detalle TEXT, creado_en DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB;
    CREATE TABLE tes_desembolsos (empresa_id INT NOT NULL, entidad_id INT NOT NULL, id INT NOT NULL, estado VARCHAR(12) NOT NULL DEFAULT 'EMITIDO'${o.columna === false ? "" : ", cxp_pago_id INT NULL"}, PRIMARY KEY (empresa_id, entidad_id, id)) ENGINE=InnoDB;`);
  if (o.cxp !== false) await pool.query(`CREATE TABLE cxp_pagos (${quita("id INT PRIMARY KEY, empresa_id INT NOT NULL, entidad_id INT NOT NULL, estado VARCHAR(12) NOT NULL, reversado_por INT NULL, reversado_en DATETIME NULL, motivo_reversion VARCHAR(500) NULL")}) ENGINE=InnoDB;`);
  return pool;
}
async function tx<T>(pool: Pool, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try { await c.beginTransaction(); const r = await fn(c); await c.commit(); return r; } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
const q = async (p: Pool, s: string, a: unknown[] = []) => (await p.query<RowDataPacket[]>(s, a))[0];
const rechaza = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, x => x); expect(e, "debía rechazar").not.toBeNull(); expect(String((e as { codigo?: string }).codigo ?? "") + " " + String((e as Error).message)).toMatch(re); };
const sembrar = async (p: Pool, filas: { des: number; entidad?: number; pago?: number | null }[], pagos: { id: number; empresa?: number; entidad?: number; estado?: string }[] = []) => {
  for (const f of filas) await p.query("INSERT INTO tes_desembolsos (empresa_id, entidad_id, id, cxp_pago_id) VALUES (1,?,?,?)", [f.entidad ?? 10, f.des, f.pago ?? null]);
  for (const g of pagos) await p.query("INSERT INTO cxp_pagos (id, empresa_id, entidad_id, estado) VALUES (?,?,?,?)", [g.id, g.empresa ?? 1, g.entidad ?? 10, g.estado ?? "REGISTRADO"]);
};
const estadoPago = async (p: Pool, id: number) => String((await q(p, "SELECT estado FROM cxp_pagos WHERE id=?", [id]))[0].estado);

describe.skipIf(!habilitado)("Puerto de vínculos desembolso ⇄ CxP: FALLO CERRADO (MIL-ACEL-19A-FIX-01) / MariaDB desechable", { timeout: 30000 }, () => {   // MIL-CONSOL-02 P5: límite explícito (el DDL de MariaDB 11.8 bajo carga superó los 5 s por defecto); no reduce ninguna aserción
  beforeAll(async () => {
    admin = await mysql.createConnection({ ...conf(), user: "root", password: "", multipleStatements: true });
    const version = String((await admin.query<RowDataPacket[]>("SELECT VERSION() v"))[0][0].v);
    if (process.env.TES_EXIGIR_11_8_9 === "SI") expect(version).toContain("11.8.9");
  }, 60000);
  afterAll(async () => { for (const p of pools) await p.end(); for (const b of bases) { if (!/^pvf_[a-f0-9]{32}$/.test(b)) throw Error("BD no desechable"); await admin.query(`DROP DATABASE IF EXISTS ${b}`); } await admin?.end(); });

  it("1) desembolso SIN vínculo en un esquema SIN CxP: ausencia acreditada → continúa; un desembolso inexistente NO se toma por «sin vínculo»", async () => {
    const p = await esquema({ columna: false, cxp: false });
    await p.query("INSERT INTO tes_desembolsos (empresa_id, entidad_id, id) VALUES (1,10,1)");
    expect(await tx(p, c => reversarVinculosTx(c, A, 91, 1, "m"))).toEqual({ CXP_PAGO: null });
    expect(await tx(p, c => PUERTO_VINCULO_CXP.vigenteTx(c, A, 1))).toBe(false);
    expect(await tx(p, c => desembolsoVigenteDePagoTx(c, 1, 10, 5))).toBeNull();
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 999, "m")), /NO_ENCONTRADO/);
    await rechaza(tx(p, c => reversarVinculosTx(c, { empresaId: 1, entidadId: 11 }, 91, 1, "m")), /NO_ENCONTRADO/);   // existe, pero en otra entidad
    // esquema CON CxP y vínculo NULL (p. ej. devolución CxC): también acreditado
    const p2 = await esquema(); await sembrar(p2, [{ des: 1, pago: null }]);
    expect(await tx(p2, c => reversarVinculosTx(c, A, 91, 1, "m"))).toEqual({ CXP_PAGO: null });
  });

  it("2) desembolso VINCULADO con la tabla de CxP inexistente: aborta (no se interpreta como ausencia de vínculo)", async () => {
    const p = await esquema({ cxp: false }); await sembrar(p, [{ des: 1, pago: 7 }]);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
    await rechaza(tx(p, c => PUERTO_VINCULO_CXP.vigenteTx(c, A, 1)), /VINCULO_NO_ACREDITADO/);
    await rechaza(tx(p, c => reversarPagoVinculadoTx(c, 1, 10, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
  });

  it("3) desembolso VINCULADO con columnas de CxP incompatibles (sin «reversado_por» o sin «estado»): aborta y no deja el pago a medias", async () => {
    const p = await esquema({ pagosSin: "reversado_por" }); await sembrar(p, [{ des: 1, pago: 7 }]);
    await p.query("INSERT INTO cxp_pagos (id, empresa_id, entidad_id, estado) VALUES (7,1,10,'REGISTRADO')").catch(() => {});
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
    expect(await estadoPago(p, 7)).toBe("REGISTRADO");
    const p2 = await esquema({ pagosSin: "estado" }); await p2.query("INSERT INTO tes_desembolsos (empresa_id, entidad_id, id, cxp_pago_id) VALUES (1,10,1,7)"); await p2.query("INSERT INTO cxp_pagos (id, empresa_id, entidad_id, reversado_por, reversado_en, motivo_reversion) VALUES (7,1,10,NULL,NULL,NULL)");
    await rechaza(tx(p2, c => reversarVinculosTx(c, A, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
    await rechaza(tx(p2, c => PUERTO_VINCULO_CXP.vigenteTx(c, A, 1)), /VINCULO_NO_ACREDITADO/);
  });

  it("4) desembolso vinculado con pago INEXISTENTE o con estado DESCONOCIDO: aborta", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: 999 }, { des: 2, pago: 8 }], [{ id: 8, estado: "EXTRANO" }]);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 2, "m")), /estado de pago desconocido/);
    expect(await estadoPago(p, 8)).toBe("EXTRANO");
  });

  it("5) pago de OTRA empresa o de OTRA entidad: no se reversa y se aborta", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: 7 }, { des: 2, pago: 8 }], [{ id: 7, entidad: 11 }, { id: 8, empresa: 2 }]);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m")), /VINCULO_NO_ACREDITADO/);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 2, "m")), /VINCULO_NO_ACREDITADO/);
    expect([await estadoPago(p, 7), await estadoPago(p, 8)]).toEqual(["REGISTRADO", "REGISTRADO"]);
    expect(Number((await q(p, "SELECT COUNT(*) n FROM auditoria"))[0].n)).toBe(0);
  });

  it("6) el puerto OBLIGATORIO no se puede omitir ni sustituir: un doble con su nombre se rechaza y un puerto adicional no lo desplaza", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: 7 }], [{ id: 7 }]);
    const doble: PuertoVinculoDesembolso = { nombre: "CXP_PAGO", reversarTx: async () => null, vigenteTx: async () => false };
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m", [doble])), /PUERTO_OBLIGATORIO_REEMPLAZADO/);
    await rechaza(tx(p, c => reversarVinculosTx(c, A, 91, 1, "m", [PUERTO_VINCULO_CXP])), /PUERTO_OBLIGATORIO_REEMPLAZADO/);
    expect(await estadoPago(p, 7)).toBe("REGISTRADO");
    const otro: PuertoVinculoDesembolso = { nombre: "OTRO_MODULO", reversarTx: async () => null, vigenteTx: async () => false };
    expect(await tx(p, c => reversarVinculosTx(c, A, 91, 1, "m", [otro]))).toEqual({ CXP_PAGO: 7, OTRO_MODULO: null });   // el de CxP corrió aunque se pasó otro
    expect(await estadoPago(p, 7)).toBe("REVERSADO");
    const vigenteSiempre: PuertoVinculoDesembolso = { nombre: "OTRO_VIGENTE", reversarTx: async () => null, vigenteTx: async () => true };
    const p2 = await esquema(); await sembrar(p2, [{ des: 1, pago: 7 }], [{ id: 7 }]);
    await rechaza(tx(p2, c => reversarVinculosTx(c, A, 91, 1, "m", [vigenteSiempre])), /VINCULO_SIN_REVERSA/);
    expect(await estadoPago(p2, 7)).toBe("REGISTRADO");   // un puerto adicional con vínculo vigente deshace también la reversa de CxP
  });

  it("7) reversión VÁLIDA de un pago de CxP: REGISTRADO → REVERSADO con auditoría, idempotente y sin vínculo vigente después", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: 7 }], [{ id: 7 }]);
    expect(await tx(p, c => PUERTO_VINCULO_CXP.vigenteTx(c, A, 1))).toBe(true);
    expect(await tx(p, c => reversarVinculosTx(c, A, 91, 1, "error de captura"))).toEqual({ CXP_PAGO: 7 });
    const fila = (await q(p, "SELECT estado, reversado_por, motivo_reversion FROM cxp_pagos WHERE id=7"))[0];
    expect(fila).toMatchObject({ estado: "REVERSADO", reversado_por: 91 }); expect(String(fila.motivo_reversion)).toContain("error de captura");
    expect(Number((await q(p, "SELECT COUNT(*) n FROM auditoria WHERE accion='cxp_reversar_pago'"))[0].n)).toBe(1);
    expect(await tx(p, c => PUERTO_VINCULO_CXP.vigenteTx(c, A, 1))).toBe(false);
    expect(await tx(p, c => reversarVinculosTx(c, A, 91, 1, "otra vez"))).toEqual({ CXP_PAGO: 7 });   // idempotente: sin segunda auditoría
    expect(Number((await q(p, "SELECT COUNT(*) n FROM auditoria"))[0].n)).toBe(1);
    expect(await tx(p, c => desembolsoVigenteDePagoTx(c, 1, 10, 7))).toMatchObject({ id: 1 });
  });

  it("8) reversión válida de una devolución CxC (sin vínculo CxP): el puerto no toca ningún pago de CxP (flujo completo con esquema real en pagos-tesoreria.db.test.ts)", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: null }, { des: 2, pago: 7 }], [{ id: 7 }]);
    expect(await tx(p, c => reversarVinculosTx(c, A, 91, 1, "cancelación de devolución"))).toEqual({ CXP_PAGO: null });
    expect(await estadoPago(p, 7)).toBe("REGISTRADO");
    expect(Number((await q(p, "SELECT COUNT(*) n FROM auditoria"))[0].n)).toBe(0);
  });

  it("9) ROLLBACK integral: si cualquier vínculo no se acredita, no queda ninguna reversa ni auditoría de la misma transacción", async () => {
    const p = await esquema(); await sembrar(p, [{ des: 1, pago: 7 }, { des: 2, pago: 999 }], [{ id: 7 }]);
    await rechaza(tx(p, async c => { await reversarVinculosTx(c, A, 91, 1, "ok"); expect(await estadoPago(p, 7)).toBe("REGISTRADO"); await reversarVinculosTx(c, A, 91, 2, "no acreditado"); }), /VINCULO_NO_ACREDITADO/);
    expect(await estadoPago(p, 7)).toBe("REGISTRADO");
    expect(Number((await q(p, "SELECT COUNT(*) n FROM auditoria"))[0].n)).toBe(0);
  });
});
