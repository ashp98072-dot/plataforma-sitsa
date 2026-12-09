import { describe, expect, it, vi } from 'vitest';
import { OrderApplication } from './service';
import { PersistenceError } from './mariadb-repository';
import { OrderError } from './contracts';
import type { OrderRepository, StoredOrder, Transaction } from './ports';

// API-18D — repetición ACOTADA en una transacción NUEVA solo tras contención del motor (ER_CHECKREAD / interbloqueo); nunca tras un COMMIT incierto ni por espera de bloqueo agotada.
const principal = { environment: 'sandbox', tenantId: 1, clientId: 2, integrationId: 'PriceSmart', originClubReference: 'Club-A', scopes: ['orders:create', 'orders:read', 'orders:cancel'] };
const order: StoredOrder = { id: '11111111-1111-4111-8111-111111111111', input: { schemaVersion: 'api01-draft-1', externalOrderId: 'Order-A', originClubReference: 'Club-A' }, inputHash: 'a'.repeat(64), state: 'RECEIVED', version: 1, correlationId: '11111111-1111-4111-8111-111111111111',
  receivedAt: '2026-11-02T12:00:00.000Z', receipt: { externalOrderId: 'Order-A', provisionalStatus: 'RECEIVED', processingStatus: 'PENDING', version: 1, correlationId: 'c' }, cancellationHash: null, cancellationReason: null, cancellationReceipt: null, tmsLinked: false };
const tx = () => ({ findForUpdate: vi.fn(async () => structuredClone(order)), appendAudit: vi.fn(async () => undefined), insert: vi.fn(), save: vi.fn(async () => undefined), appendEvent: vi.fn(), enqueue: vi.fn() }) as unknown as Transaction;
function app(failures: unknown[]) {
  const identity = vi.fn(async () => principal); let n = 0;
  const repository: OrderRepository = { runAtomic: vi.fn(async (_s, action) => { const f = failures[n++]; if (f) throw f; return { value: await action(tx()), durability: 'DURABLE' } as never; }) };
  return { application: new OrderApplication({ resolve: identity }, repository), identity, repository };
}
const contention = (code: string) => new PersistenceError('RETRYABLE', code);

describe('contención del motor en las operaciones de órdenes', () => {
  it('una lectura que choca con una escritura concurrente (ER_CHECKREAD) se repite en una transacción nueva y la identidad NO se vuelve a resolver', async () => {
    const a = app([contention('ER_CHECKREAD')]); const r = await a.application.get('Order-A');
    expect(r.value.externalOrderId).toBe('Order-A'); expect(a.repository.runAtomic).toHaveBeenCalledTimes(2); expect(a.identity).toHaveBeenCalledTimes(1);
  });
  it('el interbloqueo también; se rinde tras 3 intentos con UNAVAILABLE (no se oculta)', async () => {
    const ok = app([contention('ER_LOCK_DEADLOCK'), contention('ER_LOCK_DEADLOCK')]); await ok.application.get('Order-A'); expect(ok.repository.runAtomic).toHaveBeenCalledTimes(3);
    const mal = app([contention('ER_CHECKREAD'), contention('ER_CHECKREAD'), contention('ER_CHECKREAD')]);
    await expect(mal.application.get('Order-A')).rejects.toMatchObject({ code: 'UNAVAILABLE' }); expect(mal.repository.runAtomic).toHaveBeenCalledTimes(3);
  });
  it('NUNCA se repite tras un COMMIT de resultado incierto, una espera de bloqueo agotada ni un error genérico', async () => {
    for (const f of [new PersistenceError('COMMIT_UNKNOWN'), new PersistenceError('RETRYABLE', 'ER_LOCK_WAIT_TIMEOUT'), new PersistenceError('UNAVAILABLE'), new Error('otro')]) {
      const a = app([f]); await expect(a.application.get('Order-A')).rejects.toBeInstanceOf(OrderError); expect(a.repository.runAtomic).toHaveBeenCalledTimes(1);
    }
  });
  it('la cancelación idéntica que perdió la carrera repite y devuelve el recibo original (idempotente: una sola cancelación efectiva)', async () => {
    const a = app([contention('ER_CHECKREAD')]); const body = new TextEncoder().encode(JSON.stringify({ reason: 'ORIGIN_REQUEST' }));
    const r = await a.application.requestCancellation('Order-A', body); expect(r.value.provisionalStatus).toBe('CANCELLATION_REQUESTED'); expect(a.repository.runAtomic).toHaveBeenCalledTimes(2); expect(a.identity).toHaveBeenCalledTimes(1);
  });
});
