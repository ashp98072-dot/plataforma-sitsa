import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { bloquearAmbito } from "@/lib/contabilidad/ambito";
import { exigirFiscalEscrituraTx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { ErrorTes } from "./errores";

export type ActorTes = { id: number };
export type AmbitoTes = { empresaId: number; entidadId: number };

/** Orden de bloqueos de Tesorería: empresa → entidad (bloquearAmbito) → cuenta bancaria → chequera → números → eventos. Nunca al revés. */
export async function conTxTes<T>(ambito: AmbitoTes, actor: ActorTes, fn: (c: PoolConnection) => Promise<T>, existente?: PoolConnection): Promise<T> {
  // Puerto compartido (MIL-ACEL-16): con una conexión existente NO se abre, confirma ni deshace nada; el dueño de la transacción (p. ej. CxC) decide. Los conflictos SQL se propagan sin reintentos.
  if (existente) {
    await bloquearAmbito(existente, ambito.empresaId, { entidadId: ambito.entidadId, usuarioId: actor.id, admin: false }, true);
    // MIL-CONSOL-17 P0-B: el puerto compartido NO delega la autorización fiscal en el llamador. Se exige dentro de la MISMA transacción, tras bloquear empresa y entidad (orden canónico),
    // sin abrir transacciones independientes; si el usuario fue revocado o no tiene vínculo, todo el llamador se revierte por la excepción.
    await exigirFiscalEscrituraTx(existente, { usuarioId: actor.id, empresaId: ambito.empresaId, entidadId: ambito.entidadId });
    return fn(existente);
  }
  // Reintentos ACOTADOS (máx. 3 intentos) solo ante deadlock: la transacción se revierte por completo antes de repetir, así que no se duplica ningún efecto (el callback solo opera sobre la base).
  // El timeout de espera de bloqueo NO se reintenta (ya esperó): se informa 409.
  for (let intento = 1; ; intento++) {
    const c = await getPool().getConnection();
    try {
      await c.beginTransaction();
      await bloquearAmbito(c, ambito.empresaId, { entidadId: ambito.entidadId, usuarioId: actor.id, admin: false }, true);
      await exigirFiscalEscrituraTx(c, { usuarioId: actor.id, empresaId: ambito.empresaId, entidadId: ambito.entidadId });   // MIL-CONSOL-16 R02: autorización fiscal por entidad dentro de la transacción
      const r = await fn(c);
      await c.commit();
      return r;
    } catch (e) {
      try { await c.rollback(); } catch { /* conexión ya caída */ }
      if ((e as { code?: string })?.code === "ER_LOCK_DEADLOCK" && intento < MAX_INTENTOS_DEADLOCK) { await new Promise(r => setTimeout(r, 25 * intento + Math.floor(Math.random() * 25))); continue; }
      if (esConflictoBloqueo(e)) throw new ErrorTes("Conflicto de concurrencia. Reintenta la operación.", 409, "CONFLICTO_CONCURRENCIA");
      throw e;
    } finally { c.release(); }
  }
}
export const MAX_INTENTOS_DEADLOCK = 3;
function esConflictoBloqueo(e: unknown) {
  const code = (e as { code?: string })?.code;
  return code === "ER_LOCK_DEADLOCK" || code === "ER_LOCK_WAIT_TIMEOUT";
}

export type ObjetoEvento = "MOVIMIENTO" | "TRANSFERENCIA" | "TRANSITO" | "CUENTA" | "POLITICA" | "CHEQUERA" | "NUMERO" | "DESEMBOLSO" | "CHEQUE" | "EXTRACTO" | "CONCILIACION" | "INGRESO" | "FORMATO";
export async function registrarEvento(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: {
  objeto: ObjetoEvento; objetoId: number; accion: string; anterior?: string | null; nuevo?: string | null; motivo?: string | null; detalle?: Record<string, unknown>;
}) {
  await c.query(
    `INSERT INTO tes_eventos (empresa_id, entidad_id, objeto, objeto_id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, detalle)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [a.empresaId, a.entidadId, e.objeto, e.objetoId, e.accion, e.anterior ?? null, e.nuevo ?? null, actor.id, e.motivo ?? null, e.detalle ? JSON.stringify(e.detalle) : null],
  );
}

export const entero = (v: unknown, campo: string, max = 2147483647): number => {
  const n = typeof v === "string" && /^[1-9]\d*$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > max) throw new ErrorTes(`${campo} inválido.`, 400, "CAMPO_INVALIDO");
  return n;
};
export const texto = (v: unknown, campo: string, max: number, requerido = true): string | null => {
  if (v == null || (typeof v === "string" && !v.trim())) { if (requerido) throw new ErrorTes(`${campo} es obligatorio.`, 400, "CAMPO_INVALIDO"); return null; }
  if (typeof v !== "string") throw new ErrorTes(`${campo} inválido.`, 400, "CAMPO_INVALIDO");
  const t = v.trim();
  if (t.length > max) throw new ErrorTes(`${campo} excede ${max} caracteres.`, 400, "CAMPO_INVALIDO");
  return t;
};
export const bloquear = async (c: PoolConnection, sql: string, params: unknown[]) => (await c.query<RowDataPacket[]>(sql, params))[0];
