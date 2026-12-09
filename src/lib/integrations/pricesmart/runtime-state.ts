// PRICESMART API-11/15 — estado del handler, en un módulo PURO (sin importar la composición del laboratorio, base de datos ni TMS). runtime.ts y el diagnóstico administrativo lo comparten.
export type PriceSmartHandler = (request: Request) => Promise<Response>;
/** CIERRE-03 E6 — ganchos del laboratorio, REGISTRADOS desde `lab-demo/lab-entry.ts` (único punto de entrada de laboratorio). El código operativo no importa `lab-demo/`: solo llama a estos ganchos si existen.
 *  Cada gancho vuelve a comprobar TODAS sus condiciones (bandera, NODE_ENV, sandbox, loopback…): registrarlo no activa nada. */
export type LabHooks = {
  /** Instalación perezosa del manejador de laboratorio (P2: se conserva); devuelve false si las condiciones no se cumplen. */
  install: (env?: Record<string, string | undefined>) => Promise<boolean>;
  /** Carga diferida de los proveedores SINTÉTICOS de prueba (solo la pide `homologation/providers.ts` tras su propia compuerta). */
  loadSynthetic: () => Promise<{ createSyntheticProviders(key: string): unknown }>;
};
type State = { handler: PriceSmartHandler | null; lab: Promise<boolean> | null; hooks?: LabHooks | null };
// Singleton en globalThis: los paquetes de Next (rutas, instrumentación, recarga en caliente) pueden evaluar este módulo más de una vez.
const KEY = Symbol.for('novalvion.pricesmart.handler');
const store = globalThis as unknown as Record<symbol, State | undefined>;
export const state = (store[KEY] ??= { handler: null, lab: null, hooks: null });

export function installPriceSmartHandler(handler: PriceSmartHandler | null): void {
  if (handler !== null && typeof handler !== 'function') throw new TypeError('handler inválido');
  state.handler = handler;
}
/** Solo lectura: ¿hay un handler instalado? (lo usa el diagnóstico administrativo; no instala ni retira nada). */
export function isPriceSmartHandlerInstalled(): boolean { return state.handler !== null; }
/** Registra los ganchos de laboratorio (los llama `lab-demo/lab-entry.ts`). */
export function registerLabHooks(hooks: LabHooks | null): void { state.hooks = hooks; state.lab = null; }
