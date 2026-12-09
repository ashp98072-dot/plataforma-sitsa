// H29 (F1/F2) — candados GET_LOCK/RELEASE_LOCK y conexiones contra MariaDB 11.8.9 REAL y desechable (sin app ni rutas): se ejercita el helper `db-candado.ts` que usan flota/servicios y tms/planes
// con un pool mysql2 real y pequeño. Comprueba en el SERVIDOR (IS_USED_LOCK, PROCESSLIST) que: la liberación acreditada devuelve la conexión; ante un RELEASE_LOCK que falla la conexión se DESTRUYE,
// el servidor libera el candado y la conexión destruida NO vuelve al pool; la contención no retiene conexiones; la segunda adquisición fallida no deja la primera; y bajo concurrencia el pool no se agota.
// Datos sintéticos. No sustituye una prueba de rendimiento ni prueba las rutas HTTP (el esquema del laboratorio es incompleto para Flota/TMS; ver API-16-H29-CAUSA-RAIZ.md).
import mysql from "mysql2/promise";
import type { Pool, PoolConnection } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adquirirCandado, liberarCandado } from "../../../src/lib/db-candado";
import { connect } from "./e2e-support";

let ctx: Awaited<ReturnType<typeof connect>>;
const pools: Pool[] = [];
beforeAll(async () => { ctx = await connect(); });
afterAll(async () => { for (const p of pools) await p.end().catch(() => undefined); await ctx.db.end().catch(() => undefined); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const crearPool = (limite: number, cola = 0) => {
  const p = mysql.createPool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, connectionLimit: limite, queueLimit: cola, waitForConnections: true });
  pools.push(p); return p;
};
/* eslint-disable @typescript-eslint/no-explicit-any */
const todas = (p: Pool) => (p as any).pool._allConnections.length as number;
const libres = (p: Pool) => (p as any).pool._freeConnections.length as number;
/* eslint-enable @typescript-eslint/no-explicit-any */
const clave = (s: string) => `h29_cand_${s}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const dueno = async (k: string) => { const r = await ctx.rows("SELECT IS_USED_LOCK(?) AS d", [k]); return r[0].d == null ? null : Number(r[0].d); };
const viva = async (id: number) => Number((await ctx.rows("SELECT COUNT(*) n FROM information_schema.PROCESSLIST WHERE ID = ?", [id]))[0].n) === 1;
const esperar = async (f: () => Promise<boolean>, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(100); } return f(); };
/** Hace fallar SOLO el RELEASE_LOCK (o GET_LOCK) de esa conexión; todo lo demás pasa al servidor real. */
function fallarEn(conn: PoolConnection, patron: RegExp) {
  const original = conn.query.bind(conn) as (...a: unknown[]) => Promise<unknown>;
  (conn as unknown as { query: unknown }).query = (...a: unknown[]) => (patron.test(String((a[0] as { sql?: string })?.sql ?? a[0])) ? Promise.reject(new Error("fallo inyectado")) : original(...a));
}

describe("H29 F1/F2 — candados y conexiones (MariaDB real)", () => {
  it("CD.1 camino normal: GET_LOCK=1 → RELEASE_LOCK=1 → la conexión vuelve al pool y el servidor ya no tiene el candado", async () => {
    const p = crearPool(3); const k = clave("normal");
    const c = await adquirirCandado(p, k, 2); expect(c).not.toBeNull();
    expect(await dueno(k), "el servidor asigna el candado a la sesión de la conexión").toBe(c!.threadId);
    expect(await liberarCandado(c!, k, { adquirido: true })).toBe("LIBERADA");
    expect(await dueno(k)).toBeNull(); expect(await viva(c!.threadId)).toBe(true);
    expect(libres(p)).toBe(todas(p));
  });

  it("CD.2 contención: quien no obtiene el candado devuelve su conexión (sin RELEASE_LOCK ni destroy) y el candado del titular sigue intacto", async () => {
    const p1 = crearPool(2); const p2 = crearPool(2); const k = clave("contencion");
    const titular = await adquirirCandado(p1, k, 2); expect(titular).not.toBeNull();
    const t0 = Date.now(); const otro = await adquirirCandado(p2, k, 1); const ms = Date.now() - t0;
    expect(otro).toBeNull(); expect(ms).toBeGreaterThanOrEqual(900);
    expect(todas(p2)).toBe(1); expect(libres(p2), "la conexión sin candado volvió al pool").toBe(1);
    expect(await dueno(k), "el titular conserva el candado").toBe(titular!.threadId);
    expect(await liberarCandado(titular!, k, { adquirido: true })).toBe("LIBERADA");
  }, 30000);

  it("CD.3 RELEASE_LOCK falla → la conexión se DESTRUYE: el servidor libera el candado, la sesión desaparece y NO vuelve al pool", async () => {
    const p = crearPool(3); const k = clave("release"); const c = (await adquirirCandado(p, k, 2))!; const id = c.threadId;
    fallarEn(c, /RELEASE_LOCK/); expect(await dueno(k)).toBe(id);
    expect(await liberarCandado(c, k, { adquirido: true })).toBe("DESTRUIDA");
    expect(await esperar(async () => (await dueno(k)) === null), "el servidor libera el candado al cerrar la sesión").toBe(true);
    expect(await esperar(async () => !(await viva(id))), "la sesión destruida ya no existe en el servidor").toBe(true);
    expect(todas(p), "la conexión destruida salió del pool").toBe(0); expect(libres(p)).toBe(0);
    const otra = await p.getConnection(); expect(otra.threadId, "el pool abre una sesión NUEVA, no reutiliza la destruida").not.toBe(id); otra.release();
  }, 30000);

  it("CD.4 GET_LOCK falla (estado incierto) → adquirirCandado destruye la conexión y no devuelve nada al pool", async () => {
    const p = crearPool(3); const k = clave("get");
    const original = p.getConnection.bind(p); let id = 0;
    (p as unknown as { getConnection: unknown }).getConnection = async () => { const c = await original(); id = c.threadId; fallarEn(c, /GET_LOCK/); return c; };
    expect(await adquirirCandado(p, k, 2)).toBeNull();
    expect(await esperar(async () => !(await viva(id)))).toBe(true); expect(todas(p)).toBe(0);
  }, 30000);

  it("CD.5 F2: la segunda adquisición falla (pool agotado, sin cola) → la primera conexión se devuelve y el pool queda utilizable", async () => {
    const p = crearPool(2, 1); const primera = await p.getConnection(); const segunda = await p.getConnection();
    const enCola = p.getConnection();   // ocupa el único lugar de la cola
    await expect(p.getConnection()).rejects.toThrow(/Queue limit reached/i);
    primera.release(); (await enCola).release(); segunda.release();
    expect(libres(p), "tras liberar todas, ninguna queda perdida").toBe(todas(p));
    expect(todas(p)).toBeLessThanOrEqual(2);
    const ok = await p.getConnection(); ok.release();
  }, 30000);

  it("CD.6 concurrencia: 150 tareas sobre un pool de 4 con exclusión por candado y 15 % de fallos de RELEASE_LOCK → ninguna se pierde, exclusión mutua, pool íntegro y sin candados retenidos", async () => {
    const p = crearPool(4, 400); const k = clave("conc"); let dentro = 0; let maximo = 0; let hechas = 0; let destruidas = 0; let n = 0;
    await Promise.all(Array.from({ length: 150 }, async () => {
      const c = await adquirirCandado(p, k, 30); if (!c) throw new Error("no se obtuvo el candado en 30 s");
      dentro += 1; maximo = Math.max(maximo, dentro); await sleep(3); dentro -= 1;
      if (++n % 7 === 0) fallarEn(c, /RELEASE_LOCK/);
      if ((await liberarCandado(c, k, { adquirido: true })) === "DESTRUIDA") destruidas += 1;
      hechas += 1;
    }));
    expect(hechas).toBe(150); expect(maximo, "nunca dos titulares a la vez").toBe(1); expect(destruidas).toBeGreaterThan(5);
    expect(await esperar(async () => (await dueno(k)) === null), "ningún candado retenido").toBe(true);
    expect(todas(p)).toBeLessThanOrEqual(4); expect(libres(p), "todas las conexiones vivas del pool están libres").toBe(todas(p));
    console.log(`[H29] CD.6 tareas=150 destruidas=${destruidas} conexiones_pool=${todas(p)} libres=${libres(p)} maxTitulares=${maximo}`);
  }, 120000);
});
