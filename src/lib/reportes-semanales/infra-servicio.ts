import type { Pool, PoolConnection } from "mysql2/promise";
import { aplicarLimitesSesion, restablecerLimitesSesion } from "@/lib/db-limites";

/**
 * REP-SEM-06 (F4b) — infraestructura de transacciones para los servicios de tarifas (misma disciplina que `borradores.ts`: READ COMMITTED + bloqueos explícitos, reintento ×2 en
 * deadlock/1020 —MariaDB ≥ 11.6.2—, lectura en instantánea de solo lectura, esquema incompleto ⇒ «no disponible» y nunca 500, y la conexión nunca vuelve al pool alterada).
 * Es una copia deliberada y pequeña: no se refactoriza `borradores.ts` (fuera de alcance, ya verificado).
 */
export type PoolInfra = Pick<Pool, "getConnection">;
export const errnoDe = (e: unknown): number | undefined => (e as { errno?: number } | null)?.errno;
export const esDuplicado = (e: unknown) => errnoDe(e) === 1062;
export const esReintentable = (e: unknown) => { const n = errnoDe(e); return n === 1213 || n === 1020; };
export const esEsquemaIncompleto = (e: unknown) => { const n = errnoDe(e); return n === 1146 || n === 1054 || n === 1176 || n === 1072; };

export async function transaccion<T>(pool: PoolInfra, noDisponible: () => T, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  for (let intento = 0; ; intento++) {
    const conn = await pool.getConnection();
    let aplicadas: string[] = [];
    let limpia = true;
    try {
      aplicadas = await aplicarLimitesSesion(conn, 15_000);
      await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.query("START TRANSACTION");
      try {
        const r = await fn(conn);
        await conn.query("COMMIT");
        return r;
      } catch (e) {
        try { await conn.query("ROLLBACK"); } catch { limpia = false; }
        throw e;
      }
    } catch (e) {
      if (esReintentable(e) && intento < 2) continue;
      if (esEsquemaIncompleto(e)) return noDisponible();
      throw e;
    } finally {
      try { if (limpia) limpia = await restablecerLimitesSesion(conn, aplicadas); } catch { limpia = false; }
      if (limpia) conn.release(); else conn.destroy();
    }
  }
}

export async function lectura<T>(pool: PoolInfra, noDisponible: () => T, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  let aplicadas: string[] = [];
  let limpia = true;
  let abierta = false;
  try {
    aplicadas = await aplicarLimitesSesion(conn, 15_000, { soloLectura: true });
    await conn.query("START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT");
    abierta = true;
    return await fn(conn);
  } catch (e) {
    if (esEsquemaIncompleto(e)) return noDisponible();
    throw e;
  } finally {
    try { if (abierta) await conn.query("ROLLBACK"); } catch { limpia = false; }
    try { if (limpia) limpia = await restablecerLimitesSesion(conn, aplicadas); } catch { limpia = false; }
    if (limpia) conn.release(); else conn.destroy();
  }
}
