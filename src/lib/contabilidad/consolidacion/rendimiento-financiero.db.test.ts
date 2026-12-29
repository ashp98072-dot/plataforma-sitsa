// NOVALVION B07 P2 — Rendimiento de lecturas financieras (cartera CxP a escala) y USUARIOS CONCURRENTES sobre la misma base consolidada desechable.
// Datos SINTÉTICOS. CONS_E2E=SI CONS_DB_PORT=<puerto>; escala: RF_ESCALA (por defecto 20000 facturas CxP). Salida opcional: RF_SALIDA=<ruta.json>.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { CA, habilitado, montarBase, nuevoNombreBase, type Base } from "./base-consolidada";
import { generarReporteCxp } from "@/lib/contabilidad/cxp/reportes-cxp";
import { seguimientoClientes, type ActorSeg } from "@/lib/reportes-semanales/seguimiento";

const state = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/contabilidad/reportes/estados-lab", async importOriginal => { const o = await importOriginal<typeof import("@/lib/contabilidad/reportes/estados-lab")>(); return { ...o, exigirLab: process.env.CONS_GUARDA_REAL === "SI" ? o.exigirLab : async () => {} }; });
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? state.pool!;
  return { getPool: () => state.pool, query: async (s: string, p: never[] = []) => (await cual().query(s, p))[0], execute: async (s: string, p: never[] = []) => (await cual().execute(s, p as never))[0] };
});
const d = habilitado ? describe : describe.skip;
const ESCALA = Math.max(500, Number(process.env.RF_ESCALA ?? 20000));
const mediciones: { operacion: string; filas: number; ms: number; presupuestoMs: number; concurrentes?: number }[] = [];

d("rendimiento financiero y concurrencia (MariaDB real)", () => {
  let b: Base;
  beforeAll(async () => {
    b = await montarBase(nuevoNombreBase()); state.pool = b.pool;
    const cx = await b.pool.getConnection();   // siembra masiva SINTÉTICA: sin FK de proveedores (el reporte no las necesita) en una conexión propia
    await cx.query("SET FOREIGN_KEY_CHECKS=0");
    for (let desde = 0; desde < ESCALA; desde += 1000) {
      const filas: unknown[][] = [];
      for (let i = desde; i < Math.min(ESCALA, desde + 1000); i++) filas.push([1, 10, 1 + (i % 50), "RF", String(i), "RF", String(i), "100.00", "100.00", `2027-01-${String(1 + (i % 28)).padStart(2, "0")}`, "FACTURA", "100.00", "SINTETICA", "GENERAL", 0, 91]);
      const [r] = (await cx.query("INSERT INTO cxp_facturas (empresa_id, entidad_id, proveedor_id, serie, numero, serie_norm, numero_norm, total_documento, total_neto_pagar, fecha_documento, tipo_documento, base_neto, regla_isr, regimen_fiscal_snapshot, sujeto_isr_snapshot, creado_por) VALUES ?", [filas])) as unknown as [{ insertId: number }];
      await cx.query("INSERT INTO cxp_factura_moneda_lab (empresa_id, entidad_id, factura_id, moneda, creado_por) SELECT empresa_id, entidad_id, id, 'GTQ', 91 FROM cxp_facturas WHERE id >= ? AND serie='RF'", [r.insertId]);
    }
    await cx.query("SET FOREIGN_KEY_CHECKS=1"); cx.release();
  }, 600000);
  afterAll(async () => {
    if (process.env.RF_SALIDA) { mkdirSync(path.dirname(process.env.RF_SALIDA), { recursive: true }); writeFileSync(process.env.RF_SALIDA, JSON.stringify({ escala: ESCALA, mediciones }, null, 2)); }
    await b?.cerrar();
  });

  it(`cartera CxP con ${ESCALA} facturas: totales exactos y dentro de presupuesto`, async () => {
    const t0 = performance.now(); const r = await generarReporteCxp(1, CA, "cartera", {}); const ms = Math.round(performance.now() - t0);
    mediciones.push({ operacion: "cartera CxP", filas: r.filas.length, ms, presupuestoMs: 60000 });
    expect(r.filas).toHaveLength(ESCALA);
    expect(r.totales.find(t => t.concepto === "Saldo actual")).toMatchObject({ moneda: "GTQ", total: (ESCALA * 100).toFixed(2) });
    expect(ms).toBeLessThan(60000);
  }, 120000);

  it("usuarios concurrentes: 20 lecturas simultáneas de la cartera CxP devuelven el MISMO resultado sin errores", async () => {
    const N = 20, t0 = performance.now();
    const rs = await Promise.all(Array.from({ length: N }, () => generarReporteCxp(1, CA, "cartera", {})));
    const ms = Math.round(performance.now() - t0); mediciones.push({ operacion: "cartera CxP concurrente", filas: ESCALA, ms, presupuestoMs: 180000, concurrentes: N });
    for (const r of rs) { expect(r.filas).toHaveLength(ESCALA); expect(r.totales.find(t => t.concepto === "Saldo actual")?.total).toBe((ESCALA * 100).toFixed(2)); }
    expect(ms).toBeLessThan(180000);
  }, 240000);

  it("seguimiento concurrente de dos empresas: cada usuario ve solo lo suyo", async () => {
    const a: ActorSeg = { usuarioId: 91, empresaId: 1, entidadIds: [10], entidadMontosIds: [10] }, o: ActorSeg = { usuarioId: 98, empresaId: 2, entidadIds: [20], entidadMontosIds: [] };
    const p = { desde: "2027-01-01", hasta: "2027-01-31", corte: "2027-01-31", pageSize: 100 };
    const rs = await Promise.all([...Array(10)].flatMap(() => [seguimientoClientes(b.pool, a, p), seguimientoClientes(b.pool, o, p)]));
    for (let i = 0; i < rs.length; i += 2) expect(JSON.stringify(rs[i])).toBe(JSON.stringify(rs[0]));
    expect(JSON.stringify(rs[1])).not.toBe(JSON.stringify(rs[0]));
  }, 120000);
});
