import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { isSandboxVerifiedPool } from '../../sandbox-db';
import { outboxEventSchema, OutboxStoreError, type OutboxClaim, type OutboxStore } from './outbox';

// PRICESMART API-07 — almacén MariaDB de la outbox (ps_api01_outbox). NO crea el pool, NO ejecuta DDL y NO se importa desde rutas ni arranque.
// Mismos guardas que mariadb-repository.ts (pool verificado de sandbox, esquema/cuenta `sandbox_api02_*`, identidad SQL antes de BEGIN).
// ESTADO DE VALIDACIÓN: protocolo SQL probado con dobles del driver (SIMULATED). SKIP LOCKED, bloqueos y concurrencia reales NO están validados contra el motor:
// requieren extender el laboratorio de API-06A (cuenta de worker con SELECT en ps_api01_outbox/events y UPDATE de (status, attempts, next_attempt_at, lease_until)) — autorización aparte.
//
// Una sola fuente de tiempo: el RELOJ DE LA BASE (UTC_TIMESTAMP) para elegibilidad, lease y backoff; así varios workers no dependen de relojes locales.
// Fencing: cada reclamación hace attempts = attempts + 1; cerrar exige status='LEASED' AND attempts = <intento reclamado>. Sin columnas nuevas.

const where = 'environment=? AND tenant_id=? AND client_id=? AND integration_id=? AND order_id=? AND order_version=?';
const uuid = (s: string) => {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s)) throw new OutboxStoreError('UNAVAILABLE', 'BAD_UUID_TEXT');
  return Buffer.from(s.replaceAll('-', ''), 'hex');
};
const uuidText = (v: unknown) => {
  const b = Buffer.isBuffer(v) ? v : Buffer.alloc(0); if (b.length !== 16) throw new OutboxStoreError('UNAVAILABLE', 'BAD_UUID_BYTES');
  const s = b.toString('hex'); return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
};
const text = (v: unknown) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const int = (v: number, min: number, max: number) => { if (!Number.isSafeInteger(v) || v < min || v > max) throw new OutboxStoreError('UNAVAILABLE', 'BAD_INTEGER'); return v; };

