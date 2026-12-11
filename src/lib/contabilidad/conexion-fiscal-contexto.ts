import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolConnection } from "mysql2/promise";

const contexto = new AsyncLocalStorage<PoolConnection>();
/** Conexión de la operación fiscal; el consumidor no debe liberarla. */
export const conexionFiscalActual = () => contexto.getStore();
/** MariaDB confirma implícitamente la transacción ante DDL y otras sentencias. */
export function exigirSqlCompatibleConTransaccionFiscal(sql: string): void {
  if (/\/\*![\s\S]*?\*\//.test(sql)) throw new Error("Comentarios SQL ejecutables incompatibles con la transacción fiscal.");
  const comienzo = sql.replace(/^(?:\s|\/\*[\s\S]*?\*\/|--[^\r\n]*(?:\r?\n|$)|#[^\r\n]*(?:\r?\n|$))*/, "");
  if (/^(?:CREATE|ALTER|DROP|TRUNCATE|RENAME|GRANT|REVOKE|LOCK|UNLOCK|BEGIN|START|COMMIT|ROLLBACK|SET|INSTALL|UNINSTALL|FLUSH|RESET|ANALYZE|OPTIMIZE|REPAIR)\b/i.test(comienzo)) {
    throw new Error("Sentencia incompatible con la transacción fiscal.");
  }
}
export function conConexionFiscal<T>(conexion: PoolConnection, fn: () => Promise<T>): Promise<T> {
  if (conexionFiscalActual()) throw new Error("No se permiten operaciones fiscales anidadas.");
  return contexto.run(conexion, fn);
}
