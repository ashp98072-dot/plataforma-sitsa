/**
 * NOVALVION B10 / P0 — Cliente: reintento LIMITADO y con espera progresiva ante un 503 SERVIDOR_SATURADO.
 * Seguridad: solo se reintenta si la operación es segura de repetir — lectura (GET/HEAD) o una escritura que lleva clave de idempotencia
 * (cabecera `Idempotency-Key` o campo `claveIdempotencia`/`clave` del cuerpo JSON); la clave se conserva IGUAL en cada intento, así que repetir no duplica.
 * Una escritura sin clave NO se reintenta: se devuelve el 503 para que la persona decida (la operación puede o no haberse aplicado).
 * Nunca reintenta otros estados (ni 500, ni 4xx, ni otros 503).
 */
export type ResultadoReintento = { respuesta: Response; intentos: number; reintentos: number; rechazos503: number; esperaTotalMs: number; reintentable: boolean };
export type OpcionesReintento = { maxReintentos?: number; baseMs?: number; topeMs?: number; dormir?: (ms: number) => Promise<void>; aleatorio?: () => number };

export function esOperacionSegura(init: RequestInit | undefined): boolean {
  const m = (init?.method ?? "GET").toUpperCase();
  if (m === "GET" || m === "HEAD") return true;
  const h = new Headers(init?.headers); if (h.get("Idempotency-Key")) return true;
  if (typeof init?.body === "string") { try { const j = JSON.parse(init.body); return !!(j && typeof j === "object" && (typeof j.claveIdempotencia === "string" || typeof j.clave === "string")); } catch { return false; } }
  return false;
}
/** Espera progresiva: max(Retry-After, base·2^n) + variación, con tope. */
export function esperaMs(n: number, retryAfter: number | null, o: Required<Pick<OpcionesReintento, "baseMs" | "topeMs" | "aleatorio">>): number {
  const exp = o.baseMs * 2 ** n, ra = retryAfter != null ? retryAfter * 1000 : 0;
  return Math.min(o.topeMs, Math.max(exp, ra) + Math.floor(o.aleatorio() * o.baseMs));
}
export async function fetchConReintento(input: RequestInfo | URL, init?: RequestInit, opciones: OpcionesReintento = {}, f: typeof fetch = fetch): Promise<ResultadoReintento> {
  const o = { maxReintentos: opciones.maxReintentos ?? 3, baseMs: opciones.baseMs ?? 500, topeMs: opciones.topeMs ?? 15000, dormir: opciones.dormir ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms))), aleatorio: opciones.aleatorio ?? Math.random };
  const segura = esOperacionSegura(init);
  let intentos = 0, rechazos503 = 0, esperaTotalMs = 0;
  for (;;) {
    intentos++; const r = await f(input, init);
    const saturada = r.status === 503 && (r.headers.get("Retry-After") !== null) && await r.clone().json().then(j => j?.codigo === "SERVIDOR_SATURADO", () => false);
    if (!saturada) return { respuesta: r, intentos, reintentos: intentos - 1, rechazos503, esperaTotalMs, reintentable: false };
    rechazos503++;
    if (!segura || intentos > o.maxReintentos) return { respuesta: r, intentos, reintentos: intentos - 1, rechazos503, esperaTotalMs, reintentable: segura };
    const ra = Number(r.headers.get("Retry-After")); const w = esperaMs(intentos - 1, Number.isFinite(ra) ? ra : null, o);
    esperaTotalMs += w; await o.dormir(w);
  }
}
