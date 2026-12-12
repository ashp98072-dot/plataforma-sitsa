import { fiscalPruebas } from "./fiscal-pruebas";
import { join } from "node:path";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contextoCliente, crearBorrador, editarPeriodo, historialReporte, incorporarViajes, listarReportes, obtenerReporte, retirarLineas, type Actor } from "./borradores";
import { consultarViajes } from "./viajes-consulta";
import { COLUMNAS_REQUERIDAS, EXPRESION_PLAN_VIGENTE, UNICOS_REQUERIDOS, evaluarModelo, normalizarExpresion, sondearModelo } from "./modelo-requerido";

/**
 * REP-SEM-05 (auditoría, hallazgo 1) — INSTALACIONES PARCIALES del modelo de borradores contra MariaDB DESECHABLE. Cada caso instala el modelo completo, le quita UN
 * elemento (tabla, columna, índice único o la generación de plan_vigente_id) y exige que TODA operación responda BORRADORES_NO_DISPONIBLES (503) sin lanzar excepción
 * (nunca un 500) y sin escribir nada; la consulta de viajes sigue funcionando y avisa con un diagnóstico.
 *   REP_ARNES_DESTRUCTIVO=SI REP_DB_SOCKET=/tmp/mdb.sock npx vitest run src/lib/reportes-semanales/borradores-parcial.db.test.ts --no-file-parallelism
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
const D = { desde: "2026-12-07", hasta: "2026-12-13" };

type Caso = { nombre: string; romper: (q: (s: string) => Promise<RowDataPacket[]>, indices: (t: string, cols: string) => Promise<string | null>) => Promise<void> };
/** Quita las restricciones CHECK y las llaves foráneas PROPIAS de la tabla, que impedirían alterar la columna o el índice que se quiere romper. */
const liberar = async (q: (s: string) => Promise<RowDataPacket[]>, tabla: string) => {
  for (const r of await q(`SELECT constraint_name AS n FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = '${tabla}' AND constraint_type = 'CHECK'`)) await q(`ALTER TABLE ${tabla} DROP CONSTRAINT \`${String(r.n)}\``).catch(() => undefined);   // las de columna (p. ej. JSON_VALID) caen con su columna
  for (const r of await q(`SELECT constraint_name AS n FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = '${tabla}' AND constraint_type = 'FOREIGN KEY'`)) await q(`ALTER TABLE ${tabla} DROP FOREIGN KEY \`${String(r.n)}\``);
};
const quitaIndice = (tabla: string, cols: string): Caso["romper"] => async (q, indices) => {
  await liberar(q, tabla);
  const ix = await indices(tabla, cols);
  if (!ix) throw new Error(`no existe el índice único ${tabla}(${cols})`);
  await q(ix === "PRIMARY" ? `ALTER TABLE ${tabla} DROP PRIMARY KEY` : `ALTER TABLE ${tabla} DROP INDEX \`${ix}\``);
};
const quitaColumna = (tabla: string, col: string, indicesPrevios: string[] = []): Caso["romper"] => async (q, indices) => {
  await liberar(q, tabla);
  for (const cols of indicesPrevios) { const ix = await indices(tabla, cols); if (ix) await q(`ALTER TABLE ${tabla} DROP INDEX \`${ix}\``); }
  await q(`ALTER TABLE ${tabla} DROP COLUMN ${col}`);
};

