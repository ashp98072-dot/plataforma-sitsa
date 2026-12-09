import { describe, expect, it, vi } from 'vitest';
import { createTmsLinker } from './tms-link';

// API-18E (§5) — `noteCancellation` ante un COMMIT de resultado INCIERTO. Un error del COMMIT (aunque su código sea transitorio: deadlock, ER_CHECKREAD, espera de bloqueo) NO se reintenta: la transacción pudo haberse
// confirmado y repetirla relee el vínculo, ve la constancia y no hace nada, o —peor— oculta que el resultado se desconoce; el error llega al consumidor del outbox, que lo reintenta como evento completo (idempotente).
const scope = { environment: 'sandbox' as const, tenantId: 1, clientId: 1, integrationId: 'pricesmart-lab' };
type Opts = { failCommit?: string; failSelectOnce?: string; failSelectAlways?: string; failAudit?: string; constanciaPrevia?: boolean; failRollback?: boolean };
function montar(o: Opts = {}) {
  const log: string[] = []; let selects = 0; let destruida = 0; let liberada = 0;
  const err = (code: string) => Object.assign(new Error(code), { code });
  const conn = {
    beginTransaction: async () => { log.push('begin'); },
    execute: async (sql: string) => {
      if (String(sql).includes('FOR UPDATE')) { selects++; log.push('select'); if (o.failSelectAlways) throw err(o.failSelectAlways); if (o.failSelectOnce && selects === 1) throw err(o.failSelectOnce); return [[{ cancellation_requested_at: o.constanciaPrevia ? new Date() : null }]]; }
      log.push('update'); return [{ affectedRows: 1 }];
    },
    commit: async () => { log.push('commit'); if (o.failCommit) throw err(o.failCommit); },
    rollback: async () => { log.push('rollback'); if (o.failRollback) throw err('PROTOCOL_CONNECTION_LOST'); },
    release: () => { liberada++; }, destroy: () => { destruida++; },
  };
  const pool = { execute: vi.fn(async () => [[{ empresa_id: 1, solicitud_id: 7, order_id: Buffer.alloc(16, 1) }]]), getConnection: vi.fn(async () => conn) };
  const auditTx = vi.fn(async () => { if (o.failAudit) throw err(o.failAudit); });
  const linker = createTmsLinker({ pool: pool as never, schema: 'sandbox_api02_x', repository: {} as never, auditTx: auditTx as never });
  return { linker, log, pool, auditTx, estado: () => ({ destruida, liberada }) };
}
const n = (log: string[], x: string) => log.filter((l) => l === x).length;

describe('noteCancellation — resultado incierto del COMMIT y contención previa al COMMIT', () => {
  it('un COMMIT que falla NO se reintenta, sea cual sea el código (también los transitorios): un solo begin, un solo commit, una sola auditoría y el error llega al llamador', async () => {
    for (const code of ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_WAIT_TIMEOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_UNKNOWN']) {
      const m = montar({ failCommit: code });
      await expect(m.linker.noteCancellation(scope, 'PS-1'), code).rejects.toMatchObject({ code });
      expect(n(m.log, 'begin'), code).toBe(1); expect(n(m.log, 'commit'), code).toBe(1); expect(m.auditTx, code).toHaveBeenCalledTimes(1); expect(m.pool.getConnection, code).toHaveBeenCalledTimes(1);
    }
  });
  it('tras un COMMIT fallido la conexión no se devuelve rota al pool: si el rollback también falla se destruye', async () => {
    const m = montar({ failCommit: 'PROTOCOL_CONNECTION_LOST', failRollback: true });
    await expect(m.linker.noteCancellation(scope, 'PS-1')).rejects.toMatchObject({ code: 'PROTOCOL_CONNECTION_LOST' });
    expect(m.estado()).toEqual({ destruida: 1, liberada: 0 });
  });
  it('ER_CHECKREAD / deadlock ANTES del COMMIT (nada escrito) sí se reintenta en una transacción NUEVA y termina bien', async () => {
    const m = montar({ failSelectOnce: 'ER_CHECKREAD' });
    await expect(m.linker.noteCancellation(scope, 'PS-1')).resolves.toBeUndefined();
    expect(n(m.log, 'begin')).toBe(2); expect(n(m.log, 'commit')).toBe(1); expect(m.pool.getConnection).toHaveBeenCalledTimes(2);
  });
  it('la contención previa al COMMIT está acotada a 5 intentos y luego propaga el error; un error ajeno a la contención no se reintenta', async () => {
    const a = montar({ failSelectAlways: 'ER_LOCK_DEADLOCK' }); await expect(a.linker.noteCancellation(scope, 'PS-1')).rejects.toMatchObject({ code: 'ER_LOCK_DEADLOCK' }); expect(n(a.log, 'begin')).toBe(5); expect(n(a.log, 'commit')).toBe(0);
    const b = montar({ failSelectAlways: 'ER_NO_SUCH_TABLE' }); await expect(b.linker.noteCancellation(scope, 'PS-1')).rejects.toMatchObject({ code: 'ER_NO_SUCH_TABLE' }); expect(n(b.log, 'begin')).toBe(1);
  });
  it('si la auditoría falla, TODO se revierte sin commit y sin reintento local (el consumidor reintenta); con constancia previa no se audita de nuevo', async () => {
    const f = montar({ failAudit: 'ER_AUDIT' }); await expect(f.linker.noteCancellation(scope, 'PS-1')).rejects.toMatchObject({ code: 'ER_AUDIT' });
    expect(n(f.log, 'rollback')).toBe(1); expect(n(f.log, 'commit')).toBe(0); expect(n(f.log, 'begin')).toBe(1);
    const p = montar({ constanciaPrevia: true }); await p.linker.noteCancellation(scope, 'PS-1'); expect(p.auditTx).not.toHaveBeenCalled(); expect(n(p.log, 'update')).toBe(0); expect(n(p.log, 'commit')).toBe(1);
  });
});