export function mariaDbOutboxStore(pool: Pool, config: { schema: string; workerUser: string }): OutboxStore {
  if (!isSandboxVerifiedPool(pool) || !/^sandbox_api02_[a-z0-9_]+$/.test(config.schema) || !/^sandbox_api02_[a-z0-9_]+$/.test(config.workerUser)) throw new OutboxStoreError('UNAVAILABLE');
  const { schema, workerUser } = config;
  const table = (name: string) => `\`${schema}\`.\`ps_api01_${name}\``;
  type Key = [Buffer, number, number, Buffer, Buffer, number];
  const keyOf = (e: { scope: { environment: string; tenantId: number; clientId: number; integrationId: string }; orderId: string; version: number }): Key =>
    [Buffer.from(e.scope.environment), e.scope.tenantId, e.scope.clientId, Buffer.from(e.scope.integrationId), uuid(e.orderId), e.version];

  /** Etiqueta (vocabulario fijo) la sentencia que falló, solo para diagnóstico de contención; no contiene SQL ni datos. */
  const at = async <R>(stage: string, run: Promise<R>): Promise<R> => { try { return await run; } catch (e) { if (e && typeof e === 'object') (e as { stage?: string }).stage = stage; throw e; } };
  // Contención TRANSITORIA del motor (causa raíz de F7c; ver docs/integraciones/pricesmart/CIERRE-03-F7C-CAUSA-RAIZ.md): InnoDB aborta a uno de dos reclamos/cierres concurrentes con `ER_LOCK_DEADLOCK` o, en MariaDB 11.8 con
  // `innodb_snapshot_isolation`, con `ER_CHECKREAD`. Ambos revierten la transacción SIN haber escrito nada: se reintenta en una transacción NUEVA (acotado, con espera breve y aleatoria). Agotados los intentos se informa
  // RETRYABLE (nunca UNAVAILABLE) y el despachador/trabajador reintentará en su siguiente ciclo. `ER_LOCK_WAIT_TIMEOUT` NO se reintenta aquí (ya esperó `innodb_lock_wait_timeout`).
  // CIERRE-03 F-C03-01/02: estados transaccionales EXPLÍCITOS. Solo se reintenta un fallo transitorio cuando NO hay incertidumbre sobre sus efectos: ocurrió antes de BEGIN, en BEGIN (nada ejecutado) o durante la ejecución con
  // ROLLBACK confirmado. Un fallo de COMMIT (resultado desconocido) o de ROLLBACK NUNCA se reintenta automáticamente. Y una conexión con inicio/COMMIT/ROLLBACK inciertos o con un error que no es de SQL (socket, timeout)
  // se DESTRUYE: jamás vuelve al pool, porque podría conservar una transacción abierta o el `SET TRANSACTION` de un solo uso.
  const TRANSIENT = new Set(['ER_LOCK_DEADLOCK', 'ER_CHECKREAD']); const ATTEMPTS = 8;
  const retrySafe = new WeakSet<OutboxStoreError>();
  async function inTransaction<T>(action: (conn: PoolConnection) => Promise<T>, readCommitted = false): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try { return await inTransactionOnce(action, readCommitted); }
      catch (error) {
        if (!(error instanceof OutboxStoreError) || !retrySafe.has(error) || error.code !== 'RETRYABLE' || !TRANSIENT.has(error.driverCode ?? '') || attempt >= ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, 5 + Math.floor(Math.random() * 15 * attempt)));
      }
    }
  }
  async function inTransactionOnce<T>(action: (conn: PoolConnection) => Promise<T>, readCommitted = false): Promise<T> {
    let conn: PoolConnection | undefined; let active = false; let discard = false; let rolledBack = true;
    let phase: 'prepare' | 'begin' | 'exec' | 'commit' = 'prepare';
    try {
      conn = await pool.getConnection();
      const [identity] = await conn.execute<RowDataPacket[]>('SELECT DATABASE() AS db, CURRENT_USER() AS account');
      if (identity.length !== 1 || identity[0].db !== schema || identity[0].account !== `${workerUser}@127.0.0.1`) { discard = true; throw new OutboxStoreError('UNAVAILABLE', 'IDENTITY_MISMATCH'); }
      if (readCommitted) await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');   // solo el reclamo: no retiene bloqueos de huecos ni de filas descartadas
      phase = 'begin'; await conn.beginTransaction(); active = true; phase = 'exec';
      const value = await action(conn);
      phase = 'commit'; await conn.commit(); active = false;
      return value;
    } catch (error) {
      if (conn && active && phase !== 'commit') { try { await conn.rollback(); active = false; } catch { rolledBack = false; } }
      else if (conn && phase === 'commit') rolledBack = false;   // COMMIT fallido: resultado desconocido; no se intenta deducir nada
      const code = (error as { code?: string })?.code; const sqlCode = typeof code === 'string' && /^ER_[A-Z0-9_]{1,60}$/.test(code) ? code : undefined;
      const known = error instanceof OutboxStoreError || sqlCode !== undefined;
      // Solo se reutiliza la conexión si el fallo fue en la ejecución, el ROLLBACK está confirmado y el error es conocido (de SQL o interno).
      if (!(phase === 'exec' && rolledBack && known)) discard = true;
      const unknownOutcome = phase === 'commit' || !rolledBack;   // no se puede afirmar que no hubo efectos
      let out: OutboxStoreError;
      if (error instanceof OutboxStoreError) out = error;
      else {
        const stage = (error as { stage?: string })?.stage ?? (phase === 'commit' ? 'commit' : phase === 'begin' ? 'begin' : phase === 'prepare' ? 'prepare' : undefined);
        const transient = code === 'ER_LOCK_DEADLOCK' || code === 'ER_LOCK_WAIT_TIMEOUT' || code === 'ER_CHECKREAD';
        out = new OutboxStoreError(transient && phase !== 'commit' ? 'RETRYABLE' : 'UNAVAILABLE', sqlCode ?? 'NON_SQL_ERROR', typeof stage === 'string' && /^[a-z-]{1,24}$/.test(stage) ? stage : undefined);   // sin mensaje SQL, sin datos
      }
      if (!unknownOutcome) retrySafe.add(out);
      throw out;
    } finally {
      if (conn) { try { if (discard) conn.destroy(); else conn.release(); } catch { throw new OutboxStoreError('UNAVAILABLE', 'RELEASE_FAILED'); } }
    }
  }
  async function close(sql: string, claim: OutboxClaim): Promise<boolean> {
    const key = keyOf(claim.event); int(claim.attempt, 1, Number.MAX_SAFE_INTEGER);
    return inTransaction(async conn => {
      const [result] = await at('close-update', conn.execute<ResultSetHeader>(sql, [...key, claim.attempt]));
      return result.affectedRows === 1;   // 0 = fencing: otro worker reclamó el evento o ya no está LEASED
    });
  }

  return {
    async claim(limit, leaseMs) {
      const n = int(limit, 1, 100); const lease = int(leaseMs, 1_000, 3_600_000);   // validados y en línea: LIMIT/INTERVAL con marcadores en sentencias preparadas no es portable
      return inTransaction(async conn => {
        // Dos consultas por rango de índice (status, next_attempt_at, ...) en vez de un OR + ORDER BY: con el OR el motor no puede recorrer el índice en orden,
        // escanea y BLOQUEA casi toda la tabla, y un segundo despachador concurrente no reclama nada (hallazgo de B10.2 en la ejecución 5).
        const cols = 'environment,tenant_id,client_id,integration_id,order_id,order_version,attempts';
        const [pending] = await at('select-pending', conn.execute<RowDataPacket[]>(
          `SELECT ${cols} FROM ${table('outbox')} WHERE status='PENDING' AND next_attempt_at <= UTC_TIMESTAMP(6) ORDER BY next_attempt_at LIMIT ${n} FOR UPDATE SKIP LOCKED`, []));
        const due = [...pending];
        if (due.length < n) {
          const [expired] = await at('select-expired', conn.execute<RowDataPacket[]>(
            `SELECT ${cols} FROM ${table('outbox')} WHERE status='LEASED' AND lease_until <= UTC_TIMESTAMP(6) ORDER BY lease_until LIMIT ${n - due.length} FOR UPDATE SKIP LOCKED`, []));
          due.push(...expired);
        }
        const claims: OutboxClaim[] = [];
        for (const row of due) {
          const key: Key = [row.environment, row.tenant_id, row.client_id, row.integration_id, row.order_id, row.order_version];
          const attempts = int(Number(row.attempts), 0, Number.MAX_SAFE_INTEGER - 1);
          const [claimed] = await at('update-claim', conn.execute<ResultSetHeader>(
            `UPDATE ${table('outbox')} SET status='LEASED', attempts=attempts+1, lease_until=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ${lease * 1000} MICROSECOND) ` +
            `WHERE ${where} AND attempts=? AND status IN ('PENDING','LEASED')`, [...key, attempts]));
          if (claimed.affectedRows !== 1) throw new OutboxStoreError('UNAVAILABLE', 'CLAIM_UPDATE_MISMATCH');   // se tienen los locks: no debería ocurrir; se revierte todo el lote
          const [details] = await at('select-details', conn.execute<RowDataPacket[]>(
            `SELECT e.event_type AS event_type, e.reason AS reason, e.correlation_id AS correlation_id, o.origin_club_reference AS club ` +
            `FROM ${table('events')} e JOIN ${table('orders')} o ON o.environment=e.environment AND o.tenant_id=e.tenant_id AND o.client_id=e.client_id AND o.integration_id=e.integration_id AND o.id=e.order_id ` +
            `WHERE e.environment=? AND e.tenant_id=? AND e.client_id=? AND e.integration_id=? AND e.order_id=? AND e.order_version=?`, key));
          const event = details.length === 1 ? outboxEventSchema.safeParse({
            scope: { environment: text(row.environment), tenantId: Number(row.tenant_id), clientId: Number(row.client_id), integrationId: text(row.integration_id), originClubReference: text(details[0].club) },
            orderId: uuidText(row.order_id), version: Number(row.order_version), type: details[0].event_type, reason: details[0].reason ?? null, correlationId: uuidText(details[0].correlation_id),
          }) : null;
          if (!event?.success) {
            // Veneno (evento ilegible/huérfano): pasa a REVIEW durable en la misma transacción para no bloquear el lote ni perder la orden.
            await conn.execute(`UPDATE ${table('outbox')} SET status='REVIEW', lease_until=NULL WHERE ${where} AND status='LEASED' AND attempts=?`, [...key, attempts + 1]);
            continue;
          }
          claims.push({ event: event.data, attempt: attempts + 1 });
        }
        return claims;
      }, true);
    },
    complete: claim => close(`UPDATE ${table('outbox')} SET status='DONE', lease_until=NULL WHERE ${where} AND status='LEASED' AND attempts=?`, claim),
    retry: async (claim, delayMs) => {
      const micro = int(delayMs, 0, 86_400_000) * 1000;
      return close(`UPDATE ${table('outbox')} SET status='PENDING', lease_until=NULL, next_attempt_at=DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ${micro} MICROSECOND) WHERE ${where} AND status='LEASED' AND attempts=?`, claim);
    },
    review: claim => close(`UPDATE ${table('outbox')} SET status='REVIEW', lease_until=NULL WHERE ${where} AND status='LEASED' AND attempts=?`, claim),
  };
}
