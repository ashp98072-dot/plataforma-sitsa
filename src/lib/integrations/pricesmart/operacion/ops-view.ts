import type { RowDataPacket } from 'mysql2/promise';
import type { GuardaProgramacion } from '@/lib/tms/solicitudes-cliente-operaciones';
import { getPool } from '@/lib/db';
import { isSandboxVerifiedPool } from '@/lib/sandbox-db';
import { compuertaOperacion, contextoAuditoria, esSinTablas, evaluarEntornoOperacion, type EntornoOperacion } from './entorno';
import { reconocerVinculacionTx } from './reconocimiento';
import { sigueLibre } from './indicador-restauracion';
import { iso, utcIso } from './fechas-utc';
import { resolveCancellation, CANCELLATION_RESOLUTIONS, NOTE_MAX, type CancellationResolution, type ResolveCancellationResult } from './cancellation-resolution';

export { CANCELLATION_RESOLUTIONS, NOTE_MAX };   // las rutas de Operaciones solo importan ESTE módulo (guardián de límites: contract.test.ts)

// PRICESMART API-13 / CIERRE-02 — vista de OPERACIONES sobre la integración: qué solicitudes de la bandeja existente nacieron de PriceSmart, cuáles tienen una cancelación pedida
// y qué vinculaciones están pendientes o fallidas; «Reconocer» y resolución de cancelaciones. Todo se filtra por la EMPRESA de la sesión (la que fijó el mapeo administrativo),
// nunca por datos del navegador. No expone tokens de reclamo, firmas, claves ni cuerpos de solicitud: solo referencia, estado, contador de intentos y un código/mensaje corto.
// Disponible SOLO donde la compuerta de `operacion/entorno.ts` lo permite (CIERRE-02): el laboratorio local O el sandbox de homologación VERIFICADO (sin banderas de laboratorio),
// nunca producción. Fuera de eso devuelve {enabled:false} / DESHABILITADO sin consultar nada de PriceSmart. (El archivo sigue en `lab-demo/` hasta CIERRE-03, que lo mueve sin cambios.)

export type PriceSmartOrigin = { solicitudId: number; cancelacionSolicitadaEn: string | null; cancelacionPendiente: boolean; cancelacionResolucion: 'EXECUTED' | 'NOT_EXECUTED' | null; estadoSolicitud: string; cancelacionResueltaPor: string | null; cancelacionResueltaEn: string | null };
export type PriceSmartIssue = { id: string; referencia: string; estado: 'PENDIENTE' | 'BLOQUEADA' | 'AGOTADA'; intentos: number; ultimoResultado: string | null; ultimoDetalle: string | null; proximoIntento: string | null; reconocidoPor: string | null; reconocidoEn: string | null };
export type PriceSmartBandeja = { enabled: false } | { enabled: true; origen: PriceSmartOrigin[]; pendientes: PriceSmartIssue[] };
export type ResultadoReconocer = 'OK' | 'YA_RECONOCIDA' | 'NO_ENCONTRADA' | 'DESHABILITADO' | 'ESCRITURA_BLOQUEADA';
export type ResultadoResolver = Exclude<ResolveCancellationResult, 'BLOCKED'> | 'DESHABILITADO' | 'ESCRITURA_BLOQUEADA';

const schemaOf = () => String(process.env.DB_NAME);
// PS-H14: ver fechas-utc.ts (las fechas DATETIME(6) en UTC las formatea SQL; `iso` rechaza cualquier otra forma).
const ESTADO = { PENDING: 'PENDIENTE', BLOCKED: 'BLOQUEADA', EXHAUSTED: 'AGOTADA' } as const;
const compuerta = (acceso: 'LECTURA' | 'ESCRITURA'): Promise<EntornoOperacion> => compuertaOperacion(acceso, process.env, { pool: getPool(), esPoolVerificado: isSandboxVerifiedPool });
/** Cierre de una ESCRITURA: la marca de restauración (o la incertidumbre sobre ella) se informa aparte; todo lo demás es «no disponible». */
const cierreEscritura = (e: Extract<EntornoOperacion, { ok: false }>) => (e.motivo === 'ESCRITURA_BLOQUEADA' ? 'ESCRITURA_BLOQUEADA' as const : 'DESHABILITADO' as const);
/** En homologación, antes de confirmar se exige que el indicador siga LIBRE con la MISMA generación (una restauración que empiece a mitad revierte la escritura). */
const antesDeConfirmar = (e: Extract<EntornoOperacion, { ok: true }>) => (e.modo === 'HOMOLOGACION' ? () => (e.generacion !== undefined && sigueLibre(e.generacion)) : undefined);

