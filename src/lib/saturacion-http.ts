/**
 * NOVALVION B10 / P0 — Saturación del pool de conexiones → HTTP 503 controlado con Retry-After.
 * El pool conserva sus límites (CONEXIONES_MAX_POOL y cola de 50: son los del hosting). Solo se trata como saturación un error ACREDITADO del pool:
 *   POOL_ENQUEUELIMIT (cola llena) y ER_CON_COUNT_ERROR (el servidor rechazó la conexión por exceso). NINGÚN otro 500 se convierte en 503.
 * Mecanismo: db.ts marca, en un almacén por petición (AsyncLocalStorage), que el pool se saturó; `protegerSaturacion` envuelve el handler y
 *   · si el handler lanza un error de saturación → 503;
 *   · si el handler capturó el error y respondió 500 y la saturación fue el ÚLTIMO evento del pool de la petición → 503;
 *   · 401/403 y cualquier otro estado NO se tocan nunca (una denegación legítima sigue siéndolo aunque hubo saturación previa).
 *   · cualquier otra respuesta se devuelve intacta.
 * La saturación se produce al PEDIR la conexión, antes de abrir la transacción: esa sentencia no se ejecutó. Si el handler había hecho escrituras previas con otras
 * conexiones, el 503 no afirma que no hubo efecto: el mensaje indica reintentar con LA MISMA clave de idempotencia (que no duplica).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { NextResponse } from "next/server";

type Almacen = { saturado: boolean };   // saturado = el ÚLTIMO evento del pool en la petición fue una saturación
const claveAls = Symbol.for("novalvion.saturacion.als");
const g = globalThis as unknown as Record<symbol, AsyncLocalStorage<Almacen> | undefined>;
const als = (g[claveAls] ??= new AsyncLocalStorage<Almacen>());   // global: Next puede duplicar módulos por ruta

export const CODIGOS_SATURACION = ["POOL_ENQUEUELIMIT", "ER_CON_COUNT_ERROR"] as const;
export class ErrorSaturacionPool extends Error {
  readonly codigo = "SERVIDOR_SATURADO";
  constructor(readonly causa: string) { super("El servidor está atendiendo demasiadas operaciones."); }
}
export const esSaturacion = (e: unknown): boolean => e instanceof ErrorSaturacionPool || CODIGOS_SATURACION.includes((e as { code?: string } | null)?.code as never);
/** Lo llama el pool al fallar; deja la marca en la petición en curso (si la hay) y devuelve el MISMO error (conserva `code`). */
export function marcarSaturacion(e: unknown): unknown { if (esSaturacion(e)) { const s = als.getStore(); if (s) s.saturado = true; } return e; }
/** Un acceso posterior al pool que SÍ funcionó indica que la petición se recuperó: un fallo posterior ya no se atribuye a saturación. */
export function marcarRecuperado(): void { const s = als.getStore(); if (s) s.saturado = false; }

/** Espera sugerida: 1–4 s con variación para que los clientes no vuelvan todos a la vez. */
export const reintentarEnSegundos = () => 1 + Math.floor(Math.random() * 4);
export function respuestaSaturacion(): NextResponse {
  const s = reintentarEnSegundos();
  return NextResponse.json({
    error: "El servidor está atendiendo demasiadas operaciones. Espera unos segundos y reintenta. Si ya enviaste esta operación con una clave de idempotencia, reintenta con LA MISMA clave: no se duplicará.",
    codigo: "SERVIDOR_SATURADO", reintentarEnSegundos: s,
  }, { status: 503, headers: { "Retry-After": String(s), "Cache-Control": "private, no-store" } });
}
const RECONVERTIBLES = new Set([500]);   // 401/403 NUNCA se reconvierten por estado: la autorización que falla por saturación relanza el error (permisos.ts) y sale por la rama 'lanzó'

export function protegerSaturacion<A extends unknown[], R>(handler: (...a: A) => R | Promise<R>): (...a: A) => Promise<R> {
  return (...a: A) => als.run({ saturado: false }, async () => {
    let r: R;
    try { r = await handler(...a); } catch (e) { if (esSaturacion(e)) return respuestaSaturacion() as unknown as R; throw e; }
    if (als.getStore()?.saturado && RECONVERTIBLES.has((r as unknown as Response | undefined)?.status ?? 0)) return respuestaSaturacion() as unknown as R;
    return r;
  });
}

/** Envuelve `query`, `execute` y `getConnection` del pool para dejar la marca de saturación en la petición. Devuelve el mismo pool (no cambia límites ni cola). */
export function instrumentarPoolSaturacion<P extends object>(pool: P): P {
  for (const m of ["query", "execute", "getConnection"] as const) {
    const original = ((pool as Record<string, unknown>)[m] as (...a: unknown[]) => Promise<unknown>).bind(pool);
    (pool as Record<string, unknown>)[m] = async (...a: unknown[]) => { try { const r = await original(...a); marcarRecuperado(); return r; } catch (e) { throw marcarSaturacion(e); } };
  }
  return pool;
}
