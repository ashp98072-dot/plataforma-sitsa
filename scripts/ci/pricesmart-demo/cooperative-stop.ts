// PRICESMART CIERRE-03 (F-C03-03) — ejecución con PARADA COOPERATIVA: si una tarea falla, las demás reciben la señal y terminan; se espera a TODAS (incluido el ruido administrativo)
// antes de devolver el control, y solo entonces se relanza el primer error. Así ninguna tarea sigue viva al cerrar conexiones ni al iniciar otra prueba.
export type Stop = { readonly stopped: boolean };
export async function runCooperatively(tasks: ((s: Stop) => Promise<void>)[], background?: (s: Stop) => Promise<void>): Promise<void> {
  const s = { stopped: false }; let first: { error: unknown } | undefined;
  const wrap = (t: (s: Stop) => Promise<void>) => (async () => { try { await t(s); } catch (error) { first ??= { error }; s.stopped = true; } })();
  const bg = background ? wrap(background) : Promise.resolve();
  try { await Promise.allSettled(tasks.map(wrap)); } finally { s.stopped = true; await Promise.allSettled([bg]); }
  if (first) throw first.error;
}
