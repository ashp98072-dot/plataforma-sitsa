// API-18E (§2) — PROGRAMACIONES CONCURRENTES contra MariaDB 11.8.9 real. Reproduce y acredita la corrección de la adquisición ANIDADA de conexiones de `programarSolicitud`:
// cada programación retenía una conexión del pool con su transacción y pedía OTRA al pool (`asegurarCodigoPlanUnico` usaba `query()`); con más programaciones simultáneas que conexiones (15) todas esperaban una conexión que
// solo otra programación podía liberar → bloqueo permanente. Esta prueba lanza N programaciones a la vez (15, 25, 50) usando el MISMO pool de 15 conexiones/cola de 50 de la aplicación (`getPool()`), con y sin operaciones
// simultáneas de vinculación (POST) y cancelación (HTTP), y comprueba: ausencia de bloqueo (plazo máximo), ningún plan duplicado, integridad (plan ↔ solicitud ↔ auditoría), liberación de conexiones y recuperación posterior.
// Nunca reintenta un COMMIT incierto (lo cubre la prueba unitaria); aquí solo se observan resultados. Datos ficticios; laboratorio desechable.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPool } from "@/lib/db";
import type { RowDataPacket } from "mysql2";
import { programarSolicitud, type GuardaProgramacion } from "@/lib/tms/solicitudes-cliente-operaciones";
import { BASE, cancel, connect, empresas, post, uid, type Row } from "./e2e-support";

const SALIDA = path.join(process.cwd(), process.env.PS_CAP_SALIDA ?? "ps-capacidad");
const TAMANOS = (process.env.PS_PC_TAMANOS ?? "15,25,50").split(",").map(Number);
const PLAZO_MS = Number(process.env.PS_PC_PLAZO_MS ?? 90_000);
const slug = empresas.a.slug; const empresaId = empresas.a.empresaId;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ctx: Awaited<ReturnType<typeof connect>>; let perfil = 0;
const resultados: Row[] = [];

beforeAll(async () => {
  ctx = await connect(); mkdirSync(SALIDA, { recursive: true });
  const res = await fetch(`${BASE}/api/empresas/${slug}/tms/catalogos`, { headers: { cookie: ctx.cookie } });
  perfil = Number(((await res.json()) as { vehiculosSolicitables?: { id: number }[] }).vehiculosSolicitables?.[0]?.id ?? 0); expect(perfil).toBeGreaterThan(0);
});
afterAll(async () => { await ctx.db.end().catch(() => undefined); });

type Sol = { id: number; version: number; ref: string };
const usuario = String(process.env.DB_USER);
/** Conexiones de la APLICACIÓN (mismo usuario) según el servidor; el pool sandbox no expone sus contadores internos. `activas` = con una consulta en curso. */
const conexionesBD = async () => { const r = await ctx.rows("SELECT COUNT(*) total, COALESCE(SUM(COMMAND <> 'Sleep'), 0) activas FROM information_schema.PROCESSLIST WHERE USER = ? AND ID <> CONNECTION_ID()", [usuario]); return { total: Number(r[0].total), activas: Number(r[0].activas) }; };
/** Espera (acotada) a que ninguna conexión de la app siga con una consulta en curso: una programación que dejara una transacción abierta la mantendría activa o con bloqueos. */
async function asentarConexiones() { let c = await conexionesBD(); for (let i = 0; i < 40 && c.activas > 0; i++) { await sleep(500); c = await conexionesBD(); } return c; }

