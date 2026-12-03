import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { registrarAuditoriaTx } from "@/lib/auditoria";

/** Preparación interna: no existe una vía para habilitarla con configuración o permisos. */
export const RECEPCION_HABILITADA = false;
export const PERMISOS_RECEPCION = Object.freeze({ ver: "compras_recepcion_ver", registrar: "compras_recepcion_registrar" });

type Entrada = { empresaId: number; requerimientoId: number; lineaId: number; actorId: number; version: number; clave: string; huella: Buffer; tipo: string; contenido: string };

/** Sin rutas ni concesiones. Recibe datos solo de un futuro adaptador autenticado. */
export async function registrarRecepcionPreparada(entrada: Entrada): Promise<never> {
  void entrada;
  if (!RECEPCION_HABILITADA) throw new Error("RECEPCION_DESHABILITADA");
  // La activación exige implementar primero autorización y serialización de revocación.
  throw new Error("AUTORIZACION_RECEPCION_NO_IMPLEMENTADA");
}

/** Borrador interno: obtiene conexión propia y no admite conexión/transacción del llamador. */
async function prepararTransaccionPropia(entrada: Entrada): Promise<string> {
  const conn: PoolConnection = await getPool().getConnection();
  let iniciada = false;
  let descartada = false;
  try {
    const [[estado]] = await conn.query<RowDataPacket[]>("SELECT @@in_transaction AS activa");
    if (Number(estado.activa) !== 0) { descartada = true; conn.destroy(); throw new Error("CONEXION_CON_TRANSACCION_PREEXISTENTE"); }
    await conn.beginTransaction(); iniciada = true;
    // Ninguna escritura: el protocolo de revocación y la migración productiva no están aprobados.
    await registrarAuditoriaTx(conn, { empresaId: entrada.empresaId, usuario: String(entrada.actorId), accion: "recepcion_preparada", modulo: "compras" });
    throw new Error("AUTORIZACION_RECEPCION_NO_IMPLEMENTADA");
  } finally {
    if (iniciada) {
      try { await conn.rollback(); } catch (error) { descartada = true; conn.destroy(); throw error; }
    }
    if (!descartada) conn.release();
  }
}
void prepararTransaccionPropia;
