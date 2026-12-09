import { describe, expect, it, vi } from 'vitest';
import { createLinkRetry, opaqueOrder, safeCause, startLinkWorker, type LinkDiagnostic } from './link-retry';

// API-18D — diagnóstico SEGURO de los fallos de la vía rápida: fase + causa segura + orden derivada; nunca el mensaje crudo ni el identificador real; y el error NO se oculta.
const SCHEMA = 'sandbox_api02_abc123';
const SCOPE = { environment: 'sandbox' as const, tenantId: 7, clientId: 1, integrationId: 'pricesmart' };
const SECRETO = 'PEDIDO-SECRETO-12345';
const claimRow = { environment: Buffer.from('sandbox'), tenant_id: 7, client_id: 1, integration_id: Buffer.from('pricesmart'), order_id: Buffer.alloc(16, 1), external_order_id: Buffer.from(SECRETO), attempts: 1 };

function fakePool(executeImpl: (sql: string) => Promise<unknown>) {
  const conn = { query: vi.fn(async () => [[]]), execute: vi.fn(async (sql: string) => (/^\s*SELECT/i.test(sql) ? [[claimRow]] : [{ affectedRows: 1 }])), release: vi.fn(), destroy: vi.fn() };
  return { pool: { execute: vi.fn(executeImpl), getConnection: vi.fn(async () => conn) } as never, conn };
}
const linker = { link: vi.fn(async () => ({ state: 'LINKED' }) as never) };

describe('causa segura y orden derivada', () => {
  it('prioriza el código MariaDB, luego errno, la cola del pool y el nombre; nunca el mensaje', () => {
    expect(safeCause({ code: 'ER_CHECKREAD', message: "Record has changed in table 'x' VALORES" })).toBe('ER_CHECKREAD');
    expect(safeCause({ errno: 1213 })).toBe('errno 1213');
    expect(safeCause(new Error('Queue limit reached.'))).toBe('POOL_QUEUE_LIMIT');
    expect(safeCause(new TypeError('contiene SELECT * FROM t WHERE nombre = "Ana"'))).toBe('TypeError');
    expect(safeCause(new Error('No se pudo conectar a la base sandbox.'))).toBe('SANDBOX_CONNECT_FAILED');
    expect(safeCause(new Error('No se pudo verificar la identidad de la base sandbox.'))).toBe('SANDBOX_IDENTITY_FAILED');
    expect(safeCause(new Error('Too many connections'))).toBe('TOO_MANY_CONNECTIONS');
    expect(safeCause({ code: 'con espacios y datos personales' })).toBe('ERROR');
    expect(safeCause(null)).toBe('ERROR');
  });
  it('el identificador de la orden se deriva (12 hex), es estable y no contiene el real', () => {
    const o = opaqueOrder(SECRETO); expect(o).toMatch(/^[0-9a-f]{12}$/); expect(o).toBe(opaqueOrder(SECRETO)); expect(o).not.toContain('SECRETO');
  });
});

describe('createLinkRetry: observar sin ocultar', () => {
  const run = async (failOn: RegExp, error: unknown) => {
    const out: LinkDiagnostic[] = []; let used = false;
    const { pool } = fakePool(async (sql) => { if (!used && failOn.test(sql)) { used = true; throw error; } return [{ affectedRows: 1 }]; });
    const retry = createLinkRetry({ pool, schema: SCHEMA, linker, policy: { baseDelayMs: 0 }, diagnostic: (d) => out.push(d) });
    return { out, retry };
  };
  it('falla el encolado: diagnóstico fase enqueue y el MISMO error sale', async () => {
    const err = new Error('Queue limit reached.'); const { out, retry } = await run(/INSERT IGNORE/, err);
    await expect(retry.attemptNow(SCOPE, SECRETO)).rejects.toBe(err);
    expect(out).toEqual([{ event: 'link-failure', phase: 'enqueue', cause: 'POOL_QUEUE_LIMIT', order: opaqueOrder(SECRETO), worker: 'inline' }]);
  });
  it('falla el alta de «STARTED» tras reclamar: fase attempt-started con el intento (el trabajo queda con lease)', async () => {
    const err = Object.assign(new Error('x'), { code: 'ER_LOCK_DEADLOCK' }); const { out, retry } = await run(/INSERT INTO .*ps_api13_link_attempts/, err);
    await expect(retry.attemptNow(SCOPE, SECRETO)).rejects.toBe(err);
    expect(out).toHaveLength(1); expect(out[0]).toMatchObject({ phase: 'attempt-started', cause: 'ER_LOCK_DEADLOCK', attempt: 1, order: opaqueOrder(SECRETO) });
  });
  it('falla el cierre DESPUÉS de vincular: fase close; la vinculación ya ocurrió (idempotente al reprocesar)', async () => {
    const err = new Error('Queue limit reached.'); const { out, retry } = await run(/UPDATE .*ps_api13_link_jobs`? SET status=/, err);
    await expect(retry.attemptNow(SCOPE, SECRETO)).rejects.toBe(err);
    expect(linker.link).toHaveBeenCalled(); expect(out.map((d) => d.phase)).toEqual(['close']); expect(out[0].cause).toBe('POOL_QUEUE_LIMIT');
  });
  it('NINGÚN diagnóstico contiene el identificador real, SQL ni mensajes crudos', async () => {
    const { out, retry } = await run(/INSERT INTO .*ps_api13_link_attempts/, new Error(`fallo con ${SECRETO} y SELECT * FROM personas`));
    await retry.attemptNow(SCOPE, SECRETO).catch(() => undefined);
    const texto = JSON.stringify(out); expect(texto).not.toContain(SECRETO); expect(texto).not.toMatch(/SELECT|personas|fallo con/);
  });
  it('un error del vinculador (link) también se registra y se clasifica como antes (reintento con límite)', async () => {
    const out: LinkDiagnostic[] = []; const { pool } = fakePool(async () => [{ affectedRows: 1 }]);
    const retry = createLinkRetry({ pool, schema: SCHEMA, linker: { link: async () => { throw Object.assign(new Error('x'), { code: 'ER_CHECKREAD' }); } }, diagnostic: (d) => out.push(d) });
    const r = await retry.attemptNow(SCOPE, SECRETO);
    expect(out.map((d) => d.phase)).toEqual(['link']); expect(out[0].cause).toBe('ER_CHECKREAD'); expect(r[0]).toMatchObject({ outcome: 'ERROR', status: 'PENDING' });
  });
});

describe('startLinkWorker', () => {
  it('un ciclo que falla ya no se traga en silencio: se registra la fase worker-cycle (sin detalle) y el trabajador sigue', async () => {
    vi.useFakeTimers(); try {
      delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('novalvion.pricesmart.linkworker')];
      const out: LinkDiagnostic[] = []; const runOnce = vi.fn(async () => { throw Object.assign(new Error('Queue limit reached.'), {}); });
      startLinkWorker({ runOnce }, 1000, (d) => out.push(d));
      await vi.advanceTimersByTimeAsync(1100); await vi.advanceTimersByTimeAsync(1100);
      expect(out.length).toBeGreaterThanOrEqual(2); expect(out[0]).toMatchObject({ phase: 'worker-cycle', cause: 'POOL_QUEUE_LIMIT' });
    } finally { vi.useRealTimers(); delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for('novalvion.pricesmart.linkworker')]; }
  });
});
