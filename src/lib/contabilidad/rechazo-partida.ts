export class ErrorHttp extends Error { constructor(m: string, public status: number, public codigo?: string) { super(m); } }

/** UAT-04: un rechazo es DEFINITIVO (la partida NO se registró y reintentarla no cambia nada) solo si el servidor respondió con una validación/denegación explícita: 400, 403, 404, 422, o 409 con código de negocio (p. ej. período cerrado). */
/** Todo lo demás (sin respuesta, red caída, 5xx, 408, 429 o 409 sin código: bloqueo/duplicado transitorio) es INCIERTO: la partida pendiente se CONSERVA para recuperarla con la misma operación. */
export function rechazoDefinitivo(e: unknown): boolean {
  if (!(e instanceof ErrorHttp)) return false;
  return [400, 403, 404, 422].includes(e.status) || (e.status === 409 && Boolean(e.codigo));
}
