// API-18D (E) — AUDITORÍA por medición de las operaciones de PriceSmart sobre UNA MISMA orden en paralelo (patrón equivalente a PS-H07: un bloqueo de lectura `SELECT … FOR UPDATE` que espera a otra transacción y,
// con `innodb_snapshot_isolation=ON` de MariaDB 11.8, puede abortar con ER_CHECKREAD). Se lanzan N solicitudes IDÉNTICAS a la vez (cancelaciones repetidas, reenvíos del mismo POST, POST + cancelación) SIN reintentos
// automáticos y se registran los códigos HTTP, los 5xx y los indicios de ER_CHECKREAD/deadlock en el servidor (tachado). Solo mide y comprueba integridad; el veredicto se publica con las cifras (no se oculta ningún 5xx).
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancel, connect, empresas, post, scopeFull, uid, type Row } from "./e2e-support";

const RONDAS = Number(process.env.PS_CO_RONDAS ?? 10); const CONC = Number(process.env.PS_CO_CONC ?? 12);
const SALIDA = path.join(process.cwd(), process.env.PS_CAP_SALIDA ?? "ps-capacidad");
const logApp = path.join(String(process.env.PS_DEMO_RUNDIR), "next.log"); const tam = () => (existsSync(logApp) ? statSync(logApp).size : 0);
const logDesde = (o: number) => (existsSync(logApp) ? readFileSync(logApp).subarray(o).toString("utf8") : "").replace(/\x1b\[[0-9;]*m/g, "").replace(/((?:cookie|authorization|x-lab-evidence|password|secret|token)["']?\s*[:=]\s*)[^\s,;"']+/gi, "$1[TACHADO]");
let ctx: Awaited<ReturnType<typeof connect>>; const s = scopeFull("a");
beforeAll(async () => { ctx = await connect(); mkdirSync(SALIDA, { recursive: true }); });
afterAll(async () => { await ctx.db.end().catch(() => undefined); });
const cuenta = (xs: number[]) => { const m: Record<string, number> = {}; for (const x of xs) m[String(x)] = (m[String(x)] ?? 0) + 1; return m; };
const filas = async (id: string) => Number((await ctx.rows("SELECT COUNT(*) n FROM ps_api01_orders WHERE tenant_id = ? AND client_id = ? AND external_order_id = ?", [s.tenantId, s.clientId, Buffer.from(id)]))[0].n);
const resultados: Row[] = [];

async function ronda(caso: string, lanzar: (id: string) => Promise<{ status: number; json: Row }[]>, prepara?: (id: string) => Promise<void>) {
  const estados: number[] = []; const codigos: Record<string, number> = {}; let checkread = 0; let deadlock = 0; let duplicadas = 0;
  for (let r = 0; r < RONDAS; r++) {
    const id = uid(); if (prepara) await prepara(id); const o = tam(); const res = await lanzar(id);
    for (const x of res) { estados.push(x.status); if (x.status >= 500) { const c = String((x.json as { code?: unknown }).code ?? "?"); codigos[`${x.status}:${c}`] = (codigos[`${x.status}:${c}`] ?? 0) + 1; } }
    await new Promise((q) => setTimeout(q, 150)); const lg = logDesde(o); checkread += (lg.match(/ER_CHECKREAD/g) ?? []).length; deadlock += (lg.match(/ER_LOCK_DEADLOCK/g) ?? []).length;
    if ((await filas(id)) > 1) duplicadas++;
  }
  const fila: Row = { caso, rondas: RONDAS, concurrencia: CONC, solicitudes: estados.length, estados: cuenta(estados), cincos: estados.filter((x) => x >= 500).length, codigos5xx: codigos, indiciosER_CHECKREAD: checkread, indiciosDeadlock: deadlock, ordenesDuplicadas: duplicadas };
  resultados.push(fila); console.log(`[CO] ${JSON.stringify(fila)}`); expect(duplicadas, `${caso}: órdenes duplicadas`).toBe(0); expect(fila.cincos, `${caso}: 5xx ${JSON.stringify(codigos)} (con ER_CHECKREAD=${checkread}, deadlock=${deadlock})`).toBe(0);
  writeFileSync(path.join(SALIDA, "concurrencia-orden.json"), JSON.stringify({ generado: new Date().toISOString(), aviso: "Auditoría por medición, laboratorio sintético, `next dev`; no certifica producción.", resultados }, null, 1));
}

describe("API-18D E: operaciones concurrentes sobre una misma orden (sin reintentos)", () => {
  it("calentamiento de rutas (next dev compila en el primer uso)", async () => { const id = uid(); expect((await post("a", id)).status).toBe(202); await cancel("a", id); });
  it("CO.1 cancelaciones idénticas simultáneas", async () => { await ronda("cancelaciones idénticas", (id) => Promise.all(Array.from({ length: CONC }, () => cancel("a", id))), async (id) => { expect((await post("a", id)).status).toBe(202); }); }, 20 * 60_000);
  it("CO.2 reenvíos idénticos del POST simultáneos (misma orden nueva)", async () => { await ronda("POST idénticos", (id) => Promise.all(Array.from({ length: CONC }, () => post("a", id)))); }, 20 * 60_000);
  it("CO.3 POST repetido y cancelación simultáneos sobre una orden existente", async () => { await ronda("POST + cancelación", (id) => Promise.all([...Array.from({ length: CONC / 2 }, () => post("a", id)), ...Array.from({ length: CONC / 2 }, () => cancel("a", id))]), async (id) => { expect((await post("a", id)).status).toBe(202); }); }, 20 * 60_000);
  void empresas;
});
