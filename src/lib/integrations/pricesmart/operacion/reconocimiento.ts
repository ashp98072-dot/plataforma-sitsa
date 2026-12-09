import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { registrarAuditoriaTx } from '@/lib/auditoria';

// PRICESMART-CIERRE-02 (H13) — «RECONOCER» una vinculación PriceSmart pendiente o fallida: una PERSONA de Operaciones deja constancia de que la vio.
//  · NO reintenta, NO crea ni cancela solicitudes, planes ni viajes, NO acepta órdenes ni comunica nada hacia fuera.
//  · TRANSACCIONAL: la fila se bloquea (FOR UPDATE), se marca y la AUDITORÍA se inserta en la MISMA transacción. Si la auditoría falla, se revierte todo (no queda un
//    reconocimiento sin constancia). Antes de CIERRE-02 la auditoría iba fuera de la transacción.
//  · Idempotente y a prueba de concurrencia: el primero gana; los demás reciben YA_RECONOCIDA (nunca se sobrescribe quién/cuándo).
//  · Acotado por EMPRESA (de la sesión) y orden: una vinculación de otra empresa es NO_ENCONTRADA.
export type ResultadoReconocimiento = 'OK' | 'YA_RECONOCIDA' | 'NO_ENCONTRADA' | 'INVALIDO' | 'BLOQUEADA';
/** `antesDeConfirmar`: última comprobación DENTRO de la transacción (p. ej. que el indicador de restauración siga LIBRE con la misma generación). Si devuelve false → rollback y BLOQUEADA. */
export type DependenciasReconocimiento = { pool: Pool; schema: string; auditTx?: typeof registrarAuditoriaTx; antesDeConfirmar?: () => boolean | Promise<boolean> };
export type EntradaReconocimiento = { empresaId: number; orderIdHex: string; usuario: string; contexto: string };

const RECONOCIBLE = "(status IN ('BLOCKED','EXHAUSTED') OR (status = 'PENDING' AND attempts > 0))";

export async function reconocerVinculacionTx(deps: DependenciasReconocimiento, input: EntradaReconocimiento): Promise<ResultadoReconocimiento> {
  const { pool, schema } = deps; const auditTx = deps.auditTx ?? registrarAuditoriaTx;
  if (!/^sandbox_api02_[a-z0-9_]+$/.test(schema)) throw new Error('esquema inválido');
  const usuario = String(input.usuario ?? '').trim().slice(0, 100);
  if (!Number.isInteger(input.empresaId) || input.empresaId <= 0 || !/^[0-9A-Fa-f]{32}$/.test(input.orderIdHex) || !usuario) return 'INVALIDO';
  const jobs = `\`${schema}\`.ps_api13_link_jobs`;
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection(); let active = false; let broken = false; let committing = false;
    try {
      await conn.beginTransaction(); active = true;
      const [locked] = await conn.execute<RowDataPacket[]>(
        `SELECT ack_at, ${RECONOCIBLE} AS reconocible FROM ${jobs} WHERE empresa_id = ? AND order_id = UNHEX(?) FOR UPDATE`, [input.empresaId, input.orderIdHex]);
      if (locked.length !== 1) { await conn.rollback(); active = false; return 'NO_ENCONTRADA'; }
      if (locked[0].ack_at != null) { await conn.rollback(); active = false; return 'YA_RECONOCIDA'; }
      if (Number(locked[0].reconocible) !== 1) { await conn.rollback(); active = false; return 'NO_ENCONTRADA'; }
      const [done] = await conn.execute<ResultSetHeader>(
        `UPDATE ${jobs} SET ack_by = ?, ack_at = UTC_TIMESTAMP(6) WHERE empresa_id = ? AND order_id = UNHEX(?) AND ack_at IS NULL AND ${RECONOCIBLE}`, [usuario, input.empresaId, input.orderIdHex]);
      if (done.affectedRows !== 1) { await conn.rollback(); active = false; return 'YA_RECONOCIDA'; }
      await auditTx(conn, { empresaId: input.empresaId, usuario, accion: 'pricesmart_vinculacion_reconocida', modulo: 'tms',
        detalle: `Vinculación PriceSmart ${input.orderIdHex.slice(0, 8).toUpperCase()}… reconocida por Operaciones (sin cambios en solicitudes ni planes). ${input.contexto}`.slice(0, 500) });
      if (deps.antesDeConfirmar && !(await deps.antesDeConfirmar())) { await conn.rollback(); active = false; return 'BLOQUEADA'; }   // empezó una restauración: no se confirma nada
      committing = true; await conn.commit(); committing = false; active = false;
      return 'OK';
    } catch (error) {
      if (active) { try { await conn.rollback(); } catch { broken = true; } }
      // API-18D: un COMMIT de resultado INCIERTO jamás se reintenta (pudo haberse confirmado): el error llega al llamador.
      if (committing) throw error;
      const code = (error as { code?: string })?.code;
      if (attempt < 5 && (code === 'ER_CHECKREAD' || code === 'ER_LOCK_DEADLOCK' || code === 'ER_LOCK_WAIT_TIMEOUT')) continue;   // reintento ACOTADO solo por bloqueo del motor (igual que la resolución)
      throw error;
    } finally { if (broken) conn.destroy(); else conn.release(); }
  }
}
