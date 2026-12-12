import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("@/lib/db", () => ({ getPool: () => m.pool }));
import { conTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";
import { asignarEntidadFiscalViaje } from "@/lib/tms/atribucion-fiscal-viaje";
import { aprobacionVerificada, estadoRevision, operarReporte, type ActorAprob, type Operacion } from "./aprobacion";
import { huellaContenido, type ContenidoCongelado } from "./aprobacion-huella";
import { calcularReporte } from "./economia";
import { adaptadorMileniumLab } from "./fiscal-milenium-lab";
import { crearTarifa } from "./tarifas";

/**
 * REP-SEM-09 — LABORATORIO CONJUNTO Reportes ↔ Milenium, parte de revisión/aprobación/anulación: esquema real de main + modelo Reportes (hasta 08-002) + las migraciones fiscales de Milenium (incluida
 * la del estado del módulo), el helper REAL `conTransaccionFiscal` y `asignarEntidadFiscalViaje` REAL. Datos sintéticos; solo bases desechables.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/integracion-milenium-aprobacion.db.test.ts --no-file-parallelism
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
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ambientes: Amb[] = []; const pools: Pool[] = []; let ent: Entorno;

describe.skipIf(!habilitado)("Reportes ↔ Milenium (MariaDB desechable, esquemas reales): revisión, aprobación, anulación, revocación, estado, rollback e inmutabilidad", { timeout: 180_000 }, () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar() {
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
    const E = await fx.empresa(), C = await fx.clienteTms(E), EN = await fx.entidad(E), EN2 = await fx.entidad(E);
    const [U, V, W] = [await fx.usuario(), await fx.usuario(), await fx.usuario()];
    const PL = await fx.plantilla(E, C); await fx.plantillaEntidad(E, PL, EN); await pool.query("UPDATE rep_plantillas SET estado = 'VIGENTE' WHERE id = ?", [PL]);
    for (const u of [U, V, W]) {
      await pool.query("INSERT INTO usuario_empresa(usuario_id,empresa_id) VALUES (?,?)", [u, E]); await pool.query("UPDATE usuarios SET activo = 1 WHERE id = ?", [u]);
      await pool.query("INSERT INTO cont_fiscal_autoridades(empresa_id,usuario_id,activa) VALUES (?,?,1)", [E, u]);
      for (const en of [EN, EN2]) await pool.query("INSERT INTO cont_fiscal_asignaciones(empresa_id,entidad_id,usuario_id,vigente,actualizado_por,puede_consultar,puede_gestionar,puede_aprobar) VALUES (?,?,?,1,?,1,1,1)", [E, en, u, U]);
    }
    for (const en of [EN, EN2]) await pool.query("INSERT INTO tms_cliente_entidad_fiscal(empresa_id,cliente_id,entidad_id,vigente) VALUES (?,?,?,1)", [E, C, en]);
    await pool.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,?,1,?)", [E, "HABILITADO", U]);
    const rutaId = async (codigo: string) => Number((await pool.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [E, C, codigo]) as unknown as [{ insertId: number }])[0].insertId);
    const R = await rutaId("RUTA-A"), R2 = await rutaId("RUTA-B");
    let n = 0; const clave = (k = "a") => `${k}-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;
    const actor = (u: number): ActorAprob => ({ usuarioId: u, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab, permisos: new Set(TODOS) });
    for (const [ruta, monto] of [[R, "1425.00"], [R2, "980.50"]] as const) {
      const t = await crearTarifa(pool, { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab }, { clienteId: C, rutaId: ruta, tamano: "", modo: "FIJA", monto, moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "alta de prueba", clave: clave("t") }); expect(t.ok, JSON.stringify(t)).toBe(true);
    }
    const version = async (rep: number) => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [rep]))[0].v);
    const estado = async (rep: number) => String((await q("SELECT estado e FROM rep_reportes WHERE id = ?", [rep]))[0].e);
    /** Viaje cerrado clasificado con el consumidor REAL de Codex (nada de siembra directa de la atribución). */
    const viaje = async () => { const plan = await fx.plan(E, C, "Cerrado"); await pool.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = 'GTQ' WHERE id = ?", [plan]); await asignarEntidadFiscalViaje({ empresaId: E, usuarioId: U, planId: plan, entidadId: EN, motivo: "Clasificación sintética" }); return plan; };
    const op = (rep: number, o: Operacion, u: number, x: { motivo?: string; version?: number } = {}) => operarReporte(pool, actor(u), adaptadorMileniumLab, rep, o, { clave: clave("o"), versionEsperada: x.version ?? 0, motivo: x.motivo });
    const opv = async (rep: number, o: Operacion, u: number, motivo?: string) => op(rep, o, u, { motivo, version: await version(rep) });
    /** Reporte BORRADOR con dos viajes cerrados y calculados (1425.00 + 980.50). */
    const listo = async () => {
      const rep = Number(await fx.reporte({ empresa: E, cliente: C, plantilla: PL, entidad: EN, usuario: U } as never)); const planes: number[] = [];
      for (const ruta of ["RUTA-A", "RUTA-B"]) {
        const plan = await viaje(); planes.push(plan);
        await pool.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por,ruta_codigo) VALUES (?,?,?,?,?,?,'2026-12-07','Cerrado',NOW(),?,?)", [E, rep, C, PL, plan, `V${plan}`, U, ruta]);
      }
      const c = await calcularReporte(pool, { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: adaptadorMileniumLab }, rep, { clave: clave("c"), versionEsperada: await version(rep) }); expect(c.ok, JSON.stringify(c)).toBe(true);
      return { rep, planes };
    };
    const enRevision = async () => { const x = await listo(); const r = await opv(x.rep, "ENVIAR", U); expect(r.ok, JSON.stringify(r)).toBe(true); return x; };
    /** Huella de TODO lo económico y de estado del reporte (líneas, economía, cabecera, trazas). */
    const sello = async (rep: number) => String((await q(`SELECT SHA2(CONCAT_WS('|',
        (SELECT COALESCE(GROUP_CONCAT(CONCAT_WS(',',id,plan_id,vigente,monto_final,monto_calculado,tarifa_id,moneda) ORDER BY id),'') FROM rep_reporte_lineas WHERE reporte_id = ?),
        (SELECT COALESCE(GROUP_CONCAT(CONCAT_WS(',',e.linea_id,e.estado_calculo,e.version_fila,e.cortesia) ORDER BY e.linea_id),'') FROM rep_linea_economia e JOIN rep_reporte_lineas l ON l.id = e.linea_id WHERE l.reporte_id = ?),
        (SELECT CONCAT_WS(',',estado,version_fila,aprobado_total,aprobado_huella,aprobado_por) FROM rep_reportes WHERE id = ?),
        (SELECT COUNT(*) FROM rep_aprobaciones WHERE reporte_id = ?)),256) h`, [rep, rep, rep, rep]))[0].h);
    return { pool, q, E, C, EN, EN2, U, V, W, clave, actor, version, estado, viaje, op, opv, listo, enRevision, sello };
  }
  const ok = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r as Extract<T, { ok: true }>; };
  const mal = (r: { ok: boolean; codigo?: string }, codigo: string) => { expect(r.ok, JSON.stringify(r)).toBe(false); expect((r as { codigo: string }).codigo).toBe(codigo); };
  const codigos = (r: unknown) => ((r as { impedimentos?: { codigo: string }[] }).impedimentos ?? []).map((x) => x.codigo).sort();
  /** Retiene los viajes con el helper REAL, hace `trabajo` y espera a la compuerta: simula una reclasificación o un escritor fiscal en curso. */
  function retener(p: Awaited<ReturnType<typeof preparar>>, viajes: number[], trabajo: (c: { query: (...a: never[]) => Promise<unknown> }) => Promise<void>) {
    let abre!: () => void, entro!: () => void; const compuerta = new Promise<void>((r) => { abre = r; }); const dentro = new Promise<void>((r) => { entro = r; });
    const tarea = conTransaccionFiscal({ empresaId: p.E, usuarioId: p.U, accion: "gestion", viajes, cabeceras: [], permitirSinEntidad: true }, async ({ conexion }) => { entro(); await compuerta; await trabajo(conexion as never); });
    return { dentro, abre, tarea };
  }

  it("FLUJO con el helper real: ENVIAR → APROBAR → ANULAR; la huella aprobada se verifica contra la atribución REAL y el aviso PRELIMINAR solo cae con integridad COINCIDE", async () => {
    const p = await preparar(); const { rep, planes } = await p.listo();
    expect(await aprobacionVerificada(p.pool, p.actor(p.V), adaptadorMileniumLab, rep)).toBe(false);          // borrador: nunca verificado
    let usosHelper = 0; const espia = { ...adaptadorMileniumLab, conTransaccion: ((a: never, f: never) => { usosHelper++; return adaptadorMileniumLab.conTransaccion!(a, f); }) as NonNullable<typeof adaptadorMileniumLab.conTransaccion> };
    const env = ok(await operarReporte(p.pool, p.actor(p.U), espia, rep, "ENVIAR", { clave: p.clave("o"), versionEsperada: await p.version(rep) })).resumen; expect(usosHelper, "ENVIAR debe correr DENTRO del helper compartido").toBe(1); expect(env).toMatchObject({ estado: "EN_REVISION", total: "2405.50" });
    const apr = ok(await p.opv(rep, "APROBAR", p.V)).resumen; expect(apr).toMatchObject({ estado: "APROBADO", total: "2405.50", huella: env.huella });
    const rev = ok(await estadoRevision(p.pool, p.actor(p.V), adaptadorMileniumLab, rep)).revision; expect(rev.aprobacion?.integridad).toBe("COINCIDE");
    expect(await aprobacionVerificada(p.pool, p.actor(p.V), adaptadorMileniumLab, rep)).toBe(true);
    const [cn] = await p.q("SELECT contenido_json c FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [rep]);
    const cont = (typeof cn.c === "string" ? JSON.parse(cn.c) : cn.c) as ContenidoCongelado; expect(huellaContenido(cont)).toBe(env.huella); expect(cont.lineas.every((l) => l.entidadFiscalId === p.EN)).toBe(true);
    ok(await p.opv(rep, "ANULAR", p.W, "Corrección posterior de prueba"));
    expect(await p.estado(rep)).toBe("ANULADO");
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ? AND vigente = 1", [rep]))[0].n)).toBe(0);   // viajes liberados
    await asignarEntidadFiscalViaje({ empresaId: p.E, usuarioId: p.U, planId: planes[0], entidadId: p.EN2, motivo: "Reclasificación tras anular" });   // ya sin línea vigente: Codex lo permite
    expect(Number((await p.q("SELECT entidad_fiscal_id e FROM tms_planes_viaje WHERE id = ?", [planes[0]]))[0].e)).toBe(p.EN2);
  });

  it("RECLASIFICACIÓN vs APROBACIÓN (reclasificación primero): APROBAR espera el bloqueo del viaje; al confirmarse la reclasificación ve ENTIDAD_INCOMPATIBLE y NO aprueba; nada cambia", async () => {
    const p = await preparar(); const { rep, planes } = await p.enRevision(); const antes = await p.sello(rep);
    const r = retener(p, [planes[0]], async (c) => { await c.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=? WHERE empresa_id=? AND id=?" as never, [p.EN2, p.E, planes[0]] as never); });
    await r.dentro; let fin = false; const aprob = p.opv(rep, "APROBAR", p.V).then((x) => { fin = true; return x; });
    await esperar(1200); expect(fin).toBe(false);
    r.abre(); await r.tarea; const res = await aprob;
    mal(res, "NO_APROBABLE"); expect(codigos(res)).toContain("ENTIDAD_INCOMPATIBLE");
    expect(await p.estado(rep)).toBe("EN_REVISION"); expect(await p.sello(rep)).toBe(antes);
  });

  it("RECLASIFICACIÓN vs APROBACIÓN (aprobación primero) y vs ANULACIÓN: Codex rechaza reclasificar con línea vigente (409); tras anular se permite; una reclasificación retenida no impide anular", async () => {
    const p = await preparar(); const { rep, planes } = await p.enRevision();
    await expect(asignarEntidadFiscalViaje({ empresaId: p.E, usuarioId: p.U, planId: planes[0], entidadId: p.EN2, motivo: "Reclasificación sin permiso" })).rejects.toMatchObject({ status: 409 });
    ok(await p.opv(rep, "APROBAR", p.V));
    await expect(asignarEntidadFiscalViaje({ empresaId: p.E, usuarioId: p.U, planId: planes[1], entidadId: p.EN2, motivo: "Reclasificación tras aprobar" })).rejects.toMatchObject({ status: 409 });
    // Un escritor ajeno retiene el viaje: ANULAR espera su turno y, al liberarse, procede (la anulación no depende de la atribución) y libera las líneas.
    const r = retener(p, [planes[0]], async () => { /* solo retiene */ }); await r.dentro; let fin = false;
    const anul = p.opv(rep, "ANULAR", p.W, "Anulación durante escritor fiscal").then((x) => { fin = true; return x; });
    await esperar(1200); expect(fin).toBe(false); r.abre(); await r.tarea; ok(await anul);
    expect(await p.estado(rep)).toBe("ANULADO");
  });

  it("REVOCACIÓN de autorización: antes de aprobar ⇒ denegado; concurrente (la revocación retiene la asignación) ⇒ APROBAR espera y es denegado; el reporte queda intacto", async () => {
    const p = await preparar(); const { rep } = await p.enRevision(); const antes = await p.sello(rep);
    const revocar = async (c: { query: (s: string, a: unknown[]) => Promise<unknown> }) => { await c.query("UPDATE cont_fiscal_asignaciones SET puede_aprobar = 0, version = version + 1 WHERE empresa_id = ? AND usuario_id = ?", [p.E, p.V]); };
    const cn = await p.pool.getConnection();
    try {
      await cn.query("START TRANSACTION"); await revocar(cn as never);                                           // revocación SIN confirmar
      let fin = false; const aprob = p.opv(rep, "APROBAR", p.V).then((x) => { fin = true; return x; });
      await esperar(1200); expect(fin, "APROBAR debe esperar la asignación bloqueada").toBe(false);
      await cn.query("COMMIT"); mal(await aprob, "AUTORIZACION_FISCAL_DENEGADA");
    } finally { cn.release(); }
    expect(await p.estado(rep)).toBe("EN_REVISION"); expect(await p.sello(rep)).toBe(antes);
    await p.q("UPDATE cont_fiscal_asignaciones SET puede_aprobar = 1, version = version + 1 WHERE empresa_id = ? AND usuario_id = ?", [p.E, p.V]);
    ok(await p.opv(rep, "APROBAR", p.V));                                                                         // restablecida: aprueba
  });

  it("ESTADO DEL MÓDULO: DESHABILITADO ⇒ ENVIAR/APROBAR/ANULAR fallan cerrados y no alteran nada; HABILITADO restablece; la fila ausente tampoco permite operar", async () => {
    const p = await preparar(); const { rep } = await p.listo(); const antes = await p.sello(rep);
    await p.q("UPDATE cont_fiscal_estado_reportes SET estado = 'DESHABILITADO' WHERE empresa_id = ?", [p.E]);
    mal(await p.opv(rep, "ENVIAR", p.U), "APROBACION_NO_DISPONIBLE"); expect(await p.sello(rep)).toBe(antes);
    await p.q("UPDATE cont_fiscal_estado_reportes SET estado = 'HABILITADO' WHERE empresa_id = ?", [p.E]);
    ok(await p.opv(rep, "ENVIAR", p.U));
    await p.q("UPDATE cont_fiscal_estado_reportes SET estado = 'DESHABILITADO' WHERE empresa_id = ?", [p.E]);
    const envio = await p.sello(rep); mal(await p.opv(rep, "APROBAR", p.V), "APROBACION_NO_DISPONIBLE"); expect(await p.sello(rep)).toBe(envio);
    await p.q("DELETE FROM cont_fiscal_estado_reportes WHERE empresa_id = ?", [p.E]);
    mal(await p.opv(rep, "APROBAR", p.V), "APROBACION_NO_DISPONIBLE"); expect(await p.sello(rep)).toBe(envio);
    await p.q("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES (?,?,1,?)", [p.E, "HABILITADO", p.U]);
    ok(await p.opv(rep, "APROBAR", p.V));
  });

  it("ROLLBACK e INTEGRIDAD ECONÓMICA: un fallo a mitad de APROBAR no deja nada a medias; reintentar aprueba con el total igual a la suma de las líneas y la huella recalculada", async () => {
    const p = await preparar(); const { rep } = await p.enRevision(); const antes = await p.sello(rep);
    await p.q("CREATE TRIGGER trg_prueba_fallo BEFORE INSERT ON rep_aprobaciones FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FALLO_PRUEBA'");
    await expect(p.opv(rep, "APROBAR", p.V)).rejects.toThrow(/FALLO_PRUEBA/);
    expect(await p.estado(rep)).toBe("EN_REVISION"); expect(await p.sello(rep)).toBe(antes);                    // la cabecera NO quedó aprobada
    await p.q("DROP TRIGGER trg_prueba_fallo");
    const apr = ok(await p.opv(rep, "APROBAR", p.V)).resumen;
    const [r] = await p.q("SELECT CAST(aprobado_total AS CHAR) t, aprobado_huella h, (SELECT CAST(SUM(monto_final) AS CHAR) FROM rep_reporte_lineas WHERE reporte_id = ? AND vigente = 1) s FROM rep_reportes WHERE id = ?", [rep, rep]);
    expect(r.t).toBe(r.s); expect(r.t).toBe("2405.50"); expect(r.h).toBe(apr.huella);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [rep]))[0].n)).toBe(1);
  });

  it("CONCURRENCIA e INMUTABILIDAD: dos APROBAR simultáneos ⇒ una sola aprobación; una modificación directa de línea concurrente con una aprobación espera y es rechazada", async () => {
    const p = await preparar(); const { rep } = await p.enRevision(); const v = await p.version(rep);
    const [a, b] = await Promise.allSettled([p.op(rep, "APROBAR", p.V, { version: v }), p.op(rep, "APROBAR", p.W, { version: v })]);
    const resultados = [a, b].map((x) => (x.status === "fulfilled" ? (x.value.ok ? "OK" : (x.value as { codigo: string }).codigo) : "ERROR"));
    expect(resultados.filter((x) => x === "OK")).toHaveLength(1); expect(resultados.filter((x) => x === "ERROR")).toHaveLength(0);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [rep]))[0].n)).toBe(1);

    const q2 = await preparar(); const { rep: rep2 } = await q2.enRevision(); const [l] = await q2.q("SELECT id, monto_final FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY id LIMIT 1", [rep2]);
    const a1 = await q2.pool.getConnection(); const b1 = await q2.pool.getConnection();
    try {
      await a1.query("START TRANSACTION"); await a1.query("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE", [rep2]);
      await a1.query("UPDATE rep_reportes SET estado = 'APROBADO', aprobado_total = '2405.50', aprobado_huella = 'h', aprobado_por = ?, aprobado_en = NOW() WHERE id = ?", [q2.V, rep2]);
      let fin = false; const directa = b1.query("UPDATE rep_reporte_lineas SET monto_final = '1.00' WHERE id = ?", [l.id]).then(() => { fin = true; return null; }, (e: Error) => { fin = true; return e; });
      await esperar(900); expect(fin).toBe(false); await a1.query("COMMIT"); expect(String(((await directa) as Error | null)?.message)).toMatch(/REP_INMUTABLE/);
    } finally { a1.release(); b1.release(); }
    expect(String((await q2.q("SELECT monto_final m FROM rep_reporte_lineas WHERE id = ?", [l.id]))[0].m)).toBe(String(l.monto_final));
  });
});
