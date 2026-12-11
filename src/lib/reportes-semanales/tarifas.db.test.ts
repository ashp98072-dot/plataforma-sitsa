import { join } from "node:path";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adoptarTarifas, cerrarTarifa, crearTarifa, historialTarifa, listarRutasCliente, listarTarifas, obtenerTarifa, previaAdopcion, reemplazarTarifa, type ActorTarifas } from "./tarifas";

/**
 * REP-SEM-06 (F4b) — catálogo de tarifas y adopción controlada contra MariaDB DESECHABLE (modelo REAL de main + REP-SEM-03-001 + REP-SEM-06-001).
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/tarifas.db.test.ts --no-file-parallelism
 * Programación (`tms_cliente_rutas`, `tms_ruta_tarifas`) viene del sql/schema.sql REAL que carga el arnés; el caso «sin Programación» las elimina de la base desechable.
 */
const habilitado = process.env.REP_ARNES_DESTRUCTIVO === "SI" && Boolean(process.env.REP_DB_SOCKET || process.env.REP_DB_PORT);
type Entorno = {
  crearEntorno(o: { modo: string; salida: string }): Promise<{ db: string; token: string; modo: string }>;
  eliminarEntorno(e: { db: string; token: string }): Promise<void>;
  instalarModelo(db: string): unknown; instalarTarifas(db: string): unknown;
  configuracion(): { socketPath?: string; host: string; port: number; user: string; password: string };
  fixtures(c: unknown, modo: string): Record<string, (...a: never[]) => Promise<number>>;
};
let ent: Entorno;
const ambientes: { db: string; token: string; modo: string }[] = [];
const pools: Pool[] = [];