/** Comprobación síncrona y barata (sin base de datos) de que el PROCESO podría operar; la autorización real la decide `compuertaOperacion` en cada solicitud. */
export function pricesmartBandejaHabilitada(): boolean { return evaluarEntornoOperacion(process.env).ok; }

/** PS-H08: una cancelación está PENDIENTE mientras ninguna persona la haya resuelto, SIN importar el estado de la solicitud en el TMS: que la solicitud ya figure como rechazada/cancelada NO equivale a una resolución registrada
 *  (quién, cuándo, motivo y auditoría). Ocultarla dejaba a la bandeja en «Sin alertas» mientras el GET seguía informando `resolution: PENDING`. */
const origenDeFila = (r: RowDataPacket): PriceSmartOrigin => ({ solicitudId: Number(r.solicitud_id), cancelacionSolicitadaEn: iso(r.cancellation_requested_at_iso),
  cancelacionPendiente: r.cancellation_requested_at != null && r.cancellation_resolution == null,
  cancelacionResolucion: r.cancellation_resolution === 'EXECUTED' || r.cancellation_resolution === 'NOT_EXECUTED' ? r.cancellation_resolution : null,
  estadoSolicitud: String(r.estado ?? ''),
  cancelacionResueltaPor: r.cancellation_resolved_by == null ? null : String(r.cancellation_resolved_by), cancelacionResueltaEn: iso(r.cancellation_resolved_at_iso) });

/**
 * PS-H07: guarda de PROGRAMACIÓN en el servidor, para ejecutarse DENTRO de la transacción de `programarSolicitud` (después de bloquear la solicitud). Bloquea la fila del vínculo (FOR UPDATE), la misma que bloquea
 * `noteCancellation`, de modo que una cancelación pedida y una programación concurrentes se serializan: si la cancelación se confirma primero, la programación se rechaza; si la programación gana, la cancelación queda
 * registrada sobre un viaje ya programado (veredicto OPERATIONS_MAY_CANCEL_PLAN). Devuelve `null` cuando la compuerta no aplica (producción, sin laboratorio) o el pedido no nació de PriceSmart.
 */
export type GuardaProgramacionPriceSmart = GuardaProgramacion;
export const MSG_CANCELACION_PENDIENTE = 'PriceSmart pidió cancelar este pedido y la cancelación aún no está resuelta. Resuélvela (ya cancelada o no procede) antes de programar el viaje.';
export async function crearGuardaProgramacionPriceSmart(): Promise<GuardaProgramacionPriceSmart | null> {
  if (!pricesmartBandejaHabilitada()) return null;   // comprobación barata SIN base de datos
  if (!(await compuerta('LECTURA')).ok) return null;
  const links = `\`${schemaOf()}\`.ps_api12_tms_links`;
  return async (conn, empresaId, solicitudId) => {
    try {
      const [rows] = await conn.query<RowDataPacket[]>(`SELECT cancellation_requested_at, cancellation_resolution FROM ${links} WHERE empresa_id = ? AND solicitud_id = ? FOR UPDATE`, [empresaId, solicitudId]);
      return rows.length === 1 && rows[0].cancellation_requested_at != null && rows[0].cancellation_resolution == null ? MSG_CANCELACION_PENDIENTE : null;
    } catch (e) { if (esSinTablas(e)) return null; throw e; }
  };
}

/** PS-H08: al RECHAZAR una solicitud que tiene una cancelación pedida por PriceSmart sin resolver, el rechazo de la persona ES la ejecución de esa cancelación: se deja constancia (quién, cuándo, motivo, auditoría) en la resolución. No hace nada si no hay cancelación pendiente. */
export async function resolverCancelacionAlRechazar(empresaId: number, solicitudId: number, usuario: string, motivo: string): Promise<ResultadoResolver> {
  if (!pricesmartBandejaHabilitada()) return 'DESHABILITADO';   // comprobación barata SIN base de datos
  return resolverCancelacionPriceSmart(empresaId, solicitudId, 'EXECUTED', usuario, `Rechazo operativo: ${motivo}`.slice(0, NOTE_MAX));
}

