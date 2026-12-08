import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";

// H29 — candados con nombre (GET_LOCK/RELEASE_LOCK) sin fugas de conexión. El candado vive en la SESIÓN de la conexión: devolver al pool una conexión que todavía lo retiene lo deja tomado para el siguiente
// que la reciba. Regla: la conexión solo vuelve al pool si se ACREDITA que no retiene nada (RELEASE_LOCK = 1, o nunca hubo candado); en cualquier otro caso se DESTRUYE (el servidor libera los candados al cerrar la sesión).
const LIMITE_RELEASE_MS = 5_000;

export type EstadoCandado = {
  /** GET_LOCK devolvió exactamente 1. */
  adquirido: boolean;
  /** El resultado de GET_LOCK no se conoce (la consulta lanzó una excepción): puede haberse tomado. */
  incierto?: boolean;
};
export type ResultadoLiberacion = "SIN_CANDADO" | "LIBERADA" | "DESTRUIDA";
type Conexion = Pick<PoolConnection, "query" | "release" | "destroy">;

const destruir = (conn: Conexion) => { try { conn.destroy(); } catch { /* ya cerrada */ } };

/**
 * Libera la conexión de un candado SIN lanzar nunca y sin dejar nada retenido:
 * incierto → destruir; sin candado → release; con candado → RELEASE_LOCK acotado en tiempo, y solo `1` permite el release (excepción, tiempo agotado, 0 o NULL → destruir).
 * Llamar UNA vez, desde un `finally`.
 */
export async function liberarCandado(conn: Conexion, clave: string, estado: EstadoCandado): Promise<ResultadoLiberacion> {
  if (estado.incierto) { destruir(conn); return "DESTRUIDA"; }
  if (!estado.adquirido) { try { conn.release(); } catch { destruir(conn); return "DESTRUIDA"; } return "SIN_CANDADO"; }
  let acreditada = false;
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    const respuesta = await Promise.race([
      conn.query<RowDataPacket[]>("SELECT RELEASE_LOCK(?) AS l", [clave]),
      new Promise<never>((_, rechazar) => { temporizador = setTimeout(() => rechazar(new Error("RELEASE_LOCK sin respuesta a tiempo")), LIMITE_RELEASE_MS); }),
    ]);
    acreditada = Number((respuesta as [RowDataPacket[], unknown])[0]?.[0]?.l) === 1;
  } catch { acreditada = false; }
  finally { if (temporizador) clearTimeout(temporizador); }
  if (!acreditada) { destruir(conn); return "DESTRUIDA"; }
  try { conn.release(); } catch { destruir(conn); return "DESTRUIDA"; }
  return "LIBERADA";
}

/**
 * Adquisición de «mejor esfuerzo» (como antes en Flota): conexión + GET_LOCK. Devuelve `null` SIN dejar ninguna conexión retenida cuando no hay candado:
 * no se obtuvo la conexión, la consulta falló (la conexión se destruye: no se sabe si lo tomó) o GET_LOCK no devolvió 1 (timeout/NULL: la conexión no retiene nada y se devuelve). Con `1` devuelve la conexión, que se debe liberar con `liberarCandado({ adquirido: true })`.
 */
export async function adquirirCandado(pool: Pick<Pool, "getConnection">, clave: string, segundos: number): Promise<PoolConnection | null> {
  let conn: PoolConnection;
  try { conn = await pool.getConnection(); } catch { return null; }
  let tomado = false;
  try {
    const [rows] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, ?) AS l", [clave, segundos]);
    tomado = Number(rows[0]?.l) === 1;
  } catch { destruir(conn); return null; }
  if (tomado) return conn;
  try { conn.release(); } catch { destruir(conn); }
  return null;
}
