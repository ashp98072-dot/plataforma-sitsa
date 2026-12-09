import { describe, expect, it } from 'vitest';
import type { Pool } from 'mysql2/promise';
import { reconocerVinculacionTx } from './reconocimiento';

// PRICESMART-CIERRE-02 (H13) — «Reconocer» transaccional con dobles de conexión: la auditoría va en la MISMA transacción y su fallo revierte el reconocimiento.
// La prueba contra MariaDB 11.8.9 real (cuenta restringida de la aplicación, concurrencia) está en scripts/ci/pricesmart-demo/operacion-homologacion.e2e.ts.
type Lock = { ack_at: unknown; reconocible: number } | null;
function fakePool(opts: { lock?: Lock; affected?: number; failOnce?: string; failAlways?: string; failCommit?: string } = {}) {
  const log: string[] = []; let fails = 0;
  const conn = {
    beginTransaction: async () => { log.push('begin'); },
    execute: async (sql: string) => {
      if (opts.failAlways && /FOR UPDATE/.test(sql)) throw Object.assign(new Error(opts.failAlways), { code: opts.failAlways });
      if (opts.failOnce && fails === 0 && /FOR UPDATE/.test(sql)) { fails++; throw Object.assign(new Error(opts.failOnce), { code: opts.failOnce }); }
      if (/FOR UPDATE/.test(sql)) { log.push('lock'); return [opts.lock === undefined ? [{ ack_at: null, reconocible: 1 }] : opts.lock ? [opts.lock] : [], []]; }
      if (/^\s*UPDATE/.test(sql)) { log.push('update'); return [{ affectedRows: opts.affected ?? 1 }, []]; }
      throw new Error(`SQL inesperado: ${sql}`);
    },
    commit: async () => { log.push('commit'); if (opts.failCommit) throw Object.assign(new Error(opts.failCommit), { code: opts.failCommit }); }, rollback: async () => { log.push('rollback'); },
    release: () => { log.push('release'); }, destroy: () => { log.push('destroy'); },
  };
  return { pool: { getConnection: async () => conn } as unknown as Pool, log };
}
const base = { empresaId: 7, orderIdHex: 'ab'.repeat(16), usuario: 'ops.uno', contexto: '[PriceSmart homologación · homolog-test1]' };
const schema = 'sandbox_api02_homolog_test1';

