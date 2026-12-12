import type { RowDataPacket } from "mysql2/promise";
import type { PoolConnection } from "mysql2/promise";
import { AccesoFiscalB1, conAccionFiscalB1, type AccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

/** Para lecturas indirectas: bloquea la factura y su concesión durante toda la consulta. */
export async function conFacturaFiscalConsulta<T>(
  ambito: { empresaId: number; usuarioId: number; facturaId: number; accion?: AccionFiscalB1 },
  consultar: (conn: PoolConnection) => Promise<T>,
): Promise<T> {
  return conAccionFiscalB1({ ...ambito, accion: ambito.accion ?? "consulta" }, async (ids, conn) => {
    const [filas] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM fact_facturas WHERE empresa_id = ? AND id = ? AND entidad_id IN (${ids.map(() => "?").join(",")}) FOR UPDATE`,
      [ambito.empresaId, ambito.facturaId, ...ids],
    );
    if (!filas.length) throw new AccesoFiscalB1();
    return consultar(conn);
  });
}
