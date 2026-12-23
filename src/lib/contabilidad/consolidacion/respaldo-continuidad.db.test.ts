// MIL-ACEL-CIERRE-01 P0-B (R09) — continuidad de escritores REALES sobre la base RESTAURADA en la instancia independiente (laboratorio desechable).
// Se ejecuta DESPUÉS de scripts/ci/integracion/respaldo-restauracion-lab.mjs con R09_CONSERVAR_DESTINO=SI. No es recuperación acreditada de producción.
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => ({
  getPool: () => state.pool,
  query: async (s: string, p: never[] = []) => (await state.pool!.query(s, p))[0],
  execute: async (s: string, p: never[] = []) => (await state.pool!.execute(s, p as never))[0],
}));
import { registrarAsiento } from "@/lib/contabilidad/asientos";

const habilitado = process.env.R09_CONTINUIDAD === "SI" && Boolean(process.env.R09_DESTINO_PORT) && /^mil04_lab_[a-f0-9]{32}$/.test(process.env.R09_BASE ?? "");
const CA = { entidadId: 10, usuarioId: 91, admin: false };

describe.skipIf(!habilitado)("R09: continuidad de escritores sobre la base restaurada", { timeout: 120_000 }, () => {
  let pool: Pool;
  const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
  const saldo = async (emp: number, ent: number, codigo: string) => Number((await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_cuentas c ON c.id=d.cuenta_id WHERE d.empresa_id=? AND d.entidad_id=? AND c.codigo=?", [emp, ent, codigo]))[0].s);
  const cuenta = async (codigo: string) => Number((await q("SELECT id FROM cont_cuentas WHERE empresa_id=1 AND entidad_id=10 AND codigo=?", [codigo]))[0].id);
  beforeAll(async () => {
    expect(process.env.R09_DESTINO_PORT).not.toBe(process.env.R09_ORIGEN_PORT);
    pool = mysql.createPool({ host: "127.0.0.1", port: Number(process.env.R09_DESTINO_PORT), user: "root", password: "", database: process.env.R09_BASE, connectionLimit: 5, dateStrings: true });
    state.pool = pool;
  });
  afterAll(async () => { await pool?.end(); });

  it("un asiento nuevo continúa la numeración, mueve el Mayor exactamente su importe, no toca otra empresa y es idempotente por número", async () => {
    const maxAntes = Number((await q("SELECT MAX(id) m FROM cont_asientos"))[0].m);
    const aiAntes = Number((await q("SELECT auto_increment a FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='cont_asientos'"))[0].a);
    const banco0 = await saldo(1, 10, "1101"), gasto0 = await saldo(1, 10, "5101"), otra0 = await saldo(2, 20, "1101");
    const lineas = [{ cuentaId: await cuenta("5101"), debe: 100, haber: 0 }, { cuentaId: await cuenta("1101"), debe: 0, haber: 100 }];
    const id = await registrarAsiento(1, "u91", { numero: "R09-CONT-001", fecha: "2026-12-16", lineas }, CA);
    expect(Number(id)).toBeGreaterThan(maxAntes);
    expect(Number(id)).toBe(aiAntes);                                   // el contador restaurado continúa sin reutilizar ni saltar
    expect(await saldo(1, 10, "5101")).toBeCloseTo(gasto0 + 100, 2);
    expect(await saldo(1, 10, "1101")).toBeCloseTo(banco0 - 100, 2);
    expect(await saldo(2, 20, "1101")).toBeCloseTo(otra0, 2);           // aislamiento entre empresas
    const dup = await registrarAsiento(1, "u91", { numero: "R09-CONT-001", fecha: "2026-12-16", lineas }, CA).then(() => "ok", e => String((e as Error).message));
    expect(Number((await q("SELECT COUNT(*) n FROM cont_asientos WHERE empresa_id=1 AND entidad_id=10 AND numero='R09-CONT-001'"))[0].n), String(dup)).toBe(1);
    expect(await saldo(1, 10, "5101")).toBeCloseTo(gasto0 + 100, 2);    // el reintento no duplicó el efecto
  });

  it("un asiento descuadrado se rechaza sin efectos parciales y los totales siguen en partida doble", async () => {
    const n0 = Number((await q("SELECT COUNT(*) n FROM cont_asiento_detalle"))[0].n);
    const lineas = [{ cuentaId: await cuenta("5101"), debe: 50, haber: 0 }, { cuentaId: await cuenta("1101"), debe: 0, haber: 40 }];
    await expect(registrarAsiento(1, "u91", { numero: "R09-CONT-DESC", fecha: "2026-12-16", lineas }, CA)).rejects.toBeDefined();
    expect(Number((await q("SELECT COUNT(*) n FROM cont_asiento_detalle"))[0].n)).toBe(n0);
    expect(Number((await q("SELECT COUNT(*) n FROM (SELECT asiento_id FROM cont_asiento_detalle GROUP BY asiento_id HAVING ROUND(SUM(debe)-SUM(haber),2)<>0) x"))[0].n)).toBe(0);
  });
});
