import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => m.pool }));
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { conTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";
import { crearBorrador, incorporarViajes } from "./borradores";
import { adaptadorMileniumLab } from "./fiscal-milenium-lab";

/**
 * REP-SEM ↔ MILENIUM — prueba CONJUNTA en MariaDB desechable: esquema real de main + modelo Reportes (03-001, 06-001/002/003, 08-001/002) + las cuatro migraciones fiscales de Milenium,
 * con el helper `conTransaccionFiscal` y `asignarEntidadFiscalViaje` REALES de Codex (SHA 907bf7d8) frente a las operaciones de Reportes adaptadas al protocolo común.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/integracion-milenium.db.test.ts
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>; eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown; instalarEconomia(db: string): unknown; instalarExportaciones(db: string): unknown; instalarAprobacion(db: string): unknown; instalarInmutabilidad(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string }; fixtures(c: unknown, modo: string): Record<string, (...a: unknown[]) => Promise<number>>;
};
const MIGRACIONES = ["fiscal-fuente-preparada", "fiscal-permisos-b1", "fiscal-version-asignacion", "tms-atribucion-fiscal"].map((x) => `sql/migrate-2026-12-${x}.sql`);

describe.skipIf(!habilitado)("Reportes ↔ Milenium: protocolo fiscal común (esquemas reales, helper real de Codex)", { timeout: 120_000 }, () => {
  let ent: Entorno; let amb: { db: string; token: string; modo: string }; let pool: Pool;
  let E = 0, U = 0, C = 0, EN = 0, EN2 = 0, PL = 0;
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
  const adapt = adaptadorMileniumLab("gestion");
  const act = () => ({ usuarioId: U, empresaId: E, entidadIds: [EN, EN2], fiscal: adapt });
  let n = 0; const clave = () => `ij-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno;
    amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); ent.instalarExportaciones(amb.db); ent.instalarAprobacion(amb.db); ent.instalarInmutabilidad(amb.db);
    const cfg = ent.configuracion();
    for (const f of MIGRACIONES) {
      const r = spawnSync("mariadb", ["--no-defaults", ...(cfg.socketPath ? ["-S", cfg.socketPath] : ["-h", cfg.host, "-P", String(cfg.port)]), `-u${cfg.user}`, ...(cfg.password ? [`-p${cfg.password}`] : []), amb.db], { input: readFileSync(join(process.cwd(), f)), encoding: "utf8" });
      if (r.status !== 0) throw new Error(`migración ${f}: ${r.stderr}`);
    }
    pool = mysql.createPool({ socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 10 });
    m.pool = pool;
    const fx = ent.fixtures(pool, "real");
    E = await fx.empresa(); U = await fx.usuario(); C = await fx.clienteTms(E); EN = await fx.entidad(E); EN2 = await fx.entidad(E);
    PL = await fx.plantilla(E, C); await fx.plantillaEntidad(E, PL, EN); await fx.plantillaEntidad(E, PL, EN2); await pool.query("UPDATE rep_plantillas SET estado = 'VIGENTE' WHERE id = ?", [PL]);
    await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [U, E]); await pool.query("UPDATE usuarios SET activo = 1 WHERE id = ?", [U]);
    for (const en of [EN, EN2]) {
      await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [E, en, U, U]);
      await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [E, C, en]);
    }
    (globalThis as { __fx?: unknown }).__fx = fx;
  }, 180_000);
  afterAll(async () => { await pool?.end().catch(() => undefined); if (amb) await ent.eliminarEntorno(amb); }, 120_000);

  const viaje = async (entidad: number | null) => {
    const fx = (globalThis as unknown as { __fx: Record<string, (...a: unknown[]) => Promise<number>> }).__fx;
    const plan = await fx.plan(E, C, "Cerrado"); await pool.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = 'GTQ' WHERE id = ?", [plan]);
    if (entidad !== null) await asignarEntidadFiscalViaje({ empresaId: E, usuarioId: U, planId: plan, entidadId: entidad, motivo: "Clasificación sintética de laboratorio" });
    return plan;
  };
  const crea = (planIds: number[]) => crearBorrador(pool, act() as never, { clienteId: C, entidadId: EN, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds, clave: clave() });
  const codigos = (r: unknown) => ((r as { rechazos?: { planId: number; codigo: string }[] }).rechazos ?? []).map((x) => `${x.planId}:${x.codigo}`).sort();

  it("la atribución REAL (entidad_fiscal_id de Milenium) decide: sin clasificar ⇒ ATRIBUCION_PENDIENTE; otra entidad ⇒ ENTIDAD_INCOMPATIBLE; la del reporte ⇒ se crea e incorpora", async () => {
    const bueno = await viaje(EN), sin = await viaje(null), otra = await viaje(EN2);
    const r = await crea([sin, otra]); expect(r.ok).toBe(false); expect(codigos(r)).toEqual([`${otra}:ENTIDAD_INCOMPATIBLE`, `${sin}:ATRIBUCION_PENDIENTE`].sort());
    expect(Number((await q("SELECT COUNT(*) n FROM rep_reportes"))[0].n)).toBe(0);
    const c1 = await crea([bueno]); expect(c1.ok, JSON.stringify(c1)).toBe(true);
    const rep = (c1 as unknown as { reporte: { reporteId: number } }).reporte.reporteId; const v = Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [rep]))[0].v);
    const i1 = await incorporarViajes(pool, act() as never, rep, { planIds: [sin], clave: clave(), versionEsperada: v }); expect(i1.ok).toBe(false);
    const i2 = await incorporarViajes(pool, act() as never, rep, { planIds: [await viaje(EN)], clave: clave(), versionEsperada: v }); expect(i2.ok, JSON.stringify(i2)).toBe(true);
  });

  it("Codex rechaza reclasificar un viaje con línea vigente de Reportes (409) y la atribución no cambia", async () => {
    const [l] = await q("SELECT plan_id FROM rep_reporte_lineas WHERE vigente = 1 ORDER BY id LIMIT 1");
    await expect(asignarEntidadFiscalViaje({ empresaId: E, usuarioId: U, planId: Number(l.plan_id), entidadId: EN2, motivo: "Reclasificación sintética" })).rejects.toMatchObject({ status: 409 });
    expect(Number((await q("SELECT entidad_fiscal_id e FROM tms_planes_viaje WHERE id = ?", [Number(l.plan_id)]))[0].e)).toBe(EN);
  });

  it("CARRERA con el helper real: una reclasificación en curso (conTransaccionFiscal) hace esperar a Reportes; al confirmarse, la incorporación la ve y se rechaza — el viaje nunca entra a otra entidad", async () => {
    const [rp] = await q("SELECT id, version_fila v FROM rep_reportes ORDER BY id LIMIT 1"); const objetivo = await viaje(EN);
    let entrar!: () => void, continuar!: () => void; const dentro = new Promise<void>((r) => { entrar = r; }); const puerta = new Promise<void>((r) => { continuar = r; });
    const reclasificando = conTransaccionFiscal({ empresaId: E, usuarioId: U, accion: "gestion", viajes: [objetivo], cabeceras: [], permitirSinEntidad: true }, async ({ conexion }) => {
      entrar(); await puerta; await conexion.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=? WHERE empresa_id=? AND id=?", [EN2, E, objetivo]);
    });
    await dentro;
    let fin = false; const incorporando = incorporarViajes(pool, act() as never, Number(rp.id), { planIds: [objetivo], clave: clave(), versionEsperada: Number(rp.v) }).then((r) => { fin = true; return r; });
    await esperar(1000); expect(fin).toBe(false);   // espera el bloqueo del viaje
    continuar(); await reclasificando; const r = await incorporando;
    expect(r.ok).toBe(false); expect(codigos(r)).toEqual([`${objetivo}:ENTIDAD_INCOMPATIBLE`]);
    expect(Number((await q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id = ?", [objetivo]))[0].n)).toBe(0);
  });

  it("CARRERA inversa: mientras Reportes incorpora (viaje bloqueado), una reclasificación espera y luego es rechazada por la línea vigente", async () => {
    const [rp] = await q("SELECT id FROM rep_reportes ORDER BY id LIMIT 1"); const objetivo = await viaje(EN);
    const v = Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [Number(rp.id)]))[0].v);
    const [i, rec] = await Promise.allSettled([incorporarViajes(pool, act() as never, Number(rp.id), { planIds: [objetivo], clave: clave(), versionEsperada: v }), (async () => { await esperar(30); return asignarEntidadFiscalViaje({ empresaId: E, usuarioId: U, planId: objetivo, entidadId: EN2, motivo: "Reclasificación concurrente" }); })()]);
    const entro = Number((await q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id = ? AND vigente = 1", [objetivo]))[0].n) === 1;
    const entidad = Number((await q("SELECT entidad_fiscal_id e FROM tms_planes_viaje WHERE id = ?", [objetivo]))[0].e);
    // Resultado coherente en cualquier orden de llegada: o entró a la entidad del reporte (y la reclasificación falló), o la reclasificación ganó y la incorporación fue rechazada. Nunca línea en una entidad distinta.
    if (entro) { expect(entidad).toBe(EN); expect(rec.status).toBe("rejected"); } else { expect(entidad).toBe(EN2); expect(i.status === "fulfilled" && i.value.ok === false).toBe(true); }
  });
});
