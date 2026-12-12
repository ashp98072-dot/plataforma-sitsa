import { fiscalPruebas } from "./fiscal-pruebas";
import { rechazosDeAtribucion } from "./protocolo-viajes";
import { join } from "node:path";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aprobacionVerificada, autorizarAjustes, configurarPolitica, crearReemplazo, estadoRevision, obtenerPolitica, operarReporte, type ActorAprob, type Operacion } from "./aprobacion";
import { huellaContenido, type ContenidoCongelado } from "./aprobacion-huella";
import { calcularReporte, corregirLinea } from "./economia";
import { crearProveedorFiscalMemoria, proveedorFiscalBloqueado, proveedorFiscalSinteticoBd, type ProveedorFiscalTx } from "./fiscal-tx";
import { crearBorrador, editarPeriodo, incorporarViajes, retirarLineas } from "./borradores";
import { crearTarifa, type ActorTarifas } from "./tarifas";

/**
 * REP-SEM-08 (F6) — revisión y aprobación contra MariaDB DESECHABLE (modelo REAL + 03-001 + 06-001/002/003 + 08-001 + 08-002 + proveedor fiscal sintético).
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/aprobacion.db.test.ts --no-file-parallelism
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>; eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown; instalarEconomia(db: string): unknown; instalarExportaciones(db: string): unknown; instalarAprobacion(db: string): unknown; instalarInmutabilidad(db: string): unknown; instalarFiscalLab(db: string): Promise<void>;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string }; fixtures(c: unknown, modo: string): Record<string, (...a: unknown[]) => Promise<number>>;
};
let ent: Entorno;
const ambientes: { db: string; token: string; modo: string }[] = [];
const pools: Pool[] = [];
const TODOS = ["ver_reportes", "ver_tarifas", "gestionar_borradores", "enviar_revision", "revisar_reportes", "aprobar_reportes", "anular_aprobados", "autorizar_ajustes", "configurar_politica"];

describe.skipIf(!habilitado)("F6 — revisión y aprobación (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(opts: { aprobacion?: boolean; triggers?: boolean; fiscalBd?: boolean } = {}) {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" }); ambientes.push(amb);
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); ent.instalarExportaciones(amb.db);
    if (opts.aprobacion !== false) { ent.instalarAprobacion(amb.db); if (opts.triggers !== false) ent.instalarInmutabilidad(amb.db); }
    if (opts.fiscalBd) await ent.instalarFiscalLab(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db };
    const pool = mysql.createPool({ ...conf, connectionLimit: 12 }); const admin = mysql.createPool({ ...conf, connectionLimit: 2 }); pools.push(pool, admin);
    const fx = ent.fixtures(admin, "real");
    const E = await fx.empresa(), EN = await fx.entidad(E as never), EN2 = await fx.entidad(E as never), C = await fx.clienteTms(E as never);
    const [U, V, W, X] = [await fx.usuario(), await fx.usuario(), await fx.usuario(), await fx.usuario()];
    const PL = await fx.plantilla(E as never, C as never); await fx.plantillaEntidad(E as never, PL as never, EN as never); await admin.query("UPDATE rep_plantillas SET estado = 'VIGENTE' WHERE id = ?", [PL]);
    const rutaId = async (codigo: string) => Number((await admin.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [E, C, codigo]) as unknown as [{ insertId: number }])[0].insertId);
    const R = await rutaId("RUTA-A"), R2 = await rutaId("RUTA-B");
    const q = async (s: string, p: unknown[] = []) => (await admin.query<RowDataPacket[]>(s, p))[0];
    let n = 0; const clave = (k = "a") => `${k}-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;
    const fiscal = crearProveedorFiscalMemoria({ autorizaciones: [U, V, W, X].map((u) => ({ empresaId: E, entidadId: EN, usuarioId: u })), acreditadas: [{ empresaId: E, entidadId: EN }], atribucion: [] });
    if (opts.fiscalBd) {
      for (const u of [U, V, W, X]) await admin.query("INSERT INTO rep_lab_fiscal_autorizacion(empresa_id,entidad_id,usuario_id,vigente) VALUES (?,?,?,1)", [E, EN, u]);
      await admin.query("INSERT INTO rep_lab_fiscal_entidad(empresa_id,entidad_id,acreditada) VALUES (?,?,1)", [E, EN]);
    }
    const actor = (usuario: number, permisos: string[] = TODOS, entidades: number[] = [EN], empresa = E): ActorAprob => ({ usuarioId: usuario, empresaId: empresa, entidadIds: entidades, fiscal: fiscalPruebas(entidades[0] ?? 0), permisos: new Set(permisos) });
    const actTar: ActorTarifas = { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: fiscalPruebas(EN) };
    const tarifa = async (o: { rutaId: number; monto: string; desde?: string }) => { const r = await crearTarifa(pool, actTar, { clienteId: C, rutaId: o.rutaId, tamano: "", modo: "FIJA", monto: o.monto, moneda: "GTQ", vigenteDesde: o.desde ?? "2026-01-01", motivo: "alta de prueba", clave: clave("t") }); expect(r.ok, JSON.stringify(r)).toBe(true); };
    const reporte = async (usuario = U) => Number(await fx.reporte({ empresa: E, cliente: C, plantilla: PL, entidad: EN, usuario } as never));
    const linea = async (rep: number, o: { ruta?: string; moneda?: string | null; atribuir?: number | null; estado?: string } = {}) => {
      const plan = await fx.plan(E as never, C as never, (o.estado ?? "Cerrado") as never);
      await admin.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = ? WHERE id = ?", [o.moneda === undefined ? "GTQ" : o.moneda, plan]);
      const [r] = await admin.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por,ruta_codigo) VALUES (?,?,?,?,?,?,'2026-12-07',?,NOW(),?,?)",
        [E, rep, C, PL, plan, `V${plan}`, o.estado ?? "Cerrado", U, o.ruta ?? "RUTA-A"]) as unknown as [{ insertId: number }];
      const at = o.atribuir === undefined ? EN : o.atribuir;
      if (opts.fiscalBd) { await admin.query("INSERT INTO rep_lab_fiscal_atribucion(empresa_id,plan_id,entidad_id) VALUES (?,?,?)", [E, plan, at]); } else fiscal.atribuir(E, plan, at);
      return { id: Number(r.insertId), plan };
    };
    /** Viaje cerrado de la fecha del período con su atribución fiscal SINTÉTICA (undefined ⇒ entidad del reporte; null ⇒ sin atribución). */
    const viaje = async (o: { atribuir?: number | null } = {}) => {
      const plan = await fx.plan(E as never, C as never, "Cerrado" as never);
      await admin.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = 'GTQ' WHERE id = ?", [plan]);
      const at = o.atribuir === undefined ? EN : o.atribuir;
      if (opts.fiscalBd) await admin.query("INSERT INTO rep_lab_fiscal_atribucion(empresa_id,plan_id,entidad_id) VALUES (?,?,?)", [E, plan, at]); else fiscal.atribuir(E, plan, at);
      return Number(plan);
    };
    const version = async (rep: number) => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [rep]))[0].v);
    const estado = async (rep: number) => String((await q("SELECT estado e FROM rep_reportes WHERE id = ?", [rep]))[0].e);
    const calc = async (rep: number, u = U) => ok(await calcularReporte(pool, { usuarioId: u, empresaId: E, entidadIds: [EN], fiscal: fiscalPruebas(EN) }, rep, { clave: clave("c"), versionEsperada: await version(rep) }));
    const proveedor: ProveedorFiscalTx = opts.fiscalBd ? proveedorFiscalSinteticoBd : fiscal;
    const op = async (rep: number, o: Operacion, u: number, extra: { motivo?: string; permisos?: string[]; version?: number; clave?: string; fiscalX?: ProveedorFiscalTx } = {}) =>
      operarReporte(pool, actor(u, extra.permisos), extra.fiscalX ?? proveedor, rep, o, { clave: extra.clave ?? clave("o"), versionEsperada: extra.version ?? (await version(rep)), motivo: extra.motivo });
    /** Reporte BORRADOR con 2 viajes cerrados, tarifados (1425.00 + 980.50). */
    const listo = async () => {
      await tarifa({ rutaId: R, monto: "1425.00" }); await tarifa({ rutaId: R2, monto: "980.50" });
      const rep = await reporte(); const a = await linea(rep, { ruta: "RUTA-A" }); const b = await linea(rep, { ruta: "RUTA-B" }); await calc(rep); return { rep, a, b };
    };
    const enRevision = async () => { const x = await listo(); ok(await op(x.rep, "ENVIAR", U)); return x; };
    return { viaje, pool, admin, q, E, EN, EN2, C, PL, U, V, W, X, R, R2, clave, fiscal, proveedor, actor, tarifa, reporte, linea, version, estado, calc, op, listo, enRevision, db: amb.db };
  }
  type P = Awaited<ReturnType<typeof preparar>>;
  const ok = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r as Extract<T, { ok: true }>; };
  const mal = (r: { ok: boolean; codigo?: string }, codigo: string) => { expect(r.ok, JSON.stringify(r)).toBe(false); expect((r as { codigo: string }).codigo).toBe(codigo); };
  const codigos = (r: unknown) => ((r as { impedimentos?: { codigo: string }[] }).impedimentos ?? []).map((x) => x.codigo).sort();

  it("flujo completo: BORRADOR → EN_REVISION → APROBADO; congela total y huella; instantánea y huella coinciden; historial de operaciones", async () => {
    const p = await preparar(); const { rep } = await p.listo();
    const env = ok(await p.op(rep, "ENVIAR", p.U)).resumen;
    expect(env).toMatchObject({ operacion: "ENVIAR", estado: "EN_REVISION", total: "2405.50", repetido: false }); expect(env.huella).toMatch(/^[0-9a-f]{64}$/);
    const apr = ok(await p.op(rep, "APROBAR", p.V)).resumen;
    expect(apr).toMatchObject({ estado: "APROBADO", total: "2405.50", huella: env.huella });
    const [r] = await p.q("SELECT estado, CAST(aprobado_total AS CHAR) t, aprobado_huella h, aprobado_por por, aprobado_en en FROM rep_reportes WHERE id = ?", [rep]);
    expect(r).toMatchObject({ estado: "APROBADO", t: "2405.50", h: env.huella, por: p.V }); expect(r.en).toBeTruthy();
    const ops = await p.q("SELECT accion, estado_antes, estado_despues, huella_contenido h, contenido_json c, usuario_id u FROM rep_aprobaciones WHERE reporte_id = ? ORDER BY id", [rep]);
    expect(ops.map((o) => [o.accion, o.estado_antes, o.estado_despues, o.u])).toEqual([["ENVIAR", "BORRADOR", "EN_REVISION", p.U], ["APROBAR", "EN_REVISION", "APROBADO", p.V]]);
    const cont = (typeof ops[1].c === "string" ? JSON.parse(ops[1].c) : ops[1].c) as ContenidoCongelado;
    expect(huellaContenido(cont)).toBe(env.huella); expect(cont.total).toBe("2405.50"); expect(cont.lineas.map((l) => l.montoFinal)).toEqual(["1425.00", "980.50"]); expect(cont.lineas.every((l) => l.entidadFiscalId === p.EN)).toBe(true);
    const rev = ok(await estadoRevision(p.pool, p.actor(p.V), p.proveedor, rep)).revision;
    expect(rev).toMatchObject({ estado: "APROBADO", aprobacion: { huella: env.huella, total: "2405.50", aprobadoPor: p.V, integridad: "COINCIDE" } }); expect(rev.operaciones).toHaveLength(2);
  });

  it("devolver con motivo vuelve a BORRADOR (editable) y obliga a reenviar; la aprobación anterior de la huella no sirve", async () => {
    const p = await preparar(); const { rep } = await p.enRevision();
    mal(await p.op(rep, "DEVOLVER", p.W), "VALIDACION");                                                   // sin motivo
    mal(await p.op(rep, "DEVOLVER", p.W, { motivo: "no" }), "VALIDACION");
    ok(await p.op(rep, "DEVOLVER", p.W, { motivo: "Falta revisar la ruta B" }));
    expect(await p.estado(rep)).toBe("BORRADOR");
    mal(await p.op(rep, "APROBAR", p.V), "TRANSICION_INVALIDA");
    ok(await p.calc(rep));                                                                                  // vuelve a ser editable
    mal(await p.op(rep, "APROBAR", p.V), "TRANSICION_INVALIDA");
  });

  it("transiciones inválidas: ninguna operación fuera de su estado de origen", async () => {
    const p = await preparar(); const { rep } = await p.listo();
    mal(await p.op(rep, "APROBAR", p.V), "TRANSICION_INVALIDA"); mal(await p.op(rep, "DEVOLVER", p.W, { motivo: "no aplica aún" }), "TRANSICION_INVALIDA");
    ok(await p.op(rep, "ENVIAR", p.U)); mal(await p.op(rep, "ENVIAR", p.U), "TRANSICION_INVALIDA");
    ok(await p.op(rep, "APROBAR", p.V)); mal(await p.op(rep, "APROBAR", p.W), "TRANSICION_INVALIDA"); mal(await p.op(rep, "DEVOLVER", p.W, { motivo: "ya aprobado" }), "TRANSICION_INVALIDA"); mal(await p.op(rep, "ENVIAR", p.U), "TRANSICION_INVALIDA");
    ok(await p.op(rep, "ANULAR", p.W, { motivo: "Corrección posterior" })); mal(await p.op(rep, "ANULAR", p.W, { motivo: "otra vez anulado" }), "TRANSICION_INVALIDA");
  });

  describe("impedimentos (se verifican en el servidor al enviar y al aprobar)", () => {
    it("importe pendiente (viaje sin tarifa)", async () => {
      const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "100.00" }); const rep = await p.reporte(); await p.linea(rep); await p.linea(rep, { ruta: "RUTA-X" }); await p.calc(rep);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toEqual(["IMPORTE_PENDIENTE"]); expect(await p.estado(rep)).toBe("BORRADOR");
    });
    it("viaje sin cerrar", async () => {
      const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "100.00" }); const rep = await p.reporte(); await p.linea(rep); await p.calc(rep);
      const l2 = await p.linea(rep, { estado: "En ruta" }); void l2; await p.calc(rep);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toContain("VIAJE_NO_CERRADO");
    });
    it("moneda desconocida", async () => {
      const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "100.00" }); const rep = await p.reporte(); await p.linea(rep); await p.linea(rep, { moneda: null }); await p.calc(rep);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toEqual(["MONEDA_DESCONOCIDA"]);
    });
    it("información desfasada: el catálogo cambió después de calcular", async () => {
      const p = await preparar(); const { rep } = await p.listo();
      await p.admin.query("UPDATE rep_tarifas SET vigente_hasta_excl = '2026-12-06' WHERE empresa_id = ? AND ruta_id = ?", [p.E, p.R]);
      await p.tarifa({ rutaId: p.R, monto: "1600.00", desde: "2026-12-06" });
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toContain("INFORMACION_DESFASADA");
    });
    it("viaje cancelado o con bloqueo vigente", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); await p.admin.query("UPDATE tms_planes_viaje SET estado = 'Cancelado' WHERE id = ?", [a.plan]);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toContain("VIAJE_BLOQUEADO");
    });
    it("entidad fiscal no acreditada", async () => {
      const p = await preparar(); const { rep } = await p.listo(); p.fiscal.desacreditar(p.E, p.EN);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toEqual(["ENTIDAD_NO_ACREDITADA"]);
    });
    it("viaje sin atribución fiscal o atribuido a otra entidad", async () => {
      const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "100.00" }); const rep = await p.reporte(); await p.linea(rep, { atribuir: null }); await p.linea(rep, { atribuir: p.EN2 }); await p.calc(rep);
      const r = await p.op(rep, "ENVIAR", p.U); mal(r, "NO_APROBABLE"); expect(codigos(r)).toEqual(["ATRIBUCION_PENDIENTE", "ENTIDAD_INCOMPATIBLE"]);
    });
    it("al APROBAR se vuelve a verificar: un viaje cancelado después del envío impide la aprobación", async () => {
      const p = await preparar(); const { rep, a } = await p.enRevision(); await p.admin.query("UPDATE tms_planes_viaje SET estado = 'Cancelado' WHERE id = ?", [a.plan]);
      const r = await p.op(rep, "APROBAR", p.V); mal(r, "NO_APROBABLE"); expect(codigos(r)).toContain("VIAJE_BLOQUEADO"); expect(await p.estado(rep)).toBe("EN_REVISION");
    });
    it("al APROBAR: la atribución fiscal cambia a otra entidad ⇒ impedimento; sin atribución ⇒ impedimento", async () => {
      const p = await preparar(); const { rep, a, b } = await p.enRevision(); p.fiscal.atribuir(p.E, a.plan, p.EN2); p.fiscal.atribuir(p.E, b.plan, null);
      const r = await p.op(rep, "APROBAR", p.V); mal(r, "NO_APROBABLE"); expect(codigos(r)).toEqual(["ATRIBUCION_PENDIENTE", "ENTIDAD_INCOMPATIBLE"]);
    });
  });

  it("HUELLA: un cambio de configuración económica entre el envío y la aprobación (sin otro impedimento) ⇒ CONTENIDO_CAMBIADO; el reporte sigue EN_REVISION", async () => {
    const p = await preparar({ triggers: false }); const { rep, a } = await p.enRevision();
    await p.admin.query("UPDATE rep_reporte_lineas SET precio_incluye_iva = 1 WHERE id = ?", [a.id]);
    mal(await p.op(rep, "APROBAR", p.V), "CONTENIDO_CAMBIADO"); expect(await p.estado(rep)).toBe("EN_REVISION");
    await p.admin.query("UPDATE rep_reporte_lineas SET precio_incluye_iva = NULL WHERE id = ?", [a.id]);
    await p.admin.query("UPDATE rep_plantillas SET iva_tratamiento = 'INCLUIDO' WHERE id = ?", [p.PL]);
    mal(await p.op(rep, "APROBAR", p.V), "CONTENIDO_CAMBIADO");
    await p.admin.query("UPDATE rep_plantillas SET iva_tratamiento = 'POR_LINEA' WHERE id = ?", [p.PL]);
    ok(await p.op(rep, "APROBAR", p.V));
  });

  describe("segregación de funciones y autorización independiente de ajustes", () => {
    it("PROPUESTA por defecto: quien creó, calculó, ajustó o envió no puede aprobar; un tercero sí", async () => {
      const p = await preparar(); const { rep } = await p.listo();
      ok(await p.op(rep, "ENVIAR", p.W));                                                                    // W envía
      for (const u of [p.U, p.W]) { const r = await p.op(rep, "APROBAR", u); mal(r, "SEGREGACION_FUNCIONES"); expect((r as { roles: string[] }).roles.length).toBeGreaterThan(0); }
      const rev = ok(await estadoRevision(p.pool, p.actor(p.U), p.proveedor, rep)).revision; expect(rev.segregacion).toMatchObject({ aplica: true, bloqueado: true }); expect(rev.politica).toMatchObject({ porDefecto: true, ratificada: false });
      ok(await p.op(rep, "APROBAR", p.V)); expect(await p.estado(rep)).toBe("APROBADO");
    });
    it("el que ajustó importes tampoco aprueba (rol AJUSTO_IMPORTES)", async () => {
      const p = await preparar(); const { rep, a } = await p.listo();
      ok(await corregirLinea(p.pool, { usuarioId: p.X, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) }, rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      ok(await p.op(rep, "ENVIAR", p.W)); mal(await p.op(rep, "APROBAR", p.X), "SEGREGACION_FUNCIONES");
    });
    it("AJUSTES Y CORTESÍAS exigen autorización independiente: sin ella no se aprueba; el autor no puede autorizar los suyos; otro usuario con permiso sí", async () => {
      const p = await preparar(); const { rep, a, b } = await p.listo(); const actX = { usuarioId: p.X, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) };
      ok(await corregirLinea(p.pool, actX, rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      ok(await corregirLinea(p.pool, actX, rep, b.id, { tipo: "CORTESIA", motivo: "cortesía por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      ok(await p.op(rep, "ENVIAR", p.W));
      const bloqueo = await p.op(rep, "APROBAR", p.V); mal(bloqueo, "NO_APROBABLE"); expect(codigos(bloqueo)).toEqual(["DIFERENCIA_SIN_RESOLVER", "DIFERENCIA_SIN_RESOLVER"]);
      const rev = ok(await estadoRevision(p.pool, p.actor(p.V), p.proveedor, rep)).revision; expect(rev.ajustes).toHaveLength(2); const ids = rev.ajustes.map((x) => x.id);
      mal(await autorizarAjustes(p.pool, p.actor(p.X), p.proveedor, rep, { historialIds: ids, motivo: "me autorizo solo" }), "SEGREGACION_FUNCIONES");
      mal(await autorizarAjustes(p.pool, p.actor(p.W, ["ver_reportes", "ver_tarifas"]), p.proveedor, rep, { historialIds: ids, motivo: "sin el permiso" }), "SIN_PERMISO_ACCION");
      expect(ok(await autorizarAjustes(p.pool, p.actor(p.W), p.proveedor, rep, { historialIds: [ids[0]], motivo: "Autorizado por revisor" }))).toMatchObject({ autorizados: 1, repetidos: 0 });
      expect(codigos(await p.op(rep, "APROBAR", p.V))).toEqual(["DIFERENCIA_SIN_RESOLVER"]);                  // falta la cortesía
      expect(ok(await autorizarAjustes(p.pool, p.actor(p.W), p.proveedor, rep, { historialIds: ids, motivo: "Autorizado por revisor" }))).toMatchObject({ autorizados: 1, repetidos: 1 });
      expect(ok(await p.op(rep, "APROBAR", p.V)).resumen).toMatchObject({ estado: "APROBADO", total: "1500.00" });
      expect(await p.q("SELECT autor_id, autorizado_por FROM rep_ajuste_autorizaciones WHERE reporte_id = ?", [rep])).toHaveLength(2);
    });
    it("la autorización de ajustes solo se otorga EN_REVISION", async () => {
      const p = await preparar(); const { rep, a } = await p.listo();
      ok(await corregirLinea(p.pool, { usuarioId: p.X, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) }, rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      const [h] = await p.q("SELECT id FROM rep_linea_eco_historial WHERE linea_id = ?", [a.id]);
      mal(await autorizarAjustes(p.pool, p.actor(p.W), p.proveedor, rep, { historialIds: [Number(h.id)], motivo: "demasiado pronto" }), "TRANSICION_INVALIDA");
    });
    it("política configurable: con ambas reglas desactivadas el preparador aprueba y los ajustes no exigen autorización", async () => {
      const p = await preparar(); const { rep, a } = await p.listo();
      ok(await corregirLinea(p.pool, p.actor(p.U), rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      ok(await p.op(rep, "ENVIAR", p.U)); mal(await p.op(rep, "APROBAR", p.U), "SEGREGACION_FUNCIONES");
      ok(await configurarPolitica(p.pool, p.actor(p.W), { segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: false, ratificar: false, motivo: "prueba de laboratorio", versionEsperada: 0 }));
      expect(ok(await p.op(rep, "APROBAR", p.U)).resumen.estado).toBe("APROBADO");
      const ap = await p.q("SELECT politica_json pj FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [rep]); const pj = typeof ap[0].pj === "string" ? JSON.parse(ap[0].pj) : ap[0].pj;
      expect(pj).toMatchObject({ segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: false, version: 1 });            // la política vigente queda registrada con la aprobación
    });
    it("política: versión optimista, ratificación (cambiar una regla la anula), historial append-only y permiso expreso", async () => {
      const p = await preparar();
      mal(await configurarPolitica(p.pool, p.actor(p.V, ["ver_reportes"]), { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: true, motivo: "sin permiso", versionEsperada: 0 }), "SIN_PERMISO_ACCION");
      mal(await configurarPolitica(p.pool, p.actor(p.V), { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "no", versionEsperada: 0 }), "VALIDACION");
      const r1 = ok(await configurarPolitica(p.pool, p.actor(p.V), { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: true, motivo: "Ratificada por Administración", versionEsperada: 0 })); expect(r1.politica).toMatchObject({ ratificada: true, version: 1, porDefecto: false });
      mal(await configurarPolitica(p.pool, p.actor(p.V), { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "sin cambios reales", versionEsperada: 1 }), "SIN_CAMBIO");
      mal(await configurarPolitica(p.pool, p.actor(p.V), { segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "versión vieja", versionEsperada: 0 }), "CONFLICTO_VERSION");
      const r2 = ok(await configurarPolitica(p.pool, p.actor(p.V), { segregarPreparadorAprobador: false, ajustesAutorizacionIndependiente: true, ratificar: false, motivo: "Se relaja una regla", versionEsperada: 1 })); expect(r2.politica).toMatchObject({ ratificada: false, version: 2 });
      const h = ok(await obtenerPolitica(p.pool, { empresaId: p.E, entidadIds: [p.EN] })).historial; expect(h.map((x) => x.version)).toEqual([2, 1]);
      await expect(p.admin.query("UPDATE rep_politica_aprobacion_historial SET motivo = 'x'")).rejects.toThrow(/APPEND_ONLY/); await expect(p.admin.query("DELETE FROM rep_politica_aprobacion_historial")).rejects.toThrow(/APPEND_ONLY/);
    });
  });

  it("IDEMPOTENCIA: la misma clave y solicitud devuelve el resultado guardado sin duplicar; otra solicitud con la misma clave ⇒ 409; versión obsoleta ⇒ 409", async () => {
    const p = await preparar(); const { rep } = await p.listo(); const v = await p.version(rep); const k = p.clave("env");
    const r1 = ok(await p.op(rep, "ENVIAR", p.U, { clave: k, version: v })).resumen; const r2 = ok(await p.op(rep, "ENVIAR", p.U, { clave: k, version: v })).resumen;
    expect(r2).toMatchObject({ huella: r1.huella, version: r1.version, repetido: true }); expect(await p.q("SELECT id FROM rep_aprobaciones WHERE reporte_id = ?", [rep])).toHaveLength(1);
    mal(await p.op(rep, "DEVOLVER", p.W, { clave: k, version: v, motivo: "otra operación" }), "CLAVE_REUTILIZADA");
    mal(await p.op(rep, "DEVOLVER", p.W, { version: v, motivo: "versión vieja aquí" }), "CONFLICTO_VERSION");
    const k2 = p.clave("dev"); ok(await p.op(rep, "DEVOLVER", p.W, { clave: k2, motivo: "Motivo de la devolución" }));
    mal(await p.op(rep, "DEVOLVER", p.W, { clave: k2, motivo: "Otro motivo distinto" }), "CLAVE_REUTILIZADA");
    expect(ok(await p.op(rep, "DEVOLVER", p.W, { clave: k2, motivo: "Motivo de la devolución" })).resumen.repetido).toBe(true);
    const otro = await p.reporte(); mal(await p.op(otro, "ENVIAR", p.U, { clave: k }), "CLAVE_REUTILIZADA");                                  // misma clave en otro reporte
  });

  describe("concurrencia", () => {
    it("dos aprobaciones simultáneas (claves distintas): exactamente una; una sola fila APROBAR", async () => {
      const p = await preparar(); const { rep } = await p.enRevision(); const v = await p.version(rep);
      const rs = await Promise.all([p.op(rep, "APROBAR", p.V, { version: v }), p.op(rep, "APROBAR", p.W, { version: v }), p.op(rep, "APROBAR", p.X, { version: v })]);
      expect(rs.filter((r) => r.ok)).toHaveLength(1); expect(rs.filter((r) => !r.ok).every((r) => ["CONFLICTO_VERSION", "TRANSICION_INVALIDA"].includes((r as { codigo: string }).codigo))).toBe(true);
      expect(await p.q("SELECT id FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [rep])).toHaveLength(1);
    });
    it("aprobar vs devolver simultáneos: el reporte queda en un estado coherente con la operación registrada", async () => {
      const p = await preparar(); const { rep } = await p.enRevision(); const v = await p.version(rep);
      const [a, d] = await Promise.all([p.op(rep, "APROBAR", p.V, { version: v }), p.op(rep, "DEVOLVER", p.W, { version: v, motivo: "Devolución simultánea" })]);
      expect([a.ok, d.ok].filter(Boolean)).toHaveLength(1); const e = await p.estado(rep); expect(e).toBe(a.ok ? "APROBADO" : "BORRADOR");
      expect((await p.q("SELECT accion FROM rep_aprobaciones WHERE reporte_id = ? AND accion <> 'ENVIAR'", [rep])).map((x) => x.accion)).toEqual([a.ok ? "APROBAR" : "DEVOLVER"]);
    });
    it("enviar vs ajuste simultáneos: nunca se envía un contenido distinto del que se registró (o el ajuste entra antes del envío, o el reporte ya no es editable)", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); const v = await p.version(rep);
      const [e, c] = await Promise.all([p.op(rep, "ENVIAR", p.U, { version: v }), corregirLinea(p.pool, p.actor(p.X), rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste concurrente", clave: p.clave("j"), versionEsperada: v })]);
      expect(e.ok || c.ok).toBe(true);
      if (e.ok && c.ok) throw new Error("ambos no pueden ganar sobre la misma versión");
      if (e.ok) expect(c.ok).toBe(false);
      const [env] = await p.q("SELECT contenido_json c FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'ENVIAR'", [rep]);
      if (env) { const cont = (typeof env.c === "string" ? JSON.parse(env.c) : env.c) as ContenidoCongelado; const [lin] = await p.q("SELECT CAST(monto_final AS CHAR) m FROM rep_reporte_lineas WHERE id = ?", [a.id]); expect(cont.lineas[0].montoFinal).toBe(lin.m); }
    });
    it("dos anulaciones simultáneas con claves distintas: una sola", async () => {
      const p = await preparar(); const { rep } = await p.enRevision(); const v = await p.version(rep);
      const rs = await Promise.all([p.op(rep, "ANULAR", p.W, { version: v, motivo: "Anulación simultánea A" }), p.op(rep, "ANULAR", p.W, { version: v, motivo: "Anulación simultánea B" })]);
      expect(rs.filter((r) => r.ok)).toHaveLength(1); expect(await p.q("SELECT id FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'ANULAR'", [rep])).toHaveLength(1);
    });
    it("reintento simultáneo con LA MISMA clave: una escritura y la misma respuesta", async () => {
      const p = await preparar(); const { rep } = await p.listo(); const v = await p.version(rep); const k = p.clave("mismo");
      const rs = await Promise.all([1, 2, 3, 4].map(() => p.op(rep, "ENVIAR", p.U, { clave: k, version: v })));
      expect(rs.every((r) => r.ok)).toBe(true); expect(await p.q("SELECT id FROM rep_aprobaciones WHERE reporte_id = ?", [rep])).toHaveLength(1);
    });
  });

  describe("inmutabilidad", () => {
    const intentos = async (p: P, rep: number, linea: number) => {
      const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) }; const v = await p.version(rep); const k = p.clave("x");
      mal(await calcularReporte(p.pool, act, rep, { clave: k, versionEsperada: v }), "ESTADO_NO_EDITABLE");
      mal(await corregirLinea(p.pool, act, rep, linea, { tipo: "AJUSTE_MONTO", valor: "5.00", motivo: "intento de ajuste", clave: p.clave("x"), versionEsperada: v }), "ESTADO_NO_EDITABLE");
      mal(await incorporarViajes(p.pool, act, rep, { planIds: [1], clave: p.clave("x"), versionEsperada: v }), "ESTADO_NO_EDITABLE");
      mal(await retirarLineas(p.pool, act, rep, { lineaIds: [linea], motivo: "intento de retiro", clave: p.clave("x"), versionEsperada: v }), "ESTADO_NO_EDITABLE");
      mal(await editarPeriodo(p.pool, act, rep, { periodoDesde: "2026-12-01", periodoHasta: "2026-12-11", motivo: "intento de cambio", clave: p.clave("x"), versionEsperada: v }), "ESTADO_NO_EDITABLE");
    };
    const sqlDirecto = async (p: P, rep: number, linea: number) => {
      await expect(p.admin.query("UPDATE rep_reporte_lineas SET monto_final = 1, monto_calculado = 1 WHERE id = ?", [linea])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_reporte_lineas SET vigente = 0, retirada_motivo = 'x', retirada_por = 1 WHERE id = ?", [linea])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("DELETE FROM rep_reporte_lineas WHERE id = ?", [linea])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_linea_economia SET cortesia = 1 WHERE linea_id = ?", [linea])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_reportes SET periodo_hasta = '2026-12-12' WHERE id = ?", [rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("DELETE FROM rep_reportes WHERE id = ?", [rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_aprobaciones SET total = 1 WHERE reporte_id = ?", [rep])).rejects.toThrow(/APPEND_ONLY/);
      await expect(p.admin.query("DELETE FROM rep_aprobaciones WHERE reporte_id = ?", [rep])).rejects.toThrow(/APPEND_ONLY/);
    };
    it("EN_REVISION: ningún servicio de edición ni el SQL directo pueden modificar el reporte, sus líneas ni su economía", async () => {
      const p = await preparar(); const { rep, a } = await p.enRevision(); await intentos(p, rep, a.id); await sqlDirecto(p, rep, a.id);
      await expect(p.admin.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por) VALUES (?,?,?,?,?,'X','2026-12-07','Cerrado',NOW(),?)", [p.E, rep, p.C, p.PL, 999999, p.U])).rejects.toThrow();
    });
    it("APROBADO: inmutable; ni el total ni la huella ni el usuario aprobador se pueden tocar, solo anular", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); ok(await p.op(rep, "ENVIAR", p.U)); ok(await p.op(rep, "APROBAR", p.V)); await intentos(p, rep, a.id); await sqlDirecto(p, rep, a.id);
      await expect(p.admin.query("UPDATE rep_reportes SET aprobado_total = 1 WHERE id = ?", [rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_reportes SET aprobado_por = ? WHERE id = ?", [p.W, rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_reportes SET estado = 'BORRADOR' WHERE id = ?", [rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(p.admin.query("UPDATE rep_reportes SET estado = 'EN_REVISION' WHERE id = ?", [rep])).rejects.toThrow(/REP_INMUTABLE/);
    });
    it("el historial económico y las autorizaciones de ajustes son append-only", async () => {
      const p = await preparar(); const { rep, a } = await p.listo();
      ok(await corregirLinea(p.pool, p.actor(p.X), rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste por prueba", clave: p.clave("j"), versionEsperada: await p.version(rep) }));
      await expect(p.admin.query("UPDATE rep_linea_eco_historial SET motivo = 'x' WHERE linea_id = ?", [a.id])).rejects.toThrow(/APPEND_ONLY/); await expect(p.admin.query("DELETE FROM rep_linea_eco_historial WHERE linea_id = ?", [a.id])).rejects.toThrow(/APPEND_ONLY/);
      ok(await p.op(rep, "ENVIAR", p.W)); const [h] = await p.q("SELECT id FROM rep_linea_eco_historial WHERE linea_id = ?", [a.id]);
      ok(await autorizarAjustes(p.pool, p.actor(p.V), p.proveedor, rep, { historialIds: [Number(h.id)], motivo: "Autorizado para prueba" }));
      await expect(p.admin.query("UPDATE rep_ajuste_autorizaciones SET motivo = 'x'")).rejects.toThrow(/APPEND_ONLY/); await expect(p.admin.query("DELETE FROM rep_ajuste_autorizaciones")).rejects.toThrow(/APPEND_ONLY/);
    });
    it("un borrador no puede saltar a APROBADO por SQL; un APROBADO sin huella tampoco", async () => {
      const p = await preparar(); const { rep } = await p.listo();
      await expect(p.admin.query("UPDATE rep_reportes SET estado = 'APROBADO', aprobado_total = 1, aprobado_huella = ?, aprobado_por = ? WHERE id = ?", ["a".repeat(64), p.V, rep])).rejects.toThrow(/REP_INMUTABLE/);
    });
    it("sin los disparadores (solo guarda de aplicación) los servicios siguen bloqueando la edición", async () => {
      const p = await preparar({ triggers: false }); const { rep, a } = await p.enRevision(); await intentos(p, rep, a.id);
    });
  });

  describe("anulación y reemplazo trazable", () => {
    it("anular un BORRADOR libera sus viajes; anular un APROBADO conserva la instantánea y la aprobación; el motivo es obligatorio", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); mal(await p.op(rep, "ANULAR", p.U, { motivo: "no" }), "VALIDACION");
      ok(await p.op(rep, "ANULAR", p.U, { motivo: "Se creó por error" })); expect(await p.estado(rep)).toBe("ANULADO");
      expect((await p.q("SELECT vigente, retirada_motivo m FROM rep_reporte_lineas WHERE reporte_id = ?", [rep])).every((l) => Number(l.vigente) === 0 && /Reporte anulado/.test(String(l.m)))).toBe(true);
      const r2 = await p.reporte(); ok(await incorporarViajes(p.pool, { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) }, r2, { planIds: [a.plan], clave: p.clave("i"), versionEsperada: await p.version(r2) }));    // el viaje quedó libre
      const q = await preparar(); const x = await q.listo(); ok(await q.op(x.rep, "ENVIAR", q.U)); const ap = ok(await q.op(x.rep, "APROBAR", q.V)).resumen;
      ok(await q.op(x.rep, "ANULAR", q.W, { motivo: "Error de tarifa detectado" }));
      const [row] = await q.q("SELECT estado, anulado_por, anulado_motivo, CAST(aprobado_total AS CHAR) t, aprobado_huella h FROM rep_reportes WHERE id = ?", [x.rep]); expect(row).toMatchObject({ estado: "ANULADO", anulado_por: q.W, anulado_motivo: "Error de tarifa detectado", t: "2405.50", h: ap.huella });
      expect((await q.q("SELECT contenido_json c FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'APROBAR'", [x.rep])).length).toBe(1);
      await expect(q.admin.query("UPDATE rep_reportes SET anulado_motivo = 'otro' WHERE id = ?", [x.rep])).rejects.toThrow(/REP_INMUTABLE/);
      await expect(q.admin.query("UPDATE rep_reporte_lineas SET monto_final = 1, monto_calculado = 1 WHERE reporte_id = ?", [x.rep])).rejects.toThrow(/REP_INMUTABLE/);
    });
    it("un reporte aprobado con viajes facturados o en borrador de factura no se anula", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); ok(await p.op(rep, "ENVIAR", p.U)); ok(await p.op(rep, "APROBAR", p.V));
      const fx = ent.fixtures(p.admin, "real"); const cc = await fx.clienteComercial(p.E as never, p.C as never); const fac = await fx.factura(p.E as never, p.EN as never, cc as never, p.U as never);
      await p.admin.query("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,10)", [fac, a.plan]);
      mal(await p.op(rep, "ANULAR", p.W, { motivo: "Intento con factura" }), "REPORTE_FACTURADO"); expect(await p.estado(rep)).toBe("APROBADO");
    });
    it("REEMPLAZO: crea un borrador que apunta al anulado, con sus mismos viajes; uno solo vigente; solo de un ANULADO", async () => {
      const p = await preparar(); const { rep, a, b } = await p.listo(); const act = p.actor(p.U);
      mal(await crearReemplazo(p.pool, act, rep, { clave: p.clave("r") }), "TRANSICION_INVALIDA");
      ok(await p.op(rep, "ENVIAR", p.U)); ok(await p.op(rep, "APROBAR", p.V)); ok(await p.op(rep, "ANULAR", p.W, { motivo: "Corrección con reemplazo" }));
      const r = ok(await crearReemplazo(p.pool, act, rep, { clave: p.clave("r"), motivo: "Reemplazo trazable" })); expect(r.reporte.lineas).toBe(2);
      const [n] = await p.q("SELECT estado, reemplaza_reporte_id r FROM rep_reportes WHERE id = ?", [r.reporte.reporteId]); expect(n).toMatchObject({ estado: "BORRADOR", r: rep });
      expect((await p.q("SELECT plan_id FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY orden", [r.reporte.reporteId])).map((x) => x.plan_id)).toEqual([a.plan, b.plan]);
      const [h] = await p.q("SELECT detalle_json d FROM rep_reporte_historial WHERE reporte_id = ? AND accion = 'CREAR'", [r.reporte.reporteId]); expect(JSON.stringify(h.d)).toContain(`"reemplazaReporteId":${rep}`);
      mal(await crearReemplazo(p.pool, act, rep, { clave: p.clave("r") }), "YA_REEMPLAZADO");
      expect(ok(await estadoRevision(p.pool, act, p.proveedor, rep)).revision.reemplazadoPor).toBe(r.reporte.reporteId); expect(ok(await estadoRevision(p.pool, act, p.proveedor, r.reporte.reporteId)).revision.reemplazaA).toBe(rep);
      mal(await crearReemplazo(p.pool, p.actor(p.U, ["ver_reportes"]), rep, { clave: p.clave("r") }), "SIN_PERMISO_ACCION");
    });
    it("dos reemplazos simultáneos del mismo anulado: solo uno", async () => {
      const p = await preparar(); const { rep } = await p.listo(); ok(await p.op(rep, "ANULAR", p.U, { motivo: "Para reemplazar dos veces" })); const act = p.actor(p.U);
      const rs = await Promise.all([1, 2, 3].map(() => crearReemplazo(p.pool, act, rep, { clave: p.clave("r") })));
      expect(rs.filter((r) => r.ok)).toHaveLength(1); expect((await p.q("SELECT id FROM rep_reportes WHERE reemplaza_reporte_id = ?", [rep])).length).toBe(1);
    });
  });

  describe("permisos, autorización fiscal y aislamiento", () => {
    it("cada operación exige su permiso expreso (uno no se infiere de otro)", async () => {
      const p = await preparar(); const { rep } = await p.listo(); const sin = (q: string) => TODOS.filter((x) => x !== q);
      mal(await p.op(rep, "ENVIAR", p.U, { permisos: sin("enviar_revision") }), "SIN_PERMISO_ACCION"); mal(await p.op(rep, "ENVIAR", p.U, { permisos: sin("ver_tarifas") }), "SIN_PERMISO_ACCION");
      mal(await p.op(rep, "ANULAR", p.U, { permisos: sin("gestionar_borradores"), motivo: "sin permiso de borrador" }), "SIN_PERMISO_ACCION");
      ok(await p.op(rep, "ENVIAR", p.U));
      mal(await p.op(rep, "APROBAR", p.V, { permisos: sin("aprobar_reportes") }), "SIN_PERMISO_ACCION"); mal(await p.op(rep, "APROBAR", p.V, { permisos: ["aprobar_reportes"] }), "SIN_PERMISO_ACCION");                    // aprobar exige también ver importes
      mal(await p.op(rep, "DEVOLVER", p.V, { permisos: sin("revisar_reportes"), motivo: "sin permiso revisor" }), "SIN_PERMISO_ACCION");
      mal(await p.op(rep, "ANULAR", p.V, { permisos: sin("revisar_reportes"), motivo: "sin permiso revisor" }), "SIN_PERMISO_ACCION");
      ok(await p.op(rep, "APROBAR", p.V));
      mal(await p.op(rep, "ANULAR", p.V, { permisos: sin("anular_aprobados"), motivo: "no puede anular aprobados" }), "SIN_PERMISO_ACCION");
      mal(await p.op(rep, "ANULAR", p.V, { permisos: ["ver_reportes", "gestionar_borradores", "revisar_reportes", "ver_tarifas"], motivo: "revisor no anula aprobados" }), "SIN_PERMISO_ACCION");
      expect(await p.estado(rep)).toBe("APROBADO");
    });
    it("una entidad fiscal ajena es indistinguible de un reporte inexistente; otra empresa tampoco ve ni opera", async () => {
      const p = await preparar(); const { rep } = await p.listo(); const act = (u: number) => p.actor(u, TODOS, [p.EN2]);
      mal(await operarReporte(p.pool, act(p.U), p.proveedor, rep, "ENVIAR", { clave: p.clave("o"), versionEsperada: 1 }), "NO_ENCONTRADO");
      mal(await estadoRevision(p.pool, act(p.U), p.proveedor, rep), "NO_ENCONTRADO");
      mal(await autorizarAjustes(p.pool, act(p.W), p.proveedor, rep, { historialIds: [1], motivo: "entidad ajena" }), "NO_ENCONTRADO");
      mal(await crearReemplazo(p.pool, act(p.U), rep, { clave: p.clave("r") }), "NO_ENCONTRADO");
      // misma base, otra empresa: un actor de otra empresa con la entidad del reporte en su lista no ve el reporte
      const E2 = Number(await ent.fixtures(p.admin, "real").empresa()); mal(await operarReporte(p.pool, { usuarioId: p.U, empresaId: E2, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN), permisos: new Set(TODOS) }, p.proveedor, rep, "ENVIAR", { clave: p.clave("o"), versionEsperada: 1 }), "NO_ENCONTRADO");
      expect(await p.estado(rep)).toBe("BORRADOR");
    });
    it("DENEGACIÓN POR DEFECTO: con el proveedor fiscal bloqueado (producción) nada se envía ni se aprueba (NO_INTEGRADO)", async () => {
      const p = await preparar(); const { rep } = await p.listo();
      mal(await p.op(rep, "ENVIAR", p.U, { fiscalX: proveedorFiscalBloqueado }), "NO_INTEGRADO"); expect(await p.estado(rep)).toBe("BORRADOR");
      mal(await autorizarAjustes(p.pool, p.actor(p.W), proveedorFiscalBloqueado, rep, { historialIds: [1], motivo: "sin proveedor real" }), "NO_INTEGRADO");
    });
    it("REVOCACIÓN: un usuario sin autorización fiscal vigente no opera aunque tenga todos los permisos; la revocación surte efecto en la siguiente operación", async () => {
      const p = await preparar(); const { rep } = await p.enRevision(); p.fiscal.revocar(p.E, p.EN, p.V);
      mal(await p.op(rep, "APROBAR", p.V), "AUTORIZACION_FISCAL_DENEGADA"); expect(await p.estado(rep)).toBe("EN_REVISION"); ok(await p.op(rep, "APROBAR", p.W));
    });
    it("REVOCACIÓN CONCURRENTE (proveedor con base): una revocación en curso sobre la autorización se serializa con la aprobación y esta se deniega", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep } = await p.enRevision();
      const rev = await p.admin.getConnection(); await rev.query("START TRANSACTION"); await rev.query("UPDATE rep_lab_fiscal_autorizacion SET vigente = 0 WHERE empresa_id = ? AND usuario_id = ?", [p.E, p.V]);
      const aprobacion = p.op(rep, "APROBAR", p.V); await new Promise((r) => setTimeout(r, 400)); await rev.query("COMMIT"); rev.release();
      mal(await aprobacion, "AUTORIZACION_FISCAL_DENEGADA"); expect(await p.estado(rep)).toBe("EN_REVISION");
      await p.admin.query("UPDATE rep_lab_fiscal_autorizacion SET vigente = 1 WHERE empresa_id = ? AND usuario_id = ?", [p.E, p.V]); ok(await p.op(rep, "APROBAR", p.V));
    });
    it("proveedor con base: flujo completo y la desacreditación de la entidad o el cambio de atribución se detectan", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.enRevision();
      await p.admin.query("UPDATE rep_lab_fiscal_entidad SET acreditada = 0 WHERE empresa_id = ?", [p.E]); expect(codigos(await p.op(rep, "APROBAR", p.V))).toEqual(["ENTIDAD_NO_ACREDITADA"]);
      await p.admin.query("UPDATE rep_lab_fiscal_entidad SET acreditada = 1 WHERE empresa_id = ?", [p.E]); await p.admin.query("UPDATE rep_lab_fiscal_atribucion SET entidad_id = ? WHERE plan_id = ?", [p.EN2, a.plan]);
      expect(codigos(await p.op(rep, "APROBAR", p.V))).toEqual(["ENTIDAD_INCOMPATIBLE"]);
      await p.admin.query("UPDATE rep_lab_fiscal_atribucion SET entidad_id = ? WHERE plan_id = ?", [p.EN, a.plan]); ok(await p.op(rep, "APROBAR", p.V));
    });
    it("INTEGRIDAD: tras aprobar, un cambio de la atribución fiscal del viaje hace que la verificación de integridad DIFIERA de la huella aprobada", async () => {
      const p = await preparar(); const { rep, a } = await p.listo(); ok(await p.op(rep, "ENVIAR", p.U)); ok(await p.op(rep, "APROBAR", p.V));
      expect(ok(await estadoRevision(p.pool, p.actor(p.V), p.proveedor, rep)).revision.aprobacion?.integridad).toBe("COINCIDE");
      expect(await aprobacionVerificada(p.pool, p.actor(p.V), p.proveedor, rep)).toBe(true);
      expect(await aprobacionVerificada(p.pool, p.actor(p.V), undefined, rep)).toBe(false);          // sin proveedor: no se puede verificar ⇒ sigue PRELIMINAR
      p.fiscal.atribuir(p.E, a.plan, p.EN2); expect(ok(await estadoRevision(p.pool, p.actor(p.V), p.proveedor, rep)).revision.aprobacion?.integridad).toBe("DIFIERE");
      expect(await aprobacionVerificada(p.pool, p.actor(p.V), p.proveedor, rep)).toBe(false);          // huella/integridad no coinciden ⇒ PRELIMINAR
    });
    it("aprobacionVerificada: un reporte que NO está aprobado nunca se considera verificado", async () => {
      const p = await preparar(); const { rep } = await p.listo(); expect(await aprobacionVerificada(p.pool, p.actor(p.V), p.proveedor, rep)).toBe(false);
      ok(await p.op(rep, "ENVIAR", p.U)); expect(await aprobacionVerificada(p.pool, p.actor(p.V), p.proveedor, rep)).toBe(false);
    });
    it("los importes solo se devuelven a quien puede ver tarifas", async () => {
      const p = await preparar(); const { rep } = await p.enRevision();
      const r = ok(await estadoRevision(p.pool, p.actor(p.V, ["ver_reportes"]), p.proveedor, rep)).revision; expect(r.totalActual).toBeNull(); expect(r.operaciones.every((o) => o.total === null)).toBe(true);
      expect(ok(await estadoRevision(p.pool, p.actor(p.V), p.proveedor, rep)).revision.totalActual).toBe("2405.50");
    });
  });

  it("ESQUEMA INCOMPLETO: sin las tablas de F6 todo responde APROBACION_NO_DISPONIBLE (503) y nada se escribe", async () => {
    const p = await preparar({ aprobacion: false }); const { rep } = await p.listo();
    const r = await p.op(rep, "ENVIAR", p.U); mal(r, "APROBACION_NO_DISPONIBLE"); expect((r as { status: number }).status).toBe(503); expect(await p.estado(rep)).toBe("BORRADOR");
    mal(await estadoRevision(p.pool, p.actor(p.U), p.proveedor, rep), "APROBACION_NO_DISPONIBLE"); mal(await obtenerPolitica(p.pool, { empresaId: p.E, entidadIds: [p.EN] }), "APROBACION_NO_DISPONIBLE");
  });

  it("TOTALES EXACTOS: el total aprobado es la suma en centavos de los importes registrados (sin recalcular ni redondear) y coincide con el de la instantánea", async () => {
    const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "0.10" }); await p.tarifa({ rutaId: p.R2, monto: "0.20" }); const rep = await p.reporte();
    for (let i = 0; i < 3; i++) { await p.linea(rep, { ruta: "RUTA-A" }); await p.linea(rep, { ruta: "RUTA-B" }); } await p.calc(rep);
    expect(ok(await p.op(rep, "ENVIAR", p.U)).resumen.total).toBe("0.90"); expect(ok(await p.op(rep, "APROBAR", p.V)).resumen.total).toBe("0.90");
    expect((await p.q("SELECT CAST(aprobado_total AS CHAR) t FROM rep_reportes WHERE id = ?", [rep]))[0].t).toBe("0.90");
  });
  it("TRIGGERS/CHECK: no se agregan líneas a un reporte EN_REVISION y la autorización independiente de un ajuste exige un usuario distinto del autor (CHECK en la base)", async () => {
    const p = await preparar(); const { rep } = await p.enRevision();
    await expect(p.linea(rep)).rejects.toThrow(/REP_INMUTABLE/);
    const [ck] = await p.q("SELECT CHECK_CLAUSE c FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'ck_repaju_distinto'");
    expect(String(ck?.c)).toMatch(/autorizado_por.*<>.*autor_id/);
  });

  it("INMUTABILIDAD CONCURRENTE (REP-SEM-09): una modificación DIRECTA de línea, economía o cabecera concurrente con una aprobación no decide con un estado anterior: espera, y al confirmarse la aprobación es rechazada; el reporte aprobado queda intacto", async () => {
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const sentencias = [
      "UPDATE rep_reporte_lineas SET km_final = COALESCE(km_final, 0) + 5 WHERE id = ?",
      "DELETE FROM rep_reporte_lineas WHERE id = ?",
      "UPDATE rep_linea_economia SET cortesia = 1 - cortesia WHERE linea_id = ?",
    ];
    for (const sql of sentencias) {
      const p = await preparar(); const rep2 = (await p.enRevision()).rep; const [l2] = await p.q("SELECT id FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY id LIMIT 1", [rep2]);
      if (sql.includes("rep_linea_economia")) expect((await p.q("SELECT 1 FROM rep_linea_economia WHERE linea_id = ?", [l2.id])).length, "la línea debe tener economía").toBe(1);
      const a = await p.pool.getConnection(); const b = await p.pool.getConnection();
      try {
        await a.query("START TRANSACTION"); await a.query("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE", [rep2]);   // «aprobación» en curso: retiene la cabecera
        await a.query("UPDATE rep_reportes SET estado = 'APROBADO', aprobado_total = '0.00', aprobado_huella = 'h', aprobado_por = ?, aprobado_en = NOW() WHERE id = ?", [p.V, rep2]);
        await b.query("SET SESSION innodb_lock_wait_timeout = 30"); let fin = false;
        const directa = b.query(sql.replace(/\?/, String(l2.id))).then(() => { fin = true; return null; }, (e: Error) => { fin = true; return e; });
        await esperar(900); expect(fin, `debe esperar la aprobación: ${sql}`).toBe(false);
        await a.query("COMMIT"); const err = await directa;
        expect(String((err as Error | null)?.message ?? "SIN ERROR"), sql).toMatch(/REP_INMUTABLE/);
      } finally { a.release(); b.release(); }
      const [chk] = await p.q("SELECT (SELECT COUNT(*) FROM rep_reporte_lineas WHERE id = ?) n, (SELECT estado FROM rep_reportes WHERE id = ?) e", [l2.id, rep2]);
      expect(Number(chk.n)).toBe(1); expect(String(chk.e)).toBe("APROBADO");
    }
  }, 120_000);

  describe("PROTOCOLO COMÚN de bloqueo con Milenium (viajes primero, luego cabecera) — contratos y proveedor SINTÉTICOS", () => {
    const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
    it("ORDEN: la operación bloquea los VIAJES antes que la cabecera: mientras otro bloquea un viaje, la cabecera sigue libre y la operación espera; al liberarse, se completa", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.listo();
      const t1 = await p.pool.getConnection(); const t2 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [a.plan]);
        const pendiente = p.op(rep, "ENVIAR", p.U); await esperar(1200);
        await t2.query("START TRANSACTION"); const [libre] = await t2.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE NOWAIT", [rep]);
        expect(libre).toHaveLength(1);   // la cabecera NO está bloqueada por la operación en espera
        await t2.query("ROLLBACK"); expect(await p.estado(rep)).toBe("BORRADOR");
        await t1.query("COMMIT"); ok(await pendiente); expect(await p.estado(rep)).toBe("EN_REVISION");
      } finally { t1.release(); t2.release(); }
    }, 60_000);

    it("RECLASIFICACIÓN FISCAL concurrente (orden de Codex: viaje → atribución): la aprobación espera y, al confirmarse, ve la nueva atribución ⇒ ENTIDAD_INCOMPATIBLE y no aprueba", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.enRevision();
      const t1 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [a.plan]);
        const pendiente = p.op(rep, "APROBAR", p.V); await esperar(1000);
        await t1.query("UPDATE rep_lab_fiscal_atribucion SET entidad_id = ? WHERE plan_id = ?", [p.EN2, a.plan]); await t1.query("COMMIT");
        const r = await pendiente; mal(r, "NO_APROBABLE"); expect(codigos(r)).toContain("ENTIDAD_INCOMPATIBLE"); expect(await p.estado(rep)).toBe("EN_REVISION");
      } finally { t1.release(); }
    }, 60_000);

    it("SIN DEADLOCK con un llamador que sigue el protocolo (viaje → cabecera): ambos terminan, sin errores ni estados a medias", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.listo();
      const t1 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [a.plan]);
        const pendiente = p.op(rep, "ENVIAR", p.U); await esperar(500);
        await t1.query("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE", [rep]); await t1.query("COMMIT");
        ok(await pendiente); expect(await p.estado(rep)).toBe("EN_REVISION");
      } finally { t1.release(); }
    }, 60_000);

    it("CRUCE con una operación que aún adquiere la cabecera primero (retirar viajes, F3): sin 500, sin estados a medias; el envío congelado coincide siempre con las líneas vigentes", async () => {
      for (let i = 0; i < 4; i++) {
        const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.listo(); const v = await p.version(rep);
        const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) };
        const [e, r] = await Promise.all([p.op(rep, "ENVIAR", p.U, { version: v }), retirarLineas(p.pool, act, rep, { lineaIds: [a.id], motivo: "retiro concurrente", clave: p.clave("r"), versionEsperada: v })]);
        const vigentes = Number((await p.q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ? AND vigente = 1", [rep]))[0].n);
        if (e.ok) {
          const [env] = await p.q("SELECT contenido_json c FROM rep_aprobaciones WHERE reporte_id = ? AND accion = 'ENVIAR'", [rep]);
          const cont = (typeof env.c === "string" ? JSON.parse(env.c) : env.c) as ContenidoCongelado;
          expect(await p.estado(rep)).toBe("EN_REVISION"); expect(cont.lineas.length).toBe(vigentes);
        } else { expect(["CONFLICTO_VERSION", "CONFLICTO_CONCURRENCIA", "NO_APROBABLE"]).toContain((e as { codigo: string }).codigo); }
        expect(r.ok || ["CONFLICTO_VERSION", "ESTADO_NO_EDITABLE", "CONFLICTO_CONCURRENCIA"].includes((r as { codigo: string }).codigo)).toBe(true);
      }
    }, 180_000);

    it("ATRIBUCIÓN bajo bloqueo en CREAR e INCORPORAR: sin atribución ⇒ ATRIBUCION_PENDIENTE; otra entidad fiscal ⇒ ENTIDAD_INCOMPATIBLE; con la del reporte ⇒ se incorpora; con el puerto de producción (bloqueado) ⇒ nada es elegible", async () => {
      const p = await preparar({ fiscalBd: true }); const ok1 = await p.viaje(), sin = await p.viaje({ atribuir: null }), otra = await p.viaje({ atribuir: p.EN2 });
      const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: proveedorFiscalSinteticoBd };
      const crea = (planIds: number[], extra: object = {}, a: object = act) => crearBorrador(p.pool, a as never, { clienteId: p.C, entidadId: p.EN, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds, clave: p.clave("c"), ...extra });
      const rs = await crea([sin, otra]); mal(rs, "VIAJES_NO_ELEGIBLES");
      expect((rs as unknown as { rechazos: { planId: number; codigo: string }[] }).rechazos.map((r) => `${r.planId}:${r.codigo}`).sort()).toEqual([`${otra}:ENTIDAD_INCOMPATIBLE`, `${sin}:ATRIBUCION_PENDIENTE`].sort());
      expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reportes"))[0].n)).toBe(0);
      mal(await crea([ok1], {}, { ...act, fiscal: proveedorFiscalBloqueado }), "BORRADORES_NO_DISPONIBLES");   // deny por defecto: el estado del módulo no es verificable
      mal(await crea([ok1], {}, { ...act, fiscal: undefined }), "BORRADORES_NO_DISPONIBLES");   // REP-SEM-09: SIN proveedor fiscal falla cerrada (antes se omitía la atribución)
      expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reportes"))[0].n)).toBe(0);
      const conn = await p.pool.getConnection(); try { expect((await rechazosDeAtribucion(conn, undefined, { empresaId: p.E, entidadId: p.EN, planIds: [ok1, sin] })).map((r) => r.codigo)).toEqual(["PROVEEDOR_FISCAL_AUSENTE", "PROVEEDOR_FISCAL_AUSENTE"]); } finally { conn.release(); }
      const c1 = await crea([ok1]); expect(c1.ok, JSON.stringify(c1)).toBe(true);
      const rep = (c1 as unknown as { reporte: { reporteId: number } }).reporte.reporteId; const v = await p.version(rep);
      mal(await incorporarViajes(p.pool, act as never, rep, { planIds: [sin], clave: p.clave("i"), versionEsperada: v }), "VIAJES_NO_ELEGIBLES");
      mal(await incorporarViajes(p.pool, act as never, rep, { planIds: [otra], clave: p.clave("i"), versionEsperada: v }), "VIAJES_NO_ELEGIBLES");
      mal(await incorporarViajes(p.pool, { ...act, fiscal: proveedorFiscalBloqueado } as never, rep, { planIds: [await p.viaje()], clave: p.clave("i"), versionEsperada: v }), "BORRADORES_NO_DISPONIBLES");
      mal(await incorporarViajes(p.pool, { ...act, fiscal: undefined } as never, rep, { planIds: [await p.viaje()], clave: p.clave("i"), versionEsperada: v }), "BORRADORES_NO_DISPONIBLES");
      const buenos = [await p.viaje(), await p.viaje()];
      const inc = await incorporarViajes(p.pool, act as never, rep, { planIds: buenos, clave: p.clave("i"), versionEsperada: v }); expect(inc.ok, JSON.stringify(inc)).toBe(true);
      expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ? AND vigente = 1", [rep]))[0].n)).toBe(3);
    }, 90_000);

    it("RECLASIFICACIÓN vs INCORPORACIÓN: el viaje se bloquea; una reclasificación confirmada antes ⇒ la incorporación la ve y se rechaza (nunca entra a una entidad distinta)", async () => {
      const p = await preparar({ fiscalBd: true }); const base = await p.viaje(); const objetivo = await p.viaje();
      const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: proveedorFiscalSinteticoBd };
      const c1 = await crearBorrador(p.pool, act as never, { clienteId: p.C, entidadId: p.EN, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [base], clave: p.clave("c") }); expect(c1.ok).toBe(true);
      const rep = (c1 as unknown as { reporte: { reporteId: number } }).reporte.reporteId; const v = await p.version(rep);
      const t1 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [objetivo]);
        let fin = false; const pendiente = incorporarViajes(p.pool, act as never, rep, { planIds: [objetivo], clave: p.clave("i"), versionEsperada: v }).then((r) => { fin = true; return r; });
        await esperar(1000); expect(fin).toBe(false);
        const t2 = await p.pool.getConnection();
        try { await t2.query("START TRANSACTION"); const [libre] = await t2.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE NOWAIT", [rep]); expect(libre).toHaveLength(1); await t2.query("ROLLBACK"); } finally { t2.release(); }   // la cabecera sigue libre: el viaje se bloqueó primero
        await t1.query("UPDATE rep_lab_fiscal_atribucion SET entidad_id = ? WHERE plan_id = ?", [p.EN2, objetivo]); await t1.query("COMMIT");
        const r = await pendiente; mal(r, "VIAJES_NO_ELEGIBLES");
        expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ? AND plan_id = ?", [rep, objetivo]))[0].n)).toBe(0);
      } finally { t1.release(); }
    }, 60_000);

    it("RECLASIFICACIÓN vs CREAR: crear un reporte con un viaje bloqueado por una reclasificación espera y, al confirmarse, la ve ⇒ ENTIDAD_INCOMPATIBLE y no se crea nada", async () => {
      const p = await preparar({ fiscalBd: true }); const objetivo = await p.viaje();
      const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: proveedorFiscalSinteticoBd };
      const t1 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [objetivo]);
        const pendiente = crearBorrador(p.pool, act as never, { clienteId: p.C, entidadId: p.EN, periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", planIds: [objetivo], clave: p.clave("c") });
        await esperar(1000);
        await t1.query("UPDATE rep_lab_fiscal_atribucion SET entidad_id = ? WHERE plan_id = ?", [p.EN2, objetivo]); await t1.query("COMMIT");
        mal(await pendiente, "VIAJES_NO_ELEGIBLES"); expect(Number((await p.q("SELECT COUNT(*) n FROM rep_reportes"))[0].n)).toBe(0);
      } finally { t1.release(); }
    }, 60_000);

    it("ORDEN en RETIRAR, EDITAR PERÍODO y ECONOMÍA: esperan el bloqueo del viaje con la cabecera libre", async () => {
      const p = await preparar({ fiscalBd: true }); await p.tarifa({ rutaId: p.R, monto: "10.00" }); const rep = await p.reporte(); const a = await p.linea(rep, { ruta: "RUTA-A" }); await p.linea(rep, { ruta: "RUTA-B" });
      const act = { usuarioId: p.U, empresaId: p.E, entidadIds: [p.EN], fiscal: fiscalPruebas(p.EN) };
      const casos: [string, () => Promise<unknown>][] = [
        ["período", async () => editarPeriodo(p.pool, act, rep, { periodoDesde: "2026-12-07", periodoHasta: "2026-12-14", motivo: "cambio con viaje bloqueado", clave: p.clave("e"), versionEsperada: await p.version(rep) })],
        ["economía", async () => calcularReporte(p.pool, act, rep, { clave: p.clave("k"), versionEsperada: await p.version(rep) })],
        ["retirar", async () => retirarLineas(p.pool, act, rep, { lineaIds: [a.id], motivo: "retiro con viaje bloqueado", clave: p.clave("r"), versionEsperada: await p.version(rep) })],
      ];  // retirar va al final: retira el viaje bloqueado
      for (const [nombre, f] of casos) {
        const t1 = await p.pool.getConnection(); const t2 = await p.pool.getConnection();
        try {
          await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [a.plan]);
          let fin = false; const pendiente = f().then((r) => { fin = true; return r; }); await esperar(800);
          expect(fin, `${nombre}: debe esperar el bloqueo del viaje`).toBe(false);
          await t2.query("START TRANSACTION"); const [libre] = await t2.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE id = ? FOR UPDATE NOWAIT", [rep]); expect(libre, nombre).toHaveLength(1); await t2.query("ROLLBACK");
          await t1.query("COMMIT"); const r = await pendiente as { ok: boolean; codigo?: string }; expect(r.ok || ["SIN_LINEAS"].includes(r.codigo ?? ""), `${nombre}: ${JSON.stringify(r)}`).toBe(true);
        } finally { t1.release(); t2.release(); }
      }
    }, 120_000);

    it("ANULAR un aprobado serializa con un bloqueo externo del viaje: espera y luego libera los viajes", async () => {
      const p = await preparar({ fiscalBd: true }); const { rep, a } = await p.enRevision(); ok(await p.op(rep, "APROBAR", p.V));
      const t1 = await p.pool.getConnection();
      try {
        await t1.query("START TRANSACTION"); await t1.query("SELECT id FROM tms_planes_viaje WHERE id = ? FOR UPDATE", [a.plan]);
        const pendiente = p.op(rep, "ANULAR", p.W, { motivo: "Anulación con viaje bloqueado" }); await esperar(800);
        expect(await p.estado(rep)).toBe("APROBADO"); await t1.query("COMMIT");
        ok(await pendiente); expect(await p.estado(rep)).toBe("ANULADO");
      } finally { t1.release(); }
    }, 60_000);
  });
});
