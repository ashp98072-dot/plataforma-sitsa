// API-18E (§2) — PROGRAMACIONES CONCURRENTES contra MariaDB 11.8.9 real. Reproduce y acredita la corrección de la adquisición ANIDADA de conexiones de `programarSolicitud`:
// cada programación retenía una conexión del pool con su transacción y pedía OTRA al pool (`asegurarCodigoPlanUnico` usaba `query()`); con más programaciones simultáneas que conexiones (15) todas esperaban una conexión que
// solo otra programación podía liberar → bloqueo permanente. Esta prueba lanza N programaciones a la vez (15, 25, 50) usando el MISMO pool de 15 conexiones/cola de 50 de la aplicación (`getPool()`), con y sin operaciones
// simultáneas de vinculación (POST) y cancelación (HTTP), y comprueba: ausencia de bloqueo (plazo máximo), ningún plan duplicado, integridad (plan ↔ solicitud ↔ auditoría), liberación de conexiones y recuperación posterior.
// Nunca reintenta un COMMIT incierto (lo cubre la prueba unitaria); aquí solo se observan resultados. Datos ficticios; laboratorio desechable.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db";
import { programarSolicitud } from "@/lib/tms/solicitudes-cliente-operaciones";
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
const estadoPool = () => { const p = (getPool() as unknown as { pool: { _allConnections: { length: number }; _freeConnections: { length: number }; _connectionQueue: { length: number } } }).pool; return { total: p._allConnections.length, libres: p._freeConnections.length, enCola: p._connectionQueue.length }; };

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
async function programar(s: Sol): Promise<Salida> {
  const limite = new Promise<Salida>((r) => setTimeout(() => r({ tipo: "bloqueo" }), PLAZO_MS));
  const real: Promise<Salida> = programarSolicitud(empresaId, s.id, s.version, "ops.lab", perfil, null).then(
    (r): Salida => (r.ok ? { tipo: "ok" } : { tipo: "controlado", status: r.status }),
    (e): Salida => ({ tipo: "excepcion", error: `${(e as { code?: string }).code ?? "?"}: ${String((e as Error).message).slice(0, 120)}` }));
  return Promise.race([real, limite]);
}
const cuenta = (xs: string[]) => { const m: Record<string, number> = {}; for (const x of xs) m[x] = (m[x] ?? 0) + 1; return m; };

