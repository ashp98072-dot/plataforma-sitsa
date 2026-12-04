// PRICESMART CIERRE-04 — guarda de peticiones del panel (pura): solo la petición MÁS RECIENTE y de la empresa ACTUAL puede escribir en el estado. `invalidar()` se llama al cambiar de empresa:
// cualquier respuesta (o fallo) que llegue después de una petición anterior se descarta.
export type GuardaPeticiones = { iniciar: () => number; invalidar: () => void; vigente: (token: number) => boolean };
export function crearGuardaPeticiones(): GuardaPeticiones {
  let gen = 0;
  return { iniciar: () => ++gen, invalidar: () => { gen++; }, vigente: (token) => token === gen };
}
/** Tiempo máximo de espera de una petición de refresco: pasado ese tiempo cuenta como fallo (una petición colgada no deja el panel «fresco»). */
export const TIMEOUT_REFRESCO_MS = 15_000;
/** Periodo del reloj propio del panel: la antigüedad de los datos se evalúa con ESTE reloj, no con la hora de la última respuesta HTTP. */
export const TICK_RELOJ_MS = 15_000;