export async function obtenerBandejaPriceSmart(empresaId: number): Promise<PriceSmartBandeja> {
  if (!(await compuerta('LECTURA')).ok) return { enabled: false };
  const s = `\`${schemaOf()}\``; const pool = getPool();
  try {
    const [origen] = await pool.execute<RowDataPacket[]>(
      `SELECT l.solicitud_id, l.cancellation_requested_at, ${utcIso('l.cancellation_requested_at')}, l.cancellation_resolution, l.cancellation_resolved_by, ${utcIso('l.cancellation_resolved_at')}, sc.estado FROM ${s}.ps_api12_tms_links l
         JOIN tms_solicitudes_cliente sc ON sc.empresa_id = l.empresa_id AND sc.id = l.solicitud_id
        WHERE l.empresa_id = ? AND l.solicitud_id IS NOT NULL`, [empresaId]);
    const [issues] = await pool.execute<RowDataPacket[]>(
      `SELECT HEX(j.order_id) AS id, j.external_order_id, j.status, j.attempts, j.last_outcome, j.last_detail, ${utcIso('j.next_attempt_at')}, j.ack_by, ${utcIso('j.ack_at')}
         FROM ${s}.ps_api13_link_jobs j
        WHERE j.empresa_id = ? AND (j.status IN ('BLOCKED','EXHAUSTED') OR (j.status = 'PENDING' AND j.attempts > 0))
        ORDER BY j.updated_at DESC LIMIT 200`, [empresaId]);
    return {
      enabled: true,
      origen: origen.map(origenDeFila),
      pendientes: issues.map((r) => ({ id: String(r.id), referencia: Buffer.isBuffer(r.external_order_id) ? r.external_order_id.toString('utf8') : String(r.external_order_id),
        estado: ESTADO[String(r.status) as keyof typeof ESTADO], intentos: Number(r.attempts), ultimoResultado: r.last_outcome == null ? null : String(r.last_outcome),
        ultimoDetalle: r.last_detail == null ? null : String(r.last_detail), proximoIntento: iso(r.next_attempt_at_iso), reconocidoPor: r.ack_by == null ? null : String(r.ack_by), reconocidoEn: iso(r.ack_at_iso) })),
    };
  } catch (e) { if (esSinTablas(e)) return { enabled: false }; throw e; }
}

/** «Reconocer» deja constancia de que una persona vio la vinculación pendiente/fallida, con la auditoría en la MISMA transacción (H13). NO reintenta, NO crea ni cancela nada. */
export async function reconocerVinculacion(empresaId: number, orderIdHex: string, usuario: string): Promise<ResultadoReconocer> {
  const e = await compuerta('ESCRITURA'); if (!e.ok) return cierreEscritura(e);
  try {
    const r = await reconocerVinculacionTx({ pool: getPool(), schema: schemaOf(), antesDeConfirmar: antesDeConfirmar(e) }, { empresaId, orderIdHex, usuario, contexto: contextoAuditoria(e) });
    return r === 'INVALIDO' ? 'NO_ENCONTRADA' : r === 'BLOQUEADA' ? 'ESCRITURA_BLOQUEADA' : r;
  } catch (err) { if (esSinTablas(err)) return 'DESHABILITADO'; throw err; }
}

/** Resolución de una cancelación pedida por PriceSmart: la fija una PERSONA de Operaciones. No cancela nada en el TMS (ver `cancellation-resolution.ts`). */
export async function resolverCancelacionPriceSmart(empresaId: number, solicitudId: number, resolution: CancellationResolution, usuario: string, note?: string | null): Promise<ResultadoResolver> {
  const e = await compuerta('ESCRITURA'); if (!e.ok) return cierreEscritura(e);
  try {
    const r = await resolveCancellation({ pool: getPool(), schema: schemaOf(), antesDeConfirmar: antesDeConfirmar(e) }, { empresaId, solicitudId, resolution, usuario, note, contexto: contextoAuditoria(e) });
    return r === 'BLOCKED' ? 'ESCRITURA_BLOQUEADA' : r;
  }
  catch (err) { if (esSinTablas(err)) return 'DESHABILITADO'; throw err; }
}