describe('CIERRE-02 H13 — reconocimiento transaccional', () => {
  it('marca y audita en UNA transacción (bloqueo → update → auditoría → commit) con el contexto de la compuerta', async () => {
    const { pool, log } = fakePool(); const audits: Array<{ detalle?: string; empresaId?: number | null; usuario?: string | null }> = [];
    expect(await reconocerVinculacionTx({ pool, schema, auditTx: async (_c, a) => { log.push('audit'); audits.push(a); } }, base)).toBe('OK');
    expect(log).toEqual(['begin', 'lock', 'update', 'audit', 'commit', 'release']);
    expect(audits).toHaveLength(1); expect(audits[0]).toMatchObject({ empresaId: 7, usuario: 'ops.uno' }); expect(audits[0].detalle).toContain('[PriceSmart homologación · homolog-test1]');
  });
  it('si la AUDITORÍA falla, se revierte (rollback, sin commit) y el error se propaga: no queda reconocimiento sin constancia', async () => {
    const { pool, log } = fakePool();
    await expect(reconocerVinculacionTx({ pool, schema, auditTx: async () => { throw Object.assign(new Error('fallo de auditoría'), { code: 'ER_TABLEACCESS_DENIED_ERROR' }); } }, base)).rejects.toThrow('fallo de auditoría');
    expect(log).toEqual(['begin', 'lock', 'update', 'rollback', 'release']); expect(log).not.toContain('commit');
  });
  it('si empieza una restauración entre la comprobación y la confirmación (antesDeConfirmar=false), se REVIERTE todo y devuelve BLOQUEADA; true → confirma', async () => {
    const a = fakePool(); let llamadas = 0;
    expect(await reconocerVinculacionTx({ pool: a.pool, schema, auditTx: async () => { a.log.push('audit'); }, antesDeConfirmar: () => { llamadas++; return false; } }, base)).toBe('BLOQUEADA');
    expect(a.log).toEqual(['begin', 'lock', 'update', 'audit', 'rollback', 'release']); expect(llamadas).toBe(1);
    const b = fakePool();
    expect(await reconocerVinculacionTx({ pool: b.pool, schema, auditTx: async () => undefined, antesDeConfirmar: async () => true }, base)).toBe('OK'); expect(b.log).toContain('commit');
  });
  it('ya reconocida → YA_RECONOCIDA sin escribir ni auditar; inexistente o de otra empresa → NO_ENCONTRADA; no reconocible → NO_ENCONTRADA', async () => {
    const noAudit = async () => { throw new Error('no debe auditar'); };
    for (const [lock, esperado] of [[{ ack_at: '2026-12-01 10:00:00', reconocible: 1 }, 'YA_RECONOCIDA'], [null, 'NO_ENCONTRADA'], [{ ack_at: null, reconocible: 0 }, 'NO_ENCONTRADA']] as const) {
      const { pool, log } = fakePool({ lock });
      expect(await reconocerVinculacionTx({ pool, schema, auditTx: noAudit }, base)).toBe(esperado);
      expect(log).not.toContain('update'); expect(log).toContain('rollback'); expect(log).not.toContain('commit');
    }
  });
  it('carrera perdida en el UPDATE (0 filas) → YA_RECONOCIDA y rollback', async () => {
    const { pool, log } = fakePool({ affected: 0 });
    expect(await reconocerVinculacionTx({ pool, schema, auditTx: async () => { throw new Error('no debe auditar'); } }, base)).toBe('YA_RECONOCIDA');
    expect(log).toContain('rollback'); expect(log).not.toContain('commit');
  });
  it('bloqueo del motor: reintento ACOTADO (deadlock una vez → OK); un error persistente se propaga tras 5 intentos; otros errores no se reintentan', async () => {
    const a = fakePool({ failOnce: 'ER_LOCK_DEADLOCK' }); expect(await reconocerVinculacionTx({ pool: a.pool, schema, auditTx: async () => undefined }, base)).toBe('OK');
    const b = fakePool({ failAlways: 'ER_LOCK_WAIT_TIMEOUT' }); await expect(reconocerVinculacionTx({ pool: b.pool, schema, auditTx: async () => undefined }, base)).rejects.toThrow();
    expect(b.log.filter((x) => x === 'begin')).toHaveLength(5);
    const c = fakePool({ failAlways: 'ER_NO_SUCH_TABLE' }); await expect(reconocerVinculacionTx({ pool: c.pool, schema, auditTx: async () => undefined }, base)).rejects.toThrow();
    expect(c.log.filter((x) => x === 'begin')).toHaveLength(1);
  });
  it('entradas inválidas → INVALIDO sin abrir conexión; esquema fuera del patrón sandbox → error', async () => {
    const { pool, log } = fakePool();
    for (const bad of [{ empresaId: 0 }, { empresaId: 1.5 }, { orderIdHex: 'xyz' }, { orderIdHex: 'ab'.repeat(15) }, { usuario: '  ' }])
      expect(await reconocerVinculacionTx({ pool, schema }, { ...base, ...bad }), JSON.stringify(bad)).toBe('INVALIDO');
    expect(log).toEqual([]);
    await expect(reconocerVinculacionTx({ pool, schema: 'novalvion' }, base)).rejects.toThrow('esquema inválido');
  });
  it('API-18D: si el COMMIT falla (resultado INCIERTO), NO se reintenta aunque el código sea transitorio: un solo intento y el error llega al llamador', async () => {
    for (const code of ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_WAIT_TIMEOUT']) {
      const { pool, log } = fakePool({ failCommit: code });
      await expect(reconocerVinculacionTx({ pool, schema, auditTx: async () => undefined }, base)).rejects.toMatchObject({ code });
      expect(log.filter((x) => x === 'begin')).toHaveLength(1); expect(log.filter((x) => x === 'commit')).toHaveLength(1);
    }
  });
  it('API-18D: un ER_CHECKREAD ANTES del commit sí se reintenta en una transacción nueva (la anterior no escribió nada)', async () => {
    const { pool, log } = fakePool({ failOnce: 'ER_CHECKREAD' });
    expect(await reconocerVinculacionTx({ pool, schema, auditTx: async () => undefined }, base)).toBe('OK'); expect(log.filter((x) => x === 'begin')).toHaveLength(2);
  });
});
