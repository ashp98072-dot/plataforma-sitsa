import mysql, {
  type ConnectionOptions,
  type Pool,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";
import { loadRuntimeEnv } from "./load-env";
import { sandboxMode } from "../../scripts/sandbox-config.mjs";
import { sandboxPool } from "./sandbox-db";
import { alcanceActual, registrarConfigControl } from "./db-plazo";
import { instrumentarPoolSaturacion } from "./saturacion-http";
import { conexionFiscalActual, exigirSqlCompatibleConTransaccionFiscal } from "./contabilidad/conexion-fiscal-contexto";

type EstadoPool = { pool: Pool; sandbox: boolean; control: ConnectionOptions | null };
const clavePool = Symbol.for("novalvion.db.pool");
const almacen = globalThis as unknown as Record<symbol, EstadoPool | undefined>;
export const CONEXIONES_MAX_POOL = 15;

export type SqlValue = string | number | boolean | Date | null;
export type SqlParams = SqlValue[];

export function getPool(): Pool {
  const existente = almacen[clavePool];
  if (existente) {
    if (sandboxMode() !== existente.sandbox) throw new Error("No se puede cambiar el entorno de un pool activo.");
    if (sandboxMode()) loadRuntimeEnv();
    registrarConfigControl(existente.control);
    return existente.pool;
  }
  loadRuntimeEnv();
  const user = process.env.DB_USER;
  const database = process.env.DB_NAME;
  if (!user || !database) {
    throw new Error("Faltan DB_USER / DB_NAME en variables de entorno.");
  }
  // Hostinger: localhost/@'%' falla; forzar IPv4
  let host = (process.env.DB_HOST ?? "127.0.0.1").trim();
  if (host === "localhost") host = "127.0.0.1";
  const raw = mysql.createPool({
    host,
    port: Number(process.env.DB_PORT ?? "3306"),
    user,
    password: process.env.DB_PASSWORD ?? "",
    database,
    waitForConnections: true,
    connectionLimit: CONEXIONES_MAX_POOL,
    queueLimit: 50,
    enableKeepAlive: true,
    maxIdle: 3,
    idleTimeout: 60_000,
    timezone: "local",
  });
  instrumentarPoolSaturacion(raw);   // B10: marca la saturación acreditada de la petición; los límites del pool no cambian
  const sandbox = sandboxMode();
  // Conexión de CONTROL (KILL QUERY) independiente del pool, solo para cancelar sentencias vencidas (db-plazo). Nunca en modo sandbox.
  const control: ConnectionOptions | null = sandbox ? null : { host, port: Number(process.env.DB_PORT ?? "3306"), user, password: process.env.DB_PASSWORD ?? "", database };
  const estado: EstadoPool = { pool: sandbox ? sandboxPool(raw) : raw, sandbox, control };
  almacen[clavePool] = estado;
  registrarConfigControl(control);
  return estado.pool;
}

export async function query<T extends RowDataPacket[]>(
  sql: string,
  params: SqlParams = [],
): Promise<T> {
  // Dentro de `conPlazo` (db-plazo.ts) la sentencia pasa por la conexión dedicada de esa operación (con plazo y cancelación); fuera, igual que siempre.
  const alcance = alcanceActual();
  const fiscal = conexionFiscalActual();
  if (fiscal && alcance) throw new Error("No se puede combinar un plazo SQL con una transacción fiscal.");
  if (fiscal) { exigirSqlCompatibleConTransaccionFiscal(sql); return (await fiscal.query<T>(sql, params))[0]; }
  if (alcance) return ((await alcance.consultar(sql, params, "query")) as [T, unknown])[0];
  const [rows] = await getPool().query<T>(sql, params);
  return rows;
}

export async function execute(
  sql: string,
  params: SqlParams = [],
): Promise<ResultSetHeader> {
  const alcance = alcanceActual();
  const fiscal = conexionFiscalActual();
  if (fiscal && alcance) throw new Error("No se puede combinar un plazo SQL con una transacción fiscal.");
  if (fiscal) { exigirSqlCompatibleConTransaccionFiscal(sql); return (await fiscal.execute<ResultSetHeader>(sql, params))[0]; }
  if (alcance) return ((await alcance.consultar(sql, params, "execute")) as [ResultSetHeader, unknown])[0];
  const [result] = await getPool().execute<ResultSetHeader>(sql, params);
  return result;
}
