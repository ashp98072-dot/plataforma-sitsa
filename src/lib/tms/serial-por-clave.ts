// API-18E (§2) — serialización EN MEMORIA por clave (p. ej. una empresa) con espera ACOTADA en cantidad y en tiempo. Sirve para que las programaciones de UNA empresa en este proceso no compitan por el mismo código de plan
// (leen el máximo y todas proponen el mismo número): la espera ocurre ANTES de pedir ninguna conexión, así que nunca retiene una del pool. NO sustituye al UNIQUE `uq_plan` (única garantía entre procesos): solo evita la tormenta de
// colisiones. Quien agota el plazo o llega con la cola llena recibe `SerialOcupadoError` sin haber tocado la base de datos.
export class SerialOcupadoError extends Error { constructor(readonly reason: 'QUEUE_FULL' | 'WAIT_TIMEOUT') { super('SERIAL_BUSY'); this.name = 'SerialOcupadoError'; } }
type Entrada = { resume: () => void };
export function createSerialPorClave(maxWaiting = 200, maxWaitMs = 15_000) {
  const estado = new Map<string, { activo: boolean; cola: Entrada[] }>();
  async function run<T>(clave: string | number, fn: () => Promise<T>): Promise<T> {
    const k = String(clave); let e = estado.get(k); if (!e) { e = { activo: false, cola: [] }; estado.set(k, e); }
    const cur = e;
    if (cur.activo) {
      if (cur.cola.length >= maxWaiting) throw new SerialOcupadoError('QUEUE_FULL');
      await new Promise<void>((resolve, reject) => {   // el turno se traspasa sin soltar `activo` (sin adelantamientos)
        const entrada: Entrada = { resume: () => { clearTimeout(timer); resolve(); } };
        const timer = setTimeout(() => { const i = cur.cola.indexOf(entrada); if (i >= 0) { cur.cola.splice(i, 1); reject(new SerialOcupadoError('WAIT_TIMEOUT')); } }, maxWaitMs);
        cur.cola.push(entrada);
      });
    } else cur.activo = true;
    try { return await fn(); } finally { const sig = cur.cola.shift(); if (sig) sig.resume(); else { cur.activo = false; if (estado.get(k) === cur) estado.delete(k); } }
  }
  return { run, stats: () => ({ claves: estado.size, esperando: [...estado.values()].reduce((a, v) => a + v.cola.length, 0), maxWaiting, maxWaitMs }) };
}
const KEY = Symbol.for('novalvion.tms.programar.serial');
/** Compartido por TODO el proceso (recargas de desarrollo incluidas). */
export function serialProgramacion() { const g = globalThis as unknown as Record<symbol, ReturnType<typeof createSerialPorClave> | undefined>; return (g[KEY] ??= createSerialPorClave()); }
