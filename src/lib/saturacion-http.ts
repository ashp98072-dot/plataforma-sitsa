/**
 * NOVALVION B10 / P0 — Saturación del pool de conexiones → HTTP 503 controlado con Retry-After.
 * El pool conserva sus límites (CONEXIONES_MAX_POOL y cola de 50: son los del hosting). Solo se trata como saturación un error ACREDITADO del pool:
 *   POOL_ENQUEUELIMIT (cola llena) y ER_CON_COUNT_ERROR (el servidor rechazó la conexión por exceso). NINGÚN otro 500 se convierte en 503.
 * Mecanismo CENTRAL (sin tocar ninguna ruta): `instalarProteccionSaturacionHttp()` (se llama desde instrumentation.ts) envuelve cada petición HTTP en un almacén por
 * petición (AsyncLocalStorage). El pool (db.ts → instrumentarPoolSaturacion) anota ahí cada acceso: saturación = «el ÚLTIMO evento del pool fue una saturación».
 * Al escribirse la cabecera de la respuesta de una ruta `/api/*`:
 *   · estado 500 (error lanzado sin capturar o 500 del handler) y la saturación fue el último evento del pool de la petición → se responde 503 + Retry-After;
 *   · cualquier otro estado (200, 4xx, 401/403…) o un 500 posterior a una recuperación del pool → se deja intacto: una denegación legítima nunca se transforma.
 * La autorización que falla por saturación no debe tragarse el error (permisos.ts lo relanza): así sale como 500 y de ahí a 503, nunca como «sin permiso».
 * La saturación se produce al PEDIR la conexión, antes de abrir la transacción: esa sentencia no se ejecutó. Si el handler había hecho escrituras previas con otras
 * conexiones, el 503 no afirma que no hubo efecto: el mensaje indica reintentar con LA MISMA clave de idempotencia (que no duplica).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";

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
const RECONVERTIBLES = new Set([500]);   // solo 500: 401/403 y todo lo demás NUNCA se reconvierten
/** Decisión pura: ¿se debe responder 503 en lugar de este estado? */
export const debeConvertirA503 = (status: number, saturado: boolean): boolean => saturado && RECONVERTIBLES.has(status);

const CUERPO_503 = (s: number) => JSON.stringify({
  error: "El servidor está atendiendo demasiadas operaciones. Espera unos segundos y reintenta. Si ya enviaste esta operación con una clave de idempotencia, reintenta con LA MISMA clave: no se duplicará.",
  codigo: "SERVIDOR_SATURADO", reintentarEnSegundos: s,
});

/** Ejecuta `fn` dentro del almacén de una petición (lo usa el hook HTTP y las pruebas). */
export const enPeticion = <T,>(fn: () => T): T => als.run({ saturado: false }, fn);
export const saturacionVigente = (): boolean => als.getStore()?.saturado === true;

type Res = import("node:http").ServerResponse;
function proteger(req: import("node:http").IncomingMessage, res: Res) {
  if (!String(req.url ?? "").startsWith("/api/")) return;       // páginas y estáticos no se tocan
  const r = res as unknown as Record<string, (...a: unknown[]) => unknown> & { statusCode: number };
  const original = { writeHead: r.writeHead.bind(res), write: r.write.bind(res), end: r.end.bind(res) };
  let convertida = false; let cuerpo = "";
  const alCierre = (...a: unknown[]) => a.find((x) => typeof x === "function") as (() => void) | undefined;
  /** Si la respuesta que se va a emitir es un 500 por saturación acreditada, prepara el 503 (cabeceras y cuerpo propios). Devuelve si está convertida. */
  const convertir = (estado: number): boolean => {
    if (convertida) return true;
    if (res.headersSent || !debeConvertirA503(estado, saturacionVigente())) return false;
    const s = reintentarEnSegundos(); cuerpo = CUERPO_503(s); convertida = true;
    for (const h of Object.keys(res.getHeaders())) res.removeHeader(h);
    res.setHeader("Content-Type", "application/json"); res.setHeader("Content-Length", Buffer.byteLength(cuerpo));
    res.setHeader("Retry-After", String(s)); res.setHeader("Cache-Control", "private, no-store");
    r.statusCode = 503;
    return true;
  };
  r.writeHead = (estado: unknown, ...resto: unknown[]) => (convertir(Number(estado)) ? original.writeHead(503) : original.writeHead(estado, ...resto));
  r.write = (chunk: unknown, ...resto: unknown[]) => {
    if (convertir(r.statusCode)) { alCierre(...resto)?.(); return true; }     // el cuerpo original se descarta
    return original.write(chunk, ...resto);
  };
  r.end = (...a: unknown[]) => {
    if (convertir(r.statusCode)) return original.end(cuerpo, "utf8", alCierre(...a));
    return original.end(...a);
  };
}

/** Instala (una sola vez por proceso) el hook central: cada petición HTTP corre en su propio almacén y sus respuestas 500 por saturación acreditada pasan a 503. */
export function instalarProteccionSaturacionHttp(): void {
  const marca = Symbol.for("novalvion.saturacion.http.instalada");
  const gg = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (gg[marca]) return;
  gg[marca] = true;
  const proto = http.Server.prototype as unknown as { emit: (this: unknown, ev: string, ...a: unknown[]) => boolean };
  const emitOriginal = proto.emit;
  proto.emit = function (this: unknown, ev: string, ...a: unknown[]) {
    if (ev !== "request") return emitOriginal.call(this, ev, ...a);
    return als.run({ saturado: false }, () => { proteger(a[0] as import("node:http").IncomingMessage, a[1] as Res); return emitOriginal.call(this, ev, ...a); });
  };
}

/** Envuelve `query`, `execute` y `getConnection` del pool para dejar la marca de saturación en la petición. Devuelve el mismo pool (no cambia límites ni cola). */
export function instrumentarPoolSaturacion<P extends object>(pool: P): P {
  // Solo un pool real tiene los tres métodos; un doble de prueba (p. ej. { query, execute }) queda intacto: conserva su identidad y sus espías.
  if (!(["query", "execute", "getConnection"] as const).every((m) => typeof (pool as Record<string, unknown>)[m] === "function")) return pool;
  for (const m of ["query", "execute", "getConnection"] as const) {
    const original = ((pool as Record<string, unknown>)[m] as (...a: unknown[]) => Promise<unknown>).bind(pool);
    (pool as Record<string, unknown>)[m] = async (...a: unknown[]) => { try { const r = await original(...a); marcarRecuperado(); return r; } catch (e) { throw marcarSaturacion(e); } };
  }
  return pool;
}
