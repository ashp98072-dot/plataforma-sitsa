/**
 * Reversa y consulta del vínculo desembolso ⇄ pago de CxP (MIL-ACEL-11; MIL-ACEL-19: separado de pago-tesoreria.ts para que Tesorería no arrastre el escritor completo de CxP).
 * Dependencias: auditoría y `tesoreria/errores` (clase de error sin dependencias). Sin ámbito propio: lo llama Tesorería DENTRO de la transacción que anula el desembolso
 * (empresa → entidad → cuenta bancaria → desembolso ya bloqueados).
 *
 * FALLO CERRADO (MIL-ACEL-19A-FIX-01). «No hay vínculo» solo se concluye cuando está ACREDITADO:
 *   1. el desembolso existe en el ámbito (si no, error);
 *   2. el esquema declara (information_schema, no por captura de errores) que `tes_desembolsos.cxp_pago_id` no existe, o la fila tiene `cxp_pago_id` NULL.
 * Si existe una referencia a un pago, CUALQUIER imposibilidad de verificarlo (tabla o columna de CxP inexistente, pago ausente o de otra empresa/entidad, estado desconocido,
 * reversión que no se aplica) lanza `ErrorTes` y aborta toda la transacción del llamador. Los errores de concurrencia (1213/1020) se propagan intactos para que se reintente.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { ErrorTes } from "@/lib/tesoreria/errores";

const ESTADOS_PAGO = ["REGISTRADO", "REVERSADO"] as const;
const noVerificable = (detalle: string) => new ErrorTes(`El vínculo con el pago de CxP no se puede acreditar (${detalle}): se aborta la operación.`, 409, "VINCULO_NO_ACREDITADO");
const esEsquema = (e: unknown) => ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR", "ER_BAD_TABLE_ERROR", "ER_NO_SUCH_COLUMN"].includes((e as { code?: string }).code ?? "");

/** ¿El esquema de Tesorería tiene la columna del vínculo? Se decide por el catálogo, no por captura de errores. */
async function esquemaTieneVinculoTx(c: PoolConnection): Promise<boolean> {
  const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='tes_desembolsos' AND COLUMN_NAME='cxp_pago_id'");
  return Number(r[0].n) > 0;
}

/** Acredita la identidad del desembolso y su vínculo. `pagoId` null solo si la ausencia está acreditada. Bloquea el desembolso si `bloquear`. */
async function vinculoAcreditadoTx(c: PoolConnection, empresaId: number, entidadId: number, desembolsoId: number, bloquear: boolean): Promise<{ pagoId: number | null }> {
  const [d] = await c.query<RowDataPacket[]>(`SELECT id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [empresaId, entidadId, desembolsoId]);
  if (!d[0]) throw new ErrorTes("Desembolso no encontrado en esta entidad: no se puede acreditar su vínculo.", 404, "NO_ENCONTRADO");
  if (!(await esquemaTieneVinculoTx(c))) return { pagoId: null };   // esquema sin la columna: no hay referencia posible (ausencia acreditada)
  const [v] = await c.query<RowDataPacket[]>("SELECT cxp_pago_id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidadId, desembolsoId]);
  if (v[0]?.cxp_pago_id == null) return { pagoId: null };
  const pagoId = Number(v[0].cxp_pago_id);
  if (!Number.isSafeInteger(pagoId) || pagoId < 1) throw noVerificable("referencia de pago inválida");
  return { pagoId };
}

/** Lee el pago vinculado en el MISMO ámbito; cualquier anomalía aborta. */
async function pagoVinculadoTx(c: PoolConnection, empresaId: number, entidadId: number, pagoId: number, bloquear: boolean): Promise<string> {
  let fila: RowDataPacket | undefined;
  try {
    const [p] = await c.query<RowDataPacket[]>(`SELECT estado FROM cxp_pagos WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [empresaId, entidadId, pagoId]);
    fila = p[0];
  } catch (e) { if (esEsquema(e)) throw noVerificable(`tabla o columna de CxP no disponible: ${(e as { code?: string }).code}`); throw e; }
  if (!fila) throw noVerificable("el pago vinculado no existe en esta empresa y entidad");
  const estado = String(fila.estado);
  if (!(ESTADOS_PAGO as readonly string[]).includes(estado)) throw noVerificable(`estado de pago desconocido «${estado}»`);
  return estado;
}

