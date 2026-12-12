import { fiscalPruebas } from "./fiscal-pruebas";
import { join } from "node:path";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calcularReporte, corregirLinea, historialEconomico, obtenerEconomia, type EntradaCorreccion } from "./economia";
import { crearTarifa, reemplazarTarifa, type ActorTarifas } from "./tarifas";

/**
 * REP-SEM-06 (F4c) — persistencia económica de las líneas contra MariaDB DESECHABLE (modelo REAL + REP-SEM-03-001 + 06-001 + 06-002).
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/economia.db.test.ts --no-file-parallelism
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown; instalarEconomia(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: unknown, modo: string): Record<string, (...a: unknown[]) => Promise<number>>;
};
let ent: Entorno;
const ambientes: { db: string; token: string; modo: string }[] = [];
const pools: Pool[] = [];

describe.skipIf(!habilitado)("F4c — economía de las líneas (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(opts: { economia?: boolean } = {}) {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ambientes.push(amb);
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db); if (opts.economia !== false) ent.instalarEconomia(amb.db);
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
  const cuenta = async (p: P, t: string) => Number((await p.q(`SELECT COUNT(*) AS n FROM ${t}`))[0].n);
  const calc = (p: P, rep: number, v: number, o: { lineaIds?: number[]; clave?: string } = {}) => calcularReporte(p.pool, p.act, rep, { clave: o.clave ?? p.clave(), versionEsperada: v, lineaIds: o.lineaIds });
  const corr = (p: P, rep: number, l: number, v: number, e: Partial<EntradaCorreccion> & { tipo: EntradaCorreccion["tipo"] }) => corregirLinea(p.pool, p.act, rep, l, { motivo: "corrección de prueba", clave: p.clave("c"), versionEsperada: v, ...e });

  it("calcula FIJA y POR_KM con el catálogo (golden), persiste el cálculo y el historial, sube la versión y NO devuelve montos", async () => {
    const p = await preparar();
    await p.tarifa({ rutaId: p.R, monto: "1425.00", desde: "2026-09-28" });
    await p.tarifa({ rutaId: p.R2, modo: "POR_KM", monto: "9.37" });
    const rep = await p.reporte();
    const a = await p.linea(rep, { ruta: "RUTA-A" }), b = await p.linea(rep, { ruta: "RUTA-B", km: 335 });
    const v0 = await p.version(rep);
    const r = ok(await calc(p, rep, v0));
    expect(r.resumen).toMatchObject({ evaluadas: 2, calculadas: 2, sinCambios: 0, tarifadas: 2, sinMonto: 0, repetido: false, version: v0 + 1 });
    expect(JSON.stringify(r)).not.toMatch(/1425|3138|\d+\.\d{2}/);
    expect(await p.lin(a.id)).toMatchObject({ modo_calculo: "TARIFA_FIJA", tarifa_origen: "REP_TARIFA", mc: "1425.00", mf: "1425.00", ajustada: 0 });
    expect(await p.lin(b.id)).toMatchObject({ modo_calculo: "POR_KM", tu: "9.3700", mc: "3138.95", mf: "3138.95" });
    expect(await cuenta(p, "rep_linea_calculos")).toBe(2); expect(await cuenta(p, "rep_linea_economia")).toBe(2);
    const h = ok(await historialEconomico(p.pool, p.act, rep, b.id));
    expect(h.eventos).toHaveLength(1); expect(h.eventos[0]).toMatchObject({ origen: "CALCULO", tipo: "TARIFADA", detalle: { montoCalculado: "3138.95", km: 335 } });
    const eco = ok(await obtenerEconomia(p.pool, p.act, rep)).economia;
    expect(eco.totales).toMatchObject({ final: "4563.95", calculado: "4563.95", conMonto: 2, sinMonto: 0, desfasadas: 0 });
  }, 180_000);

  it("sin tarifa, sin km, ambigua (FIJA y POR_KM) o con moneda no soportada: la línea queda SIN monto con su motivo (nunca se inventa)", async () => {
    const p = await preparar();
    await p.tarifa({ rutaId: p.R2, modo: "POR_KM", monto: "9.37" });          // R2 POR_KM (sin km → SIN_KM)
    await p.tarifa({ rutaId: p.R, modo: "FIJA", monto: "100" }); await p.tarifa({ rutaId: p.R, modo: "POR_KM", monto: "5" });   // R: ambigua
    const rep = await p.reporte();
    const sinTarifa = await p.linea(rep, { ruta: null }), sinKm = await p.linea(rep, { ruta: "RUTA-B", km: null }), amb = await p.linea(rep, { ruta: "RUTA-A", km: 10 }), usd = await p.linea(rep, { ruta: "RUTA-B", km: 10, moneda: "USD" });
    ok(await calc(p, rep, await p.version(rep)));
    const est = Object.fromEntries((ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas).map((l) => [l.lineaId, l.estadoCalculo]));
    expect(est).toEqual({ [sinTarifa.id]: "SIN_TARIFA", [sinKm.id]: "SIN_KM", [amb.id]: "AMBIGUA", [usd.id]: "MONEDA_NO_SOPORTADA" });
    for (const l of [sinTarifa, sinKm, amb, usd]) expect(await p.lin(l.id)).toMatchObject({ mf: null, mc: null, tarifa_id: null, modo_calculo: null });
  }, 180_000);

  it("Obs. 1 — moneda del viaje ausente ⇒ MONEDA_NO_DETERMINADA (no GTQ); «Q» explícita ⇒ GTQ; confirmación expresa y auditada permite calcular", async () => {
    const p = await preparar();
    await p.tarifa({ monto: "100" });
    const rep = await p.reporte();
    const nula = await p.linea(rep, { moneda: null }), blanco = await p.linea(rep, { moneda: "  " }), q = await p.linea(rep, { moneda: "Q" });
    ok(await calc(p, rep, await p.version(rep)));
    const est = () => Promise.all([nula, blanco, q].map(async (l) => (await p.q("SELECT estado_calculo e FROM rep_linea_economia WHERE linea_id = ?", [l.id]))[0].e));
    expect(await est()).toEqual(["MONEDA_NO_DETERMINADA", "MONEDA_NO_DETERMINADA", "TARIFADA"]);
    expect((await p.lin(nula.id)).mf).toBeNull();
    // un viaje con moneda ya registrada no se «confirma»; el no determinado sí
    mal(await corr(p, rep, q.id, await p.version(rep), { tipo: "CONFIRMAR_MONEDA", valor: "GTQ" }), "VALIDACION");
    mal(await corr(p, rep, nula.id, await p.version(rep), { tipo: "CONFIRMAR_MONEDA", valor: "USD" }), "VALIDACION");
    ok(await corr(p, rep, nula.id, await p.version(rep), { tipo: "CONFIRMAR_MONEDA", valor: "GTQ", motivo: "confirmado con Programación" }));
    expect((await p.q("SELECT moneda_confirmada m, moneda_confirmada_por por, moneda_confirmada_motivo mo FROM rep_linea_economia WHERE linea_id = ?", [nula.id]))[0]).toMatchObject({ m: "GTQ", por: p.U, mo: "confirmado con Programación" });
    expect(ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas.find((l) => l.lineaId === nula.id)!.desfase.motivos).toEqual(["ENTRADA_CAMBIO"]);
    ok(await calc(p, rep, await p.version(rep)));
    expect((await p.lin(nula.id)).mf).toBe("100.00");
    expect((await p.lin(blanco.id)).mf).toBeNull();
  }, 180_000);

  it("recalcular sin cambios no escribe ni sube la versión de las líneas; misma clave = replay; otra carga con la misma clave = 409; versión vieja = 409", async () => {
    const p = await preparar();
    await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    const clave = p.clave("c"); const v0 = await p.version(rep);
    const r1 = ok(await calc(p, rep, v0, { clave }));
    const r2 = ok(await calc(p, rep, v0, { clave }));          // replay: misma clave aunque la versión ya cambió
    expect(r2.resumen.repetido).toBe(true); expect(r2.resumen.calculadas).toBe(r1.resumen.calculadas);
    mal(await calc(p, rep, v0, { clave, lineaIds: [l.id] }), "CLAVE_REUTILIZADA");
    const v1 = await p.version(rep);
    const r3 = ok(await calc(p, rep, v1));
    expect(r3.resumen).toMatchObject({ calculadas: 0, sinCambios: 1 });
    expect(await cuenta(p, "rep_linea_calculos")).toBe(1);
    mal(await calc(p, rep, v0), "CONFLICTO_VERSION");
  }, 180_000);

  it("ajuste manual: guarda original y nuevo; el RECÁLCULO tras cambiar el catálogo NO pisa el ajuste, actualiza el cálculo y muestra la diferencia; revertir vuelve al calculado", async () => {
    const p = await preparar();
    const t1 = await p.tarifa({ monto: "1425.00", desde: "2026-01-01" });
    const rep = await p.reporte(); const l = await p.linea(rep, { fecha: "2026-12-08" });
    ok(await calc(p, rep, await p.version(rep)));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "1500", motivo: "acuerdo con el cliente" }));
    expect(await p.lin(l.id)).toMatchObject({ mc: "1425.00", mf: "1500.00", ajustada: 1 });
    // catálogo: una tarifa MÁS ESPECÍFICA aplicable a la fecha → el resultado actual cambia
    await p.tarifa({ rutaId: p.R, monto: "1600.00", desde: "2026-06-01" });
    const des = ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas[0];
    expect(des.desfase).toEqual({ desfasada: true, motivos: ["CATALOGO_CAMBIO"] });
    expect(des).toMatchObject({ montoCalculado: "1425.00", montoFinal: "1500.00", resultadoActual: { estado: "TARIFADA", montoCalculado: "1600.00" } });
    ok(await calc(p, rep, await p.version(rep)));
    expect(await p.lin(l.id)).toMatchObject({ mc: "1600.00", mf: "1500.00", ajustada: 1 });           // el ajuste sobrevive
    const e2 = ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas[0];
    expect(e2.diferencia).toEqual({ hayDiferencia: true, delta: "-100.00" }); expect(e2.desfase.desfasada).toBe(false);
    // historial: valor original y ajustado, quién y quién autorizó; cálculos con la tarifa usada (inmutable)
    const h = ok(await historialEconomico(p.pool, p.act, rep, l.id)).eventos;
    expect(h.map((x) => `${x.origen}:${x.tipo}`)).toEqual(["CALCULO:TARIFADA", "AJUSTE:AJUSTE_MONTO", "CALCULO:TARIFADA"]);
    expect(h[1]).toMatchObject({ motivo: "acuerdo con el cliente", usuarioId: p.U, autorizadoPor: p.U, detalle: { montoCalculadoRef: "1425.00", valorAnterior: "1425.00", valorNuevo: "1500.00" } });
    expect((await p.q("SELECT CAST(monto AS CHAR) m FROM rep_tarifas WHERE id = ?", [t1]))[0].m).toBe("1425.0000");
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "REVERTIR_AJUSTE", motivo: "se anula el acuerdo" }));
    expect(await p.lin(l.id)).toMatchObject({ mc: "1600.00", mf: "1600.00", ajustada: 0 });
  }, 180_000);

  it("D6 — un monto en cero no se admite como ajuste; solo la CORTESÍA (con motivo) y un recálculo no la pisa; ajuste igual al calculado = SIN_CAMBIO; validaciones del monto", async () => {
    const p = await preparar();
    await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    ok(await calc(p, rep, await p.version(rep)));
    for (const valor of ["0", "0.00", "-5", "1e3", "12.345", "", "abc", 50 as never, null as never]) { const r = await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor }); expect(r.ok, String(valor)).toBe(false); expect((r as { codigo: string }).codigo, String(valor)).toBe("VALIDACION"); }
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "100.00" }), "SIN_CAMBIO");
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "50", motivo: "no" }), "VALIDACION");
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORTESIA", valor: "5" }), "VALIDACION");
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORTESIA", motivo: "cortesía autorizada por gerencia" }));
    expect(await p.lin(l.id)).toMatchObject({ mf: "0.00", ajustada: 1 });
    expect((await p.q("SELECT cortesia c FROM rep_linea_economia WHERE linea_id = ?", [l.id]))[0].c).toBe(1);
    await p.tarifa({ rutaId: p.R, monto: "200", desde: "2026-06-01" });
    ok(await calc(p, rep, await p.version(rep)));
    expect(await p.lin(l.id)).toMatchObject({ mc: "200.00", mf: "0.00", ajustada: 1 });
    expect(ok(await obtenerEconomia(p.pool, p.act, rep)).economia.totales).toMatchObject({ cortesias: 1, ajustadas: 1, final: "0.00" });
  }, 180_000);

  it("un ajuste manual SOBREVIVE a un recálculo que ya no encuentra tarifa (cambió la ruta): el calculado se limpia, el final ajustado se conserva", async () => {
    const p = await preparar(); await p.tarifa({ rutaId: p.R, monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    ok(await calc(p, rep, await p.version(rep)));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "150", motivo: "acuerdo comercial" }));
    await p.q("UPDATE rep_reporte_lineas SET ruta_codigo = 'RUTA-B' WHERE id = ?", [l.id]);
    ok(await calc(p, rep, await p.version(rep)));
    const x = await p.q("SELECT estado_calculo e FROM rep_linea_economia WHERE linea_id = ?", [l.id]);
    expect(x[0].e).toBe("SIN_TARIFA");
    expect(await p.lin(l.id)).toMatchObject({ mc: null, mf: "150.00", ajustada: 1 });
  }, 120_000);

  it("ajuste manual sobre una línea sin tarifa: queda MANUAL_AUTORIZADO; un recálculo sin tarifa lo conserva; revertir la deja sin monto", async () => {
    const p = await preparar();
    const rep = await p.reporte(); const l = await p.linea(rep, { ruta: null });
    ok(await calc(p, rep, await p.version(rep)));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "250.50", motivo: "tarifa pactada por fuera" }));
    expect(await p.lin(l.id)).toMatchObject({ modo_calculo: "MANUAL_AUTORIZADO", tarifa_origen: "MANUAL", mc: null, mf: "250.50", ajustada: 1 });
    await p.tarifa({ rutaId: p.R2, monto: "1" });           // irrelevante: la línea sigue sin tarifa
    ok(await calc(p, rep, await p.version(rep)));
    expect(await p.lin(l.id)).toMatchObject({ modo_calculo: "MANUAL_AUTORIZADO", mf: "250.50" });
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "REVERTIR_AJUSTE", motivo: "no procede el pago" }));
    expect(await p.lin(l.id)).toMatchObject({ modo_calculo: null, tarifa_origen: null, mf: null, ajustada: 0 });
  }, 180_000);

  it("correcciones de km y tamaño: dejan historial y marcan la línea como desfasada hasta recalcular; el motor usa la corrección (sin truncar km)", async () => {
    const p = await preparar();
    await p.tarifa({ rutaId: p.R, modo: "POR_KM", monto: "9.37" }); await p.tarifa({ rutaId: p.R, modo: "POR_KM", tamano: "10T", monto: "8.37" });
    const rep = await p.reporte(); const l = await p.linea(rep, { km: 335, tamano: "5T" });
    ok(await calc(p, rep, await p.version(rep)));
    expect((await p.lin(l.id)).mf).toBe("3138.95");
    for (const valor of ["12.5", "-1", "abc", "", "1e3", "9999999999"]) { const r = await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_KM", valor }); expect(r.ok, valor).toBe(false); }
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_KM", valor: "335" }), "SIN_CAMBIO");
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_KM", valor: "480", motivo: "odómetro mal capturado" }));
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_TAMANO", valor: "10t" }), "VALIDACION");
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_TAMANO", valor: "10T", motivo: "el vehículo era de 10T" }));
    expect(ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas[0].desfase.motivos).toEqual(["ENTRADA_CAMBIO"]);
    ok(await calc(p, rep, await p.version(rep)));
    expect(await p.lin(l.id)).toMatchObject({ km_final: 480, tamano_codigo: "10T", mc: "4017.60", mf: "4017.60" });         // 480 × 8.37
    const aj = (await p.q("SELECT tipo, valor_anterior a, valor_nuevo n FROM rep_linea_eco_historial ORDER BY id")).map((x) => `${x.tipo}:${x.a}>${x.n}`);
    expect(aj).toEqual(["CORREGIR_KM:335>480", "CORREGIR_TAMANO:5T>10T"]);
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_TAMANO", valor: "", motivo: "se quita la corrección" }));          // vuelve al tamaño sugerido
    expect((await p.lin(l.id)).tamano_codigo).toBeNull();
  }, 180_000);

  it("catálogo histórico: cambiar la tarifa después no altera líneas ya calculadas hasta recalcular explícitamente (se muestran como desfasadas)", async () => {
    const p = await preparar();
    const t1 = await p.tarifa({ monto: "100", desde: "2026-01-01" });
    const rep = await p.reporte(); const l = await p.linea(rep, { fecha: "2026-12-08" });
    ok(await calc(p, rep, await p.version(rep)));
    ok(await reemplazarTarifa(p.pool, p.act, t1, { monto: "120", vigenteDesde: "2026-12-09", motivo: "ajuste futuro", clave: p.clave() }));
    const e = ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas[0];
    expect(e).toMatchObject({ tarifaId: t1, montoCalculado: "100.00", montoFinal: "100.00" }); expect(e.desfase.desfasada).toBe(false);   // la fecha de servicio sigue en la tarifa anterior
    await p.q("UPDATE rep_reporte_lineas SET fecha_servicio = '2026-12-10' WHERE id = ?", [l.id]);                                         // (simula una corrección de fecha en la fuente)
    expect(ok(await obtenerEconomia(p.pool, p.act, rep)).economia.lineas[0].desfase.motivos).toEqual(["ENTRADA_CAMBIO"]);
    expect((await p.lin(l.id)).mf).toBe("100.00");                                                                                         // nada cambió solo
  }, 180_000);

  it("sin línea desfasada no hay alarma; una línea nunca calculada aparece SIN_CALCULAR", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); await p.linea(rep);
    const e = ok(await obtenerEconomia(p.pool, p.act, rep)).economia;
    expect(e.lineas[0]).toMatchObject({ estadoCalculo: "SIN_CALCULAR", desfase: { desfasada: true, motivos: ["SIN_CALCULAR"] } }); expect(e.totales).toMatchObject({ sinMonto: 1, final: "0.00" });
  }, 120_000);

  it("estado, versión, subconjuntos y límites: solo un BORRADOR se calcula/ajusta; líneas ajenas o duplicadas se rechazan; 501 líneas = 400", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep); const otro = await p.reporte(); const lo = await p.linea(otro);
    mal(await calc(p, rep, await p.version(rep), { lineaIds: [lo.id] }), "NO_ENCONTRADO");           // línea de otro reporte
    mal(await calc(p, rep, await p.version(rep), { lineaIds: [l.id, l.id] }), "VALIDACION");
    mal(await calc(p, rep, await p.version(rep), { lineaIds: [] }), "VALIDACION");
    mal(await calc(p, rep, await p.version(rep), { lineaIds: Array.from({ length: 501 }, (_, i) => i + 1) }), "VALIDACION");
    mal(await calcularReporte(p.pool, p.act, rep, { clave: "corta", versionEsperada: 1 }), "VALIDACION");
    mal(await calcularReporte(p.pool, p.act, rep, { clave: p.clave(), versionEsperada: 0 }), "VALIDACION");
    mal(await corr(p, otro + 999, l.id, 1, { tipo: "CORTESIA" }), "NO_ENCONTRADO");
    mal(await corr(p, rep, lo.id, await p.version(rep), { tipo: "CORTESIA" }), "NO_ENCONTRADO");           // línea de otro reporte
    ok(await calc(p, rep, await p.version(rep), { lineaIds: [l.id] }));
    await p.q("UPDATE rep_reportes SET estado = 'EN_REVISION' WHERE id = ?", [rep]);
    mal(await calc(p, rep, await p.version(rep)), "ESTADO_NO_EDITABLE");
    mal(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORTESIA" }), "ESTADO_NO_EDITABLE");
    expect((await p.lin(l.id)).mf).toBe("100.00");
  }, 180_000);

  it("aislamiento: otra entidad, cliente con dos entidades y usuario con una, otra empresa → 404 sin escribir; también lectura, historial y replay", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    ok(await calc(p, rep, await p.version(rep)));
    const v = await p.version(rep);
    const antes = [await cuenta(p, "rep_linea_calculos"), await cuenta(p, "rep_linea_eco_historial"), await cuenta(p, "rep_eco_operaciones")];
    const otraEntidad: ActorTarifas = { ...p.act, entidadIds: [p.EN2], fiscal: fiscalPruebas(p.EN2) }, sinEntidad: ActorTarifas = { ...p.act, entidadIds: [], fiscal: fiscalPruebas(0) }, otraEmpresa: ActorTarifas = { ...p.act, empresaId: p.E + 999 };
    for (const a of [otraEntidad, sinEntidad, otraEmpresa]) {
      mal(await calcularReporte(p.pool, a, rep, { clave: p.clave(), versionEsperada: v }), "NO_ENCONTRADO");
      mal(await corregirLinea(p.pool, a, rep, l.id, { tipo: "CORTESIA", motivo: "intruso", clave: p.clave(), versionEsperada: v }), "NO_ENCONTRADO");
      mal(await obtenerEconomia(p.pool, a, rep), "NO_ENCONTRADO");
      mal(await historialEconomico(p.pool, a, rep, l.id), "NO_ENCONTRADO");
    }
    // cliente con plantillas de DOS entidades y actor autorizado solo para EN
    await p.fx.plantillaEntidad(p.E as never, (await p.fx.plantilla(p.E as never, p.C as never)) as never, p.EN2 as never);
    mal(await obtenerEconomia(p.pool, p.act, rep), "NO_ENCONTRADO");
    mal(await calc(p, rep, v), "NO_ENCONTRADO");
    ok(await obtenerEconomia(p.pool, { ...p.act, entidadIds: [p.EN, p.EN2], fiscal: fiscalPruebas(p.EN) }, rep));
    expect([await cuenta(p, "rep_linea_calculos"), await cuenta(p, "rep_linea_eco_historial"), await cuenta(p, "rep_eco_operaciones")]).toEqual(antes);
  }, 180_000);

  it("concurrencia: cálculos simultáneos con la misma versión → uno solo gana; la misma clave en paralelo → una sola escritura", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); await p.linea(rep); await p.linea(rep);
    const v = await p.version(rep);
    const rs = await Promise.all(Array.from({ length: 5 }, () => calc(p, rep, v)));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    for (const r of rs.filter((x) => !x.ok)) expect(["CONFLICTO_VERSION", "CONFLICTO_CONCURRENCIA"]).toContain((r as { codigo: string }).codigo);
    expect(await cuenta(p, "rep_linea_calculos")).toBe(2);
    const p2 = await preparar(); await p2.tarifa({ monto: "100" });
    for (let ronda = 0; ronda < 5; ronda++) {
      const r2 = await p2.reporte(); await p2.linea(r2);
      const clave = p2.clave("c"), v2 = await p2.version(r2);
      const out = await Promise.all(Array.from({ length: 4 }, () => calc(p2, r2, v2, { clave })));
      expect(out.every((x) => x.ok), JSON.stringify(out.filter((x) => !x.ok))).toBe(true);
      expect(out.filter((x) => (x as { resumen: { repetido: boolean } }).resumen.repetido === false)).toHaveLength(1);
      expect(await p2.version(r2)).toBe(v2 + 1);
    }
  }, 180_000);

  it("la MISMA clave usada a la vez en dos reportes distintos: una gana y la otra recibe CLAVE_REUTILIZADA (el 1062 de la carrera se reintenta, nunca 409/500)", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    for (let ronda = 0; ronda < 6; ronda++) {
      const r1 = await p.reporte(), r2 = await p.reporte(); await p.linea(r1); await p.linea(r2);
      const clave = p.clave("x"), [v1, v2] = [await p.version(r1), await p.version(r2)];
      const out = await Promise.all([calc(p, r1, v1, { clave }), calc(p, r2, v2, { clave })]);
      expect(out.filter((x) => x.ok), JSON.stringify(out)).toHaveLength(1);
      expect((out.find((x) => !x.ok) as { codigo: string }).codigo, JSON.stringify(out)).toBe("CLAVE_REUTILIZADA");
    }
  }, 180_000);

  it("un 1020/deadlock transitorio se reintenta y no deja medio hecho", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); await p.linea(rep);
    let n = 0;
    const pool = { getConnection: async () => {
      const c = await p.pool.getConnection(); const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = async (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith("INSERT INTO rep_linea_calculos") && n < 1) { n++; throw Object.assign(new Error("Record has changed since last read"), { errno: 1020 }); } return q(...a); };
      return c;
    } };
    ok(await calcularReporte(pool as never, p.act, rep, { clave: p.clave(), versionEsperada: await p.version(rep) }));
    expect(n).toBe(1); expect(await cuenta(p, "rep_linea_calculos")).toBe(1); expect(await cuenta(p, "rep_eco_operaciones")).toBe(1);
  }, 120_000);

  it("Programación NO se modifica: tms_planes_viaje y tms_ruta_tarifas idénticas antes y después de calcular, ajustar y corregir", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    const snap = async () => JSON.stringify([await p.q("SELECT * FROM tms_planes_viaje ORDER BY id"), await p.q("SELECT * FROM tms_ruta_tarifas ORDER BY id"), await p.q("SELECT * FROM tms_cliente_rutas ORDER BY id")]);
    const antes = await snap();
    ok(await calc(p, rep, await p.version(rep)));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "150", motivo: "ajuste de prueba" }));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "CORREGIR_KM", valor: "10", motivo: "km de prueba" }));
    expect(await snap()).toBe(antes);
  }, 120_000);

  it("IVA no se asume: precio_incluye_iva permanece NULL tras calcular y ajustar (D3)", async () => {
    const p = await preparar(); await p.tarifa({ monto: "100" });
    const rep = await p.reporte(); const l = await p.linea(rep);
    ok(await calc(p, rep, await p.version(rep)));
    ok(await corr(p, rep, l.id, await p.version(rep), { tipo: "AJUSTE_MONTO", valor: "150", motivo: "ajuste de prueba" }));
    expect((await p.q("SELECT precio_incluye_iva v FROM rep_reporte_lineas WHERE id = ?", [l.id]))[0].v).toBeNull();
  }, 120_000);

  describe("esquema incompleto → 503 ECONOMIA_NO_DISPONIBLE, nunca 500 ni escritura", () => {
    const salidas = async (p: P) => { const rep = await p.reporte(); return [
      await calcularReporte(p.pool, p.act, rep, { clave: p.clave(), versionEsperada: 1 }), await corregirLinea(p.pool, p.act, rep, 1, { tipo: "CORTESIA", motivo: "no disponible", clave: p.clave(), versionEsperada: 1 }),
      await obtenerEconomia(p.pool, p.act, rep), await historialEconomico(p.pool, p.act, rep, 1)]; };
    const exigir = (rs: { ok: boolean; codigo?: string; status?: number }[]) => { for (const r of rs) { expect(r.ok).toBe(false); expect(r.codigo).toBe("ECONOMIA_NO_DISPONIBLE"); expect(r.status).toBe(503); } };
    it("sin las tablas laterales de F4c (SQL 06-002 no instalado)", async () => { exigir(await salidas(await preparar({ economia: false }))); }, 120_000);
    for (const t of ["rep_linea_economia", "rep_linea_calculos", "rep_linea_eco_historial", "rep_eco_operaciones"]) {
      it(`sin la tabla ${t}`, async () => { const p = await preparar(); await p.admin.query("SET FOREIGN_KEY_CHECKS=0"); await p.admin.query(`DROP TABLE ${t}`); exigir(await salidas(p)); }, 120_000);
    }
    it("sin el UNIQUE de una fila económica por línea", async () => { const p = await preparar(); await p.admin.query("ALTER TABLE rep_linea_economia DROP FOREIGN KEY fk_replineco_linea"); await p.admin.query("ALTER TABLE rep_linea_economia DROP INDEX uq_replineco_linea"); exigir(await salidas(p)); }, 120_000);
    it("sin el UNIQUE de idempotencia", async () => { const p = await preparar(); await p.admin.query("ALTER TABLE rep_eco_operaciones DROP FOREIGN KEY fk_repecoop_empresa"); await p.admin.query("ALTER TABLE rep_eco_operaciones DROP INDEX uq_repecoop_clave"); exigir(await salidas(p)); }, 120_000);
  });

  it("el SQL aditivo REP-SEM-06-002 es idempotente y solo crea las 4 tablas rep_*", async () => {
    const p = await preparar();
    ent.instalarEconomia((await p.q("SELECT DATABASE() AS d"))[0].d);
    const t = (await p.q("SELECT table_name n FROM information_schema.tables WHERE table_schema = DATABASE() AND (table_name LIKE 'rep_linea_%' OR table_name = 'rep_eco_operaciones') ORDER BY 1")).map((r) => String(r.n)).sort();
    expect(t).toEqual(["rep_eco_operaciones", "rep_linea_calculos", "rep_linea_eco_historial", "rep_linea_economia", "rep_linea_ajustes", "rep_linea_evidencias", "rep_linea_facturas"].filter((x) => t.includes(x)).sort());
    for (const x of ["rep_eco_operaciones", "rep_linea_calculos", "rep_linea_eco_historial", "rep_linea_economia"]) expect(t).toContain(x);
  }, 120_000);
});
