import { fiscalPruebas } from "./fiscal-pruebas";
import { join } from "node:path";
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contextoCliente, crearBorrador, editarPeriodo, historialReporte, incorporarViajes, listarReportes, obtenerReporte, retirarLineas, type Actor, type Resultado } from "./borradores";

/**
 * REP-SEM-05 (F3) contra MariaDB DESECHABLE y SINTÉTICA. Se omite sin entorno de laboratorio:
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/borradores.db.test.ts --no-file-parallelism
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
let amb: { db: string; token: string; modo: string };
let ambVacio: { db: string; token: string; modo: string } | null = null;
let pool: Pool;
let admin: Pool;
const id: Record<string, number> = {};
const sql = async (q: string, p: unknown[] = []) => (await admin.query<RowDataPacket[]>(q, p))[0];
const ins = async (q: string, p: unknown[] = []) => Number((await admin.query(q, p) as unknown as [{ insertId: number }])[0].insertId);
let seq = 0;
const clave = (p = "k") => `${p}-${Date.now().toString(36)}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
const D = { desde: "2026-12-07", hasta: "2026-12-13" };

const TABLAS_ORIGINALES = ["tms_planes_viaje", "tms_plan_paradas", "tms_plan_auxiliares", "flota_viajes", "fact_facturas", "fact_factura_viajes", "tms_clientes", "tms_unidades", "tms_personal"];
const checksums = async () => {
  const out: Record<string, string> = {};
  for (const t of TABLAS_ORIGINALES) out[t] = String(((await admin.query<RowDataPacket[]>(`CHECKSUM TABLE ${t}`))[0][0] as { Checksum: unknown }).Checksum);
  return out;
};
let antes: Record<string, string>;

const exito = <T extends object>(r: Resultado<T>): Extract<Resultado<T>, { ok: true }> => { if (!r.ok) throw new Error(`esperaba éxito, llegó ${r.codigo}: ${r.mensaje} ${JSON.stringify(r.rechazos ?? [])}`); return r; };
const falla = <T extends object>(r: Resultado<T>, codigo: string) => { if (r.ok) throw new Error(`esperaba ${codigo}, llegó éxito`); expect(r.codigo).toBe(codigo); return r; };
const plan = async (codigo: string, estado: string, fecha: string, over: Record<string, unknown> = {}, empresa = id.E1, cliente = id.A) => {
  const cols = { empresa_id: empresa, codigo, cliente_id: cliente, estado, fecha_plan: fecha, ...over };
  return ins(`INSERT INTO tms_planes_viaje(${Object.keys(cols).join(",")}) VALUES (${Object.keys(cols).map(() => "?").join(",")})`, Object.values(cols));
};
const lineasVigentes = async (plan_id: number) => Number((await sql("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE plan_id = ? AND vigente = 1", [plan_id]))[0].n);
const nReportes = async () => Number((await sql("SELECT COUNT(*) n FROM rep_reportes WHERE empresa_id = ?", [id.E1]))[0].n);
const crear = (a: Actor, planIds: number[], over: Record<string, unknown> = {}) =>
  crearBorrador(pool, a, { clienteId: id.A, entidadId: id.EN1, periodoDesde: D.desde, periodoHasta: D.hasta, planIds, clave: clave("c"), ...over } as never);

describe.skipIf(!habilitado)("F3 — borradores persistentes (MariaDB sintética)", () => {
  let aEn1: Actor, aEn2: Actor, aSin: Actor, aE2: Actor;

  beforeAll(async () => {
    ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno;
    amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ent.instalarModelo(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db, queueLimit: 200 };
    pool = mysql.createPool({ ...conf, connectionLimit: 8 });
    admin = mysql.createPool({ ...conf, connectionLimit: 3 });
    const fx = ent.fixtures(admin, "real");
    id.E1 = await fx.empresa(); id.E2 = await fx.empresa();
    id.A = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [id.E1, "Alfa Distribuidora"]);
    id.B = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [id.E1, "Beta Logística"]);
    id.C = await ins("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [id.E2, "Gamma Ajena"]);
    id.U = await fx.usuario();
    id.EN1 = await fx.entidad(id.E1 as never); id.EN2 = await fx.entidad(id.E1 as never); id.EN3 = await fx.entidad(id.E1 as never); id.ENX = await fx.entidad(id.E2 as never);
    id.PL = await fx.plantilla(id.E1 as never, id.A as never);
    await sql("UPDATE rep_plantillas SET estado='VIGENTE' WHERE id=?", [id.PL]);
    await fx.plantillaEntidad(id.E1 as never, id.PL as never, id.EN1 as never);
    await fx.plantillaEntidad(id.E1 as never, id.PL as never, id.EN2 as never);
    id.PLB = await fx.plantilla(id.E1 as never, id.B as never); await sql("UPDATE rep_plantillas SET estado='VIGENTE' WHERE id=?", [id.PLB]);
    aEn1 = { usuarioId: id.U, empresaId: id.E1, entidadIds: [id.EN1], fiscal: fiscalPruebas(id.EN1) };
    aEn2 = { usuarioId: id.U, empresaId: id.E1, entidadIds: [id.EN2], fiscal: fiscalPruebas(id.EN2) };
    aSin = { usuarioId: id.U, empresaId: id.E1, entidadIds: [], fiscal: fiscalPruebas(0) };
    aE2 = { usuarioId: id.U, empresaId: id.E2, entidadIds: [id.ENX], fiscal: fiscalPruebas(id.ENX) };

    // 60 viajes cerrados del cliente A libres (lunes a domingo de la semana) + casos especiales.
    for (let i = 1; i <= 60; i++) id[`L${i}`] = await plan(`L-${i}`, "Cerrado", `2026-12-${String(7 + (i % 7)).padStart(2, "0")}`);
    id.NOCERR = await plan("V-PROG", "Programado", "2026-12-08");
    id.CANC = await plan("V-CANC", "Cancelado", "2026-12-08");
    id.FUERA = await plan("V-FUERA", "Cerrado", "2026-12-20");
    id.OTROCLI = await plan("V-B", "Cerrado", "2026-12-08", {}, id.E1, id.B);
    id.AJENO = await plan("V-E2", "Cerrado", "2026-12-08", {}, id.E2, id.C);
    id.FACT = await plan("V-FACT", "Cerrado", "2026-12-09");
    id.CINCO = await plan("V-INC", "Cerrado", "2026-12-09");
    const cc = await ins("INSERT INTO clientes(empresa_id,nombre,tms_cliente_id) VALUES (?,?,?)", [id.E1, "cc A", id.A]);
    const fac = await fx.factura(id.E1 as never, id.EN1 as never, cc as never, id.U as never);
    await sql("UPDATE fact_facturas SET estado_admin='Emitida' WHERE id=?", [fac]);
    await ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,10)", [fac, id.FACT]);
    antes = await checksums();
  }, 240_000);

  afterAll(async () => {
    await pool?.end(); await admin?.end();
    if (amb) await ent.eliminarEntorno(amb);
    if (ambVacio) await ent.eliminarEntorno(ambVacio);
  }, 60_000);

  it("contexto: plantilla vigente y SOLO las entidades admitidas que el usuario puede gestionar", async () => {
    const r = exito(await contextoCliente(pool, aEn1, id.A));
    expect(r.contexto.plantilla?.id).toBe(id.PL);
    expect(r.contexto.entidades.map((e) => e.id)).toEqual([id.EN1]);
    expect(exito(await contextoCliente(pool, aSin, id.A)).contexto.entidades).toEqual([]);
    expect(exito(await contextoCliente(pool, aEn1, id.B)).contexto.entidades).toEqual([]);   // la plantilla de B no admite EN1
    falla(await contextoCliente(pool, aE2, id.A), "NO_ENCONTRADO");                          // cliente de otra empresa: no existe para E2
  });

  it("crea un borrador numerado con snapshots, sin tarifar, con historial; un viaje no cerrado entra pero queda marcado", async () => {
    const r = exito(await crear(aEn1, [id.L1, id.L2, id.NOCERR]));
    expect(r.reporte.numero).toBe("RS-2026-000001");
    expect(r.reporte).toMatchObject({ version: 1, lineas: 3, noCerrados: 1, repetido: false });
    const lineas = await sql("SELECT plan_codigo, estado_viaje, monto_final, monto_calculado, modo_calculo, vigente FROM rep_reporte_lineas WHERE reporte_id = ? ORDER BY orden", [r.reporte.reporteId]);
    expect(lineas.map((l) => l.plan_codigo)).toEqual(["L-1", "L-2", "V-PROG"]);
    expect(lineas.every((l) => l.monto_final === null && l.monto_calculado === null && l.modo_calculo === null)).toBe(true);   // no se inventan montos
    const h = exito(await historialReporte(pool, aEn1, r.reporte.reporteId));
    expect(h.eventos).toHaveLength(1);
    expect(h.eventos[0]).toMatchObject({ accion: "CREAR", version: 1, usuarioId: id.U });
    const d = exito(await obtenerReporte(pool, aEn1, r.reporte.reporteId)).reporte;
    expect(d.facturable).toBe(false);                      // hay un viaje no cerrado
    expect(d.noCerrados).toBe(1);
    // aislado: aunque TODOS los viajes tengan importe registrado, un viaje no cerrado impide «sin impedimentos»
    await sql("UPDATE rep_reporte_lineas SET monto_calculado = 100, monto_final = 100 WHERE reporte_id = ?", [r.reporte.reporteId]);
    expect(exito(await obtenerReporte(pool, aEn1, r.reporte.reporteId)).reporte).toMatchObject({ sinImporte: 0, noCerrados: 1, bloqueos: 0, facturable: false });
    expect(d.lineas.find((l) => l.planCodigo === "V-PROG")?.inconsistencias.map((i) => i.codigo)).toContain("NO_CERRADO");
    id.R1 = r.reporte.reporteId;
  });

  it("todo o nada: un viaje no elegible impide crear; devuelve el motivo por viaje y no consume numeración", async () => {
    const antesN = await nReportes();
    const r = falla(await crear(aEn1, [id.L3, id.CANC, id.FACT, id.L1, id.OTROCLI, id.AJENO, id.FUERA, 99999999]), "VIAJES_NO_ELEGIBLES");
    const por = (p: number) => (r.rechazos ?? []).filter((x) => x.planId === p).map((x) => x.codigo);
    expect(por(id.CANC)).toEqual(["CANCELADO"]);
    expect(por(id.FACT)).toEqual(["FACTURADO"]);
    expect(por(id.L1)).toEqual(["YA_EN_REPORTE"]);
    expect(por(id.OTROCLI)).toEqual(["NO_ENCONTRADO"]);       // otro cliente: no se distingue de inexistente
    expect(por(id.AJENO)).toEqual(["NO_ENCONTRADO"]);         // otra empresa: no se revela
    expect(por(id.FUERA)).toEqual(["FUERA_DE_PERIODO"]);
    expect(por(99999999)).toEqual(["NO_ENCONTRADO"]);
    expect(por(id.L3)).toEqual([]);
    expect(JSON.stringify(r.rechazos)).not.toContain("Gamma");
    expect(await nReportes()).toBe(antesN);
    expect(await lineasVigentes(id.L3)).toBe(0);
    const siguiente = exito(await crear(aEn1, [id.L3]));
    expect(siguiente.reporte.numero).toBe("RS-2026-000002");   // sin saltos tras el rechazo
  });

  it("vínculo de factura de OTRA empresa: bloquea y no se trata como «sin factura»", async () => {
    const fx = ent.fixtures(admin, "real");
    const ccX = await ins("INSERT INTO clientes(empresa_id,nombre) VALUES (?,?)", [id.E2, "cc X"]);
    const facX = await fx.factura(id.E2 as never, id.ENX as never, ccX as never, id.U as never);
    await ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,10)", [facX, id.CINCO]);
    const r = falla(await crear(aEn1, [id.CINCO]), "VIAJES_NO_ELEGIBLES");
    expect(r.rechazos?.map((x) => x.codigo)).toEqual(["VINCULO_INCONSISTENTE"]);
    expect((r.rechazos ?? []).every((x) => Object.keys(x).sort().join() === "codigo,mensaje,planId")).toBe(true);   // nada de la factura ajena sale
    expect(r.mensaje).not.toMatch(/factura \d|empresa/i);
    antes = await checksums();   // la preparación de este caso escribió en fact_* a propósito; la línea base se renueva aquí
  });

  it("autorización por entidad: sin entidad, entidad ajena, no admitida y empresa ajena", async () => {
    falla(await crear(aSin, [id.L4]), "NO_AUTORIZADO_ENTIDAD");
    falla(await crear(aEn2, [id.L4], { entidadId: id.EN1 }), "NO_AUTORIZADO_ENTIDAD");
    const aEn3: Actor = { ...aEn1, entidadIds: [id.EN3], fiscal: fiscalPruebas(id.EN3) };
    falla(await crear(aEn3, [id.L4], { entidadId: id.EN3 }), "ENTIDAD_NO_ADMITIDA");
    falla(await crear(aE2, [id.L4], { entidadId: id.ENX }), "NO_ENCONTRADO");
    expect(await lineasVigentes(id.L4)).toBe(0);
  });

  it("validación de entrada: ids, período, clave y tope de viajes", async () => {
    falla(await crear(aEn1, []), "VALIDACION");
    falla(await crear(aEn1, [0]), "VALIDACION");
    falla(await crear(aEn1, [1.5 as number]), "VALIDACION");
    falla(await crear(aEn1, [id.L4], { periodoDesde: "2026-02-30" }), "VALIDACION");
    falla(await crear(aEn1, [id.L4], { periodoDesde: "2026-12-14", periodoHasta: "2026-12-07" }), "VALIDACION");
    falla(await crear(aEn1, [id.L4], { periodoDesde: "2026-01-01", periodoHasta: "2026-12-31" }), "VALIDACION");
    falla(await crear(aEn1, [id.L4], { clave: "corta" }), "VALIDACION");
    falla(await crear(aEn1, Array.from({ length: 201 }, (_, i) => i + 1)), "VALIDACION");
  });

  it("idempotencia: misma clave y contenido = mismo reporte; misma clave y otro contenido = 409", async () => {
    const k = clave("idem");
    const a1 = exito(await crear(aEn1, [id.L5, id.L6], { clave: k }));
    const a2 = exito(await crear(aEn1, [id.L6, id.L5], { clave: k }));   // mismo conjunto, otro orden
    expect(a2.reporte).toMatchObject({ reporteId: a1.reporte.reporteId, numero: a1.reporte.numero, repetido: true });
    falla(await crear(aEn1, [id.L5], { clave: k }), "CLAVE_REUTILIZADA");
    expect(Number((await sql("SELECT COUNT(*) n FROM rep_reportes WHERE clave_envio = ?", [k]))[0].n)).toBe(1);
    expect(await lineasVigentes(id.L5)).toBe(1);
    id.R2 = a1.reporte.reporteId;
  });

  it("CONCURRENCIA: 6 envíos simultáneos distintos con los mismos viajes → solo uno gana, el viaje queda en un único reporte", async () => {
    const objetivo = [id.L10, id.L11];
    const rs = await Promise.all(Array.from({ length: 6 }, () => crear(aEn1, objetivo)));
    const ganadores = rs.filter((r) => r.ok);
    expect(ganadores).toHaveLength(1);
    for (const r of rs) if (!r.ok) expect(["VIAJES_NO_ELEGIBLES", "CONFLICTO_CONCURRENCIA"]).toContain(r.codigo);
    expect(await lineasVigentes(id.L10)).toBe(1);
    expect(await lineasVigentes(id.L11)).toBe(1);
  });

  it("CONCURRENCIA: 6 reenvíos simultáneos con la MISMA clave → un solo reporte y todos reciben el mismo", async () => {
    const k = clave("misma");
    const rs = await Promise.all(Array.from({ length: 6 }, () => crear(aEn1, [id.L12, id.L13], { clave: k })));
    const todos = rs.map((r) => exito(r).reporte.reporteId);
    expect(new Set(todos).size).toBe(1);
    expect(Number((await sql("SELECT COUNT(*) n FROM rep_reportes WHERE clave_envio = ?", [k]))[0].n)).toBe(1);
    expect(rs.filter((r) => r.ok && !r.reporte.repetido)).toHaveLength(1);
  });

  it("CONCURRENCIA: creaciones simultáneas con viajes distintos reciben números únicos y consecutivos", async () => {
    const base = Number((await sql("SELECT ultimo FROM rep_secuencias WHERE empresa_id = ? AND clave = 'REPORTE-2026'", [id.E1]))[0].ultimo);
    const rs = await Promise.all([20, 21, 22, 23, 24, 25].map((i) => crear(aEn1, [id[`L${i}`]])));
    const nums = rs.map((r) => exito(r).reporte.numero).sort();
    expect(new Set(nums).size).toBe(6);
    expect(nums).toEqual(Array.from({ length: 6 }, (_, i) => `RS-2026-${String(base + i + 1).padStart(6, "0")}`));
  });

  it("incorporar: valida cada viaje, sube la versión, es idempotente y detecta versión vieja", async () => {
    const v = 1;
    const r = exito(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L30, id.L31], clave: "inc-0001-aaaa", versionEsperada: v }));
    expect(r.resultado).toMatchObject({ version: 2, agregadas: 2, repetido: false });
    const rep = exito(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L31, id.L30], clave: "inc-0001-aaaa", versionEsperada: v }));
    expect(rep.resultado).toMatchObject({ version: 2, repetido: true, agregadas: 0 });
    falla(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L32], clave: "inc-0001-aaaa", versionEsperada: 2 }), "CLAVE_REUTILIZADA");
    falla(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L32], clave: clave("inc"), versionEsperada: v }), "CONFLICTO_VERSION");
    const mal = falla(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L32, id.L1, id.CANC, id.FUERA], clave: clave("inc"), versionEsperada: 2 }), "VIAJES_NO_ELEGIBLES");
    expect(mal.rechazos?.map((x) => x.codigo).sort()).toEqual(["CANCELADO", "FUERA_DE_PERIODO", "YA_EN_REPORTE"]);
    expect(await lineasVigentes(id.L32)).toBe(0);           // todo o nada
    expect(Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R2]))[0].v)).toBe(2);
    const h = exito(await historialReporte(pool, aEn1, id.R2)).eventos.map((e) => e.accion);
    expect(h).toEqual(["CREAR", "INCORPORAR"]);
  });

  it("incorporar de nuevo un viaje YA vigente en el MISMO reporte ⇒ rechazo funcional explícito (YA_EN_ESTE_REPORTE), sin tocar nada", async () => {
    const lineasAntes = Number((await sql("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ?", [id.R2]))[0].n);
    const histAntes = Number((await sql("SELECT COUNT(*) n FROM rep_reporte_historial WHERE reporte_id = ?", [id.R2]))[0].n);
    const r = falla(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L30, id.L33], clave: clave("dup"), versionEsperada: 2 }), "VIAJES_NO_ELEGIBLES");
    expect(r.status).toBe(422);                                                   // rechazo funcional, no «conflicto de concurrencia» (409) ni error interno
    expect(r.rechazos).toEqual([expect.objectContaining({ planId: id.L30, codigo: "YA_EN_ESTE_REPORTE" })]);
    expect(r.rechazos?.[0].mensaje).toMatch(/ya está en este reporte/i);
    // el viaje libre que iba en la misma solicitud tampoco se agrega (todo o nada); versión, líneas e historial intactos
    expect(await lineasVigentes(id.L33)).toBe(0);
    expect(await lineasVigentes(id.L30)).toBe(1);
    expect(Number((await sql("SELECT COUNT(*) n FROM rep_reporte_lineas WHERE reporte_id = ?", [id.R2]))[0].n)).toBe(lineasAntes);
    expect(Number((await sql("SELECT COUNT(*) n FROM rep_reporte_historial WHERE reporte_id = ?", [id.R2]))[0].n)).toBe(histAntes);
    expect(Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R2]))[0].v)).toBe(2);
    // un viaje vigente en OTRO reporte sigue distinguiéndose
    const otro = falla(await incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L1], clave: clave("dup"), versionEsperada: 2 }), "VIAJES_NO_ELEGIBLES");
    expect(otro.rechazos?.map((x) => x.codigo)).toEqual(["YA_EN_REPORTE"]);
  });

  it("CONCURRENCIA: dos incorporaciones con la misma versión → una gana y la otra recibe conflicto de versión", async () => {
    const [a, b] = await Promise.all([
      incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L33], clave: clave("p"), versionEsperada: 2 }),
      incorporarViajes(pool, aEn1, id.R2, { planIds: [id.L34], clave: clave("p"), versionEsperada: 2 }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const perdedor = a.ok ? b : a;
    expect(perdedor.ok).toBe(false);
    if (!perdedor.ok) expect(["CONFLICTO_VERSION", "CONFLICTO_CONCURRENCIA"]).toContain(perdedor.codigo);
    expect(Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R2]))[0].v)).toBe(3);
  });

  it("CONCURRENCIA: el mismo viaje incorporado a DOS reportes a la vez → queda en uno solo", async () => {
    const r3 = exito(await crear(aEn1, [id.L40])).reporte;
    const r4 = exito(await crear(aEn1, [id.L41])).reporte;
    const rs = await Promise.all([
      incorporarViajes(pool, aEn1, r3.reporteId, { planIds: [id.L42], clave: clave("x"), versionEsperada: 1 }),
      incorporarViajes(pool, aEn1, r4.reporteId, { planIds: [id.L42], clave: clave("x"), versionEsperada: 1 }),
    ]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await lineasVigentes(id.L42)).toBe(1);
    id.R3 = r3.reporteId;
  });

  it("retirar: exige motivo, conserva al menos una línea, libera el viaje y deja historial", async () => {
    const d = exito(await obtenerReporte(pool, aEn1, id.R2)).reporte;
    const version = d.version;
    const lin = d.lineas.filter((l) => l.vigente);
    falla(await retirarLineas(pool, aEn1, id.R2, { lineaIds: [lin[0].id], clave: clave("r"), versionEsperada: version, motivo: "x" }), "VALIDACION");
    falla(await retirarLineas(pool, aEn1, id.R2, { lineaIds: lin.map((l) => l.id), clave: clave("r"), versionEsperada: version, motivo: "retiro total" }), "SIN_LINEAS");
    const r = exito(await retirarLineas(pool, aEn1, id.R2, { lineaIds: [lin[0].id], clave: "ret-0001-aaaa", versionEsperada: version, motivo: "Viaje equivocado" }));
    expect(r.resultado).toMatchObject({ version: version + 1, retiradas: 1 });
    expect(exito(await retirarLineas(pool, aEn1, id.R2, { lineaIds: [lin[0].id], clave: "ret-0001-aaaa", versionEsperada: version, motivo: "Viaje equivocado" })).resultado.repetido).toBe(true);
    falla(await retirarLineas(pool, aEn1, id.R2, { lineaIds: [lin[0].id], clave: clave("r"), versionEsperada: version + 1, motivo: "otra vez" }), "NO_ENCONTRADO");
    expect(await lineasVigentes(lin[0].planId)).toBe(0);
    const retirada = (await sql("SELECT retirada_motivo, retirada_por, vigente FROM rep_reporte_lineas WHERE id = ?", [lin[0].id]))[0];
    expect(retirada).toMatchObject({ retirada_motivo: "Viaje equivocado", retirada_por: id.U, vigente: 0 });
    // el viaje liberado puede incorporarse a OTRO reporte
    const r5 = exito(await incorporarViajes(pool, aEn1, id.R3, { planIds: [lin[0].planId], clave: clave("n"), versionEsperada: Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R3]))[0].v) }));
    expect(r5.resultado.agregadas).toBe(1);
    const h = exito(await historialReporte(pool, aEn1, id.R2)).eventos.at(-1);
    expect(h).toMatchObject({ accion: "RETIRAR", motivo: "Viaje equivocado" });
  });

  it("editar período: no deja líneas fuera, exige motivo, versión e idempotencia", async () => {
    const version = Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R2]))[0].v);
    const fuera = falla(await editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-13", periodoHasta: "2026-12-20", clave: clave("e"), versionEsperada: version, motivo: "Corrección de semana" }), "FUERA_DE_PERIODO");
    expect((fuera.rechazos ?? []).length).toBeGreaterThan(0);
    falla(await editarPeriodo(pool, aEn1, id.R2, { periodoDesde: D.desde, periodoHasta: "2026-12-14", clave: clave("e"), versionEsperada: version, motivo: "" }), "VALIDACION");
    const ok = exito(await editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-06", periodoHasta: "2026-12-14", clave: "per-0001-aaaa", versionEsperada: version, motivo: "Ampliar un día por lado" }));
    expect(ok.resultado.version).toBe(version + 1);
    expect(exito(await editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-06", periodoHasta: "2026-12-14", clave: "per-0001-aaaa", versionEsperada: version, motivo: "Ampliar un día por lado" })).resultado.repetido).toBe(true);
    falla(await editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-06", periodoHasta: "2026-12-14", clave: clave("e"), versionEsperada: version, motivo: "con versión vieja" }), "CONFLICTO_VERSION");
    const d = exito(await obtenerReporte(pool, aEn1, id.R2)).reporte;
    expect([d.periodoDesde, d.periodoHasta]).toEqual(["2026-12-06", "2026-12-14"]);
    const ev = exito(await historialReporte(pool, aEn1, id.R2)).eventos.at(-1);
    expect(ev?.accion).toBe("EDITAR_PERIODO");
    expect(ev?.detalle).toMatchObject({ antes: { desde: D.desde, hasta: D.hasta }, despues: { desde: "2026-12-06", hasta: "2026-12-14" } });
  });

  it("CONCURRENCIA: dos ediciones de período con la misma versión → una gana", async () => {
    const version = Number((await sql("SELECT version_fila v FROM rep_reportes WHERE id = ?", [id.R2]))[0].v);
    const rs = await Promise.all([
      editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-05", periodoHasta: "2026-12-14", clave: clave("e"), versionEsperada: version, motivo: "Edición uno" }),
      editarPeriodo(pool, aEn1, id.R2, { periodoDesde: "2026-12-04", periodoHasta: "2026-12-14", clave: clave("e"), versionEsperada: version, motivo: "Edición dos" }),
    ]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    const perdedor = rs.find((r) => !r.ok);
    expect(perdedor && !perdedor.ok && perdedor.codigo).toBe("CONFLICTO_VERSION");
  });

  it("aislamiento: un reporte de otra entidad o empresa es indistinguible de uno inexistente", async () => {
    for (const actor of [aEn2, aSin, aE2]) {
      falla(await obtenerReporte(pool, actor, id.R1), "NO_ENCONTRADO");
      falla(await historialReporte(pool, actor, id.R1), "NO_ENCONTRADO");
      falla(await incorporarViajes(pool, actor, id.R1, { planIds: [id.L50], clave: clave("z"), versionEsperada: 1 }), "NO_ENCONTRADO");
      falla(await retirarLineas(pool, actor, id.R1, { lineaIds: [1], clave: clave("z"), versionEsperada: 1, motivo: "intento ajeno" }), "NO_ENCONTRADO");
      falla(await editarPeriodo(pool, actor, id.R1, { periodoDesde: D.desde, periodoHasta: D.hasta, clave: clave("z"), versionEsperada: 1, motivo: "intento ajeno" }), "NO_ENCONTRADO");
    }
    expect(await lineasVigentes(id.L50)).toBe(0);
    // Un reporte de la entidad EN2 es visible para aEn2 pero no para aEn1.
    const r = exito(await crear(aEn2, [id.L51], { entidadId: id.EN2 })).reporte;
    falla(await obtenerReporte(pool, aEn1, r.reporteId), "NO_ENCONTRADO");
    exito(await obtenerReporte(pool, aEn2, r.reporteId));
    // Se revoca EN2 para el actor: ya no ve el suyo.
    falla(await obtenerReporte(pool, { ...aEn2, entidadIds: [], fiscal: fiscalPruebas(0) }, r.reporteId), "NO_ENCONTRADO");
  });

  it("lista: filtrada por entidades autorizadas, cliente, estado y período; paginación coherente; vacío sin `IN ()`", async () => {
    const todos = exito(await listarReportes(pool, aEn1, { page: 1, pageSize: 100 }));
    expect(todos.reportes.every((r) => r.entidadId === id.EN1)).toBe(true);
    expect(todos.total).toBe(todos.reportes.length);
    expect(todos.reportes.every((r) => r.numero?.startsWith("RS-2026-"))).toBe(true);
    const pag = exito(await listarReportes(pool, aEn1, { page: 2, pageSize: 3 }));
    expect(pag.reportes).toHaveLength(Math.min(3, Math.max(0, todos.total - 3)));
    expect(pag.total).toBe(todos.total);
    expect(pag.totalPaginas).toBe(Math.ceil(todos.total / 3));
    expect(exito(await listarReportes(pool, aEn1, { page: 999, pageSize: 3 })).reportes).toEqual([]);
    expect(exito(await listarReportes(pool, aEn1, { clienteId: id.B, page: 1, pageSize: 10 })).total).toBe(0);
    expect(exito(await listarReportes(pool, aEn1, { estado: "APROBADO", page: 1, pageSize: 10 })).total).toBe(0);
    expect(exito(await listarReportes(pool, aEn1, { desde: "2027-01-01", page: 1, pageSize: 10 })).total).toBe(0);
    expect(exito(await listarReportes(pool, aEn1, { hasta: "2026-12-10", desde: "2026-12-09", page: 1, pageSize: 10 })).total).toBe(todos.total);
    expect(exito(await listarReportes(pool, aSin, { page: 1, pageSize: 10 })).total).toBe(0);
    expect(exito(await listarReportes(pool, aEn1, { entidadId: id.EN2, page: 1, pageSize: 10 })).total).toBe(0);   // filtro por entidad no autorizada: nada
    expect(exito(await listarReportes(pool, aE2, { page: 1, pageSize: 10 })).total).toBe(0);
    falla(await listarReportes(pool, aEn1, { estado: "X", page: 1, pageSize: 10 }), "VALIDACION");
    const soloEn2 = exito(await listarReportes(pool, aEn2, { page: 1, pageSize: 10 }));
    expect(soloEn2.reportes.every((r) => r.entidadId === id.EN2)).toBe(true);
  });

  it("un reporte que ya no es borrador (en revisión) no se puede modificar", async () => {
    const r = exito(await crear(aEn1, [id.L56])).reporte;
    await sql("UPDATE rep_reportes SET estado='EN_REVISION' WHERE id=?", [r.reporteId]);
    falla(await incorporarViajes(pool, aEn1, r.reporteId, { planIds: [id.L57], clave: clave("n"), versionEsperada: 1 }), "ESTADO_NO_EDITABLE");
    falla(await editarPeriodo(pool, aEn1, r.reporteId, { periodoDesde: D.desde, periodoHasta: "2026-12-14", clave: clave("n"), versionEsperada: 1, motivo: "no debería" }), "ESTADO_NO_EDITABLE");
    const d = exito(await obtenerReporte(pool, aEn1, r.reporteId)).reporte;
    expect(d.editable).toBe(false);
    falla(await retirarLineas(pool, aEn1, r.reporteId, { lineaIds: [d.lineas[0].id], clave: clave("n"), versionEsperada: 1, motivo: "no debería" }), "ESTADO_NO_EDITABLE");
    expect(await lineasVigentes(id.L57)).toBe(0);
  });

  it("defensa en profundidad: aunque el puerto devolviera una entidad de OTRA empresa, la lista y el detalle siguen acotados a la empresa de la sesión", async () => {
    const fx = ent.fixtures(admin, "real");
    const plE2 = await fx.plantilla(id.E2 as never, id.C as never);
    await sql("UPDATE rep_plantillas SET estado='VIGENTE' WHERE id=?", [plE2]);
    await fx.plantillaEntidad(id.E2 as never, plE2 as never, id.ENX as never);
    const tripE2 = await plan("V-E2-LISTA", "Cerrado", "2026-12-08", {}, id.E2, id.C);
    antes = await checksums();   // la preparación escribió en tms_* a propósito; desde aquí solo escribe el servicio
    const rE2 = exito(await crearBorrador(pool, aE2, { clienteId: id.C, entidadId: id.ENX, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [tripE2], clave: clave("e2") })).reporte;
    expect(exito(await listarReportes(pool, aE2, { page: 1, pageSize: 10 })).total).toBe(1);
    const desviado: Actor = { usuarioId: id.U, empresaId: id.E1, entidadIds: [id.ENX], fiscal: fiscalPruebas(id.ENX) };       // entidad de E2 con sesión de E1
    expect(exito(await listarReportes(pool, desviado, { page: 1, pageSize: 10 })).total).toBe(0);
    falla(await obtenerReporte(pool, desviado, rE2.reporteId), "NO_ENCONTRADO");
    falla(await incorporarViajes(pool, desviado, rE2.reporteId, { planIds: [id.L58], clave: clave("d"), versionEsperada: 1 }), "NO_ENCONTRADO");
    expect(await lineasVigentes(id.L58)).toBe(0);
  });

  it("MariaDB ≥ 11.6.2: la transacción de escritura corre en READ COMMITTED y un 1020 («Record has changed since last read») se reintenta sin saltar números", async () => {
    const consultas: string[] = [];
    let inyectado = false;
    const espia = { async getConnection() {
      const conn = await pool.getConnection();
      return new Proxy(conn, { get(t, p, r) {
        if (p === "query") return async (...a: unknown[]) => {
          const q = typeof a[0] === "string" ? a[0] : "";
          consultas.push(q);
          if (!inyectado && /INSERT INTO rep_secuencias/.test(q)) { inyectado = true; throw Object.assign(new Error("Record has changed since last read in table 'rep_secuencias'"), { errno: 1020, code: "ER_CHECKREAD" }); }
          return (t.query as (...x: unknown[]) => Promise<unknown>)(...a);
        };
        const v = Reflect.get(t, p, r); return typeof v === "function" ? v.bind(t) : v;
      } }) as PoolConnection;
    } };
    const base = Number((await sql("SELECT ultimo FROM rep_secuencias WHERE empresa_id = ? AND clave = 'REPORTE-2026'", [id.E1]))[0].ultimo);
    const r = exito(await crearBorrador(espia, aEn1, { clienteId: id.A, entidadId: id.EN1, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [id.L59], clave: clave("r1020") }));
    expect(inyectado).toBe(true);
    expect(r.reporte.numero).toBe(`RS-2026-${String(base + 1).padStart(6, "0")}`);   // el intento fallido no consumió número
    const iAislamiento = consultas.findIndex((q) => /SET TRANSACTION ISOLATION LEVEL READ COMMITTED/.test(q));
    const iInicio = consultas.findIndex((q) => /^START TRANSACTION$/.test(q));
    expect(iAislamiento).toBeGreaterThanOrEqual(0);
    expect(iAislamiento).toBeLessThan(iInicio);
    expect(await lineasVigentes(id.L59)).toBe(1);
  });

  it("DETERMINISTA: un reenvío con la misma clave que ve sus viajes ya tomados por el envío original recibe el reporte guardado, no un rechazo", async () => {
    const k = clave("carrera");
    const original = exito(await crear(aEn1, [id.L8, id.L9], { clave: k })).reporte;
    // simula la ventana de la carrera: la primera consulta por clave «no ve» todavía el reporte (aún no estaba confirmado), pero los viajes ya figuran en él
    let ocultado = false;
    const ciego = { async getConnection() {
      const conn = await pool.getConnection();
      return new Proxy(conn, { get(t, p, r) {
        if (p === "query") return async (...a: unknown[]) => {
          if (!ocultado && typeof a[0] === "string" && /FROM rep_reportes WHERE empresa_id = \? AND clave_envio = \?/.test(a[0])) { ocultado = true; return [[], []]; }
          return (t.query as (...x: unknown[]) => Promise<unknown>)(...a);
        };
        const v = Reflect.get(t, p, r); return typeof v === "function" ? v.bind(t) : v;
      } }) as PoolConnection;
    } };
    const r = exito(await crearBorrador(ciego, aEn1, { clienteId: id.A, entidadId: id.EN1, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [id.L8, id.L9], clave: k }));
    expect(ocultado).toBe(true);
    expect(r.reporte).toMatchObject({ reporteId: original.reporteId, numero: original.numero, repetido: true });
    // con OTRA clave y los mismos viajes sigue siendo un rechazo (no se confunde con un reenvío)
    falla(await crear(aEn1, [id.L8, id.L9]), "VIAJES_NO_ELEGIBLES");
  });

  it("CERO escrituras en Programación, Flota y Facturación: las tablas originales no cambiaron", async () => {
    expect(await checksums()).toEqual(antes);
  });

  it("revalidación en el detalle: cancelado, facturado, vínculo de otra empresa y cambios posteriores se marcan; el reporte deja de ser facturable", async () => {
    const r = exito(await crear(aEn1, [id.L52, id.L53, id.L54, id.L55])).reporte;
    // F5: cerrados y sin bloqueos NO bastan: con viajes sin importe registrado no hay «sin restricciones»
    const previo = exito(await obtenerReporte(pool, aEn1, r.reporteId)).reporte;
    expect(previo).toMatchObject({ bloqueos: 0, noCerrados: 0, sinImporte: 4, facturable: false });
    await sql("UPDATE rep_reporte_lineas SET monto_calculado = 100, monto_final = 100 WHERE reporte_id = ?", [r.reporteId]);
    expect(exito(await obtenerReporte(pool, aEn1, r.reporteId)).reporte).toMatchObject({ sinImporte: 0, facturable: true });   // todos cerrados, sin bloqueos y con importe
    await sql("UPDATE rep_reporte_lineas SET monto_calculado = NULL, monto_final = NULL WHERE reporte_id = ? AND plan_id = ?", [r.reporteId, id.L55]);
    expect(exito(await obtenerReporte(pool, aEn1, r.reporteId)).reporte).toMatchObject({ sinImporte: 1, facturable: false });
    await sql("UPDATE rep_reporte_lineas SET monto_calculado = 100, monto_final = 100 WHERE reporte_id = ?", [r.reporteId]);
    await sql("UPDATE tms_planes_viaje SET estado='Cancelado' WHERE id=?", [id.L52]);
    await sql("UPDATE tms_planes_viaje SET fecha_plan='2026-12-09' WHERE id=?", [id.L55]);
    const fx = ent.fixtures(admin, "real");
    const cc = Number((await sql("SELECT id FROM clientes WHERE tms_cliente_id=?", [id.A]))[0].id);
    const fac = await fx.factura(id.E1 as never, id.EN1 as never, cc as never, id.U as never);
    await ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,10)", [fac, id.L53]);
    const ccX = await ins("INSERT INTO clientes(empresa_id,nombre) VALUES (?,?)", [id.E2, "cc Y"]);
    const facX = await fx.factura(id.E2 as never, id.ENX as never, ccX as never, id.U as never);
    await ins("INSERT INTO fact_factura_viajes(factura_id,plan_id,monto_asignado) VALUES (?,?,10)", [facX, id.L54]);
    const d = exito(await obtenerReporte(pool, aEn1, r.reporteId)).reporte;
    const cod = (plan: number) => d.lineas.find((l) => l.planId === plan)!.inconsistencias.map((i) => i.codigo);
    expect(cod(id.L52)).toContain("VIAJE_CANCELADO");
    expect(cod(id.L53)).toContain("VIAJE_EN_BORRADOR_FACTURA");
    expect(cod(id.L54)).toContain("VINCULO_INCONSISTENTE");
    expect(cod(id.L55)).toContain("CAMBIO_FECHA");
    expect(d.bloqueos).toBeGreaterThanOrEqual(3);
    expect(d.facturable).toBe(false);
    expect(d.lineas.find((l) => l.planId === id.L54)!.inconsistencias.every((i) => !/\d{3,}/.test(i.mensaje))).toBe(true);
    void facX;
  });

  it("sin el modelo de borradores NO se guarda ni se asume nada (estado desconocido)", async () => {
    ambVacio = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });   // base desechable SIN instalar rep_*
    const cfg = ent.configuracion();
    const p2 = mysql.createPool({ socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: ambVacio.db, connectionLimit: 2 });
    try {
      const fx = ent.fixtures(p2, "real");
      const e = await fx.empresa();
      const [cl] = await p2.query("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [e, "Sin modelo"]) as unknown as [{ insertId: number }];
      const act: Actor = { usuarioId: 1, empresaId: e, entidadIds: [1], fiscal: fiscalPruebas(1) };
      falla(await contextoCliente(p2, act, cl.insertId), "BORRADORES_NO_DISPONIBLES");
      falla(await crearBorrador(p2, act, { clienteId: cl.insertId, entidadId: 1, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [1], clave: clave("v") }), "BORRADORES_NO_DISPONIBLES");
      falla(await listarReportes(p2, act, { page: 1, pageSize: 10 }), "BORRADORES_NO_DISPONIBLES");
      falla(await obtenerReporte(p2, act, 1), "BORRADORES_NO_DISPONIBLES");
    } finally { await p2.end(); }
  });
});