/**
 * Llamado por Tesorería DENTRO de la transacción que anula el desembolso (ya bajo ámbito): reversa el pago de CxP vinculado, sin bloquear facturas.
 * Devuelve el id del pago reversado (o ya reversado) o null si la ausencia de vínculo está acreditada; en cualquier otro caso lanza.
 */
export async function reversarPagoVinculadoTx(c: PoolConnection, empresaId: number, entidadId: number, usuarioId: number, desembolsoId: number, motivo: string): Promise<number | null> {
  const { pagoId } = await vinculoAcreditadoTx(c, empresaId, entidadId, desembolsoId, false);
  if (pagoId == null) return null;
  const estado = await pagoVinculadoTx(c, empresaId, entidadId, pagoId, true);
  if (estado === "REVERSADO") return pagoId;   // ya reversado (idempotente)
  let r: ResultSetHeader;
  try {
    [r] = await c.execute<ResultSetHeader>("UPDATE cxp_pagos SET estado='REVERSADO', reversado_por=?, reversado_en=NOW(), motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado='REGISTRADO'", [usuarioId, `Desembolso anulado: ${motivo}`.slice(0, 500), empresaId, entidadId, pagoId]);
  } catch (e) { if (esEsquema(e)) throw noVerificable(`columna de reversión de CxP no disponible: ${(e as { code?: string }).code}`); throw e; }
  if (r.affectedRows !== 1) throw noVerificable("la reversión del pago no se aplicó");
  const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [usuarioId]);
  await registrarAuditoriaTx(c, { empresaId, usuario: String(u[0]?.username ?? usuarioId), modulo: "contabilidad", accion: "cxp_reversar_pago", detalle: JSON.stringify({ entidadId, pagoId, desembolsoId, motivo, origen: "ANULACION_DESEMBOLSO" }) });
  return pagoId;
}

/** Verificación posterior de un desembolso: ¿su pago vinculado sigue REGISTRADO? false solo si no hay vínculo acreditado o el pago ya está REVERSADO; todo lo demás lanza. */
export async function pagoVinculadoVigenteTx(c: PoolConnection, empresaId: number, entidadId: number, desembolsoId: number): Promise<boolean> {
  const { pagoId } = await vinculoAcreditadoTx(c, empresaId, entidadId, desembolsoId, false);
  if (pagoId == null) return false;
  return (await pagoVinculadoTx(c, empresaId, entidadId, pagoId, false)) === "REGISTRADO";
}

/**
 * ¿El pago está vinculado a un desembolso vigente (no anulado)? Su reversa se hace anulando el desembolso en Tesorería.
 * La ausencia de Tesorería solo se acepta si el catálogo la acredita (sin tabla `tes_desembolsos` o sin la columna `cxp_pago_id`); una consulta que falle por otra causa aborta.
 */
export async function desembolsoVigenteDePagoTx(c: PoolConnection, empresaId: number, entidadId: number, pagoId: number): Promise<{ id: number; estado: string } | null> {
  const [t] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='tes_desembolsos' AND COLUMN_NAME='cxp_pago_id'");
  if (Number(t[0].n) === 0) return null;
  const [r] = await c.query<RowDataPacket[]>("SELECT id, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cxp_pago_id=? AND estado<>'ANULADO'", [empresaId, entidadId, pagoId]);
  return r.length ? { id: Number(r[0].id), estado: String(r[0].estado) } : null;
}
