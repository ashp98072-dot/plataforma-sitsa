import type { RowDataPacket } from "mysql2/promise";
import { query } from "@/lib/db";

/** Autorizada no demuestra recepción; entidad requirente no se infiere como libro fiscal. */
export async function consultarOrigenCompra(empresaId: number, entidadId: number, requerimientoId: number, lineaId: number) {
  const filas = await query<RowDataPacket[]>(
    `SELECT r.id AS requerimiento_id, r.version, r.estado, l.id AS linea_id,
            l.proveedor_id, l.serie_factura, l.numero_factura, CAST(l.total AS CHAR) AS total
       FROM compras_requerimientos r
       JOIN compras_requerimiento_lineas l ON l.empresa_id=r.empresa_id AND l.requerimiento_id=r.id
       JOIN cont_entidades e ON e.empresa_id=r.empresa_id AND e.id=r.entidad_requirente_id AND e.activa=1
      WHERE r.empresa_id=? AND r.entidad_requirente_id=? AND r.id=? AND l.id=? AND r.estado='Autorizada'`,
    [empresaId, entidadId, requerimientoId, lineaId],
  );
  if (!filas[0]) return null;
  const f = filas[0];
  return { requerimientoId: Number(f.requerimiento_id), version: Number(f.version), estado: String(f.estado),
    lineaId: Number(f.linea_id), proveedorId: Number(f.proveedor_id), serie: f.serie_factura == null ? null : String(f.serie_factura),
    numero: f.numero_factura == null ? null : String(f.numero_factura), totalReferencia: String(f.total),
    baseNeto: null, ivaMonto: null, fechaDocumento: null, fechaVencimiento: null };
}
