import { fiscalPruebas } from "./fiscal-pruebas";
import { createHash } from "node:crypto";
import { join } from "node:path";
import ExcelJS from "exceljs";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calcularReporte, corregirLinea, obtenerEconomia } from "./economia";
import { configurarPlantilla, exportarReporte, historialExportaciones, listarPlantillasCliente } from "./exportacion";
import { crearTarifa, reemplazarTarifa, type ActorTarifas } from "./tarifas";

/**
 * REP-SEM-06 (F5) — exportaciones Excel contra MariaDB DESECHABLE (modelo REAL + 03-001 + 06-001 + 06-002 + 06-003).
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/exportacion.db.test.ts --no-file-parallelism
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown; instalarEconomia(db: string): unknown; instalarExportaciones(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: unknown, modo: string): Record<string, (...a: unknown[]) => Promise<number>>;
};
let ent: Entorno;
const ambientes: { db: string; token: string; modo: string }[] = [];
const pools: Pool[] = [];

describe.skipIf(!habilitado)("F5 — exportaciones Excel (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(opts: { exportaciones?: boolean } = {}) {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ambientes.push(amb);
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); ent.instalarEconomia(amb.db); if (opts.exportaciones !== false) ent.instalarExportaciones(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db };
    const pool = mysql.createPool({ ...conf, connectionLimit: 10 });
    const admin = mysql.createPool({ ...conf, connectionLimit: 1 });
    pools.push(pool, admin);
    const fx = ent.fixtures(admin, "real");
    const E = await fx.empresa(), U = await fx.usuario(), EN = await fx.entidad(E as never), EN2 = await fx.entidad(E as never);
    const C = await fx.clienteTms(E as never);
    const PL = await fx.plantilla(E as never, C as never);
    await fx.plantillaEntidad(E as never, PL as never, EN as never);
    const ruta = async (codigo: string) => Number((await admin.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [E, C, codigo]) as unknown as [{ insertId: number }])[0].insertId);
    const R = await ruta("RUTA-A"), R2 = await ruta("RUTA-B");
    const q = async (s: string, p: unknown[] = []) => (await admin.query<RowDataPacket[]>(s, p))[0];
    const act: ActorTarifas = { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: fiscalPruebas(EN) };
    let n = 0; const clave = (k = "e") => `${k}-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;
    const reporte = async () => Number(await fx.reporte({ empresa: E, cliente: C, plantilla: PL, entidad: EN, usuario: U } as never));
    const linea = async (rep: number, o: { fecha?: string; ruta?: string | null; km?: number | null; tamano?: string | null; moneda?: string | null } = {}) => {
      const plan = await fx.plan(E as never, C as never);
      await admin.query("UPDATE tms_planes_viaje SET tarifa_moneda_historico = ? WHERE id = ?", [o.moneda === undefined ? "GTQ" : o.moneda, plan]);
      const [r] = await admin.query("INSERT INTO rep_reporte_lineas(empresa_id,reporte_id,cliente_tms_id,plantilla_id,plan_id,plan_codigo,fecha_servicio,estado_viaje,sincronizada_en,creado_por,ruta_codigo,km_origen,tamano_sugerido) VALUES (?,?,?,?,?,?,?,'Cerrado',NOW(),?,?,?,?)",
        [E, rep, C, PL, plan, `V${plan}`, o.fecha ?? "2026-12-08", U, o.ruta === undefined ? "RUTA-A" : o.ruta, o.km === undefined ? null : o.km, o.tamano ?? null]) as unknown as [{ insertId: number }];
      return { id: Number(r.insertId), plan };
    };
    const tarifa = async (o: { rutaId?: number; tamano?: string; modo?: "FIJA" | "POR_KM"; monto: string; desde?: string }) => {
      const r = await crearTarifa(pool, act, { clienteId: C, rutaId: o.rutaId ?? 0, tamano: o.tamano ?? "", modo: o.modo ?? "FIJA", monto: o.monto, moneda: "GTQ", vigenteDesde: o.desde ?? "2026-01-01", motivo: "alta de prueba", clave: clave("t") });
      expect(r.ok, JSON.stringify(r)).toBe(true); return (r as { tarifa: { id: number } }).tarifa.id;
    };
    const version = async (rep: number) => Number((await q("SELECT version_fila v FROM rep_reportes WHERE id = ?", [rep]))[0].v);
    const lin = async (id: number) => (await q("SELECT modo_calculo, tarifa_origen, tarifa_id, CAST(tarifa_unitaria AS CHAR) tu, CAST(monto_calculado AS CHAR) mc, CAST(monto_final AS CHAR) mf, ajustada, km_final, tamano_codigo FROM rep_reporte_lineas WHERE id = ?", [id]))[0];
    return { pool, admin, fx, q, E, U, EN, EN2, C, PL, R, R2, act, clave, reporte, linea, tarifa, version, lin };
  }
  type P = Awaited<ReturnType<typeof preparar>>;
  const ok = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r as Extract<T, { ok: true }>; };
  const mal = (r: { ok: boolean; codigo?: string }, codigo: string) => { expect(r.ok, JSON.stringify(r)).toBe(false); expect((r as { codigo: string }).codigo).toBe(codigo); };
  const leer = async (b: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer); return wb; };
  const celdas = (ws: ExcelJS.Worksheet) => { const t: string[] = []; ws.eachRow((r) => r.eachCell((c) => t.push(String(typeof c.value === "object" && c.value && "formula" in c.value ? `${c.value.formula}=${c.value.result}` : c.value ?? "")))); return t.join("\n"); };
  const calc = (p: P, rep: number, v: number) => calcularReporte(p.pool, p.act, rep, { clave: p.clave(), versionEsperada: v });
  const exp = (p: P, rep: number, audiencia: "CLIENTE" | "INTERNO" = "CLIENTE", act = p.act) => exportarReporte(p.pool, act, rep, { audiencia });
  /** Reporte con 3 viajes: A (fija 1425.00), B (por km 335 × 9.37 = 3138.95) y C sin tarifa; calculado. */
  async function escenario(p: P) {
    await p.tarifa({ rutaId: p.R, monto: "1425.00", desde: "2026-09-28" });
    await p.tarifa({ rutaId: p.R2, modo: "POR_KM", monto: "9.37" });
    const rep = await p.reporte();
    const a = await p.linea(rep, { ruta: "RUTA-A", fecha: "2026-12-07" }), b = await p.linea(rep, { ruta: "RUTA-B", km: 335, fecha: "2026-12-08" }), c = await p.linea(rep, { ruta: "RUTA-X", fecha: "2026-12-09" });
    await p.admin.query("UPDATE rep_reporte_lineas SET placa='516CCM', piloto_nombre='ALVARO PINTO', auxiliar_nombre='MARCO MARTINEZ', puntos_origen='SANARATE - PUERTO BARRIOS' WHERE reporte_id = ?", [rep]);
    ok(await calc(p, rep, await p.version(rep)));
    return { rep, a, b, c };
  }

  it("exporta lo REGISTRADO: total = suma de los importes con monto, el viaje sin tarifa sale PENDIENTE y fuera del total; hoja interna con calculado/final; el cliente no la recibe", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const r = ok(await exp(p, rep, "CLIENTE")).resultado;
    expect(r.resumen).toMatchObject({ total: "4563.95", incluidas: 2, pendientes: 1, sinMoneda: 0, preliminar: true });
    const wb = await leer(r.buffer); expect(wb.worksheets.map((w) => w.name)).toEqual(["Reporte"]);
    const t = celdas(wb.getWorksheet("Reporte")!); expect(t).toMatch(/PENDIENTE/); expect(t).toMatch(/REPORTE PRELIMINAR/); expect(t).toMatch(/:\s*4563.95|=4563.95/);
    expect(t).not.toMatch(/Conciliación|margen|rentabilidad/i);
    const i = ok(await exp(p, rep, "INTERNO")).resultado; const wi = await leer(i.buffer);
    expect(wi.worksheets.map((w) => w.name)).toEqual(["Reporte", "Conciliación"]); expect(i.nombreArchivo).toMatch(/-PRELIMINAR-INTERNO\.xlsx$/);
  });

  it("cortesía y ajuste autorizado: el cliente ve el importe final; el interno ve calculado, final y diferencia por separado; el total usa el final", async () => {
    const p = await preparar(); const { rep, a } = await escenario(p);
    ok(await corregirLinea(p.pool, p.act, rep, a.id, { tipo: "AJUSTE_MONTO", valor: "1500.00", motivo: "ajuste autorizado de prueba", clave: p.clave("c"), versionEsperada: await p.version(rep) }));
    const r = ok(await exp(p, rep, "INTERNO")).resultado; expect(r.resumen.total).toBe("4638.95"); expect(r.resumen.totalCalculado).toBe("4563.95"); expect(r.resumen.ajustadas).toBe(1);
    const wc = (await leer(r.buffer)).getWorksheet("Conciliación")!; const t = celdas(wc);
    expect(t).toMatch(/1425/); expect(t).toMatch(/1500/); expect(t).toMatch(/75/); expect(t).toMatch(/Ajustado/);
    const rc = ok(await exp(p, rep, "CLIENTE")).resultado; expect(celdas((await leer(rc.buffer)).getWorksheet("Reporte")!)).not.toMatch(/Ajustado|1425/);
  });

  it("moneda no determinada: el viaje no suma ni exporta su importe; con moneda confirmada sí entra", async () => {
    const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "1000.00" });
    const rep = await p.reporte(); const a = await p.linea(rep, { ruta: "RUTA-A" }); const b = await p.linea(rep, { ruta: "RUTA-A", moneda: null });
    ok(await calc(p, rep, await p.version(rep)));
    const r = ok(await exp(p, rep)).resultado; expect(r.resumen).toMatchObject({ total: "1000.00", incluidas: 1, sinMoneda: 1 });
    expect(celdas((await leer(r.buffer)).getWorksheet("Reporte")!)).toMatch(/MONEDA NO DETERMINADA/);
    ok(await corregirLinea(p.pool, p.act, rep, b.id, { tipo: "CONFIRMAR_MONEDA", valor: "GTQ", motivo: "confirmada por Contabilidad", clave: p.clave("c"), versionEsperada: await p.version(rep) }));
    ok(await calc(p, rep, await p.version(rep)));
    expect(ok(await exp(p, rep)).resultado.resumen).toMatchObject({ total: "2000.00", incluidas: 2, sinMoneda: 0 });
    void a;
  });

  it("SIN RECÁLCULO SILENCIOSO: una tarifa nueva (o un viaje agregado) después del cálculo no cambia ni completa los importes exportados; el viaje no calculado sigue PENDIENTE y el reporte queda desfasado/preliminar", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const antes = ok(await exp(p, rep)).resultado;
    const d = await p.linea(rep, { ruta: "RUTA-A", fecha: "2026-12-10" });                                   // viaje nuevo, aún sin calcular
    const tarifas = await p.q("SELECT id FROM rep_tarifas WHERE empresa_id = ? AND ruta_id = ?", [p.E, p.R]);
    ok(await reemplazarTarifa(p.pool, p.act, Number(tarifas[0].id), { monto: "9999.00", vigenteDesde: "2026-12-09", motivo: "cambio comercial de prueba", clave: p.clave("t") }));
    const despues = ok(await exp(p, rep)).resultado;
    expect(despues.resumen).toMatchObject({ total: "4563.95", incluidas: 2, pendientes: 2, preliminar: true });
    expect(celdas((await leer(despues.buffer)).getWorksheet("Reporte")!)).not.toMatch(/9999/);
    expect(despues.resumen.desfasadas).toBeGreaterThanOrEqual(1);
    expect(await p.q("SELECT monto_final FROM rep_reporte_lineas WHERE id = ?", [d.id])).toEqual([{ monto_final: null }]);   // exportar no calculó nada
    expect((await p.q("SELECT CAST(monto_final AS CHAR) m FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY orden, id LIMIT 1", [rep]))[0].m).toBe("1425.00");
    expect(antes.exportacion.huellaDatos).not.toBe(despues.exportacion.huellaDatos);                          // el viaje agregado sí cambia los datos registrados, no los importes
  });

  it("aislamiento: otra entidad, otra empresa, entidad sin autorizar sobre TODO el catálogo del cliente y reporte inexistente ⇒ NO_ENCONTRADO sin generar archivo ni traza", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const antes = Number((await p.q("SELECT COUNT(*) n FROM rep_exportaciones"))[0].n);
    mal(await exp(p, rep, "CLIENTE", { ...p.act, entidadIds: [p.EN2], fiscal: fiscalPruebas(p.EN2) }), "NO_ENCONTRADO");
    mal(await exp(p, rep, "CLIENTE", { ...p.act, entidadIds: [], fiscal: fiscalPruebas(0) }), "NO_ENCONTRADO");
    mal(await exp(p, rep, "CLIENTE", { ...p.act, empresaId: p.E + 999 }), "NO_ENCONTRADO");
    mal(await exp(p, rep + 12345), "NO_ENCONTRADO");
    mal(await exportarReporte(p.pool, p.act, rep, { audiencia: "X" as never }), "VALIDACION");
    // la plantilla del cliente admite además otra entidad que el actor no tiene ⇒ no puede exportar (no hay acceso parcial al catálogo del cliente)
    await p.fx.plantillaEntidad(p.E as never, p.PL as never, p.EN2 as never);
    mal(await exp(p, rep), "NO_ENCONTRADO");
    mal(await historialExportaciones(p.pool, p.act, rep), "NO_ENCONTRADO");           // tampoco el historial: mismo alcance de cliente completo
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_exportaciones"))[0].n)).toBe(antes);
  });

  it("reporte ANULADO no se exporta", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    await p.admin.query("UPDATE rep_reportes SET estado='ANULADO', anulado_motivo='x', anulado_por=? WHERE id = ?", [p.U, rep]);
    mal(await exp(p, rep), "ESTADO_NO_EXPORTABLE");
  });

  it("traza: cada exportación queda registrada con usuario, audiencia, versión, totales y la huella SHA-256 EXACTA del archivo entregado; el historial la lista; 8 exportaciones concurrentes dejan 8 registros distintos", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const r = ok(await exp(p, rep, "INTERNO")).resultado;
    const fila = (await p.q("SELECT * FROM rep_exportaciones WHERE empresa_id = ? AND codigo = ?", [p.E, r.exportacion.codigo]))[0];
    expect(fila).toMatchObject({ reporte_id: rep, audiencia: "INTERNO", usuario_id: p.U, incluidas: 2, pendientes: 1, preliminar: 1, version_reporte: r.exportacion.versionReporte, bytes: r.buffer.length });
    expect(String(fila.total)).toBe("4563.95"); expect(fila.huella_archivo).toBe(createHash("sha256").update(r.buffer).digest("hex")); expect(fila.huella_archivo).toBe(r.exportacion.huellaArchivo);
    const h = ok(await historialExportaciones(p.pool, p.act, rep)); expect(h.exportaciones[0]).toMatchObject({ codigo: r.exportacion.codigo, audiencia: "INTERNO", total: "4563.95", usuarioId: p.U });
    mal(await historialExportaciones(p.pool, { ...p.act, entidadIds: [p.EN2], fiscal: fiscalPruebas(p.EN2) }, rep), "NO_ENCONTRADO");
    const tandas = await Promise.all(Array.from({ length: 8 }, (_, i) => exp(p, rep, i % 2 ? "CLIENTE" : "INTERNO")));
    for (const t of tandas) ok(t);
    expect(new Set(tandas.map((t) => (t as { resultado: { exportacion: { codigo: string } } }).resultado.exportacion.codigo)).size).toBe(8);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_exportaciones WHERE reporte_id = ?", [rep]))[0].n)).toBe(9);
    // el reporte no se modifica al exportar
    expect(await p.version(rep)).toBe(r.exportacion.versionReporte);
  });

  it("FAIL-CLOSED: si la traza no puede registrarse no se entrega archivo; sin las tablas de F5 ⇒ 503 (nunca 500)", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    await p.admin.query("RENAME TABLE rep_exportaciones TO rep_exportaciones_x");
    mal(await exp(p, rep), "EXPORTACION_NO_DISPONIBLE"); expect((await exp(p, rep) as { status: number }).status).toBe(503);
    mal(await historialExportaciones(p.pool, p.act, rep), "EXPORTACION_NO_DISPONIBLE");
    const q = await preparar({ exportaciones: false }); const e2 = await escenario(q);
    const r = await exp(q, e2.rep); mal(r, "EXPORTACION_NO_DISPONIBLE"); expect((r as { status: number }).status).toBe(503);
    mal(await listarPlantillasCliente(q.pool, q.act, q.C), "EXPORTACION_NO_DISPONIBLE");
  });

  it("configuración por cliente: el preset se aplica al exportar; cambiar columnas deja historial con motivo y usuario; huella desactualizada ⇒ CONFLICTO_CONFIG; configuración con claves de costos/márgenes ⇒ VALIDACION sin cambios; otra entidad ⇒ NO_ENCONTRADO", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const lista = ok(await listarPlantillasCliente(p.pool, p.act, p.C)).plantillas; expect(lista).toHaveLength(1); expect(lista[0]).toMatchObject({ origen: "PRESET", formato: "GENERICO" });
    mal(await listarPlantillasCliente(p.pool, { ...p.act, entidadIds: [p.EN2], fiscal: fiscalPruebas(p.EN2) }, p.C), "NO_ENCONTRADO");
    const nuevo = ok(await configurarPlantilla(p.pool, p.act, p.PL, { formato: "QUEDELY", motivo: "formato original de Quedely", huellaEsperada: lista[0].huella })).plantilla;
    expect(nuevo).toMatchObject({ formato: "QUEDELY", origen: "GUARDADA" });
    expect(await p.q("SELECT formato_nuevo, motivo, usuario_id FROM rep_plantilla_exportacion_historial WHERE plantilla_id = ?", [p.PL])).toEqual([{ formato_nuevo: "QUEDELY", motivo: "formato original de Quedely", usuario_id: p.U }]);
    const ws = (await leer(ok(await exp(p, rep)).resultado.buffer)).getWorksheet("Reporte")!; expect(celdas(ws)).toMatch(/NOMBRE PILOTO/); expect(celdas(ws)).toMatch(/Costo Total de la Semana/);
    mal(await configurarPlantilla(p.pool, p.act, p.PL, { formato: "ULTRUS", motivo: "con huella vieja", huellaEsperada: lista[0].huella }), "CONFLICTO_CONFIG");
    const dañada = { ...nuevo.config, columnas: [...nuevo.config.columnas, { clave: "margen" }] };
    mal(await configurarPlantilla(p.pool, p.act, p.PL, { formato: "QUEDELY", config: dañada, motivo: "intento con margen", huellaEsperada: nuevo.huella }), "VALIDACION");
    mal(await configurarPlantilla(p.pool, p.act, p.PL, { formato: "QUEDELY", motivo: "x", huellaEsperada: nuevo.huella }), "VALIDACION");
    mal(await configurarPlantilla(p.pool, p.act, p.PL, { formato: "OTRO", motivo: "formato inexistente", huellaEsperada: nuevo.huella }), "VALIDACION");
    mal(await configurarPlantilla(p.pool, { ...p.act, entidadIds: [p.EN2], fiscal: fiscalPruebas(p.EN2) }, p.PL, { formato: "ULTRUS", motivo: "otra entidad intenta", huellaEsperada: nuevo.huella }), "NO_ENCONTRADO");
    mal(await configurarPlantilla(p.pool, p.act, p.PL + 999, { formato: "ULTRUS", motivo: "plantilla inexistente", huellaEsperada: nuevo.huella }), "NO_ENCONTRADO");
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_plantilla_exportacion_historial"))[0].n)).toBe(1);
    // concurrencia: dos cambios con la misma huella ⇒ uno gana, el otro CONFLICTO_CONFIG
    const dos = await Promise.all([configurarPlantilla(p.pool, p.act, p.PL, { formato: "ULTRUS", motivo: "cambio concurrente 1", huellaEsperada: nuevo.huella }), configurarPlantilla(p.pool, p.act, p.PL, { formato: "GENERICO", motivo: "cambio concurrente 2", huellaEsperada: nuevo.huella })]);
    expect(dos.filter((x) => x.ok)).toHaveLength(1); expect(dos.filter((x) => !x.ok && x.codigo === "CONFLICTO_CONFIG")).toHaveLength(1);
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_plantilla_exportacion_historial"))[0].n)).toBe(2);
  });

  it("CONCURRENCIA: si el reporte cambia entre la lectura y el registro, no se entrega archivo ni queda traza (CONFLICTO_VERSION); un reporte anulado en ese intervalo tampoco se exporta", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const antes = Number((await p.q("SELECT COUNT(*) n FROM rep_exportaciones"))[0].n);
    const r = await exportarReporte(p.pool, p.act, rep, { audiencia: "CLIENTE", alRegistrar: async () => { await p.admin.query("UPDATE rep_reportes SET version_fila = version_fila + 1 WHERE id = ?", [rep]); } });
    mal(r, "CONFLICTO_VERSION"); expect((r as { versionActual?: number }).versionActual).toBe((await p.version(rep)));
    const r2 = await exportarReporte(p.pool, p.act, rep, { audiencia: "CLIENTE", alRegistrar: async () => { await p.admin.query("UPDATE rep_reportes SET estado='ANULADO', anulado_motivo='x', anulado_por=? WHERE id = ?", [p.U, rep]); } });
    mal(r2, "ESTADO_NO_EXPORTABLE");
    expect(Number((await p.q("SELECT COUNT(*) n FROM rep_exportaciones"))[0].n)).toBe(antes);
  });

  it("configuración dañada en la base ⇒ se exporta con el preset del formato (nunca falla ni expone columnas no permitidas)", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    await p.admin.query("UPDATE rep_plantillas SET columnas_json = ?, formato_exportacion = 'ULTRUS' WHERE id = ?", [JSON.stringify({ version: 1, columnas: [{ clave: "costo_operativo" }] }), p.PL]);
    const ws = (await leer(ok(await exp(p, rep)).resultado.buffer)).getWorksheet("Reporte")!; expect(celdas(ws)).toMatch(/TIENDAS O ZONA VISITADAS/); expect(celdas(ws)).not.toMatch(/costo_operativo/);
  });

  it("obtenerEconomia sigue sin devolver nada de la exportación y exportar no cambia las versiones de las líneas", async () => {
    const p = await preparar(); const { rep } = await escenario(p);
    const antes = (await p.q("SELECT id, version_fila v FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY id", [rep])).map((x) => [x.id, x.v]);
    ok(await exp(p, rep)); ok(await obtenerEconomia(p.pool, p.act, rep));
    expect((await p.q("SELECT id, version_fila v FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY id", [rep])).map((x) => [x.id, x.v])).toEqual(antes);
  });
});
