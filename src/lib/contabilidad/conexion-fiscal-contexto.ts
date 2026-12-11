import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolConnection } from "mysql2/promise";

const contexto = new AsyncLocalStorage<PoolConnection>();
/** Conexión de la operación fiscal; el consumidor no debe liberarla. */
export const conexionFiscalActual = () => contexto.getStore();
export function conConexionFiscal<T>(conexion: PoolConnection, fn: () => Promise<T>): Promise<T> {
  if (conexionFiscalActual()) throw new Error("No se permiten operaciones fiscales anidadas.");
  return contexto.run(conexion, fn);
}
