import { describe, expect, it } from 'vitest';
import { runCooperatively } from '../../../../scripts/ci/pricesmart-demo/cooperative-stop';

// F-C03-03: si una tarea falla, las demás reciben la señal y TERMINAN antes de que `runCooperatively` devuelva (nada queda vivo al cerrar conexiones).
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
describe('CIERRE-03 F-C03-03: parada cooperativa de despachadores', () => {
  it('un despachador que rechaza detiene a los demás y al ruido de fondo; se espera a todos antes de relanzar el error', async () => {
    const alive = new Set<string>(); const loop = (name: string, failAt?: number) => async (s: { stopped: boolean }) => {
      alive.add(name); try { for (let i = 0; !s.stopped; i++) { await sleep(5); if (i === failAt) throw new Error(`falla ${name}`); } await sleep(20); } finally { alive.delete(name); }
    };
    await expect(runCooperatively([loop('a', 3), loop('b'), loop('c')], loop('ruido'))).rejects.toThrow('falla a');
    expect([...alive]).toEqual([]);   // ninguna tarea sigue viva cuando se devuelve el control
  });
  it('sin fallos termina cuando terminan todas las tareas y detiene el ruido de fondo', async () => {
    let noiseAlive = true; await runCooperatively([async () => { await sleep(10); }], async (s) => { while (!s.stopped) await sleep(2); noiseAlive = false; });
    expect(noiseAlive).toBe(false);
  });
  it('conserva el PRIMER error aunque varias tareas fallen', async () => {
    await expect(runCooperatively([async () => { await sleep(1); throw new Error('primero'); }, async () => { await sleep(30); throw new Error('segundo'); }])).rejects.toThrow('primero');
  });
});
