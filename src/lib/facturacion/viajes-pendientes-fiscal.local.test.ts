import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({
  getPool: () => m.pool,
  query: async (sql: string, params: unknown[]) => {
    const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
    const c = conexionFiscalActual() ?? m.pool!;
    return (await c.query(sql, params))[0];
  },
}));
import { listarViajesPendientesFiscal } from "./facturas";

const archivo = process.env.MIL_FISCAL_TX_LAB;
let e: { db: string; token: string; empresa: number; usuario: number; cliente: number; entidad: number; plan: number };
describe.skipIf(!archivo)("viajes facturables con autorización fiscal en MariaDB real", { timeout: 30000 }, () => {
  beforeAll(async () => {
    e = JSON.parse(readFileSync(archivo!, "utf8"));
    if (!/^rep_sem_arnes_[a-f0-9]{12}$/.test(e.db) || !/^[a-f0-9]{32}$/.test(e.token)) throw new Error("Identidad de laboratorio inválida");
    m.pool = mysql.createPool({ host: "127.0.0.1", port: 3407, user: "root", password: "", database: e.db, connectionLimit: 3 });
    const [r] = await m.pool.query<RowDataPacket[]>("SELECT VERSION() version, @@datadir datadir, token FROM rep_arnes_identidad");
    if (!String(r[0]?.version).startsWith("11.8.9-") || !String(r[0]?.datadir).includes("mil-fiscal-tx01-mariadb") || r[0]?.token !== e.token) throw new Error("Servidor o base no autorizados");
    await m.pool.query("INSERT INTO clientes(empresa_id,nombre,tms_cliente_id) VALUES(?, 'Cliente sintético', ?)", [e.empresa, e.cliente]);
    await m.pool.query("UPDATE tms_planes_viaje SET estado='Cerrado', tarifa_comercial=100, ruta_codigo_historico='LAB', entidad_fiscal_id=? WHERE empresa_id=? AND id=?", [e.entidad, e.empresa, e.plan]);
    await m.pool.query("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,estado,fecha_plan,tarifa_comercial,ruta_codigo_historico) VALUES(?, 'PENDIENTE-SINTETICO', ?, 'Cerrado', '2026-12-07', 100, 'LAB')", [e.empresa, e.cliente]);
  });
  afterAll(async () => { await m.pool?.end(); });
  it("incluye el viaje autorizado y excluye el viaje sin entidad", async () => {
    const resultado = await listarViajesPendientesFiscal({ empresaId: e.empresa, usuarioId: e.usuario }, {});
    expect(resultado.items.map(x => x.planId)).toEqual([e.plan]);
    expect(resultado.totalReal).toBe(1);
  });
  it("una revocación confirmada impide la consulta", async () => {
    await m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=0 WHERE empresa_id=? AND usuario_id=?", [e.empresa, e.usuario]);
    try { await expect(listarViajesPendientesFiscal({ empresaId: e.empresa, usuarioId: e.usuario }, {})).rejects.toThrow(); }
    finally { await m.pool!.query("UPDATE cont_fiscal_asignaciones SET vigente=1 WHERE empresa_id=? AND usuario_id=?", [e.empresa, e.usuario]); }
  });
  it("excluye el viaje cuando deja de estar vigente su vínculo cliente-entidad", async () => {
    await m.pool!.query("UPDATE tms_cliente_entidad_fiscal SET vigente=0 WHERE empresa_id=? AND cliente_id=? AND entidad_id=?", [e.empresa, e.cliente, e.entidad]);
    try {
      const resultado = await listarViajesPendientesFiscal({ empresaId: e.empresa, usuarioId: e.usuario }, {});
      expect(resultado.items).toEqual([]); expect(resultado.totalReal).toBe(0);
    } finally { await m.pool!.query("UPDATE tms_cliente_entidad_fiscal SET vigente=1 WHERE empresa_id=? AND cliente_id=? AND entidad_id=?", [e.empresa, e.cliente, e.entidad]); }
  });
  it("rechaza una entidad fiscal ajena al usuario", async () => {
    await expect(listarViajesPendientesFiscal({ empresaId: e.empresa, usuarioId: e.usuario, entidadId: 2147483647 }, {})).rejects.toThrow();
  });
});
