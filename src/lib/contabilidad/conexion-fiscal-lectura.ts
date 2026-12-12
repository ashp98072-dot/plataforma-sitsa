import type { PoolConnection } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { conexionFiscalActual } from "./conexion-fiscal-contexto";

/** Una conexión prestada pertenece a su transacción; solo se libera la adquirida aquí. */
export async function conConexionFiscalLectura<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const actual = conexionFiscalActual();
  if (actual) return fn(actual);
  const conn = await getPool().getConnection();
  try { return await fn(conn); }
  finally { conn.release(); }
}