async function caso(nombre: string, n: number, mixto: boolean) {
  const sols = await preparar(n); const ids = sols.map((s) => s.id); const antes = estadoPool(); const t0 = Date.now();
  // Operaciones simultáneas ajenas a las programaciones: nuevas vinculaciones (POST) y cancelaciones de OTRAS órdenes ya vinculadas (todas por HTTP, contra el pool de la app).
  const extra: Promise<unknown>[] = [];
  let cancelables: Sol[] = [];
  if (mixto) { cancelables = await preparar(Math.min(10, n)); for (const c of cancelables) extra.push(cancel("a", c.ref)); for (let i = 0; i < 10; i++) extra.push(post("a", uid())); }
  const salidas = await Promise.all([...sols.map(programar), ...extra].map((p) => Promise.resolve(p))) as unknown[];
  const prog = salidas.slice(0, n) as Salida[]; const otras = salidas.slice(n) as { status?: number }[];
  const ms = Date.now() - t0; const bloqueadas = prog.filter((x) => x.tipo === "bloqueo").length;
  await sleep(500); const despues = estadoPool();
  const lista = ids.join(",");
  const planes = await ctx.rows(`SELECT p.codigo, p.id FROM tms_planes_viaje p JOIN tms_solicitudes_cliente s ON s.plan_id = p.id AND s.empresa_id = p.empresa_id WHERE s.empresa_id = ? AND s.id IN (${lista})`, [empresaId]);
  const dup = await ctx.rows(`SELECT codigo, COUNT(*) c FROM tms_planes_viaje WHERE empresa_id = ? GROUP BY codigo HAVING c > 1`, [empresaId]);
  const programadas = Number((await ctx.rows(`SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND id IN (${lista}) AND estado = 'PROGRAMADA' AND plan_id IS NOT NULL`, [empresaId]))[0].n);
  const auditorias = Number((await ctx.rows(`SELECT COUNT(*) n FROM auditoria WHERE empresa_id = ? AND accion = 'programar_solicitud_cliente' AND (${ids.map(() => "detalle LIKE ?").join(" OR ")})`, [empresaId, ...ids.map((i) => `Solicitud #${i} %`)]))[0].n);
  const okN = prog.filter((x) => x.tipo === "ok").length;
  // Recuperación: tras la ráfaga el pool debe atender 20 consultas simultáneas sin esperar indefinidamente y sin conexiones retenidas.
  const tr = Date.now(); const rec = await Promise.race([Promise.all(Array.from({ length: 20 }, () => getPool().query("SELECT 1"))).then(() => true), sleep(15_000).then(() => false)]); const recMs = Date.now() - tr;
  const fila: Row = { caso: nombre, n, mixto, ms, resultados: cuenta(prog.map((x) => (x.tipo === "controlado" ? `controlado-${x.status}` : x.tipo))), excepciones: prog.filter((x) => x.tipo === "excepcion").map((x) => x.error).slice(0, 3), bloqueadas,
    programadas, planes: planes.length, codigosDuplicados: dup.length, auditorias, otrasOperaciones: cuenta(otras.map((o) => String(o.status))), poolAntes: antes, poolDespues: despues, recuperacionMs: recMs, recuperado: rec };
  resultados.push(fila); console.log(`[PC] ${JSON.stringify(fila)}`);
  writeFileSync(path.join(SALIDA, "programacion-concurrente.json"), JSON.stringify({ generado: new Date().toISOString(), aviso: "Laboratorio sintético; no certifica producción.", resultados }, null, 1));
  expect(bloqueadas, `${nombre}: programaciones sin terminar en ${PLAZO_MS} ms (bloqueo del pool)`).toBe(0);
  expect(prog.filter((x) => x.tipo === "excepcion").map((x) => x.error), `${nombre}: excepciones sin tratar`).toEqual([]);
  expect(dup.length, `${nombre}: códigos de plan duplicados`).toBe(0);
  expect(programadas).toBe(okN); expect(planes.length).toBe(okN); expect(auditorias).toBe(okN);
  expect(new Set(planes.map((p) => p.id)).size).toBe(okN);
  expect(okN, `${nombre}: debe programarse al menos la mitad de las solicitudes`).toBeGreaterThanOrEqual(Math.ceil(n / 2));
  expect(rec, `${nombre}: el pool no se recuperó`).toBe(true); expect(despues.enCola).toBe(0); expect(despues.libres).toBe(despues.total);
}

describe("API-18E §2: programaciones concurrentes (MariaDB real, pool de 15, cola de 50)", () => {
  it("calentamiento (next dev compila las rutas en el primer uso)", async () => { const s = await nueva(); expect((await programar(s)).tipo).toBe("ok"); }, 5 * 60_000);
  for (const n of TAMANOS) {
    it(`PC.${n} ${n} programaciones simultáneas de la misma fecha`, async () => { await caso(`${n} programaciones`, n, false); }, 20 * 60_000);
  }
  for (const n of TAMANOS) {
    it(`PC.${n}m ${n} programaciones + 10 vinculaciones + cancelaciones simultáneas`, async () => { await caso(`${n} programaciones mixtas`, n, true); }, 20 * 60_000);
  }
  it("PC.fin la base no conserva transacciones abiertas tras las ráfagas", async () => {
    let abiertas = -1; for (let i = 0; i < 40; i++) { abiertas = Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.INNODB_TRX WHERE trx_mysql_thread_id <> CONNECTION_ID()"))[0].n); if (abiertas === 0) break; await sleep(500); }
    console.log(`[PC] transacciones InnoDB abiertas al final=${abiertas}`); expect(abiertas).toBe(0);
  });
});
