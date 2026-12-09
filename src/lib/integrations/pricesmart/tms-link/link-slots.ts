// API-18D — límite de vinculaciones SIMULTÁNEAS por proceso. Causa (medida en CI): `link()` retiene UNA conexión del pool durante toda la vinculación (GET_LOCK por orden) y, dentro, pide OTRA (la lectura transaccional de la orden
// y el alta de la solicitud del TMS usan el pool). Con ≥ `connectionLimit` vinculaciones a la vez (la vía rápida las lanza una por POST), todas las conexiones quedan retenidas por vinculaciones que esperan su segunda conexión:
// ninguna avanza, el POST vence a los 20 s con 503 y las conexiones NO se liberan (el pool queda atascado hasta reiniciar). Acotando las vinculaciones simultáneas a la MITAD del pool (menos un margen) siempre sobran conexiones para
// la segunda petición. No cambia el tamaño del pool, ni la cola, ni la semántica de vincular; la espera ocurre EN MEMORIA (sin retener ninguna conexión). Un exceso de espera lanza LinkBusyError (el trabajo queda PENDING para el trabajador).
export class LinkBusyError extends Error { constructor() { super('LINK_BUSY'); this.name = 'LinkBusyError'; } }
export type LinkSlots = { run<T>(fn: () => Promise<T>): Promise<T>; stats(): { active: number; waiting: number; max: number; maxWaiting: number } };

export function createLinkSlots(max: number, maxWaiting = 1000): LinkSlots {
  if (!Number.isInteger(max) || max < 1) throw new Error('max inválido');
  let active = 0; const queue: Array<() => void> = [];
  const next = () => { const w = queue.shift(); if (w) w(); else active--; };
  async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) {
      if (queue.length >= maxWaiting) throw new LinkBusyError();
      await new Promise<void>((resolve) => queue.push(resolve));   // el hueco se traspasa sin liberar `active` (evita adelantamientos)
    } else active++;
    try { return await fn(); } finally { next(); }
  }
  return { run, stats: () => ({ active, waiting: queue.length, max, maxWaiting }) };
}

/** Por omisión 4 (con `connectionLimit` 15: ≤ 8 conexiones usadas por vinculaciones, ≥ 7 libres para peticiones y el trabajador). Compartido por TODO el proceso (varias instancias del vinculador, recargas de desarrollo). */
export const DEFAULT_LINK_SLOTS = 4;
const KEY = Symbol.for('novalvion.pricesmart.linkslots');
export function sharedLinkSlots(): LinkSlots {
  const g = globalThis as unknown as Record<symbol, LinkSlots | undefined>;
  return (g[KEY] ??= createLinkSlots(DEFAULT_LINK_SLOTS));
}
