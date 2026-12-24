import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool, type SqlValue } from "@/lib/db";
import { ErrorCxp } from "./errores";

/**
 * Piezas de LECTURA compartidas por los reportes de CxP (antigüedad MIL-CXP-01, estado de cuenta MIL-CXP-02). SOLO LECTURA.
 * Existen para NO duplicar: la definición de «pagado» (aplicaciones de pagos REGISTRADOS), la instantánea consistente, la validación de que la
 * entidad pertenezca a la empresa, la tolerancia a tablas de pagos ausentes y las expresiones de antigüedad/vencimiento viven aquí una sola vez.
 */

export const esTablaInexistente = (e: unknown) => {
  const err = e as { code?: string; errno?: number };
  return err?.errno === 1146 || err?.code === "ER_NO_SUCH_TABLE";
};
export const mencionaPagos = (e: unknown) => /cxp_pago/i.test(String((e as { sqlMessage?: string; message?: string })?.sqlMessage ?? (e as Error)?.message ?? ""));

/** Fecha AAAA-MM-DD como literal SQL (se reutiliza en varias expresiones) SOLO tras validarla estrictamente. */
export function literalFecha(corte: string): string {
  const fecha = new Date(`${corte}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(corte) || !Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== corte) {
    throw new ErrorCxp("Fecha de corte inválida.", 400, "CORTE_INVALIDO");
  }
  return `'${corte}'`;
}

/** Expresión SQL del importe pagado vigente de la factura `x` (requiere el JOIN de `subPagos`). */
export const PAGADO = "COALESCE(pg.total, 0)";

/** Solo para consultas cuyo alias de factura sea x y cuyo esquema sintético ya se haya verificado. */
export const joinMonedaCxp = (lab: boolean) => lab ? 'LEFT JOIN cxp_factura_moneda_lab m ON m.empresa_id=x.empresa_id AND m.entidad_id=x.entidad_id AND m.factura_id=x.id' : '';
export const monedaCxpSql = (lab: boolean) => lab ? "COALESCE(m.moneda,'SIN_MONEDA')" : "'SIN_MONEDA'";
/**
 * Notas de crédito vigentes del proveedor aplicadas a la factura `x`. Independiente de la bandera de anticipos: depende solo de que la tabla exista
 * (se verifica una vez por proceso con `precalentarNotasCredito`, que cada entrada de lectura llama antes de armar el SQL). Las notas son siempre GTQ.
 */
let ncDisponible: boolean | null = null, retDisponible = false, compDisponible = false;
export async function precalentarNotasCredito(): Promise<void> {
  if (ncDisponible !== null) return;
  try { const [r] = await getPool().query<RowDataPacket[]>("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'cxp_nota_credito_lab' LIMIT 1"); ncDisponible = r.length > 0; }
  catch { ncDisponible = false; }
  // CIERRE-05 P0-C (C10): retenciones en compras asentadas por la alternativa contable sintética (tabla y columna `asentada`).
  try { const [r] = await getPool().query<RowDataPacket[]>("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'cont_retc_lab' AND column_name = 'asentada' LIMIT 1"); retDisponible = r.length > 0; }
  catch { retDisponible = false; }
  // CIERRE-07: compensaciones CxC/CxP vigentes (MIL-CONSOL-06 B): reducen el saldo del auxiliar igual que su asiento reduce el Mayor (misma definición que `anticipos-saldo-lab.ts`).
  try { const [r] = await getPool().query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('cxp_compensacion_aplicacion_lab','cxp_compensacion_lab')"); compDisponible = Number(r[0].n) === 2; }
  catch { compDisponible = false; }
}
const retencionCxpSql = () => retDisponible ? "COALESCE((SELECT SUM(r.monto_retenido) FROM cont_retc_lab r WHERE r.empresa_id=x.empresa_id AND r.entidad_id=x.entidad_id AND r.factura_id=x.id AND r.estado='VIGENTE' AND r.asentada=1),0)" : '0';
const compensacionCxpSql = () => compDisponible ? "COALESCE((SELECT SUM(ca.monto) FROM cxp_compensacion_aplicacion_lab ca JOIN cxp_compensacion_lab ck ON ck.empresa_id=ca.empresa_id AND ck.entidad_id=ca.entidad_id AND ck.id=ca.compensacion_id WHERE ca.empresa_id=x.empresa_id AND ca.entidad_id=x.entidad_id AND ca.factura_id=x.id AND ck.reversado_en IS NULL),0)" : '0';
export const creditoCxpSql = (_lab: boolean) => `(${ncDisponible ? "COALESCE((SELECT SUM(n.monto) FROM cxp_nota_credito_lab n WHERE n.empresa_id=x.empresa_id AND n.entidad_id=x.entidad_id AND n.factura_id=x.id AND n.reversado_en IS NULL),0)" : '0'} + ${retencionCxpSql()} + ${compensacionCxpSql()})`;
export const anticipoCxpSql = (lab: boolean) => lab ? "COALESCE((SELECT SUM(a.monto) FROM cxp_anticipo_aplicacion_lab a WHERE a.empresa_id=x.empresa_id AND a.entidad_id=x.entidad_id AND a.factura_id=x.id AND a.moneda=m.moneda AND a.reversado_en IS NULL),0)" : '0';

/**
 * Subconsulta (con su `ON`) del pagado vigente por factura: aplicaciones de pagos REGISTRADOS (los REVERSADOS no cuentan; la retención de ISR NO es
 * una aplicación) — la MISMA definición de `aplicaciones.ts`. Sin tablas de pagos: subconsulta vacía → pagado 0.00 exacto.
 * Sus `?` (empresa, entidad) van PRIMERO en el texto SQL: usar `paramsPagos`.
 */
export function subPagos(conPagos: boolean): string {
  return conPagos
    ? `(SELECT a.factura_id, SUM(a.monto) AS total
       FROM cxp_pago_aplicaciones a JOIN cxp_pagos g ON g.empresa_id = a.empresa_id AND g.entidad_id = a.entidad_id AND g.id = a.pago_id
      WHERE a.empresa_id = ? AND a.entidad_id = ? AND g.estado = 'REGISTRADO' GROUP BY a.factura_id) pg ON pg.factura_id = x.id`
    : "(SELECT NULL AS factura_id, 0 AS total FROM DUAL WHERE 1 = 0) pg ON pg.factura_id = x.id";
}
export const paramsPagos = (conPagos: boolean, empresaId: number, entidadId: number): SqlValue[] => (conPagos ? [empresaId, entidadId] : []);

/** Días desde el documento, tramo y situación de vencimiento a la fecha de corte (literal ya validado por `literalFecha`). */
export function exprsVencimiento(corteSql: string) {
  const dias = `GREATEST(0, DATEDIFF(${corteSql}, x.fecha_documento))`;
  const tramo = `CASE WHEN ${dias} <= 15 THEN '0-15' WHEN ${dias} <= 30 THEN '16-30' WHEN ${dias} <= 60 THEN '31-60' WHEN ${dias} <= 90 THEN '61-90' ELSE '90+' END`;
  const situacion = `CASE WHEN x.fecha_vencimiento IS NULL THEN 'SIN_VENCIMIENTO' WHEN x.fecha_vencimiento < ${corteSql} THEN 'VENCIDA' ELSE 'VIGENTE' END`;
  const diasVencidos = `CASE WHEN x.fecha_vencimiento IS NULL THEN NULL ELSE GREATEST(0, DATEDIFF(${corteSql}, x.fecha_vencimiento)) END`;
  return { dias, tramo, situacion, diasVencidos };
}

/** UNA transacción de solo lectura con instantánea consistente: filas, líneas y totales de una misma lectura no se desfasan. */
export async function enInstantanea<T>(fn: (c: PoolConnection) => Promise<T>, opciones: { lecturaRepetible?: boolean } = {}): Promise<T> {
  const c = await getPool().getConnection();
  try {
    if (opciones.lecturaRepetible) await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await c.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    try { return await fn(c); } finally { await c.query("COMMIT"); }
  } finally {
    c.release();
  }
}

/**
 * La entidad debe pertenecer a la empresa de la sesión (404 si es de otra empresa o no existe). Las inactivas siguen siendo consultables
 * (historia). Esto NO es autorización por usuario–entidad (política vigente; ticket transversal #555).
 */
export async function exigirEntidadEnEmpresa(c: Pick<PoolConnection, "query">, empresaId: number, entidadId: number): Promise<void> {
  const [ent] = await c.query<RowDataPacket[]>("SELECT id FROM cont_entidades WHERE empresa_id = ? AND id = ? LIMIT 1", [empresaId, entidadId]);
  if (!ent[0]) throw new ErrorCxp("Entidad no disponible.", 404, "ENTIDAD_NO_DISPONIBLE");
}

/**
 * Ejecuta la lectura con las tablas de pagos; si no existen (M-3B1 sin aplicar) no puede haber pagos → reintenta con pagado 0.00 exacto. Si falta
 * cualquier otra tabla CxP (M-3A), responde MIGRACION_PENDIENTE (503).
 */
export async function conLecturaCxp<T>(fn: (conPagos: boolean) => Promise<T>, que = "este reporte"): Promise<T> {
  try {
    return await fn(true);
  } catch (e) {
    if (!esTablaInexistente(e)) throw e;
    if (mencionaPagos(e)) {
      try { return await fn(false); } catch (e2) { if (!esTablaInexistente(e2)) throw e2; }
    }
    throw new ErrorCxp(`Esquema de Cuentas por pagar pendiente. Aplica las migraciones CxP (M-3A y M-3B1) antes de usar ${que}.`, 503, "MIGRACION_PENDIENTE");
  }
}
