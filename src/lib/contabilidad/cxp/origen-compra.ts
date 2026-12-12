import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { query } from "@/lib/db";

/** Lectura acotada; la entidad requirente se compara, no se infiere como libro fiscal. */
export async function consultarOrigenCompra(empresaId: number, entidadId: number, requerimientoId: number, lineaId: number, conn?:PoolConnection) {
  const sql =
    `SELECT r.id AS requerimiento_id, r.version, r.estado, l.id AS linea_id,
            l.proveedor_id, l.serie_factura, l.numero_factura, CAST(l.total AS CHAR) AS total
       FROM compras_requerimientos r
       JOIN compras_requerimiento_lineas l ON l.empresa_id=r.empresa_id AND l.requerimiento_id=r.id
       JOIN cont_entidades e ON e.empresa_id=r.empresa_id AND e.id=r.entidad_requirente_id AND e.activa=1
      WHERE r.empresa_id=? AND r.entidad_requirente_id=? AND r.id=? AND l.id=? AND r.estado='Autorizada'`;
  const params=[empresaId, entidadId, requerimientoId, lineaId];
  const filas = conn ? (await conn.query<RowDataPacket[]>(`${sql} FOR UPDATE`,params))[0] : await query<RowDataPacket[]>(sql,params);
  if (!filas[0]) return null;
  const f = filas[0];
  return { requerimientoId: Number(f.requerimiento_id), version: Number(f.version), estado: String(f.estado),
    lineaId: Number(f.linea_id), proveedorId: Number(f.proveedor_id), serie: f.serie_factura == null ? null : String(f.serie_factura),
    numero: f.numero_factura == null ? null : String(f.numero_factura), totalReferencia: String(f.total),
    baseNeto: null, ivaMonto: null, fechaDocumento: null, fechaVencimiento: null };
}

/** Consulta acotada; Autorizada no implica recepción ni facturabilidad. */
export async function listarOrigenesCompra(empresaId: number, entidadId: number, busqueda = "", pagina = 1, conn?:PoolConnection) {
  if (!Number.isSafeInteger(pagina) || pagina < 1 || pagina > 10000 || busqueda.length > 100) throw new RangeError("Búsqueda inválida.");
  const limite = 20;
  const sql =
    `SELECT r.id AS requerimiento_id, r.codigo, r.estado, l.id AS linea_id,
            l.proveedor_nombre_snapshot AS proveedor, l.repuesto_descripcion AS descripcion,
            l.serie_factura, l.numero_factura
       FROM compras_requerimientos r
       JOIN compras_requerimiento_lineas l ON l.empresa_id=r.empresa_id AND l.requerimiento_id=r.id
       JOIN cont_entidades e ON e.empresa_id=r.empresa_id AND e.id=r.entidad_requirente_id AND e.activa=1
      WHERE r.empresa_id=? AND r.entidad_requirente_id=? AND r.estado='Autorizada'
        AND (r.codigo LIKE CONCAT('%', ?, '%') OR l.proveedor_nombre_snapshot LIKE CONCAT('%', ?, '%')
          OR l.serie_factura LIKE CONCAT('%', ?, '%') OR l.numero_factura LIKE CONCAT('%', ?, '%'))
      ORDER BY r.id DESC, l.orden, l.id LIMIT ? OFFSET ?`;
  const params=[empresaId, entidadId, busqueda, busqueda, busqueda, busqueda, limite + 1, (pagina - 1) * limite];
  const filas = conn ? (await conn.query<RowDataPacket[]>(sql,params))[0] : await query<RowDataPacket[]>(sql,params);
  return { pagina, hayMas: filas.length > limite, origenes: filas.slice(0, limite).map(f => ({
    requerimientoId: Number(f.requerimiento_id), lineaId: Number(f.linea_id), codigo: String(f.codigo),
    estado: String(f.estado), proveedor: String(f.proveedor ?? ""), descripcion: String(f.descripcion ?? ""),
    serie: f.serie_factura == null ? null : String(f.serie_factura), numero: f.numero_factura == null ? null : String(f.numero_factura),
  })) };
}
