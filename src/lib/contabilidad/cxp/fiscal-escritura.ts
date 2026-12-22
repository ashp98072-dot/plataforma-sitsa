import type { PoolConnection } from "mysql2/promise";
import { ErrorFiscalB1, exigirFiscalEscrituraTx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { ErrorCxp } from "./errores";

/** MIL-CONSOL-16 R02/R07: autorización fiscal por entidad (gestión o aprobación) dentro de la transacción de los escritores heredados de CxP; error 403 propio de CxP. */
export async function exigirFiscalCxpTx(conn: PoolConnection, empresaId: number, entidadId: number, usuarioId: number): Promise<void> {
  try { await exigirFiscalEscrituraTx(conn, { usuarioId, empresaId, entidadId }); }
  catch (e) { if (e instanceof ErrorFiscalB1) throw new ErrorCxp(e.message, 403, "SIN_AUTORIZACION_FISCAL"); throw e; }
}
