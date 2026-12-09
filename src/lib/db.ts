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

// H29: UN solo pool por proceso. `next dev` (y la recarga en caliente) evalúa este módulo una vez por paquete de ruta y por recarga; con una variable de módulo cada copia
// creaba su propio pool de 15 conexiones que nunca se cerraba (400 conexiones ≈ 27 pools). El estado vive en `globalThis` bajo un símbolo global (mismo patrón que `runtime-state.ts`).
type EstadoPool = { pool: Pool; sandbox: boolean; control: ConnectionOptions | null };
const CLAVE_ESTADO = Symbol.for("novalvion.db.pool");
const almacen = globalThis as unknown as Record<symbol, EstadoPool | undefined>;
/** Tope de conexiones del pool principal de este proceso (no es un parámetro de la base: es lo que el proceso puede abrir). */
export const CONEXIONES_MAX_POOL = 15;

export type SqlValue = string | number | boolean | Date | null;
export type SqlParams = SqlValue[];

export function getPool(): Pool {
  const existente = almacen[CLAVE_ESTADO];
  if (existente) {
    if (sandboxMode() !== existente.sandbox) throw new Error("No se puede cambiar el entorno de un pool activo.");
    if (sandboxMode()) loadRuntimeEnv();
    // Esta copia del módulo no creó el pool: registra igualmente la conexión de CONTROL (KILL QUERY) del db-plazo propio de esta copia.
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
    // Las conexiones ociosas se devuelven al servidor (por omisión el pool conserva hasta `connectionLimit` abiertas para siempre).
    maxIdle: 3,
    idleTimeout: 60_000,
    timezone: "local",
  });
  const sandbox = sandboxMode();
  // Conexión de CONTROL (KILL QUERY) independiente del pool, solo para cancelar sentencias vencidas (db-plazo). Nunca en modo sandbox.
  const control: ConnectionOptions | null = sandbox ? null : { host, port: Number(process.env.DB_PORT ?? "3306"), user, password: process.env.DB_PASSWORD ?? "", database };
  const estado: EstadoPool = { pool: sandbox ? sandboxPool(raw) : raw, sandbox, control };
  almacen[CLAVE_ESTADO] = estado;
  registrarConfigControl(control);
  return estado.pool;
}

export async function query<T extends RowDataPacket[]>(
  sql: string,
  params: SqlParams = [],
): Promise<T> {
  // Dentro de `conPlazo` (db-plazo.ts) la sentencia pasa por la conexión dedicada de esa operación (con plazo y cancelación); fuera, igual que siempre.
  const alcance = alcanceActual();
  if (alcance) return ((await alcance.consultar(sql, params, "query")) as [T, unknown])[0];
  const [rows] = await getPool().query<T>(sql, params);
  return rows;
}

export async function execute(
  sql: string,
  params: SqlParams = [],
): Promise<ResultSetHeader> {
  const alcance = alcanceActual();
  if (alcance) return ((await alcance.consultar(sql, params, "execute")) as [ResultSetHeader, unknown])[0];
  const [result] = await getPool().execute<ResultSetHeader>(sql, params);
  return result;
}