describe.skipIf(!habilitado)("F4b — catálogo de tarifas y adopción (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(opts: { programacion?: boolean } = {}) {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ambientes.push(amb);
    ent.instalarModelo(amb.db); ent.instalarTarifas(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db };
    const pool = mysql.createPool({ ...conf, connectionLimit: 10 });
    const admin = mysql.createPool({ ...conf, connectionLimit: 1 });
    pools.push(pool, admin);
    if (opts.programacion === false) { await admin.query("SET FOREIGN_KEY_CHECKS=0"); await admin.query("DROP TABLE IF EXISTS tms_ruta_tarifas"); await admin.query("DROP TABLE IF EXISTS tms_cliente_rutas"); await admin.query("SET FOREIGN_KEY_CHECKS=1"); }
    const fx = ent.fixtures(admin, "real");
    const f = fx as unknown as Record<string, (...a: unknown[]) => Promise<number>>;
    const E = await fx.empresa(); const E2 = await fx.empresa(); const U = await fx.usuario();
    const EN = await f.entidad(E); const EN2 = await f.entidad(E); const ENX = await f.entidad(E2);
    const C = await f.clienteTms(E), C2 = await f.clienteTms(E), CX = await f.clienteTms(E2);
    // C: plantilla con EN (autorizada). C2: plantilla SOLO con EN2 (el actor no la tiene). CX: otra empresa.
    await f.plantillaEntidad(E, await f.plantilla(E, C), EN);
    await f.plantillaEntidad(E, await f.plantilla(E, C2), EN2);
    await f.plantillaEntidad(E2, await f.plantilla(E2, CX), ENX);
    const ruta = async (emp: number, cli: number, codigo: string) => Number((await admin.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [emp, cli, codigo]) as unknown as [{ insertId: number }])[0].insertId);
    const R = opts.programacion === false ? 0 : await ruta(E, C, "R1"); const R2 = opts.programacion === false ? 0 : await ruta(E, C, "R2"); const RC2 = opts.programacion === false ? 0 : await ruta(E, C2, "RC2");
    const act: ActorTarifas = { usuarioId: U, empresaId: E, entidadIds: [EN] };
    const q = async (s: string, p: unknown[] = []) => (await admin.query<RowDataPacket[]>(s, p))[0];
    const origen = async (o: { empresa?: number; ruta: number; monto: string; desde: string; hasta?: string | null; moneda?: string; activa?: number }) =>
      Number((await admin.query("INSERT INTO tms_ruta_tarifas(empresa_id,ruta_id,nombre,monto,moneda,vigente_desde,vigente_hasta,activa) VALUES (?,?,?,?,?,?,?,?)", [o.empresa ?? E, o.ruta, "t", o.monto, o.moneda ?? "GTQ", o.desde, o.hasta ?? null, o.activa ?? 1]) as unknown as [{ insertId: number }])[0].insertId);
    let n = 0; const clave = (p = "k") => `${p}-${String(++n).padStart(6, "0")}-${Math.random().toString(36).slice(2, 8)}`;
    const nueva = (o: Partial<Parameters<typeof crearTarifa>[2]> = {}) => ({ clienteId: C, rutaId: 0, tamano: "", modo: "FIJA" as const, monto: "9.3700", moneda: "GTQ", vigenteDesde: "2026-01-01", motivo: "alta de prueba", clave: clave(), ...o });
    return { pool, admin, fx: f, q, E, E2, U, EN, EN2, C, C2, CX, R, R2, RC2, act, origen, clave, nueva };
  }
  type P = Awaited<ReturnType<typeof preparar>>;
  const ok = <T extends { ok: boolean }>(r: T) => { expect(r.ok, JSON.stringify(r)).toBe(true); return r as Extract<T, { ok: true }>; };
  const mal = (r: { ok: boolean; codigo?: string }, codigo: string) => { expect(r.ok).toBe(false); expect((r as { codigo: string }).codigo).toBe(codigo); };
  const cuenta = async (p: P, t: string) => Number((await p.q(`SELECT COUNT(*) AS n FROM ${t}`))[0].n);

  it("crear: devuelve monto como cadena exacta, deja historial y es idempotente; otra carga con la misma clave = 409", async () => {
    const p = await preparar();
    const e = p.nueva();
    const r = ok(await crearTarifa(p.pool, p.act, e));
    expect(r.tarifa).toMatchObject({ monto: "9.3700", moneda: "GTQ", modo: "FIJA", vigenteDesde: "2026-01-01", vigenteHastaExcl: "9999-12-31", abierta: true, creadoPor: p.U });
    expect(r.repetido).toBe(false);
    const again = ok(await crearTarifa(p.pool, p.act, e));
    expect(again.repetido).toBe(true); expect(again.tarifa.id).toBe(r.tarifa.id);
    expect(await cuenta(p, "rep_tarifas")).toBe(1);
    mal(await crearTarifa(p.pool, p.act, { ...e, monto: "9.38" }), "CLAVE_REUTILIZADA");
    expect(await cuenta(p, "rep_tarifas")).toBe(1);
    const h = ok(await historialTarifa(p.pool, p.act, r.tarifa.id));
    expect(h.eventos.map((x) => x.accion)).toEqual(["CREAR"]);
    expect(h.eventos[0]).toMatchObject({ usuarioId: p.U, autorizadoPor: p.U, motivo: "alta de prueba" });
  }, 120_000);

  it("validación: float, ceros, negativos, notación científica, exceso de decimales, moneda, fechas, tamaño, motivo y clave se rechazan sin escribir", async () => {
    const p = await preparar();
    const malos: [string, Partial<Parameters<typeof crearTarifa>[2]>][] = [
      ["monto number", { monto: 9.37 as never }], ["monto cero", { monto: "0" }], ["monto 0.0000", { monto: "0.0000" }], ["negativo", { monto: "-1" }], ["científica", { monto: "1e3" }],
      ["5 decimales", { monto: "1.12345" }], ["vacío", { monto: "" }], ["demasiado grande", { monto: "12345678901" }], ["USD", { moneda: "USD" }], ["minúscula", { moneda: "gtq" }],
      ["fecha imposible", { vigenteDesde: "2026-02-30" }], ["fin <= inicio", { vigenteDesde: "2026-05-01", vigenteHastaExcl: "2026-05-01" }], ["tamaño minúscula", { tamano: "5t" }],
      ["motivo corto", { motivo: "abc" }], ["clave corta", { clave: "abc" }], ["modo", { modo: "X" as never }], ["cliente 0", { clienteId: 0 }], ["ruta negativa", { rutaId: -1 }],
    ];
    for (const [nombre, o] of malos) { const r = await crearTarifa(p.pool, p.act, p.nueva(o)); expect(r.ok, nombre).toBe(false); expect((r as { codigo: string }).codigo, nombre).toBe("VALIDACION"); }
    expect(await cuenta(p, "rep_tarifas")).toBe(0); expect(await cuenta(p, "rep_tarifa_operaciones")).toBe(0);
    ok(await crearTarifa(p.pool, p.act, p.nueva({ monto: "0.0001", tamano: "10T", modo: "POR_KM" })));
  }, 120_000);

  it("traslapes y fronteras: [desde, hasta) — adyacente sí, un día de traslape no; otro tamaño, modo, ruta o cliente no chocan", async () => {
    const p = await preparar();
    ok(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2026-01-01", vigenteHastaExcl: "2026-06-01" })));
    mal(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2026-05-31", vigenteHastaExcl: "2026-12-31" })), "TARIFA_TRASLAPE");
    mal(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2025-01-01", vigenteHastaExcl: "2026-01-02" })), "TARIFA_TRASLAPE");
    mal(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2026-02-01", vigenteHastaExcl: "2026-03-01" })), "TARIFA_TRASLAPE");   // contenida
    ok(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2026-06-01", vigenteHastaExcl: "2026-09-01", monto: "10" })));          // adyacente: el fin es exclusivo
    ok(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2025-12-01", vigenteHastaExcl: "2026-01-01", monto: "8" })));          // adyacente por la izquierda
    ok(await crearTarifa(p.pool, p.act, p.nueva({ tamano: "5T" })));                      // otro tamaño
    ok(await crearTarifa(p.pool, p.act, p.nueva({ modo: "POR_KM" })));                    // otro modo
    ok(await crearTarifa(p.pool, p.act, p.nueva({ rutaId: p.R })));                       // otra ruta
    const lista = ok(await listarTarifas(p.pool, p.act, { clienteId: p.C, rutaId: 0, fecha: "2026-06-01" }));
    expect(lista.tarifas.filter((t) => t.tamano === "" && t.modo === "FIJA").map((t) => t.monto)).toEqual(["10.0000"]);   // la frontera pertenece a la vigencia que EMPIEZA ese día
    const l2 = ok(await listarTarifas(p.pool, p.act, { clienteId: p.C, rutaId: 0, fecha: "2026-05-31" }));
    expect(l2.tarifas.filter((t) => t.tamano === "" && t.modo === "FIJA").map((t) => t.monto)).toEqual(["9.3700"]);
  }, 120_000);

  it("reemplazar: cierra la vigente en la fecha nueva (exclusiva), crea la nueva abierta y no altera el monto ni el inicio anteriores", async () => {
    const p = await preparar();
    const t0 = ok(await crearTarifa(p.pool, p.act, p.nueva({ monto: "1320.00", vigenteDesde: "2026-01-01" }))).tarifa;
    const r = ok(await reemplazarTarifa(p.pool, p.act, t0.id, { monto: "1425.00", vigenteDesde: "2026-09-28", motivo: "ajuste de tarifa", clave: p.clave() }));
    expect(r.anterior).toMatchObject({ id: t0.id, monto: "1320.0000", vigenteDesde: "2026-01-01", vigenteHastaExcl: "2026-09-28", abierta: false });
    expect(r.nueva).toMatchObject({ monto: "1425.0000", vigenteDesde: "2026-09-28", vigenteHastaExcl: "9999-12-31", abierta: true, rutaId: 0, tamano: "", modo: "FIJA" });
    expect(ok(await listarTarifas(p.pool, p.act, { clienteId: p.C, fecha: "2026-09-27" })).tarifas.map((t) => t.monto)).toEqual(["1320.0000"]);
    expect(ok(await listarTarifas(p.pool, p.act, { clienteId: p.C, fecha: "2026-09-28" })).tarifas.map((t) => t.monto)).toEqual(["1425.0000"]);
    expect((await historialTarifa(p.pool, p.act, t0.id) as { eventos: { accion: string }[] }).eventos.map((x) => x.accion)).toEqual(["CREAR", "REEMPLAZAR_CIERRE"]);
    expect((await historialTarifa(p.pool, p.act, r.nueva.id) as { eventos: { accion: string }[] }).eventos.map((x) => x.accion)).toEqual(["REEMPLAZAR_NUEVA"]);
    // reglas
    mal(await reemplazarTarifa(p.pool, p.act, t0.id, { monto: "1500", vigenteDesde: "2026-11-01", motivo: "otro ajuste", clave: p.clave() }), "VIGENCIA_NO_ABIERTA");
    mal(await reemplazarTarifa(p.pool, p.act, r.nueva.id, { monto: "1425.0000", vigenteDesde: "2026-11-01", motivo: "mismo monto", clave: p.clave() }), "SIN_CAMBIO");
    mal(await reemplazarTarifa(p.pool, p.act, r.nueva.id, { monto: "1500", vigenteDesde: "2026-09-28", motivo: "no posterior", clave: p.clave() }), "VALIDACION");
    mal(await reemplazarTarifa(p.pool, p.act, r.nueva.id, { monto: "1500", vigenteDesde: "2026-09-27", motivo: "anterior", clave: p.clave() }), "VALIDACION");
    expect(await cuenta(p, "rep_tarifas")).toBe(2);
  }, 120_000);

  async function conLineaUsada(p: P, tarifaId: number) {
    const plantilla = Number((await p.q("SELECT id FROM rep_plantillas WHERE empresa_id = ? AND cliente_tms_id = ? LIMIT 1", [p.E, p.C]))[0].id);
    const plan = await p.fx.plan(p.E as never, p.C as never);
    const reporte = await p.fx.reporte({ empresa: p.E, cliente: p.C, plantilla, entidad: p.EN, usuario: p.U } as never);
    await p.fx.linea({ empresa: p.E, reporte, cliente: p.C, plantilla, plan, usuario: p.U, tarifa: tarifaId } as never);   // fecha_servicio = 2026-12-07
  }

  it("historia: una tarifa usada por una línea no puede cerrarse ni reemplazarse hasta una fecha que deje fuera su fecha de servicio", async () => {
    const p = await preparar();
    const t = ok(await crearTarifa(p.pool, p.act, p.nueva({ vigenteDesde: "2026-01-01" }))).tarifa;
    await conLineaUsada(p, t.id);                                   // fecha_servicio 2026-12-07
    mal(await reemplazarTarifa(p.pool, p.act, t.id, { monto: "20", vigenteDesde: "2026-12-07", motivo: "cambio", clave: p.clave() }), "VIGENCIA_USADA");
    mal(await reemplazarTarifa(p.pool, p.act, t.id, { monto: "20", vigenteDesde: "2026-12-01", motivo: "cambio", clave: p.clave() }), "VIGENCIA_USADA");
    mal(await cerrarTarifa(p.pool, p.act, t.id, { vigenteHastaExcl: "2026-12-07", motivo: "cierre", clave: p.clave() }), "VIGENCIA_USADA");
    expect((await obtenerTarifa(p.pool, p.act, t.id) as { tarifa: { vigenteHastaExcl: string } }).tarifa.vigenteHastaExcl).toBe("9999-12-31");
    ok(await cerrarTarifa(p.pool, p.act, t.id, { vigenteHastaExcl: "2026-12-08", motivo: "cierre válido", clave: p.clave() }));   // la fecha usada sigue dentro
    mal(await cerrarTarifa(p.pool, p.act, t.id, { vigenteHastaExcl: "2027-01-01", motivo: "ampliar", clave: p.clave() }), "VALIDACION");     // cerrar nunca amplía
    mal(await cerrarTarifa(p.pool, p.act, t.id, { vigenteHastaExcl: "2026-01-01", motivo: "antes del inicio", clave: p.clave() }), "VALIDACION");
    // no se puede borrar una tarifa en uso ni con historial (FK RESTRICT)
    await expect(p.admin.query("DELETE FROM rep_tarifas WHERE id = ?", [t.id])).rejects.toMatchObject({ errno: 1451 });
  }, 120_000);

  it("concurrencia: creaciones traslapadas en paralelo → exactamente una gana; la misma clave en paralelo → una sola fila", async () => {
    const p = await preparar();
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => crearTarifa(p.pool, p.act, p.nueva({ monto: `${10 + i}`, vigenteDesde: `2026-01-0${1 + (i % 3)}` }))));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    for (const r of rs.filter((x) => !x.ok)) expect(["TARIFA_TRASLAPE", "CONFLICTO_CONCURRENCIA"]).toContain((r as { codigo: string }).codigo);
    expect(await cuenta(p, "rep_tarifas")).toBe(1);
    const p2 = await preparar();
    for (let ronda = 0; ronda < 8; ronda++) {          // varias rondas: la carrera depende del orden de llegada
      const e = p2.nueva({ tamano: `R${ronda}` });
      const rs2 = await Promise.all(Array.from({ length: 6 }, () => crearTarifa(p2.pool, p2.act, e)));
      expect(rs2.every((r) => r.ok), JSON.stringify(rs2.filter((r) => !r.ok))).toBe(true);
      expect(new Set(rs2.map((r) => (r as { tarifa: { id: number } }).tarifa.id)).size).toBe(1);
      expect(rs2.filter((r) => (r as { repetido: boolean }).repetido === false)).toHaveLength(1);
    }
    expect(await cuenta(p2, "rep_tarifas")).toBe(8); expect(await cuenta(p2, "rep_tarifa_historial")).toBe(8);
  }, 120_000);

  it("reemplazar y cerrar BLOQUEAN la fila de la tarifa mientras comprueban el uso (otra transacción no puede tocarla a mitad de la operación)", async () => {
    const p = await preparar();
    const t = ok(await crearTarifa(p.pool, p.act, p.nueva())).tarifa;
    let objetivo = t.id;
    const sonda = async (): Promise<number | null> => {
      const c = await p.pool.getConnection();
      try { await c.query("SET SESSION innodb_lock_wait_timeout = 1"); await c.query("UPDATE rep_tarifas SET motivo = 'sonda' WHERE id = ?", [objetivo]); return null; }
      catch (e) { return (e as { errno?: number }).errno ?? -1; }
      finally { await c.query("SET SESSION innodb_lock_wait_timeout = DEFAULT").catch(() => undefined); c.release(); }
    };
    const resultados: (number | null)[] = [];
    const envuelto = { getConnection: async () => {
      const c = await p.pool.getConnection();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = async (...a: unknown[]) => {
        if (typeof a[0] === "string" && a[0].startsWith("SELECT DATE_FORMAT(MAX(fecha_servicio)")) resultados.push(await sonda());   // justo en la comprobación de uso
        return q(...a);
      };
      return c;
    } };
    ok(await reemplazarTarifa(envuelto as never, p.act, t.id, { monto: "55", vigenteDesde: "2026-04-01", motivo: "bloqueo de fila", clave: p.clave() }));
    const nueva = (await listarTarifas(p.pool, p.act, { clienteId: p.C, fecha: "2026-05-01" }) as { tarifas: { id: number }[] }).tarifas[0].id;
    objetivo = nueva;
    ok(await cerrarTarifa(envuelto as never, p.act, nueva, { vigenteHastaExcl: "2026-08-01", motivo: "bloqueo de fila", clave: p.clave() }));
    expect(resultados).toEqual([1205, 1205]);       // 1205 = lock wait timeout: la fila estaba bloqueada por la operación
  }, 120_000);

  it("concurrencia: reemplazos paralelos de la misma tarifa → uno solo se aplica y nunca queda un traslape", async () => {
    const p = await preparar();
    const t = ok(await crearTarifa(p.pool, p.act, p.nueva())).tarifa;
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => reemplazarTarifa(p.pool, p.act, t.id, { monto: `${20 + i}`, vigenteDesde: `2026-03-0${i + 1}`, motivo: "carrera", clave: p.clave() })));
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await cuenta(p, "rep_tarifas")).toBe(2);
    const filas = await p.q("SELECT vigente_desde d, vigente_hasta_excl h FROM rep_tarifas ORDER BY vigente_desde");
    expect(String(filas[0].h)).toBe(String(filas[1].d));
  }, 120_000);

  it("reintenta un 1020 y un deadlock transitorios y NO deja medio hecho (1020 inyectado en el INSERT de la tarifa)", async () => {
    const p = await preparar();
    let inyectados = 0;
    const pool = { getConnection: async () => {
      const c = await p.pool.getConnection();
      const q = c.query.bind(c) as (...a: unknown[]) => Promise<unknown>;
      (c as unknown as { query: unknown }).query = async (...a: unknown[]) => {
        if (typeof a[0] === "string" && a[0].startsWith("INSERT INTO rep_tarifas") && inyectados < 1) { inyectados++; throw Object.assign(new Error("Record has changed since last read"), { errno: 1020 }); }
        return q(...a);
      };
      return c;
    } };
    const r = ok(await crearTarifa(pool as never, p.act, p.nueva()));
    expect(inyectados).toBe(1); expect(r.repetido).toBe(false);
    expect(await cuenta(p, "rep_tarifas")).toBe(1); expect(await cuenta(p, "rep_tarifa_historial")).toBe(1); expect(await cuenta(p, "rep_tarifa_operaciones")).toBe(1);
  }, 120_000);

  it("aislamiento: otra entidad, otra empresa, sin entidades o ruta ajena → 404 (nada se filtra ni se escribe), también en tarifas por id y en replays", async () => {
    const p = await preparar();
    const t = ok(await crearTarifa(p.pool, p.act, p.nueva())).tarifa;
    const sinEntidad: ActorTarifas = { ...p.act, entidadIds: [] };
    const otraEntidad: ActorTarifas = { ...p.act, entidadIds: [p.EN2] };
    const otraEmpresa: ActorTarifas = { usuarioId: p.U, empresaId: p.E2, entidadIds: [p.EN] };
    for (const a of [sinEntidad, otraEntidad, otraEmpresa]) {
      mal(await listarTarifas(p.pool, a, { clienteId: p.C }), "NO_ENCONTRADO");
      mal(await obtenerTarifa(p.pool, a, t.id), "NO_ENCONTRADO");
      mal(await historialTarifa(p.pool, a, t.id), "NO_ENCONTRADO");
      mal(await crearTarifa(p.pool, a, p.nueva()), "NO_ENCONTRADO");
      mal(await reemplazarTarifa(p.pool, a, t.id, { monto: "50", vigenteDesde: "2026-06-01", motivo: "intruso", clave: p.clave() }), "NO_ENCONTRADO");
      mal(await cerrarTarifa(p.pool, a, t.id, { vigenteHastaExcl: "2026-06-01", motivo: "intruso", clave: p.clave() }), "NO_ENCONTRADO");
      mal(await previaAdopcion(p.pool, a, p.C), "NO_ENCONTRADO");
    }
    // cliente C2 pertenece a la empresa pero a una entidad que el actor NO tiene; CX es de otra empresa
    mal(await listarTarifas(p.pool, p.act, { clienteId: p.C2 }), "NO_ENCONTRADO");
    mal(await crearTarifa(p.pool, p.act, p.nueva({ clienteId: p.C2 })), "NO_ENCONTRADO");
    mal(await crearTarifa(p.pool, p.act, p.nueva({ clienteId: p.CX })), "NO_ENCONTRADO");
    mal(await crearTarifa(p.pool, p.act, p.nueva({ rutaId: p.RC2 })), "NO_ENCONTRADO");   // ruta de otro cliente
    mal(await crearTarifa(p.pool, p.act, p.nueva({ rutaId: 999999 })), "NO_ENCONTRADO");
    expect(await cuenta(p, "rep_tarifas")).toBe(1);
    expect(await cuenta(p, "rep_tarifa_historial")).toBe(1);
    // un replay de otro actor no devuelve el resultado guardado
    const e = p.nueva({ monto: "7", tamano: "5T" });
    ok(await crearTarifa(p.pool, p.act, e));
    mal(await crearTarifa(p.pool, otraEntidad, e), "NO_ENCONTRADO");
  }, 120_000);

  it("Obs. 2 — cliente con plantillas de DOS entidades y usuario autorizado para UNA: no hay acceso económico (consulta, alta, cambio, historial, previa, adopción, replay); con ambas sí", async () => {
    const p = await preparar();
    const CM = await p.fx.clienteTms(p.E as never);
    const ruta = Number((await p.admin.query("INSERT INTO tms_cliente_rutas(empresa_id,cliente_id,codigo) VALUES (?,?,?)", [p.E, CM, "RM"]) as unknown as [{ insertId: number }])[0].insertId);
    await p.fx.plantillaEntidad(p.E as never, (await p.fx.plantilla(p.E as never, CM as never)) as never, p.EN as never);       // plantilla 1 → EN
    await p.fx.plantillaEntidad(p.E as never, (await p.fx.plantilla(p.E as never, CM as never)) as never, p.EN2 as never);      // plantilla 2 → EN2
    const ambas: ActorTarifas = { ...p.act, entidadIds: [p.EN, p.EN2] };
    const unaSola: ActorTarifas = { ...p.act, entidadIds: [p.EN] };
    const otraSola: ActorTarifas = { ...p.act, entidadIds: [p.EN2] };
    const origen = await p.origen({ ruta, monto: "50.00", desde: "2026-01-01" });
    const t = ok(await crearTarifa(p.pool, ambas, p.nueva({ clienteId: CM, rutaId: ruta }))).tarifa;
    const e = p.nueva({ clienteId: CM, tamano: "5T" });
    ok(await crearTarifa(p.pool, ambas, e));
    const pr = ok(await previaAdopcion(p.pool, ambas, CM));
    const antes = [await cuenta(p, "rep_tarifas"), await cuenta(p, "rep_tarifa_historial"), await cuenta(p, "rep_tarifa_operaciones"), await cuenta(p, "rep_tarifa_adopciones")];
    for (const a of [unaSola, otraSola]) {
      mal(await listarTarifas(p.pool, a, { clienteId: CM }), "NO_ENCONTRADO");
      mal(await listarRutasCliente(p.pool, a, CM), "NO_ENCONTRADO");          // el listado de rutas también respeta el alcance por cliente
      mal(await obtenerTarifa(p.pool, a, t.id), "NO_ENCONTRADO");
      mal(await historialTarifa(p.pool, a, t.id), "NO_ENCONTRADO");
      mal(await crearTarifa(p.pool, a, p.nueva({ clienteId: CM, tamano: "10T" })), "NO_ENCONTRADO");
      mal(await crearTarifa(p.pool, a, e), "NO_ENCONTRADO");          // replay de una clave ya usada por quien sí estaba autorizado
      mal(await reemplazarTarifa(p.pool, a, t.id, { monto: "99", vigenteDesde: "2027-01-01", motivo: "sin entidad completa", clave: p.clave() }), "NO_ENCONTRADO");
      mal(await cerrarTarifa(p.pool, a, t.id, { vigenteHastaExcl: "2027-01-01", motivo: "sin entidad completa", clave: p.clave() }), "NO_ENCONTRADO");
      mal(await previaAdopcion(p.pool, a, CM), "NO_ENCONTRADO");
      mal(await adoptarTarifas(p.pool, a, { clienteId: CM, motivo: "sin entidad completa", clave: p.clave(), items: [{ origenId: origen, tamano: "", huella: pr.items[0].huella }] }), "NO_ENCONTRADO");
    }
    expect([await cuenta(p, "rep_tarifas"), await cuenta(p, "rep_tarifa_historial"), await cuenta(p, "rep_tarifa_operaciones"), await cuenta(p, "rep_tarifa_adopciones")]).toEqual(antes);
    ok(await listarTarifas(p.pool, ambas, { clienteId: CM }));
    const rs = ok(await listarRutasCliente(p.pool, ambas, CM)).rutas;
    expect(rs).toEqual([{ id: ruta, codigo: "RM", nombre: null }]);
    expect(JSON.stringify(rs)).not.toMatch(/monto/i);                         // las rutas no llevan montos
    mal(await listarRutasCliente(p.pool, ambas, 0), "VALIDACION");
    mal(await listarRutasCliente(p.pool, { ...ambas, empresaId: p.E + 999 }, CM), "NO_ENCONTRADO");
    // una plantilla RETIRADA ya no cuenta: con EN2 retirada, quien tiene solo EN accede
    await p.q("UPDATE rep_plantillas p JOIN rep_plantilla_entidades pe ON pe.empresa_id = p.empresa_id AND pe.plantilla_id = p.id SET p.estado = 'RETIRADA' WHERE p.empresa_id = ? AND p.cliente_tms_id = ? AND pe.entidad_id = ?", [p.E, CM, p.EN2]);
    ok(await listarTarifas(p.pool, unaSola, { clienteId: CM }));
  }, 120_000);

  it("la tarifa de otra empresa con el mismo id no es alcanzable aunque el actor la adivine", async () => {
    const p = await preparar();
    const fx = p.fx; const ENx = Number((await p.q("SELECT id FROM cont_entidades WHERE empresa_id = ?", [p.E2]))[0].id);
    const actX: ActorTarifas = { usuarioId: p.U, empresaId: p.E2, entidadIds: [ENx] };
    const tx = ok(await crearTarifa(p.pool, actX, p.nueva({ clienteId: p.CX }))).tarifa;
    mal(await obtenerTarifa(p.pool, p.act, tx.id), "NO_ENCONTRADO");
    mal(await reemplazarTarifa(p.pool, p.act, tx.id, { monto: "1", vigenteDesde: "2027-01-01", motivo: "cruce de empresa", clave: p.clave() }), "NO_ENCONTRADO");
    expect(fx).toBeTruthy();
    expect((await p.q("SELECT monto FROM rep_tarifas WHERE id = ?", [tx.id]))[0].monto).toBeDefined();
  }, 120_000);

  it("la misma clave en otra empresa es independiente (la clave es por empresa)", async () => {
    const p = await preparar();
    const ENx = Number((await p.q("SELECT id FROM cont_entidades WHERE empresa_id = ?", [p.E2]))[0].id);
    const actX: ActorTarifas = { usuarioId: p.U, empresaId: p.E2, entidadIds: [ENx] };
    const e = p.nueva();
    ok(await crearTarifa(p.pool, p.act, e));
    ok(await crearTarifa(p.pool, actX, { ...e, clienteId: p.CX }));
    expect(await cuenta(p, "rep_tarifas")).toBe(2);
  }, 120_000);

  describe("adopción controlada desde Programación", () => {
    it("la vista previa NO escribe nada, convierte el fin inclusivo en exclusivo y clasifica cada fila", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "1320.00", desde: "2026-01-01", hasta: "2026-09-27" });
      const b = await p.origen({ ruta: p.R, monto: "1425.00", desde: "2026-09-28" });
      const usd = await p.origen({ ruta: p.R2, monto: "100.00", desde: "2026-01-01", moneda: "USD" });
      const cero = await p.origen({ ruta: p.R2, monto: "0.00", desde: "2026-01-01" });
      const inv = await p.origen({ ruta: p.R2, monto: "5.00", desde: "2026-05-01", hasta: "2026-04-01" });
      await p.origen({ ruta: p.R, monto: "7.00", desde: "2026-01-01", activa: 0 });          // inactiva: no aparece
      await p.origen({ ruta: p.RC2, monto: "9.00", desde: "2026-01-01" });                   // ruta de otro cliente: no aparece
      const antes = await p.q("SELECT * FROM tms_ruta_tarifas ORDER BY id");
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(pr.items.map((i) => i.origenId)).toEqual([a, b, usd, cero, inv]);
      const est = Object.fromEntries(pr.items.map((i) => [i.origenId, i.estado]));
      expect(est).toEqual({ [a]: "ADOPTABLE", [b]: "ADOPTABLE", [usd]: "MONEDA_NO_SOPORTADA", [cero]: "MONTO_INVALIDO", [inv]: "VIGENCIA_INVALIDA" });
      expect(pr.items[0]).toMatchObject({ hasta: "2026-09-27", hastaExcl: "2026-09-28", monto: "1320.00" });
      expect(pr.items[1]).toMatchObject({ hasta: null, hastaExcl: null });
      for (const t of ["rep_tarifas", "rep_tarifa_adopciones", "rep_tarifa_historial", "rep_tarifa_operaciones"]) expect(await cuenta(p, t), t).toBe(0);
      expect(await p.q("SELECT * FROM tms_ruta_tarifas ORDER BY id")).toEqual(antes);
    }, 120_000);

    it("Obs. 1 — moneda de Programación: vacía/en blanco ⇒ MONEDA_NO_DETERMINADA (no se asume GTQ); «q»/«QTZ» registradas ⇒ adoptables como GTQ con el valor original en la procedencia", async () => {
      const p = await preparar();
      const vacia = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01", hasta: "2026-01-31", moneda: "" });
      const blanco = await p.origen({ ruta: p.R, monto: "11.00", desde: "2026-02-01", hasta: "2026-02-28", moneda: "  " });
      const q = await p.origen({ ruta: p.R, monto: "12.00", desde: "2026-03-01", hasta: "2026-03-31", moneda: "q" });
      const otra = await p.origen({ ruta: p.R, monto: "13.00", desde: "2026-04-01", hasta: "2026-04-30", moneda: "USD" });
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(Object.fromEntries(pr.items.map((i) => [i.origenId, i.estado]))).toEqual({ [vacia]: "MONEDA_NO_DETERMINADA", [blanco]: "MONEDA_NO_DETERMINADA", [q]: "ADOPTABLE", [otra]: "MONEDA_NO_SOPORTADA" });
      const h = (id: number) => pr.items.find((i) => i.origenId === id)!.huella;
      const r = await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "con moneda no determinada", clave: p.clave(), items: [{ origenId: q, tamano: "", huella: h(q) }, { origenId: vacia, tamano: "", huella: h(vacia) }] });
      mal(r, "ADOPCION_RECHAZADA"); expect(await cuenta(p, "rep_tarifas")).toBe(0);
      ok(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "solo la explícita", clave: p.clave(), items: [{ origenId: q, tamano: "", huella: h(q) }] }));
      expect((await p.q("SELECT moneda FROM rep_tarifas"))[0].moneda).toBe("GTQ");
      expect((await p.q("SELECT origen_moneda m FROM rep_tarifa_adopciones"))[0].m).toBe("q");
    }, 120_000);

    it("adoptar: crea tarifas FIJA/GTQ con la vigencia exclusiva, guarda procedencia e historial con autorizador, es idempotente y no repite el origen", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "1320.00", desde: "2026-01-01", hasta: "2026-09-27" });
      const b = await p.origen({ ruta: p.R, monto: "1425.00", desde: "2026-09-28" });
      const antes = await p.q("SELECT * FROM tms_ruta_tarifas ORDER BY id");
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      const e = { clienteId: p.C, motivo: "adopción inicial", clave: p.clave("adop"), items: pr.items.filter((i) => [a, b].includes(i.origenId)).map((i) => ({ origenId: i.origenId, tamano: "", huella: i.huella })) };
      const r = ok(await adoptarTarifas(p.pool, p.act, e));
      expect(r.adoptadas).toHaveLength(2); expect(r.repetido).toBe(false);
      const ts = (await listarTarifas(p.pool, p.act, { clienteId: p.C }) as { tarifas: { rutaId: number; monto: string; vigenteDesde: string; vigenteHastaExcl: string; modo: string; moneda: string }[] }).tarifas;
      expect(ts.map((t) => [t.rutaId, t.monto, t.vigenteDesde, t.vigenteHastaExcl, t.modo, t.moneda])).toEqual([
        [p.R, "1320.0000", "2026-01-01", "2026-09-28", "FIJA", "GTQ"], [p.R, "1425.0000", "2026-09-28", "9999-12-31", "FIJA", "GTQ"]]);
      const ad = await p.q("SELECT origen_id, origen_monto, origen_vigente_hasta, usuario_id, autorizado_por, motivo FROM rep_tarifa_adopciones ORDER BY origen_id");
      expect(ad.map((x) => Number(x.origen_id))).toEqual([a, b]); expect(ad.every((x) => Number(x.autorizado_por) === p.U && Number(x.usuario_id) === p.U && x.motivo === "adopción inicial")).toBe(true);
      const h = ok(await historialTarifa(p.pool, p.act, r.adoptadas[0].tarifaId));
      expect(h.eventos.map((x) => x.accion)).toEqual(["ADOPTAR"]);
      // replay idéntico
      const re = ok(await adoptarTarifas(p.pool, p.act, e)); expect(re.repetido).toBe(true); expect(re.adoptadas).toEqual(r.adoptadas);
      mal(await adoptarTarifas(p.pool, p.act, { ...e, motivo: "adopción inicial", items: [e.items[0]] }), "CLAVE_REUTILIZADA");
      // otra clave: ya adoptadas
      mal(await adoptarTarifas(p.pool, p.act, { ...e, clave: p.clave("adop") }), "ADOPCION_RECHAZADA");
      expect(await cuenta(p, "rep_tarifas")).toBe(2);
      const pr2 = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(pr2.items.map((i) => i.estado)).toEqual(["YA_ADOPTADA", "YA_ADOPTADA"]);
      expect(await p.q("SELECT * FROM tms_ruta_tarifas ORDER BY id")).toEqual(antes);        // Programación intacta
    }, 120_000);

    it("todo o nada: un ítem con conflicto con una tarifa existente rechaza el lote completo y devuelve el motivo por ítem", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01" });
      const b = await p.origen({ ruta: p.R2, monto: "20.00", desde: "2026-01-01" });
      ok(await crearTarifa(p.pool, p.act, p.nueva({ rutaId: p.R2, vigenteDesde: "2026-06-01" })));   // choca con b (misma ruta y tamaño '')
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(Object.fromEntries(pr.items.map((i) => [i.origenId, i.estado]))).toEqual({ [a]: "ADOPTABLE", [b]: "CONFLICTO_TARIFA_EXISTENTE" });
      const r = await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "lote mixto", clave: p.clave(), items: pr.items.map((i) => ({ origenId: i.origenId, tamano: "", huella: i.huella })) });
      mal(r, "ADOPCION_RECHAZADA");
      expect((r as { rechazos: { origenId: number; estado: string }[] }).rechazos).toEqual([expect.objectContaining({ origenId: b, estado: "CONFLICTO_TARIFA_EXISTENTE" })]);
      expect(await cuenta(p, "rep_tarifas")).toBe(1); expect(await cuenta(p, "rep_tarifa_adopciones")).toBe(0); expect(await cuenta(p, "rep_tarifa_operaciones")).toBe(1);   // solo la de la tarifa previa
      // con otro tamaño ya no hay conflicto
      ok(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "otro tamaño", clave: p.clave(), items: [{ origenId: b, tamano: "5T", huella: pr.items[1].huella }, { origenId: a, tamano: "", huella: pr.items[0].huella }] }));
      expect(await cuenta(p, "rep_tarifas")).toBe(3);
    }, 120_000);

    it("orígenes que se traslapan entre sí (misma ruta): ambos en conflicto en la previa; adoptarlos con el mismo tamaño se rechaza, con tamaños distintos se permite", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01", hasta: "2026-12-31" });
      const b = await p.origen({ ruta: p.R, monto: "11.00", desde: "2026-06-01" });
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(pr.items.map((i) => i.estado)).toEqual(["CONFLICTO_ENTRE_ORIGENES", "CONFLICTO_ENTRE_ORIGENES"]);
      const items = (t1: string, t2: string) => [{ origenId: a, tamano: t1, huella: pr.items[0].huella }, { origenId: b, tamano: t2, huella: pr.items[1].huella }];
      mal(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "mismo tamaño", clave: p.clave(), items: items("", "") }), "ADOPCION_RECHAZADA");
      expect(await cuenta(p, "rep_tarifas")).toBe(0);
      ok(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "tamaños distintos", clave: p.clave(), items: items("5T", "10T") }));
      expect(await cuenta(p, "rep_tarifas")).toBe(2);
    }, 120_000);

    it("previa obsoleta: si Programación cambia entre la previa y la adopción → 409 y no se escribe nada", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01" });
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      await p.q("UPDATE tms_ruta_tarifas SET monto = 99.00 WHERE id = ?", [a]);
      mal(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "con previa vieja", clave: p.clave(), items: [{ origenId: a, tamano: "", huella: pr.items[0].huella }] }), "PREVIA_OBSOLETA");
      await p.q("UPDATE tms_ruta_tarifas SET monto = 10.00, activa = 0 WHERE id = ?", [a]);
      mal(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "ya inactiva", clave: p.clave(), items: [{ origenId: a, tamano: "", huella: pr.items[0].huella }] }), "NO_ENCONTRADO");
      expect(await cuenta(p, "rep_tarifas")).toBe(0);
    }, 120_000);

    it("validación de lote y origen ajeno: vacío, >200, repetidos, huella mala, tamaño inválido; un origen de otro cliente/empresa no se puede adoptar", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01" });
      const ajeno = await p.origen({ ruta: p.RC2, monto: "9.00", desde: "2026-01-01" });
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      const h = pr.items[0].huella;
      const base = { clienteId: p.C, motivo: "validando lote", clave: p.clave() };
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: [] }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: Array.from({ length: 201 }, (_, i) => ({ origenId: i + 1, tamano: "", huella: h })) }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: [{ origenId: a, tamano: "", huella: h }, { origenId: a, tamano: "5T", huella: h }] }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: [{ origenId: a, tamano: "", huella: "zz" }] }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: [{ origenId: a, tamano: "5t", huella: h }] }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, motivo: "no", items: [{ origenId: a, tamano: "", huella: h }] }), "VALIDACION");
      mal(await adoptarTarifas(p.pool, p.act, { ...base, items: [{ origenId: ajeno, tamano: "", huella: h }] }), "NO_ENCONTRADO");
      expect(await cuenta(p, "rep_tarifas")).toBe(0);
    }, 120_000);

    it("adopción masiva de 200 ítems en un solo lote, atómica", async () => {
      const p = await preparar();
      const ids: number[] = [];
      for (let i = 0; i < 200; i++) ids.push(await p.origen({ ruta: i % 2 ? p.R : p.R2, monto: "10.00", desde: `${2000 + Math.floor(i / 2)}-01-01`, hasta: `${2000 + Math.floor(i / 2)}-12-31` }));
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      expect(pr.items.every((i) => i.estado === "ADOPTABLE")).toBe(true);
      const r = ok(await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "carga masiva", clave: p.clave(), items: pr.items.map((i) => ({ origenId: i.origenId, tamano: "", huella: i.huella })) }));
      expect(r.adoptadas).toHaveLength(200); expect(await cuenta(p, "rep_tarifas")).toBe(200); expect(await cuenta(p, "rep_tarifa_historial")).toBe(200);
      expect(ids).toHaveLength(200);
    }, 180_000);

    it("carrera: dos adopciones simultáneas del mismo origen → solo una escribe", async () => {
      const p = await preparar();
      const a = await p.origen({ ruta: p.R, monto: "10.00", desde: "2026-01-01" });
      const pr = ok(await previaAdopcion(p.pool, p.act, p.C));
      const it = [{ origenId: a, tamano: "", huella: pr.items[0].huella }];
      const rs = await Promise.all([1, 2, 3, 4].map(() => adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "carrera de adopción", clave: p.clave(), items: it })));
      expect(rs.filter((r) => r.ok)).toHaveLength(1);
      expect(await cuenta(p, "rep_tarifas")).toBe(1); expect(await cuenta(p, "rep_tarifa_adopciones")).toBe(1);
    }, 120_000);
  });

  describe("esquema incompleto → 503 TARIFAS_NO_DISPONIBLES, nunca 500 ni escritura", () => {
    const salidas = async (p: P) => [
      await listarTarifas(p.pool, p.act, { clienteId: p.C }), await obtenerTarifa(p.pool, p.act, 1), await historialTarifa(p.pool, p.act, 1), await crearTarifa(p.pool, p.act, p.nueva()),
      await reemplazarTarifa(p.pool, p.act, 1, { monto: "1", vigenteDesde: "2027-01-01", motivo: "no disp", clave: p.clave() }), await cerrarTarifa(p.pool, p.act, 1, { vigenteHastaExcl: "2027-01-01", motivo: "no disp", clave: p.clave() }),
    ];
    const exigir = (rs: { ok: boolean; codigo?: string; status?: number }[]) => { for (const r of rs) { expect(r.ok).toBe(false); expect(r.codigo).toBe("TARIFAS_NO_DISPONIBLES"); expect(r.status).toBe(503); } };
    it("sin la tabla de operaciones", async () => {
      const p = await preparar(); await p.admin.query("SET FOREIGN_KEY_CHECKS=0"); await p.admin.query("DROP TABLE rep_tarifa_operaciones");
      exigir(await salidas(p));
    }, 120_000);
    it("sin la tabla de historial", async () => {
      const p = await preparar(); await p.admin.query("SET FOREIGN_KEY_CHECKS=0"); await p.admin.query("DROP TABLE rep_tarifa_historial");
      exigir(await salidas(p));
    }, 120_000);
    it("con el índice WITHOUT OVERLAPS reemplazado por un UNIQUE común (no impediría traslapes)", async () => {
      const p = await preparar();
      await p.admin.query("ALTER TABLE rep_tarifas DROP INDEX uq_reptar_sin_traslape");
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigente_desde)");
      exigir(await salidas(p));
      expect(await cuenta(p, "rep_tarifas")).toBe(0);
    }, 120_000);
    it("sin tms_ruta_tarifas: el catálogo funciona, la previa y la adopción responden NO_DISPONIBLE", async () => {
      const p = await preparar(); await p.admin.query("SET FOREIGN_KEY_CHECKS=0"); await p.admin.query("DROP TABLE tms_ruta_tarifas");
      ok(await listarTarifas(p.pool, p.act, { clienteId: p.C }));
      ok(await crearTarifa(p.pool, p.act, p.nueva()));
      exigir([await previaAdopcion(p.pool, p.act, p.C), await adoptarTarifas(p.pool, p.act, { clienteId: p.C, motivo: "sin programación", clave: p.clave(), items: [{ origenId: 1, tamano: "", huella: "a".repeat(64) }] })]);
    }, 120_000);
    it("sin tms_cliente_rutas (no se podría validar la ruta): todo el catálogo responde NO_DISPONIBLE", async () => {
      const p = await preparar({ programacion: false });
      exigir(await salidas(p)); expect(await cuenta(p, "rep_tarifas")).toBe(0);
    }, 120_000);
    it("con un UNIQUE común sobre las mismas columnas (PERIOD presente pero SIN «WITHOUT OVERLAPS»)", async () => {
      const p = await preparar();
      await p.admin.query("ALTER TABLE rep_tarifas DROP INDEX uq_reptar_sin_traslape");
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigente_desde, vigente_hasta_excl)");
      exigir(await salidas(p));
    }, 120_000);
    const sinIndice = async (p: P) => { await p.admin.query("ALTER TABLE rep_tarifas DROP INDEX uq_reptar_sin_traslape"); };
    const quitaCheck = async (p: P, n: string) => { await p.admin.query(`ALTER TABLE rep_tarifas DROP CONSTRAINT ${n}`); };
    it("Obs. 3 — CHECK de monto incorrecto (>= 0) o ausente ⇒ NO_DISPONIBLE", async () => {
      const p = await preparar(); await quitaCheck(p, "ck_reptar_monto"); await p.admin.query("ALTER TABLE rep_tarifas ADD CONSTRAINT ck_reptar_monto CHECK (monto >= 0)");
      exigir(await salidas(p));
      const q = await preparar(); await quitaCheck(q, "ck_reptar_monto");
      exigir(await salidas(q));
    }, 120_000);
    it("Obs. 3 — CHECK del período invertido (>=) o ausente ⇒ NO_DISPONIBLE", async () => {
      const p = await preparar(); await quitaCheck(p, "ck_reptar_periodo"); await p.admin.query("ALTER TABLE rep_tarifas ADD CONSTRAINT ck_reptar_periodo CHECK (vigente_hasta_excl >= vigente_desde)");
      exigir(await salidas(p));
      const q = await preparar(); await quitaCheck(q, "ck_reptar_periodo"); await q.admin.query("ALTER TABLE rep_tarifas ADD CONSTRAINT ck_reptar_periodo CHECK (vigente_desde > vigente_hasta_excl)");
      exigir(await salidas(q));
    }, 120_000);
    it("Obs. 3 — PERIOD con otro nombre (el índice WITHOUT OVERLAPS lo usa) ⇒ NO_DISPONIBLE", async () => {
      const p = await preparar(); await sinIndice(p); await p.admin.query("ALTER TABLE rep_tarifas DROP PERIOD FOR vigencia");
      await p.admin.query("ALTER TABLE rep_tarifas ADD PERIOD FOR otra (vigente_desde, vigente_hasta_excl)");
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, otra WITHOUT OVERLAPS)");
      exigir(await salidas(p));
    }, 120_000);
    it("Obs. 3 — PERIOD sobre otras columnas de fecha (creado_en / vigente_hasta_excl) ⇒ NO_DISPONIBLE", async () => {
      const p = await preparar(); await sinIndice(p); await p.admin.query("ALTER TABLE rep_tarifas DROP PERIOD FOR vigencia");
      await p.admin.query("ALTER TABLE rep_tarifas ADD COLUMN otro_fin DATE NOT NULL DEFAULT '9999-12-31'");
      await p.admin.query("ALTER TABLE rep_tarifas ADD PERIOD FOR vigencia (vigente_desde, otro_fin)");
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigencia WITHOUT OVERLAPS)");
      exigir(await salidas(p));
    }, 120_000);
    it("Obs. 3 — WITHOUT OVERLAPS en un índice de OTRO alcance (más estrecho o más amplio) ⇒ NO_DISPONIBLE", async () => {
      const p = await preparar(); await sinIndice(p);
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, vigencia WITHOUT OVERLAPS)");
      exigir(await salidas(p));
      const q = await preparar(); await sinIndice(q);
      await q.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, creado_por, vigencia WITHOUT OVERLAPS)");
      exigir(await salidas(q));
    }, 120_000);
    it("con el PERIOD de vigencia eliminado (aunque quede un UNIQUE común)", async () => {
      const p = await preparar();
      await p.admin.query("ALTER TABLE rep_tarifas DROP INDEX uq_reptar_sin_traslape");
      await p.admin.query("ALTER TABLE rep_tarifas DROP PERIOD FOR vigencia");
      await p.admin.query("ALTER TABLE rep_tarifas ADD UNIQUE KEY uq_reptar_sin_traslape (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, moneda, vigente_desde, vigente_hasta_excl)");
      exigir(await salidas(p));
    }, 120_000);
    it("sin la tabla de adopciones: previa y adopción NO_DISPONIBLE, pero el catálogo base sigue operando", async () => {
      const p = await preparar(); await p.admin.query("SET FOREIGN_KEY_CHECKS=0"); await p.admin.query("DROP TABLE rep_tarifa_adopciones");
      ok(await crearTarifa(p.pool, p.act, p.nueva()));
      exigir([await previaAdopcion(p.pool, p.act, p.C)]);
    }, 120_000);
  });

  it("el SQL aditivo REP-SEM-06-001 es idempotente (se puede cargar dos veces) y solo crea tablas rep_*", async () => {
    const p = await preparar();
    const antes = await cuenta(p, "rep_tarifa_operaciones");
    ent.instalarTarifas((await p.q("SELECT DATABASE() AS d"))[0].d);
    expect(await cuenta(p, "rep_tarifa_operaciones")).toBe(antes);
    const tablas = (await p.q("SELECT table_name n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'rep_tarifa%' ORDER BY 1")).map((r) => String(r.n)).sort();
    expect(tablas).toEqual(["rep_tarifa_adopciones", "rep_tarifa_historial", "rep_tarifa_operaciones", "rep_tarifas"].sort());
  }, 120_000);
});