/** Crea una orden por la API, espera a que se vincule al TMS y la pasa a EN_REVISION (lista para programar). */
async function nueva(): Promise<Sol> {
  const ref = uid(); expect((await post("a", ref)).status).toBe(202);
  let sol: Row | undefined; for (let i = 0; i < 120 && !sol; i++) { sol = (await ctx.rows("SELECT id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresaId, ref]))[0]; if (!sol) await sleep(250); }
  expect(sol, "la orden debe vincularse al TMS").toBeTruthy();
  for (let i = 0; i < 120; i++) { if ((await ctx.rows("SELECT 1 FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ?", [empresaId, Number(sol!.id)])).length) break; await sleep(250); }
  const rev = await fetch(`${BASE}/api/empresas/${slug}/tms/solicitudes-clientes/${sol!.id}`, { method: "PATCH", headers: { cookie: ctx.cookie, "content-type": "application/json" }, body: JSON.stringify({ accion: "revisar", version: Number(sol!.version) }) });
  expect(rev.status, await rev.text()).toBe(200);
  const f = (await ctx.rows("SELECT id, version FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresaId, Number(sol!.id)]))[0];
  return { id: Number(f.id), version: Number(f.version), ref };
}
async function preparar(n: number): Promise<Sol[]> { const out: Sol[] = []; for (let i = 0; i < n; i += 5) out.push(...await Promise.all(Array.from({ length: Math.min(5, n - i) }, () => nueva()))); return out; }

type Salida = { tipo: "ok" | "controlado" | "excepcion" | "bloqueo"; status?: number; error?: string };
async function programar(s: Sol, guarda: GuardaProgramacion | null = null): Promise<Salida> {
  const limite = new Promise<Salida>((r) => setTimeout(() => r({ tipo: "bloqueo" }), PLAZO_MS));
  const real: Promise<Salida> = programarSolicitud(empresaId, s.id, s.version, "ops.lab", perfil, guarda).then(
    (r): Salida => (r.ok ? { tipo: "ok" } : { tipo: "controlado", status: r.status }),
    (e): Salida => ({ tipo: "excepcion", error: `${(e as { code?: string }).code ?? "?"}: ${String((e as Error).message).slice(0, 120)}` }));
  return Promise.race([real, limite]);
}
const cuenta = (xs: string[]) => { const m: Record<string, number> = {}; for (const x of xs) m[x] = (m[x] ?? 0) + 1; return m; };

/** Misma consulta con bloqueo que la guarda PS-H07 de producción (`crearGuardaProgramacionPriceSmart` devuelve null en el proceso de pruebas, que no tiene la composición de la app); `antes` permite intercalar un efecto concurrente. */
const MSG_CANCELACION = "Cancelación pendiente (guarda equivalente a PS-H07).";
const guardaEquivalente = (antes?: () => Promise<void>): GuardaProgramacion => async (conn, emp, solicitudId) => {
  const [rows] = await conn.query<RowDataPacket[]>("SELECT cancellation_requested_at, cancellation_resolution FROM ps_api12_tms_links WHERE empresa_id = ? AND solicitud_id = ? FOR UPDATE", [emp, solicitudId]);
  if (antes) await antes();
  return rows.length === 1 && rows[0].cancellation_requested_at != null && rows[0].cancellation_resolution == null ? MSG_CANCELACION : null;
};
async function caso(nombre: string, n: number, mixto: boolean, conGuarda = false) {
  const guarda = conGuarda ? guardaEquivalente() : null;
  const sols = await preparar(n); const ids = sols.map((s) => s.id); const antes = await conexionesBD(); const t0 = Date.now();
  // Operaciones simultáneas ajenas a las programaciones: nuevas vinculaciones (POST) y cancelaciones de OTRAS órdenes ya vinculadas (todas por HTTP, contra el pool de la app).
  const extra: Promise<unknown>[] = [];
  let cancelables: Sol[] = [];
  // Con la guarda real (PS-H07) se cancelan, a la vez, 5 de las MISMAS órdenes que se programan: cada una debe terminar programada o con 409 «cancelación pendiente», nunca con una excepción.
  if (conGuarda) for (const c of sols.slice(0, 5)) extra.push(cancel("a", c.ref));
  if (mixto) { cancelables = await preparar(Math.min(10, n)); for (const c of cancelables) extra.push(cancel("a", c.ref)); for (let i = 0; i < 10; i++) extra.push(post("a", uid())); }
  const salidas = await Promise.all([...sols.map((x) => programar(x, guarda)), ...extra].map((p) => Promise.resolve(p))) as unknown[];
  const prog = salidas.slice(0, n) as Salida[]; const otras = salidas.slice(n) as { status?: number }[];
  const ms = Date.now() - t0; const bloqueadas = prog.filter((x) => x.tipo === "bloqueo").length;
  const despues = await asentarConexiones();
  const lista = ids.join(",");
  const planes = await ctx.rows(`SELECT p.codigo, p.id FROM tms_planes_viaje p JOIN tms_solicitudes_cliente s ON s.plan_id = p.id AND s.empresa_id = p.empresa_id WHERE s.empresa_id = ? AND s.id IN (${lista})`, [empresaId]);
  const dup = await ctx.rows(`SELECT codigo, COUNT(*) c FROM tms_planes_viaje WHERE empresa_id = ? GROUP BY codigo HAVING c > 1`, [empresaId]);
  const programadas = Number((await ctx.rows(`SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id IN (${lista}) AND estado = 'PROGRAMADA' AND plan_id IS NOT NULL`, [empresaId]))[0].n);
  const auditorias = Number((await ctx.rows(`SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'programar_solicitud_cliente' AND (${ids.map(() => "detalle LIKE ?").join(" OR ")})`, [empresaId, ...ids.map((i) => `Solicitud #${i} %`)]))[0].n);
  const okN = prog.filter((x) => x.tipo === "ok").length;
  // Recuperación: tras la ráfaga el pool debe atender 20 consultas simultáneas sin esperar indefinidamente y sin conexiones retenidas.
  const tr = Date.now(); const rec = await Promise.race([Promise.all(Array.from({ length: 20 }, () => getPool().query("SELECT 1"))).then(() => true), sleep(15_000).then(() => false)]); const recMs = Date.now() - tr;
  const fila: Row = { caso: nombre, n, mixto, ms, guardaEquivalente: guarda !== null, resultados: cuenta(prog.map((x) => (x.tipo === "controlado" ? `controlado-${x.status}` : x.tipo))), excepciones: prog.filter((x) => x.tipo === "excepcion").map((x) => x.error).slice(0, 3), bloqueadas,
    programadas, planes: planes.length, codigosDuplicados: dup.length, auditorias, otrasOperaciones: cuenta(otras.map((o) => String(o.status))), poolAntes: antes, poolDespues: despues, recuperacionMs: recMs, recuperado: rec };
  resultados.push(fila); console.log(`[PC] ${JSON.stringify(fila)}`);
  writeFileSync(path.join(SALIDA, "programacion-concurrente.json"), JSON.stringify({ generado: new Date().toISOString(), aviso: "Laboratorio sintético; no certifica producción.", resultados }, null, 1));
  expect(bloqueadas, `${nombre}: programaciones sin terminar en ${PLAZO_MS} ms (bloqueo del pool)`).toBe(0);
  expect(prog.filter((x) => x.tipo === "excepcion").map((x) => x.error), `${nombre}: excepciones sin tratar`).toEqual([]);
  expect(dup.length, `${nombre}: códigos de plan duplicados`).toBe(0);
  expect(programadas).toBe(okN); expect(planes.length).toBe(okN); expect(auditorias).toBe(okN);
  expect(new Set(planes.map((p) => p.id)).size).toBe(okN);
  expect(okN, `${nombre}: debe programarse al menos la mitad de las solicitudes`).toBeGreaterThanOrEqual(conGuarda ? n - 5 : Math.ceil(n / 2));
  if (conGuarda) expect(prog.filter((x) => x.tipo === "controlado").every((x) => x.status === 409 || x.status === 503), `${nombre}: respuestas controladas`).toBe(true);
  expect(rec, `${nombre}: el pool no se recuperó`).toBe(true); expect(despues.activas, `${nombre}: conexiones con consulta en curso tras asentar`).toBe(0);
}

describe("API-18E §2: programaciones concurrentes (MariaDB real, pool de 15, cola de 50)", () => {
  it("calentamiento (next dev compila las rutas en el primer uso)", async () => { const s = await nueva(); expect((await programar(s)).tipo).toBe("ok"); }, 5 * 60_000);
  for (const n of TAMANOS) {
    it(`PC.${n} ${n} programaciones simultáneas de la misma fecha`, async () => { await caso(`${n} programaciones`, n, false); }, 20 * 60_000);
  }
  for (const n of TAMANOS) {
    it(`PC.${n}m ${n} programaciones + 10 vinculaciones + cancelaciones simultáneas`, async () => { await caso(`${n} programaciones mixtas`, n, true); }, 20 * 60_000);
  }
  for (const n of TAMANOS) {
    it(`PC.${n}g ${n} programaciones con la guarda PS-H07 real y cancelaciones sobre las mismas órdenes`, async () => { await caso(`${n} programaciones con guarda y cancelaciones`, n, true, true); }, 20 * 60_000);
  }
  // El efecto de la instantánea transaccional: otro escritor ajeno a la serialización (alta manual, importación) confirma el MISMO código que esta transacción va a proponer, DESPUÉS de que ella empezó. La transacción no lo ve; el
  // INSERT choca con `uq_plan` y el siguiente candidato debe partir del número que chocó (no repetir el mismo). Resultado exigido: plan creado con el número siguiente, el del escritor ajeno intacto, sin duplicados ni excepción.
  it("PC.col un escritor ajeno confirma el código que la transacción iba a usar: progresa al siguiente sin duplicar", async () => {
    const s = await nueva(); const sol = (await ctx.rows("SELECT cliente_id, fecha_solicitada FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id = ?", [empresaId, s.id]))[0];
    const fecha = new Date(sol.fecha_solicitada).toISOString().slice(0, 10); const prefijo = `PLAN-${fecha.replace(/-/g, "")}-`;
    const maximo = async () => (await ctx.rows("SELECT codigo FROM tms_planes_viaje WHERE empresa_id = ? AND codigo LIKE ?", [empresaId, `${prefijo}%`])).reduce((m, r) => Math.max(m, Number(String(r.codigo).match(/-(\d+)$/)?.[1] ?? 0)), 0);
    let ajeno = ""; let disparos = 0;
    const guarda = guardaEquivalente(async () => {
      if (disparos++ === 0) { ajeno = `${prefijo}${String((await maximo()) + 1).padStart(3, "0")}`;
        await ctx.db.query("INSERT INTO tms_planes_viaje (empresa_id, codigo, cliente_id, fecha_plan, referencia_cliente, estado) VALUES (?, ?, ?, ?, ?, 'Programado')", [empresaId, ajeno, Number(sol.cliente_id), fecha, `ajeno-${s.ref}`]); }
    });
    const aviso = vi.spyOn(console, "warn");
    const r = await programarSolicitud(empresaId, s.id, s.version, "ops.lab", perfil, guarda);
    const colision = aviso.mock.calls.some((c) => String(c[0]).includes("colisión de uq_plan")); aviso.mockRestore();
    const propio = (await ctx.rows("SELECT p.codigo FROM tms_planes_viaje p JOIN tms_solicitudes_cliente x ON x.plan_id = p.id AND x.empresa_id = p.empresa_id WHERE x.empresa_id = ? AND x.id = ?", [empresaId, s.id]))[0]?.codigo;
    const dup = await ctx.rows("SELECT codigo, COUNT(*) c FROM tms_planes_viaje WHERE empresa_id = ? GROUP BY codigo HAVING c > 1", [empresaId]);
    console.log(`[PC] colisión: resultado=${JSON.stringify(r)} ajeno=${ajeno} propio=${propio} guardaLlamadas=${disparos} rutaDeColision=${colision} duplicados=${dup.length}`);
    expect(r).toMatchObject({ ok: true }); expect(propio).toBeTruthy(); expect(propio).not.toBe(ajeno); expect(dup.length).toBe(0);
    expect(Number(String(propio).match(/-(\d+)$/)?.[1])).toBeGreaterThan(Number(ajeno.match(/-(\d+)$/)?.[1]));
    expect((await ctx.rows("SELECT 1 FROM tms_planes_viaje WHERE empresa_id = ? AND codigo = ?", [empresaId, ajeno])).length).toBe(1);
  }, 5 * 60_000);
  it("PC.fin tras las ráfagas ninguna conexión de la app conserva una consulta en curso y los bloqueos de filas se liberaron", async () => {
    const c = await asentarConexiones(); console.log(`[PC] conexiones de la app al final=${JSON.stringify(c)}`); expect(c.activas).toBe(0);
    const [{ n }] = await ctx.rows("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? FOR UPDATE", [empresaId]) as [{ n: number }]; expect(Number(n)).toBeGreaterThan(0);   // si una transacción retuviera bloqueos, esta lectura con bloqueo agotaría la espera
  }, 120_000);
});
