import { describe, expect, it } from 'vitest';
import { LinkBusyError, createLinkSlots, sharedLinkSlots } from './link-slots';

// API-18D — reproducción DETERMINISTA de la inanición del pool: cada vinculación retiene una conexión (A) y pide otra (B) mientras la retiene (como `link()` + `crearSolicitudCliente`).
function fakePool(capacity: number) {
  let free = capacity; const queue: Array<() => void> = [];
  const acquire = () => new Promise<void>((resolve) => { if (free > 0) { free--; resolve(); } else queue.push(resolve); });
  const release = () => { const w = queue.shift(); if (w) w(); else free++; };
  return { acquire, release, state: () => ({ free, waiting: queue.length }) };
}
const vincular = async (pool: ReturnType<typeof fakePool>) => { await pool.acquire(); try { await new Promise((r) => setTimeout(r, 1)); await pool.acquire(); try { await new Promise((r) => setTimeout(r, 1)); } finally { pool.release(); } } finally { pool.release(); } };
const conPlazo = <T>(p: Promise<T>, ms: number) => Promise.race([p.then(() => 'terminó' as const), new Promise<'ATASCADO'>((r) => setTimeout(() => r('ATASCADO'), ms))]);

describe('inanición del pool por conexión anidada', () => {
  it('SIN límite: con ≥ capacidad de vinculaciones simultáneas todas retienen la primera conexión y esperan la segunda (nadie avanza; las conexiones no se liberan)', async () => {
    const pool = fakePool(4);
    expect(await conPlazo(Promise.all(Array.from({ length: 8 }, () => vincular(pool))), 300)).toBe('ATASCADO');
    expect(pool.state().free).toBe(0);   // el pool quedó vacío: ni siquiera una petición de lectura podría entrar
  });
  it('CON el límite (max ≤ la mitad del pool): las 8 vinculaciones terminan y el pool regresa completo', async () => {
    const pool = fakePool(4); const slots = createLinkSlots(2);
    expect(await conPlazo(Promise.all(Array.from({ length: 8 }, () => slots.run(() => vincular(pool)))), 2000)).toBe('terminó');
    expect(pool.state()).toEqual({ free: 4, waiting: 0 }); expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
  });
});

describe('createLinkSlots', () => {
  it('nunca excede el máximo simultáneo, respeta el orden de llegada y libera el hueco aunque la tarea falle', async () => {
    const slots = createLinkSlots(2); let activo = 0; let pico = 0; const orden: number[] = [];
    const tarea = (i: number, falla = false) => slots.run(async () => { orden.push(i); activo++; pico = Math.max(pico, activo); await new Promise((r) => setTimeout(r, 5)); activo--; if (falla) throw new Error('x'); return i; });
    const res = await Promise.allSettled([tarea(1), tarea(2, true), tarea(3), tarea(4), tarea(5)]);
    expect(pico).toBe(2); expect(orden).toEqual([1, 2, 3, 4, 5]); expect(res.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
    expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
  });
  it('si la cola de espera se llena lanza LinkBusyError (sin retener nada) y el resto sigue', async () => {
    const slots = createLinkSlots(1, 1); let soltar!: () => void; const bloqueada = slots.run(() => new Promise<void>((r) => { soltar = r; }));
    const espera = slots.run(async () => 'ok'); await expect(slots.run(async () => 'x')).rejects.toBeInstanceOf(LinkBusyError);
    soltar(); await bloqueada; expect(await espera).toBe('ok'); expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
  });
  it('parámetros inválidos y límite compartido del proceso (4 por omisión: con un pool de 15, ≤ 8 conexiones de vinculación)', () => {
    expect(() => createLinkSlots(0)).toThrow(); expect(sharedLinkSlots()).toBe(sharedLinkSlots()); expect(sharedLinkSlots().stats().max).toBe(4);
  });
});

describe('API-18E §3: plazo máximo de espera y liberación', () => {
  it('quien agota el plazo sale de la cola SIN ocupar un hueco y no se ejecuta después; el titular y el siguiente siguen normales', async () => {
    const slots = createLinkSlots(1, 10, 30); let soltar!: () => void; let ejecutado = false;
    const titular = slots.run(() => new Promise<void>((r) => { soltar = r; }));
    const impaciente = slots.run(async () => { ejecutado = true; });
    await expect(impaciente).rejects.toMatchObject({ name: 'LinkBusyError', reason: 'WAIT_TIMEOUT' });
    expect(slots.stats()).toMatchObject({ active: 1, waiting: 0 });
    soltar(); await titular; await new Promise((r) => setTimeout(r, 40));
    expect(ejecutado).toBe(false); expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
    expect(await slots.run(async () => 'libre')).toBe('libre');   // el hueco no quedó retenido
  });
  it('un hueco traspasado cancela el temporizador (no hay rechazo tardío) y el orden de llegada se conserva con esperas vencidas en medio', async () => {
    const slots = createLinkSlots(1, 10, 50); const orden: string[] = []; let soltar!: () => void;
    const titular = slots.run(() => new Promise<void>((r) => { soltar = r; }));
    const a = slots.run(async () => { orden.push('a'); }); const b = slots.run(async () => { orden.push('b'); });
    soltar(); await Promise.all([titular, a, b]); await new Promise((r) => setTimeout(r, 80));
    expect(orden).toEqual(['a', 'b']); expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
  });
  it('libera el hueco si la tarea lanza de forma SÍNCRONA o rechaza, y la cola llena sigue lanzando LinkBusyError("QUEUE_FULL")', async () => {
    const slots = createLinkSlots(1, 1);
    await expect(slots.run((() => { throw new Error('síncrono'); }) as () => Promise<never>)).rejects.toThrow('síncrono');
    await expect(slots.run(async () => { throw new Error('async'); })).rejects.toThrow('async');
    expect(slots.stats()).toMatchObject({ active: 0, waiting: 0 });
    let soltar!: () => void; const t = slots.run(() => new Promise<void>((r) => { soltar = r; })); const e = slots.run(async () => 1);
    await expect(slots.run(async () => 2)).rejects.toMatchObject({ reason: 'QUEUE_FULL' }); soltar(); await t; await e;
  });
  it('parámetros inválidos del plazo y de la cola', () => { expect(() => createLinkSlots(1, -1)).toThrow(); expect(() => createLinkSlots(1, 1, 0)).toThrow(); expect(sharedLinkSlots().stats().maxWaitMs).toBe(10_000); });
});