const CASOS: Caso[] = [
  // tablas ausentes
  ...["rep_reportes", "rep_reporte_lineas", "rep_secuencias", "rep_reporte_historial", "rep_plantillas", "rep_plantilla_entidades"].map((t): Caso => ({ nombre: `falta la tabla ${t}`, romper: async (q) => { await q("SET FOREIGN_KEY_CHECKS=0"); await q(`DROP TABLE ${t}`); } })),
  // columnas ausentes (una por tabla del modelo + las críticas)
  { nombre: "falta rep_reportes.clave_envio", romper: quitaColumna("rep_reportes", "clave_envio", ["empresa_id,clave_envio"]) },
  { nombre: "falta rep_reportes.numero", romper: quitaColumna("rep_reportes", "numero", ["empresa_id,numero"]) },
  { nombre: "falta rep_reportes.version_fila", romper: quitaColumna("rep_reportes", "version_fila") },
  { nombre: "falta rep_reportes.huella_creacion", romper: quitaColumna("rep_reportes", "huella_creacion") },
  { nombre: "falta rep_reporte_lineas.plan_vigente_id", romper: quitaColumna("rep_reporte_lineas", "plan_vigente_id", ["plan_vigente_id"]) },
  { nombre: "falta rep_reporte_lineas.km_origen", romper: quitaColumna("rep_reporte_lineas", "km_origen") },
  { nombre: "falta rep_reporte_lineas.puntos_origen", romper: quitaColumna("rep_reporte_lineas", "puntos_origen") },
  { nombre: "falta rep_reporte_lineas.retirada_motivo", romper: quitaColumna("rep_reporte_lineas", "retirada_motivo") },
  { nombre: "falta rep_reporte_lineas.monto_final", romper: quitaColumna("rep_reporte_lineas", "monto_final") },
  { nombre: "falta rep_secuencias.ultimo", romper: quitaColumna("rep_secuencias", "ultimo") },
  { nombre: "falta rep_reporte_historial.huella", romper: quitaColumna("rep_reporte_historial", "huella") },
  { nombre: "falta rep_reporte_historial.detalle_json", romper: quitaColumna("rep_reporte_historial", "detalle_json") },
  { nombre: "falta rep_plantillas.version", romper: quitaColumna("rep_plantillas", "version", ["empresa_id,cliente_tms_id,codigo,version"]) },
  // garantías de unicidad ausentes
  { nombre: "falta UNIQUE rep_reporte_lineas(plan_vigente_id)", romper: quitaIndice("rep_reporte_lineas", "plan_vigente_id") },
  { nombre: "falta UNIQUE rep_reportes(empresa_id,clave_envio)", romper: quitaIndice("rep_reportes", "empresa_id,clave_envio") },
  { nombre: "falta UNIQUE rep_reportes(empresa_id,numero)", romper: quitaIndice("rep_reportes", "empresa_id,numero") },
  { nombre: "falta la llave de rep_secuencias(empresa_id,clave)", romper: quitaIndice("rep_secuencias", "empresa_id,clave") },
  { nombre: "falta UNIQUE rep_reporte_historial(empresa_id,reporte_id,clave)", romper: quitaIndice("rep_reporte_historial", "empresa_id,reporte_id,clave") },
  // plan_vigente_id existe pero ya NO es la columna generada que impide duplicados
  { nombre: "plan_vigente_id es una columna común (no generada)", romper: async (q, indices) => {
    await liberar(q, "rep_reporte_lineas");
    const ix = await indices("rep_reporte_lineas", "plan_vigente_id");
    if (ix) await q(`ALTER TABLE rep_reporte_lineas DROP INDEX \`${ix}\``);
    await q("ALTER TABLE rep_reporte_lineas DROP COLUMN plan_vigente_id");
    await q("ALTER TABLE rep_reporte_lineas ADD COLUMN plan_vigente_id BIGINT UNSIGNED NULL, ADD UNIQUE KEY uq_falso (plan_vigente_id)");
  } },
];

/** `plan_vigente_id` generada pero con una expresión que NO preserva «un viaje, un único reporte vigente» (auditoría: observación residual). */
const conExpresion = (nombre: string, expresion: string): Caso => ({
  nombre: `plan_vigente_id generada con expresión incorrecta: ${nombre}`,
  romper: async (q, indices) => {
    await liberar(q, "rep_reporte_lineas");
    const ix = await indices("rep_reporte_lineas", "plan_vigente_id");
    if (ix) await q(`ALTER TABLE rep_reporte_lineas DROP INDEX \`${ix}\``);
    await q("ALTER TABLE rep_reporte_lineas DROP COLUMN plan_vigente_id");
    await q(`ALTER TABLE rep_reporte_lineas ADD COLUMN plan_vigente_id INT AS (${expresion}) PERSISTENT, ADD UNIQUE KEY uq_replin_plan_vigente (plan_vigente_id)`);
  },
});
CASOS.push(
  conExpresion("el viaje siempre (retirar y reincorporar chocaría)", "plan_id"),
  conExpresion("invierte la condición (vigente = 0)", "CASE WHEN vigente = 0 THEN plan_id ELSE NULL END"),
  conExpresion("usa otra columna (reporte_id)", "CASE WHEN vigente = 1 THEN reporte_id ELSE NULL END"),
  conExpresion("las retiradas valen 0 (colisionan entre sí)", "CASE WHEN vigente = 1 THEN plan_id ELSE 0 END"),
  conExpresion("también vigente = 2 (más permisiva)", "CASE WHEN vigente >= 1 THEN plan_id ELSE NULL END"),
);

