// PRICESMART CIERRE-03 — contención REAL del reclamo de la outbox (causa raíz del fallo intermitente de `F7c` en `pricesmart-flow.e2e.ts`).
// Varios despachadores reclaman a la vez sobre las MISMAS filas mientras otra conexión (la administrativa de la prueba) adelanta vencimientos, contra MariaDB 11.8.9 real y la cuenta de worker de mínimo privilegio.
// Contrato que se exige: NINGUNA llamada a `runOnce` rechaza por contención transitoria del motor (`ER_LOCK_DEADLOCK`, `ER_CHECKREAD`) — el almacén la reintenta en una transacción NUEVA —, y al final cada orden
// queda con EXACTAMENTE una solicitud y su outbox DONE (ni duplicados ni pérdidas). La aserción NO se relaja: si algo rechaza, la prueba lista el código y el subcódigo del controlador.
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPool } from "@/lib/db";
import { sandboxPool } from "@/lib/sandbox-db";
import { mariaDbOrderRepository } from "../../../src/lib/integrations/pricesmart/mariadb-repository";
import { labContract } from "../../../src/lib/integrations/pricesmart/lab-demo/contract";
import { labCipher } from "../../../src/lib/integrations/pricesmart/lab-demo/lab-crypto";
import { createLinkRetry } from "../../../src/lib/integrations/pricesmart/tms-link/link-retry";
import { createTmsLinker } from "../../../src/lib/integrations/pricesmart/tms-link/tms-link";
import { createLinkOutboxHandler } from "../../../src/lib/integrations/pricesmart/tms-link/outbox-link-handler";
import { OutboxDispatcher, type OutboxPolicy } from "../../../src/lib/integrations/pricesmart/outbox";
import { mariaDbOutboxStore } from "../../../src/lib/integrations/pricesmart/outbox-mariadb";
import { runCooperatively, type Stop } from "./cooperative-stop";
import { connect, empresas, labKey, post, scopeFull, uid, type Key, type Row } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
const schema = String(process.env.DB_NAME); const workerUser = String(process.env.PS_DEMO_WORKER_USER);
const raws: mysql.Pool[] = [];
const store = () => {
  const raw = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: workerUser, password: process.env.PS06A_WORKER_PASSWORD, database: schema, connectionLimit: 4 });
  raws.push(raw); return mariaDbOutboxStore(sandboxPool(raw), { schema, workerUser });
};
const POLICY: OutboxPolicy = { batchSize: 100, leaseMs: 5000, maxAttempts: 20, backoffBaseMs: 1, backoffMaxMs: 1 };
let handler: ReturnType<typeof createLinkOutboxHandler>;

beforeAll(async () => {
  ctx = await connect();
  const pool = getPool();
  const repository = mariaDbOrderRepository(pool, { schema, runtimeUser: String(process.env.DB_USER), cipher: labCipher(labKey), contract: labContract });
  const linker = createTmsLinker({ pool, schema, repository }); const retry = createLinkRetry({ pool, schema, linker });
  handler = createLinkOutboxHandler({ pool, schema, retry, linker });
});
// Limpieza SIEMPRE (también si una prueba falla): cada cierre es independiente para que un fallo no deje conexiones ni despachadores vivos.
afterAll(async () => { for (const r of raws) await r.end().catch(() => undefined); await ctx.db.end().catch(() => undefined); });

