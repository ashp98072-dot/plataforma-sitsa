import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", async () => {
  const { conexionFiscalActual } = await import("@/lib/contabilidad/conexion-fiscal-contexto");
  const cual = () => conexionFiscalActual() ?? m.pool!;
  return {
    getPool: () => m.pool,
    query: async (sql: string, params: unknown[] = []) => (await cual().query(sql, params))[0],
    execute: async (sql: string, params: unknown[] = []) => (await cual().execute(sql, params as never))[0],
  };
});
vi.mock("@/lib/clientes/schema", () => ({ asegurarSchemaClientes: async () => {} }));
vi.mock("@/lib/clientes/repository", () => ({ asegurarVinculosTmsClientes: async () => {} }));
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { operarReporte, type ActorAprob, type Operacion } from "@/lib/reportes-semanales/aprobacion";
import { calcularReporte } from "@/lib/reportes-semanales/economia";
import { adaptadorMileniumLab } from "@/lib/reportes-semanales/fiscal-milenium-lab";
import { crearTarifa } from "@/lib/reportes-semanales/tarifas";
import { anularFactura, obtenerFactura } from "./facturas";
import { generarBorradorDesdeReporte } from "./desde-reporte";

/**
 * F7 — Reporte Semanal APROBADO → BORRADOR de factura, contra MariaDB DESECHABLE con el esquema real (arnés REP-SEM + migraciones fiscales + FACT).
 * Datos sintéticos; nunca emite ni certifica.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock REP_LAB_SIN_TLS=SI npx vitest run src/lib/facturacion/desde-reporte.db.test.ts --no-file-parallelism
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Amb = { db: string; token: string; modo: string };
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<Amb>; eliminarEntorno(e: Amb): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown; instalarEconomia(db: string): unknown; instalarExportaciones(db: string): unknown; instalarAprobacion(db: string): unknown; instalarInmutabilidad(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string }; fixtures(c: unknown, modo: string): Record<string, (...a: unknown[]) => Promise<number>>;
};
const MIGRACIONES = ["fiscal-fuente-preparada", "fiscal-permisos-b1", "fiscal-version-asignacion", "fiscal-estado-reportes", "tms-atribucion-fiscal"].map((x) => `sql/migrate-2026-12-${x}.sql`);
const TODOS = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica"];
const ambientes: Amb[] = []; const pools: Pool[] = []; let ent: Entorno;

describe.skipIf(!habilitado)("F7 — borrador de factura desde Reporte Semanal aprobado (MariaDB desechable)", { timeout: 240_000 }, () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(ivaPlantilla: "INCLUIDO" | "AGREGADO" | "POR_LINEA" = "INCLUIDO") {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" }); ambientes.push(amb);
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); ent.instalarExportaciones(amb.db); ent.instalarAprobacion(amb.db); ent.instalarInmutabilidad(amb.db);
    const cfg = ent.configuracion();
    for (const f of MIGRACIONES) {
      const r = spawnSync("mariadb", ["--no-defaults", ...(cfg.socketPath ? ["-S", cfg.socketPath] : ["-h", cfg.host, "-P", String(cfg.port)]), `-u${cfg.user}`, ...(cfg.password ? [`-p${cfg.password}`] : []), amb.db], { input: readFileSync(join(process.cwd(), f)), encoding: "utf8" });
      if (r.status !== 0) throw new Error(`migración ${f}: ${r.stderr}`);
    }
    const pool = mysql.createPool({ socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db, connectionLimit: 12 });
    pools.push(pool); m.pool = pool;
    const fx = ent.fixtures(pool, "real");
    const q = async (s: string, p: unknown[] = []) => (await pool.query<RowDataPacket[]>(s, p))[0];
    const E = await fx.empresa(), C = await fx.clienteTms(E), EN = await fx.entidad(E);
    const CC = await fx.clienteComercial(E, C);
    const [U, V] = [await fx.usuario(), await fx.usuario()];
    const PL = await fx.plantilla(E, C); await fx.plantillaEntidad(E, PL, EN);
    await pool.query("UPDATE rep_plantillas SET estado = 'VIGENTE', iva_tratamiento = ? WHERE id = ?", [ivaPlantilla, PL]);
    for (const u of [U, V]) {
      await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [u, E]); await pool.query("UPDATE usuarios SET activo = 1 WHERE id = ?", [u]);
      await pool.query("INSERT INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES (?,?,1)", [E, u]);
      await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [E, EN, u, U]);
    }
    await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [E, C, EN]);
    await pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,?,1,?)", [E, "HABILITADO", U]);
    const rutaId = async (codigo: string) => Number((await pool.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [E, C, codigo]) as unknown as [{ insertId: number }])[0].insertId);
    const R = await rutaId("RUTA-A"), R2 = await rutaId("RUTA-B");
    let n = 0; const clave = (k = "a") => `${k}-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;
    const actAprob = (u: number): ActorAprob => ({ usuarioId: u, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab, permisos: new Set(TODOS) });
    for (const [ruta, monto] of [[R, "1425.00"], [R2, "980.50"]] as const) {
      const t = await crearTarifa(pool, { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab }, { clienteId: C, rutaId: ruta, tamano: "", modo: "FIJA", monto, moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "alta de prueba", clave: clave("t") }); expect(t.ok, JSON.stringify(t)).toBe(true);
    }
    const version = async (rep: number) => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [rep]))[0].v);
    const viaje = async () => { const plan = await fx.plan(E, C, "Cerrado"); await pool.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = 'GTQ' WHERE id = ?", [plan]); await asignarEntidadFiscalViaje({ empresaId: E, usuarioId: U, planId: plan, entidadId: EN, motivo: "Clasificación sintética" }); return plan; };
    const op = async (rep: number, o: Operacion, u: number) => operarReporte(pool, actAprob(u), adaptadorMileniumLab, rep, o, { clave: clave("o"), versionEsperada: await version(rep) });
    const ok = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r; };
    /** Reporte APROBADO con dos viajes cerrados (1425.00 + 980.50). `ivaLineas`: valor de precio_incluye_iva por línea (null = sin definir). */
    const aprobado = async (ivaLineas: (0 | 1 | null)[] = [null, null]) => {
      const rep = Number(await fx.reporte({ empresa: E, cliente: C, plantilla: PL, entidad: EN, usuario: U } as never)); const planes: number[] = [];
      for (const ruta of ["RUTA-A", "RUTA-B"]) {
        const plan = await viaje(); planes.push(plan);
        // Regla vigente de Facturación (borrador-calculo): el viaje debe tener tarifa_comercial > 0 y ruta/destino identificables; el importe FACTURADO es el monto_final del reporte (montoAsignado).
        await pool.query("UPDATE tms_planes_viaje SET tarifa_comercial = 1, ruta_codigo_historico = ?, lugar_descarga_historico = 'Destino sintético' WHERE id = ?", [`RUTA-${plan}`, plan]);
        await pool.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por,ruta_codigo) VALUES (?,?,?,?,?,?,'2026-12-07','Cerrado',NOW(),?,?)", [E, rep, C, PL, plan, `V${plan}`, U, ruta]);
      }
      ok(await calcularReporte(pool, { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab }, rep, { clave: clave("c"), versionEsperada: await version(rep) }));
      const ls = await q("SELECT id FROM rep_reporte_lineas WHERE reporte_id = ? AND vigente = 1 ORDER BY id", [rep]);
      for (let i = 0; i < ls.length; i++) await pool.query("UPDATE rep_reporte_lineas SET precio_incluye_iva = ? WHERE id = ?", [ivaLineas[i], ls[i].id]);
      ok(await op(rep, "ENVIAR", U)); ok(await op(rep, "APROBAR", V));
      return { rep, planes };
    };
    const actor = { empresaId: E, usuarioId: U, usuario: "usuario-sintetico" };
    const opciones = { fiscal: adaptadorMileniumLab, actorAprob: actAprob(V) };
    const generar = (rep: number, o: Partial<typeof opciones> = {}) => generarBorradorDesdeReporte(actor, rep, { ...opciones, ...o });
    return { pool, q, E, C, CC, EN, U, V, actor, generar, aprobado, version, op, actAprob };
  }

  it("flujo: reporte aprobado → UN borrador (nunca emitida) con vínculo por línea; el reintento y 5 llamadas concurrentes devuelven la MISMA factura", async () => {
    const p = await preparar("INCLUIDO"); const { rep } = await p.aprobado();
    const r1 = await p.generar(rep); expect(r1, JSON.stringify(r1)).toMatchObject({ estado: "CREADA", lineas: 2 });
    const fid = (r1 as { facturaId: number }).facturaId;
    const [f] = await p.q("SELECT estado_admin, entidad_id, CAST(monto_total AS CHAR) t FROM fact_facturas WHERE id = ?", [fid]);
    expect(String(f.estado_admin)).toBe("Borrador"); expect(Number(f.entidad_id)).toBe(p.EN); expect(Number(f.t)).toBeCloseTo(2405.5, 2);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_linea_facturas WHERE factura_id = ? AND vigente = 1 AND reporte_id = ?", [fid, rep]))[0].n)).toBe(2);
    expect(Number((await p.q("SELECT COUNT(*) n FROM fel_documentos"))[0].n)).toBe(0);                       // no certifica
    const r2 = await p.generar(rep); expect(r2).toMatchObject({ estado: "REUTILIZADA", facturaId: fid });
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => p.generar(rep)));
    for (const r of rs) expect(r, JSON.stringify(r)).toMatchObject({ estado: "REUTILIZADA", facturaId: fid });
    expect(Number((await p.q("SELECT COUNT(*) n FROM fact_facturas"))[0].n)).toBe(1);
  });

  it("concurrencia desde cero: 5 generaciones simultáneas crean UNA sola factura", async () => {
    const p = await preparar("INCLUIDO"); const { rep } = await p.aprobado();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => p.generar(rep)));
    for (const r of rs) expect(["CREADA", "REUTILIZADA"], JSON.stringify(r)).toContain(r.estado);
    expect(rs.filter((r) => r.estado === "CREADA").length).toBe(1);
    expect(Number((await p.q("SELECT COUNT(*) n FROM fact_facturas"))[0].n)).toBe(1);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_linea_facturas WHERE vigente = 1"))[0].n)).toBe(2);
  });

  it("bloqueos: inexistente, no aprobado y huella rota (la atribución fiscal cambió tras aprobar); en cada caso no se escribe nada y al restaurar sí se genera", async () => {
    const p = await preparar("INCLUIDO"); const { rep, planes } = await p.aprobado();
    const vacio = async () => { expect(Number((await p.q("SELECT COUNT(*) n FROM fact_facturas"))[0].n)).toBe(0); expect(Number((await p.q("SELECT COUNT(*) n FROM rep_linea_facturas"))[0].n)).toBe(0); };
    expect(await p.generar(999999)).toMatchObject({ estado: "BLOQUEADA", codigo: "REPORTE_INEXISTENTE", status: 404 });
    // La atribución fiscal forma parte de la huella aprobada: si cambia por fuera después de aprobar, la integridad ya no coincide.
    await p.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id = NULL WHERE id = ?", [planes[0]]);
    expect(await p.generar(rep)).toMatchObject({ estado: "BLOQUEADA", codigo: "INTEGRIDAD_NO_VERIFICADA" }); await vacio();
    await p.pool.query("UPDATE tms_planes_viaje SET entidad_fiscal_id = ? WHERE id = ?", [p.EN, planes[0]]);
    // Sin aprobar (devuelto a revisión) tampoco se factura.
    await p.pool.query("UPDATE rep_reportes SET estado = 'EN_REVISION' WHERE id = ?", [rep]).catch(() => undefined);
    const e = String((await p.q("SELECT estado e FROM rep_reportes WHERE id = ?", [rep]))[0].e);
    if (e !== "APROBADO") { expect(await p.generar(rep)).toMatchObject({ estado: "BLOQUEADA", codigo: "NO_APROBADO" }); await vacio(); await p.pool.query("UPDATE rep_reportes SET estado = 'APROBADO' WHERE id = ?", [rep]); }
    const ok = await p.generar(rep); expect(ok, JSON.stringify(ok)).toMatchObject({ estado: "CREADA" });
  });

  it("IVA: INCLUIDO/AGREGADO desde la plantilla; POR_LINEA sin definir BLOQUEA sin escribir; POR_LINEA definido genera", async () => {
    const a = await preparar("POR_LINEA"); const { rep } = await a.aprobado([1, null]);
    const b = await a.generar(rep); expect(b).toMatchObject({ estado: "BLOQUEADA", codigo: "IVA_NO_DEFINIDO" });
    expect(Number((await a.q("SELECT COUNT(*) n FROM fact_facturas"))[0].n)).toBe(0); expect(Number((await a.q("SELECT COUNT(*) n FROM rep_linea_facturas"))[0].n)).toBe(0);
    const p2 = await preparar("POR_LINEA"); const x = await p2.aprobado([1, 0]);
    const ok2 = await p2.generar(x.rep); expect(ok2, JSON.stringify(ok2)).toMatchObject({ estado: "CREADA" });
    const ivas = await p2.q("SELECT precio_incluye_iva i FROM fact_factura_lineas WHERE factura_id = ? ORDER BY orden", [(ok2 as { facturaId: number }).facturaId]);
    expect(ivas.map((r) => Number(r.i))).toEqual([1, 0]);
    const p3 = await preparar("AGREGADO"); const y = await p3.aprobado([null, null]);
    const ok3 = await p3.generar(y.rep); expect(ok3, JSON.stringify(ok3)).toMatchObject({ estado: "CREADA" });
    const [t] = await p3.q("SELECT CAST(monto_total AS CHAR) t FROM fact_facturas WHERE id = ?", [(ok3 as { facturaId: number }).facturaId]);
    expect(Number(t.t)).toBeCloseTo(2405.5 * 1.12, 2);
  });

  it("anular la factura libera las líneas (vínculo cerrado, no borrado) y permite generar otra; la trazabilidad histórica se conserva", async () => {
    const p = await preparar("INCLUIDO"); const { rep } = await p.aprobado();
    const r1 = await p.generar(rep); const fid = (r1 as { facturaId: number }).facturaId;
    const an = await anularFactura(p.actor, fid, "prueba F7");
    expect((an as { ok?: boolean }).ok, JSON.stringify(an)).toBe(true);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_linea_facturas WHERE factura_id = ? AND vigente = 0 AND cerrado_motivo IS NOT NULL", [fid]))[0].n)).toBe(2);
    const r2 = await p.generar(rep); expect(r2, JSON.stringify(r2)).toMatchObject({ estado: "CREADA" });
    expect((r2 as { facturaId: number }).facturaId).not.toBe(fid);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_linea_facturas WHERE reporte_id = ?", [rep]))[0].n)).toBe(4);
    expect(obtenerFactura).toBeDefined();
  });
});