describe("modelo-requerido: evaluación pura", () => {
  it("la expresión se compara normalizada (comillas, paréntesis, mayúsculas, espacios) y solo acepta la exacta", () => {
    const n = normalizarExpresion;
    expect(n("case when `vigente` = 1 then `plan_id` else NULL end")).toBe(n(EXPRESION_PLAN_VIGENTE));
    expect(n("CASE WHEN (`vigente` = 1) THEN `plan_id` ELSE NULL END")).toBe(n(EXPRESION_PLAN_VIGENTE));
    for (const mala of ["plan_id", "case when vigente = 0 then plan_id else null end", "case when vigente = 1 then plan_id else 0 end", "case when vigente = 1 then plan_id end ", "if(vigente=1,plan_id,null)"]) expect(n(mala)).not.toBe(n(EXPRESION_PLAN_VIGENTE));
    const completas = Object.entries(COLUMNAS_REQUERIDAS).flatMap(([tabla, cs]) => cs.map((columna) => ({ tabla, columna, generada: columna === "plan_vigente_id", expresion: columna === "plan_vigente_id" ? "case when `vigente` = 1 then `plan_id` else NULL end" : null })));
    const unicos = UNICOS_REQUERIDOS.map((u) => ({ tabla: u.tabla, indice: "x", columnas: u.columnas }));
    expect(evaluarModelo(completas, unicos).completo).toBe(true);
    const mala = evaluarModelo(completas.map((c) => (c.columna === "plan_vigente_id" ? { ...c, expresion: "plan_id" } : c)), unicos);
    expect(mala.completo).toBe(false);
    expect(mala.faltantes.join(" ")).toMatch(/expresión distinta/);
    expect(evaluarModelo(completas.map((c) => (c.columna === "plan_vigente_id" ? { ...c, expresion: null } : c)), unicos).completo).toBe(false);
  });
  const completas = Object.entries(COLUMNAS_REQUERIDAS).flatMap(([tabla, cs]) => cs.map((columna) => ({ tabla, columna, generada: columna === "plan_vigente_id", expresion: columna === "plan_vigente_id" ? EXPRESION_PLAN_VIGENTE : null })));
  const unicos = UNICOS_REQUERIDOS.map((u) => ({ tabla: u.tabla, indice: "x", columnas: u.columnas }));
  it("completo ⇒ sin faltantes; cada columna o índice que falte se nombra", () => {
    expect(evaluarModelo(completas, unicos)).toEqual({ completo: true, faltantes: [] });
    for (const c of completas) { const r = evaluarModelo(completas.filter((x) => x !== c), unicos); expect(r.completo).toBe(false); expect(r.faltantes.join(" ")).toContain(`${c.tabla}.${c.columna}`); }
    for (const u of unicos) expect(evaluarModelo(completas, unicos.filter((x) => x !== u)).completo).toBe(false);
    expect(evaluarModelo(completas.map((c) => (c.columna === "plan_vigente_id" ? { ...c, generada: false } : c)), unicos).completo).toBe(false);
  });
});

