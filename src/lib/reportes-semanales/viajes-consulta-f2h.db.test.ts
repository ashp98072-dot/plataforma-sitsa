import { join } from "node:path";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consultarViajes, type PoolLectura, type ResultadoConsulta } from "./viajes-consulta";
import type { FiltrosViajes } from "./validacion";

/**
 * REP-SEM-05 — correcciones F2 (H01 estado desconocido, H03 concurrencia y paginación, H04 vínculos de otra empresa, km múltiple) contra MariaDB DESECHABLE.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/viajes-consulta-f2h.db.test.ts --no-file-parallelism
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: unknown, modo: string): Record<string, (...a: never[]) => Promise<number>>;
};
let ent: Entorno;
const ambientes: { db: string; token: string; modo: string }[] = [];
const pools: Pool[] = [];
const F: FiltrosViajes = { clienteId: 0, fechaDesde: "2026-12-07", fechaHasta: "2026-12-13", estado: null, reporte: "todos", facturacion: "todos", q: "", page: 1, pageSize: 25 };
const ok = (r: ResultadoConsulta) => { if (r.estado !== "OK") throw new Error(`esperaba OK, llegó ${r.estado}`); return r; };

async function crear(conModelo: boolean) {
  const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
  ambientes.push(amb);
  if (conModelo) ent.instalarModelo(amb.db);
  const cfg = ent.configuracion();
  const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db };
  const pool = mysql.createPool({ ...conf, connectionLimit: 1 });
  const admin = mysql.createPool({ ...conf, connectionLimit: 3 });
  pools.push(pool, admin);
  const ins = async (q: string, p: unknown[] = []) => Number((await admin.query(q, p) as unknown as [{ insertId: number }])[0].insertId);
  const fx = ent.fixtures(admin, "real");
  const E1 = await fx.empresa(); const E2 = await fx.empresa();
  const A = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [E1, "Alfa"]);
  const plan = (codigo: string, estado: string, fecha: string, empresa = E1, cliente = A) =>
    ins("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,estado,fecha_plan) VALUES (?,?,?,?,?)", [empresa, codigo, cliente, estado, fecha]);
  return { amb, pool, admin, ins, fx, E1, E2, A, plan };
}
const consultar = (pool: PoolLectura, e: number, A: number, over: Partial<FiltrosViajes> = {}) => consultarViajes(pool, e, { ...F, clienteId: A, ...over });

/** Pool que ejecuta `tras()` justo DESPUÉS del COUNT de la consulta (simula otra sesión que modifica datos entre el conteo y la página). */
function conInterferencia(pool: Pool, tras: () => Promise<void>): PoolLectura {
  let hecho = false;
  return {
    async getConnection() {
      const conn = await pool.getConnection();
      return new Proxy(conn, {
        get(t, prop, rec) {
          if (prop === "query") {
            return async (...args: unknown[]) => {
              const r = await (t.query as (...a: unknown[]) => Promise<unknown>)(...args);
              if (!hecho && typeof args[0] === "string" && /^\s*SELECT COUNT\(/i.test(args[0])) { hecho = true; await tras(); }
              return r;
            };
          }
          const v = Reflect.get(t, prop, rec);
          return typeof v === "function" ? v.bind(t) : v;
        },
      }) as PoolConnection;
    },
  };
}

describe.skipIf(!habilitado)("F2 — correcciones H01/H03/H04 y km múltiple (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 90_000);

  it("H01: sin el modelo rep_* el estado es DESCONOCIDO (no SIN_REPORTE): nada seleccionable ni facturable y con diagnóstico comprensible", async () => {
    const c = await crear(false);
    await c.plan("V-1", "Cerrado", "2026-12-08"); await c.plan("V-2", "Programado", "2026-12-09");
    const r = ok(await consultar(c.pool, c.E1, c.A));
    expect(r.viajes).toHaveLength(2);
    for (const v of r.viajes) {
      expect(v.reporte.estado).toBe("DESCONOCIDO");
      expect(v.reporte.estado).not.toBe("SIN_REPORTE");
      expect(v.seleccionable).toBe(false);
      expect(v.facturable).toBe(false);
      expect(v.motivosBloqueo.join(" ")).toMatch(/no se puede verificar/i);
    }
    expect(r.fuentes.reportes).toBe("NO_DISPONIBLE");
    expect(r.diagnosticos.map((d) => d.codigo)).toEqual(expect.arrayContaining(["MODELO_REPORTES_NO_DISPONIBLE"]));
    expect(r.diagnosticos[0].mensaje.length).toBeGreaterThan(20);
    // los filtros no inventan: «en reporte» no devuelve nada y «sin reporte» NO afirma que estén libres
    expect(ok(await consultar(c.pool, c.E1, c.A, { reporte: "en_reporte" })).total).toBe(0);
    expect(ok(await consultar(c.pool, c.E1, c.A, { reporte: "sin_reporte" })).viajes.every((v) => !v.seleccionable)).toBe(true);
  }, 120_000);

  it("H01: con el modelo de reportes pero sin el de borradores se sabe qué está en un reporte, pero NO se puede guardar", async () => {
    const c = await crear(true);
    await c.plan("V-1", "Cerrado", "2026-12-08");
    await c.admin.query("ALTER TABLE rep_reportes DROP INDEX uq_reprep_numero, DROP COLUMN numero");   // base DESECHABLE: simula un esquema a medias
    const r = ok(await consultar(c.pool, c.E1, c.A));
    expect(r.viajes[0].reporte.estado).toBe("SIN_REPORTE");
    expect(r.fuentes.borradores).toBe("NO_DISPONIBLE");
    expect(r.diagnosticos.map((d) => d.codigo)).toEqual(["BORRADORES_NO_DISPONIBLES"]);
  }, 120_000);

  it("H03: entre el conteo y la página otra sesión cambia datos y el resultado sigue siendo coherente (instantánea)", async () => {
    const c = await crear(true);
    for (let i = 1; i <= 6; i++) await c.plan(`V-${i}`, "Cerrado", "2026-12-08");
    // pageSize grande: con instantánea la página trae exactamente `total`; sin ella traería el viaje nuevo
    const nuevo = conInterferencia(c.pool, async () => { await c.plan("V-NUEVO", "Cerrado", "2026-12-09"); });
    const r = ok(await consultar(nuevo, c.E1, c.A, { pageSize: 100 }));
    expect(r.total).toBe(6);
    expect(r.viajes).toHaveLength(6);
    expect(r.viajes.map((v) => v.codigo)).not.toContain("V-NUEVO");
    // todos los viajes de la página se cancelan después del conteo: no es un error ni una página inconsistente
    const cancelar = conInterferencia(c.pool, async () => { await c.admin.query("UPDATE tms_planes_viaje SET estado='Cancelado' WHERE empresa_id=? AND cliente_id=?", [c.E1, c.A]); });
    const r2 = ok(await consultar(cancelar, c.E1, c.A, { pageSize: 100 }));
    expect(r2.total).toBe(7);   // el conteo es el de la instantánea (6 + V-NUEVO, que ya existía); el resultado no cambia por la cancelación posterior
    expect(r2.viajes).toHaveLength(7);
  }, 120_000);

  it("H03: una página sin filas nunca arma `IN ()` (SQL inválido) y devuelve una respuesta vacía coherente", async () => {
    const c = await crear(true);
    for (let i = 1; i <= 3; i++) await c.plan(`V-${i}`, "Cerrado", "2026-12-08");
    const consultas: string[] = [];
    const espia: PoolLectura = { async getConnection() { const conn = await c.pool.getConnection(); return new Proxy(conn, { get(t, p, r) { if (p === "query") return async (...a: unknown[]) => { if (typeof a[0] === "string") consultas.push(a[0]); return (t.query as (...x: unknown[]) => Promise<unknown>)(...a); }; const v = Reflect.get(t, p, r); return typeof v === "function" ? v.bind(t) : v; } }) as PoolConnection; } };
    const r = ok(await consultar(espia, c.E1, c.A, { page: 50 }));
    expect(r.viajes).toEqual([]);
    expect(r.total).toBe(3);
    expect(consultas.some((q) => /IN \(\s*\)/.test(q))).toBe(false);
    const r0 = ok(await consultar(espia, c.E1, c.A, { q: "no-existe-xyz" }));
    expect(r0).toMatchObject({ total: 0, viajes: [], totalPaginas: 1 });   // el contrato de F2: al menos una página
    expect(consultas.some((q) => /IN \(\s*\)/.test(q))).toBe(false);
  }, 120_000);

  it("H04: un vínculo de factura de OTRA empresa NO es «sin factura»: se marca inconsistente, no es seleccionable ni facturable y no se filtra nada de la factura ajena", async () => {
    const c = await crear(true);
    const libre = await c.plan("V-LIBRE", "Cerrado", "2026-12-08");
    const raro = await c.plan("V-RARO", "Cerrado", "2026-12-09");
    const ccX = await c.ins("INSERT INTO clientes(empresa_id,nombre) VALUES (?,?)", [c.E2, "Cliente de la otra empresa"]);
    const enX = await c.fx.entidad(c.E2 as never); const us = await c.fx.usuario();
    const facX = await c.fx.factura(c.E2 as never, enX as never, ccX as never, us as never);
    await c.ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,777.77)", [facX, raro]);
    const r = ok(await consultar(c.pool, c.E1, c.A));
    const v = r.viajes.find((x) => x.id === raro)!;
    expect(v.facturacion).toBe("Vínculo inconsistente");
    expect(v.seleccionable).toBe(false);
    expect(v.facturable).toBe(false);
    expect(v.motivosBloqueo.join(" ")).toMatch(/inconsistente/i);
    expect(r.viajes.find((x) => x.id === libre)!.seleccionable).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/777|otra empresa"|Cliente de la otra/);
    expect(ok(await consultar(c.pool, c.E1, c.A, { facturacion: "sin_facturar" })).viajes.map((x) => x.id)).toEqual([libre]);
    expect(ok(await consultar(c.pool, c.E1, c.A, { facturacion: "inconsistente" })).viajes.map((x) => x.id)).toEqual([raro]);
    // desde la otra empresa: el viaje no existe
    const rows = (await c.admin.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_factura_viajes"))[0];
    expect(Number(rows[0].n)).toBe(1);
  }, 120_000);

  it("km múltiple: más de un registro de Flota para el viaje ⇒ MULTIPLE, sin elegir uno ni sumar", async () => {
    const c = await crear(true);
    const v = await c.plan("V-KM2", "Cerrado", "2026-12-08");
    const veh = await c.ins("INSERT INTO flota_vehiculos(empresa_id,placa) VALUES (?,?)", [c.E1, "FV-1"]);
    for (const [ks, kl] of [[100, 150], [150, 220]]) await c.ins("INSERT INTO flota_viajes(empresa_id,vehiculo_id,piloto_nombre,hora_salida,km_salida,km_llegada,estado,plan_id) VALUES (?,?,?,'2026-12-08 06:00:00',?,?,'cerrado',?)", [c.E1, veh, "P", ks, kl, v]);
    const w = ok(await consultar(c.pool, c.E1, c.A)).viajes[0];
    expect(w.km).toEqual({ estado: "MULTIPLE", salida: null, llegada: null, recorridos: null });
  }, 120_000);
});
