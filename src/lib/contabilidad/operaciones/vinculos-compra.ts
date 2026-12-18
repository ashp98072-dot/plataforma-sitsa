/** Vínculos Compras ↔ CxP usados por el escritor de la obligación y por los reversos (MIL-ACEL-11). Solo consultas dentro de la transacción del llamador. */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";

export const TIPOS_OBLIGACION_CXP = ["CXP_OBLIGACION", "CXP_OBLIGACION_DIRECTA", "CXP_OBLIGACION_RET", "CXP_OBLIGACION_DIRECTA_RET"] as const;
export const ORIGEN_NOTA_CREDITO_CXP = "CXP_NOTA_CREDITO";
export const SQL_TIPOS_OBLIGACION = TIPOS_OBLIGACION_CXP.map(t => `'${t}'`).join(",");
export const ORIGEN_FACTURA_CXP = "CXP_FACTURA";
const NORM = (col: string) => `UPPER(REGEXP_REPLACE(IFNULL(${col},''),'[^A-Za-z0-9]',''))`;

/** Líneas de compra que referencian la factura (mismo proveedor, serie y número normalizados). `bloquear` = FOR UPDATE, en orden de id. */
export async function lineasDeFacturaTx(c: PoolConnection, empresaId: number, f: { proveedorId: number; serieNorm: string; numeroNorm: string }, bloquear: boolean) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT l.id, l.requerimiento_id, l.total, r.estado, r.entidad_requirente_id ent FROM compras_requerimiento_lineas l
      JOIN compras_requerimientos r ON r.empresa_id=l.empresa_id AND r.id=l.requerimiento_id
      WHERE l.empresa_id=? AND l.proveedor_id=? AND ${NORM("l.serie_factura")}=? AND ${NORM("l.numero_factura")}=? ORDER BY l.id ${bloquear ? "FOR UPDATE" : ""}`, [empresaId, f.proveedorId, f.serieNorm, f.numeroNorm]);
  return r;
}

/** Atribución de la obligación de una factura (cualquiera de los dos tipos) y si su evento sigue vigente (no reversado). */
export async function obligacionDeFacturaTx(c: PoolConnection, empresaId: number, facturaId: number, bloquear: boolean) {
  const [at] = await c.query<RowDataPacket[]>(`SELECT tipo_evento, entidad_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=? AND origen_tipo=? AND origen_id=? AND tipo_evento IN (${SQL_TIPOS_OBLIGACION}) ${bloquear ? "FOR UPDATE" : ""}`, [empresaId, ORIGEN_FACTURA_CXP, facturaId]);
  if (!at.length) return null;
  const [rv] = await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [empresaId, at[0].entidad_id, at[0].evento_id]);
  return { tipoEvento: String(at[0].tipo_evento), entidadId: Number(at[0].entidad_id), eventoId: Number(at[0].evento_id), vigente: rv.length === 0 };
}

/** ¿La factura tiene pagos o anticipos aplicados sin reversar? Tolera bases sin las tablas (laboratorio parcial). */
export async function aplicacionesVigentesTx(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number): Promise<number> {
  let n = 0;
  for (const sql of [
    "SELECT COUNT(*) n FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.empresa_id=ap.empresa_id AND p.entidad_id=ap.entidad_id AND p.id=ap.pago_id WHERE ap.empresa_id=? AND ap.entidad_id=? AND ap.factura_id=? AND p.estado <> 'REVERSADO'",
    "SELECT COUNT(*) n FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND reversado_en IS NULL",
    "SELECT COUNT(*) n FROM cxp_nota_credito_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND reversado_en IS NULL",
  ]) {
    try { n += Number((await c.query<RowDataPacket[]>(sql, [empresaId, entidadId, facturaId]))[0][0].n); }
    catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE" && (e as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw e; }
  }
  return n;
}