describe.skipIf(!habilitado)("F3 — instalaciones parciales del modelo (MariaDB sintética)", () => {
  beforeAll(async () => { ent = (await import(/* @vite-ignore */ join(process.cwd(), "scripts/ci/rep-sem/lib/entorno.mjs"))) as unknown as Entorno; }, 60_000);
  afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); for (const a of ambientes) await ent.eliminarEntorno(a); }, 180_000);

  async function preparar(conModelo = true) {
    const amb = await ent.crearEntorno({ modo: "real", salida: "artifacts/rep-sem" });
    ambientes.push(amb);
    if (conModelo) ent.instalarModelo(amb.db);
    const cfg = ent.configuracion();
    const conf = { socketPath: cfg.socketPath, host: cfg.socketPath ? undefined : cfg.host, port: cfg.socketPath ? undefined : cfg.port, user: cfg.user, password: cfg.password, database: amb.db };
    const pool = mysql.createPool({ ...conf, connectionLimit: 4 });
    const admin = mysql.createPool({ ...conf, connectionLimit: 1 });   // 1 conexión: FOREIGN_KEY_CHECKS persiste en la sesión
    pools.push(pool, admin);
    const fx = ent.fixtures(admin, "real");
    const E = await fx.empresa(); const U = await fx.usuario(); const EN = await fx.entidad(E as never);
    const [c] = await admin.query("INSERT INTO tms_clientes(empresa_id,nombre) VALUES (?,?)", [E, "Alfa"]) as unknown as [{ insertId: number }];
    const [p] = await admin.query("INSERT INTO tms_planes_viaje(empresa_id,codigo,cliente_id,estado,fecha_plan) VALUES (?,?,?,?,?)", [E, "P-1", c.insertId, "Cerrado", "2026-12-08"]) as unknown as [{ insertId: number }];
    const act: Actor = { usuarioId: U, empresaId: E, entidadIds: [EN], fiscal: fiscalPruebas(EN) };
    return { pool, admin, E, EN, cliente: c.insertId, plan: p.insertId, act };
  }
  const indiceUnico = (admin: Pool) => async (tabla: string, cols: string) => {
    const [r] = await admin.query<RowDataPacket[]>(
      `SELECT index_name AS i, GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS cs FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND non_unique = 0 GROUP BY index_name`, [tabla]);
    return (r.find((x) => String(x.cs) === cols)?.i as string | undefined) ?? null;
  };

  async function exigirNoDisponible(e: Awaited<ReturnType<typeof preparar>>) {
    const salidas = [
      await contextoCliente(e.pool, e.act, e.cliente),
      await crearBorrador(e.pool, e.act, { clienteId: e.cliente, entidadId: e.EN, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [e.plan], clave: "parcial-crear-0001" }),
      await listarReportes(e.pool, e.act, { page: 1, pageSize: 10 }),
      await obtenerReporte(e.pool, e.act, 1),
      await historialReporte(e.pool, e.act, 1),
      await incorporarViajes(e.pool, e.act, 1, { planIds: [e.plan], clave: "parcial-inc-00001", versionEsperada: 1 }),
      await retirarLineas(e.pool, e.act, 1, { lineaIds: [1], motivo: "prueba", clave: "parcial-ret-00001", versionEsperada: 1 }),
      await editarPeriodo(e.pool, e.act, 1, { periodoDesde: D.desde, periodoHasta: D.hasta, motivo: "prueba", clave: "parcial-per-00001", versionEsperada: 1 }),
    ];
    for (const r of salidas) { expect(r.ok).toBe(false); if (!r.ok) { expect(r.codigo).toBe("BORRADORES_NO_DISPONIBLES"); expect(r.status).toBe(503); } }
  }

  it("control: con el modelo completo el sondeo lo da por completo y se puede crear", async () => {
    const e = await preparar();
    expect(await sondearModelo(await e.pool.getConnection().then((c) => { c.release(); return c; }))).toEqual({ completo: true, faltantes: [] });
    const r = await crearBorrador(e.pool, e.act, { clienteId: e.cliente, entidadId: e.EN, periodoDesde: D.desde, periodoHasta: D.hasta, planIds: [e.plan], clave: "parcial-control-01" });
    // sin plantilla vigente es un rechazo funcional (SIN_PLANTILLA), no «no disponible»: lo importante es que NO es BORRADORES_NO_DISPONIBLES
    expect(r.ok === false ? r.codigo : "OK").not.toBe("BORRADORES_NO_DISPONIBLES");
  }, 120_000);

  for (const caso of CASOS) {
    it(`${caso.nombre} ⇒ BORRADORES_NO_DISPONIBLES en todo, sin 500, sin escribir; la consulta de viajes avisa`, async () => {
      const e = await preparar();
      const q = async (s: string) => (await e.admin.query<RowDataPacket[]>(s))[0];
      await caso.romper(q, indiceUnico(e.admin));
      await q("SET FOREIGN_KEY_CHECKS=1");
      await exigirNoDisponible(e);
      const c = await consultarViajes(e.pool, e.act.empresaId, { clienteId: e.cliente, fechaDesde: D.desde, fechaHasta: D.hasta, estado: null, reporte: "todos", facturacion: "todos", q: "", page: 1, pageSize: 25 });
      expect(c.estado).toBe("OK");
      if (c.estado === "OK") expect(c.diagnosticos.map((d) => d.codigo).some((x) => x === "BORRADORES_NO_DISPONIBLES" || x === "MODELO_REPORTES_NO_DISPONIBLE")).toBe(true);
      // nada se escribió en ninguna tabla rep_* que haya sobrevivido
      const [t] = await e.admin.query<RowDataPacket[]>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('rep_reportes','rep_reporte_lineas','rep_reporte_historial','rep_secuencias')");
      for (const r of t) { const [n] = await e.admin.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM ${String(r.t)}`); expect(Number(n[0].n)).toBe(0); }
    }, 120_000);
  }

  it("sin NINGUNA tabla rep_* (base sin el modelo) ⇒ BORRADORES_NO_DISPONIBLES", async () => {
    const e = await preparar(false);
    await exigirNoDisponible(e);
  }, 120_000);
});