const hex = async (id: string, key: Key = "a") => String((await ctx.rows("SELECT HEX(id) h FROM ps_api01_orders WHERE tenant_id = ? AND client_id = ? AND external_order_id = ?", [scopeFull(key).tenantId, scopeFull(key).clientId, Buffer.from(id)]))[0]?.h);
const open = async (ids: string[]) => { let n = 0; for (const id of ids) n += (await ctx.rows("SELECT status FROM ps_api01_outbox WHERE order_id = UNHEX(?)", [await hex(id)])).filter((o: Row) => o.status === "PENDING" || o.status === "LEASED").length; return n; };
const solicitudes = (id: string) => ctx.count("SELECT COUNT(*) n FROM tms_solicitudes_cliente WHERE empresa_id = ? AND referencia_cliente = ?", [empresas.a.empresaId, id]);
// Adelanta vencimientos con la conexión administrativa (REPEATABLE READ) cruzándose con los reclamos; los errores de ESTE UPDATE administrativo no son el objeto de la prueba (se ignoran y se reintenta en la siguiente vuelta).
const dueNowQuiet = async (ids: string[]) => {   // igual que `dueNow` de pricesmart-flow.e2e.ts: adelanta la outbox Y el trabajo de vinculación (si no, el reintento del trabajo queda en el futuro y el evento agota intentos)
  for (const id of ids) { const h = await hex(id); try {
    await ctx.db.query("UPDATE ps_api01_outbox SET next_attempt_at = UTC_TIMESTAMP(6) WHERE order_id = UNHEX(?) AND status = 'PENDING'", [h]);
    await ctx.db.query("UPDATE ps_api13_link_jobs SET next_attempt_at = UTC_TIMESTAMP(6) WHERE order_id = UNHEX(?) AND status = 'PENDING' AND lease_until IS NULL", [h]);
  } catch { /* contención del lado administrativo */ } }
};
async function withoutMapping<T>(fn: () => Promise<T>): Promise<T> {
  const s = scopeFull("a"); const saved = await ctx.rows("SELECT * FROM ps_api12_tms_mapping WHERE tenant_id = ? AND client_id = ?", [s.tenantId, s.clientId]);
  await ctx.db.query("DELETE FROM ps_api12_tms_mapping WHERE tenant_id = ? AND client_id = ?", [s.tenantId, s.clientId]);
  try { return await fn(); } finally {
    for (const m of saved as Row[]) await ctx.db.query("INSERT INTO ps_api12_tms_mapping (environment, tenant_id, client_id, integration_id, empresa_id, tms_cliente_id, tms_usuario_cliente_id, pickup_place, dropoff_place) VALUES (?,?,?,?,?,?,?,?,?)",
      [m.environment, m.tenant_id, m.client_id, m.integration_id, m.empresa_id, m.tms_cliente_id, m.tms_usuario_cliente_id, m.pickup_place, m.dropoff_place]);
  }
}
const DISPATCHERS = 6; const ROUNDS = 8; const ORDERS = 8;

describe("PRICESMART CIERRE-03 contención del reclamo de la outbox (MariaDB real)", () => {
  it(`${DISPATCHERS} despachadores simultáneos × ${ROUNDS} rondas × ${ORDERS} órdenes: ningún runOnce rechaza por contención transitoria; una solicitud por orden; todo DONE`, async () => {
    const rejected: string[] = []; const all: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const ids = Array.from({ length: ORDERS }, () => uid()); all.push(...ids);
      await withoutMapping(async () => { for (const id of ids) expect((await post("a", id)).status).toBe(202); });
      await dueNowQuiet(ids);
      // F-C03-03: parada COOPERATIVA (ver cooperative-stop.ts, con prueba unitaria): un fallo detiene a los demás y se espera a TODAS las tareas (despachadores y escritor administrativo) antes de continuar.
      const dispatchers = Array.from({ length: DISPATCHERS }, () => new OutboxDispatcher(store(), handler as never, POLICY));
      await runCooperatively(dispatchers.map((d) => async (s: Stop) => {
        for (const deadline = Date.now() + 25000; !s.stopped && Date.now() < deadline;) {   // hasta que la ronda termine (cota de tiempo, no de vueltas: un reintento del almacén no debe truncar el trabajo)
          try { await d.runOnce(); } catch (e) { const x = e as { code?: string; driverCode?: string; stage?: string }; rejected.push(`${x.code}/${x.driverCode ?? "-"}@${x.stage ?? "-"}`); }
          if (!(await open(ids))) return; await new Promise((r) => setTimeout(r, 5)); await dueNowQuiet(ids);
        }
      }), async (s: Stop) => { while (!s.stopped) { await dueNowQuiet(ids); await new Promise((r) => setTimeout(r, 2)); } });
    }
    const histogram = Object.entries(rejected.reduce<Record<string, number>>((m, k) => { m[k] = (m[k] ?? 0) + 1; return m; }, {})).map(([k, n]) => `${k}×${n}`);
    expect(histogram, `runOnce rechazó por contención: ${histogram.join(", ")}`).toEqual([]);
    // Terminación y exactitud (si algún reclamo rechazó, la ronda puede quedar abierta; aquí se exige el resultado final correcto).
    for (const id of all) { const n = await solicitudes(id); expect(n, `${id}: outbox=${JSON.stringify(await ctx.rows("SELECT order_version v, status, attempts FROM ps_api01_outbox WHERE order_id = UNHEX(?)", [await hex(id)]))}`).toBe(1); }
    // F-C03-03: la ausencia de PENDING/LEASED NO basta (REVIEW también es terminal y sería un fallo): cada evento esperado debe estar en DONE.
    const notDone: string[] = [];
    for (const id of all) { const rows = await ctx.rows("SELECT order_version v, status FROM ps_api01_outbox WHERE order_id = UNHEX(?)", [await hex(id)]); if (rows.length === 0 || rows.some((o: Row) => o.status !== "DONE")) notDone.push(`${id}:${JSON.stringify(rows)}`); }
    expect(notDone, `eventos de outbox que no están en DONE: ${notDone.join(" | ")}`).toEqual([]);
    expect(await open(all)).toBe(0);
  }, 110000);
});
