// API-18D — límite de vinculaciones SIMULTÁNEAS por proceso. Causa (medida en CI): `link()` retiene UNA conexión del pool durante toda la vinculación (GET_LOCK por orden) y, dentro, pide OTRA (la lectura transaccional de la orden
// y el alta de la solicitud del TMS usan el pool). Con ≥ `connectionLimit` vinculaciones a la vez (la vía rápida las lanza una por POST), todas las conexiones quedan retenidas por vinculaciones que esperan su segunda conexión:
// ninguna avanza, el POST vence a los 20 s con 503 y las conexiones NO se liberan (el pool queda atascado hasta reiniciar). Acotando las vinculaciones simultáneas a la MITAD del pool (menos un margen) siempre sobran conexiones para
// la segunda petición. No cambia el tamaño del pool, ni la cola, ni la semántica de vincular; la espera ocurre EN MEMORIA (sin retener ninguna conexión). Un exceso de espera lanza LinkBusyError (el trabajo queda PENDING para el trabajador).
export class LinkBusyError extends Error { constructor(readonly reason: 'QUEUE_FULL' | 'WAIT_TIMEOUT' = 'QUEUE_FULL') { super('LINK_BUSY'); this.name = 'LinkBusyError'; } }
export type LinkSlots = { run<T>(fn: () => Promise<T>): Promise<T>; stats(): { active: number; waiting: number; max: number; maxWaiting: number; maxWaitMs: number } };

/**
 * API-18E (§3) — la espera por un hueco está ACOTADA en cantidad (`maxWaiting`) y en TIEMPO (`maxWaitMs`). Un solicitante que agota el plazo sale de la cola SIN ocupar nunca un hueco y recibe LinkBusyError('WAIT_TIMEOUT'): no se ejecuta
 * después de que su llamador ya desistió. Nada de esto toca datos persistidos: el trabajo de vinculación sigue PENDING en la tabla de reintentos y el trabajador lo recupera (lease + fencing, sin duplicar solicitudes); la excepción
 * solo evita trabajo huérfano en memoria. El hueco se libera siempre (`finally`) aunque la tarea falle o lance de forma síncrona. El plazo debe ser MENOR que el de la vía rápida (20 s) para que el POST no espere por algo que ya venció.
 */
export function createLinkSlots(max: number, maxWaiting = 1000, maxWaitMs = 10_000): LinkSlots {
  if (!Number.isInteger(max) || max < 1) throw new Error('max inválido');
  if (!Number.isInteger(maxWaiting) || maxWaiting < 0) throw new Error('maxWaiting inválido');
  if (!Number.isFinite(maxWaitMs) || maxWaitMs < 1) throw new Error('maxWaitMs inválido');
  let active = 0; const queue: Array<{ resume: () => void }> = [];
  const next = () => { const w = queue.shift(); if (w) w.resume(); else active--; };
  async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) {
      if (queue.length >= maxWaiting) throw new LinkBusyError('QUEUE_FULL');
      await new Promise<void>((resolve, reject) => {   // el hueco se traspasa sin liberar `active` (evita adelantamientos)
        const entry = { resume: () => { clearTimeout(timer); resolve(); } };
        const timer = setTimeout(() => { const i = queue.indexOf(entry); if (i >= 0) { queue.splice(i, 1); reject(new LinkBusyError('WAIT_TIMEOUT')); } }, maxWaitMs);
        queue.push(entry);
      });
    } else active++;
    try { return await fn(); } finally { next(); }
  }
  return { run, stats: () => ({ active, waiting: queue.length, max, maxWaiting, maxWaitMs }) };
}

/** Por omisión 4 (con `connectionLimit` 15: ≤ 8 conexiones usadas por vinculaciones, ≥ 7 libres para peticiones y el trabajador). Compartido por TODO el proceso (varias instancias del vinculador, recargas de desarrollo). */
export const DEFAULT_LINK_SLOTS = 4;
const KEY = Symbol.for('novalvion.pricesmart.linkslots');
export function sharedLinkSlots(): LinkSlots {
  const g = globalThis as unknown as Record<symbol, LinkSlots | undefined>;
  return (g[KEY] ??= createLinkSlots(DEFAULT_LINK_SLOTS));
}
