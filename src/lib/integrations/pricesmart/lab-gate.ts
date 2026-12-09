// PRICESMART API-12/15 — condiciones del laboratorio, en un módulo PURO (sin base de datos, TMS ni red). Única implementación: la composición ejecutable y el diagnóstico administrativo la reutilizan.
export const LAB_DEMO_FLAG = 'SINTETICO-LOCAL-SIN-PRODUCCION';

export function labDemoGate(env: Record<string, string | undefined>): { ok: true } | { ok: false; reason: string } {
  if (env.NODE_ENV === 'production') return { ok: false, reason: 'NODE_ENV=production' };
  if (env.NOVALVION_ENV !== 'sandbox') return { ok: false, reason: 'no es sandbox' };
  if (env.PRICESMART_LAB_DEMO !== LAB_DEMO_FLAG) return { ok: false, reason: 'bandera de laboratorio ausente' };
  if (env.DB_HOST !== '127.0.0.1') return { ok: false, reason: 'la base no es loopback' };
  if (!/^sandbox_api02_[a-z0-9_]+$/.test(env.DB_NAME ?? '') || !/^sandbox_api02_[a-z0-9_]+$/.test(env.DB_USER ?? '')) return { ok: false, reason: 'base/cuenta sin el patrón del laboratorio' };
  if ((env.PRICESMART_LAB_KEY ?? '').length < 32) return { ok: false, reason: 'clave de laboratorio ausente o corta' };
  return { ok: true };
}

/**
 * Cuota de LABORATORIO (solicitudes por ventana). Valor por omisión 600 por minuto. `PRICESMART_LAB_RATE_PER_WINDOW` solo se lee DESPUÉS de `labDemoGate` (sandbox, no producción, base loopback con el patrón del laboratorio, bandera y clave)
 * y solo sirve para las pruebas de capacidad del laboratorio; cualquier variable `PRICESMART_LAB_*` hace fallar la configuración de PRODUCCIÓN (composition-config). Un valor inválido o fuera de rango vuelve al valor por omisión; el máximo acota un descuido.
 * NO modifica ninguna cuota productiva (el runtime real usa `PRICESMART_RATE_PER_WINDOW` de su propia configuración).
 */
export const LAB_RATE_DEFAULT = 600;
export const LAB_RATE_MAX = 1_000_000;
export function labRatePerWindow(env: Record<string, string | undefined>): number {
  if (!labDemoGate(env).ok) return LAB_RATE_DEFAULT;
  const raw = env.PRICESMART_LAB_RATE_PER_WINDOW;
  if (raw === undefined || !/^[1-9][0-9]{0,6}$/.test(raw)) return LAB_RATE_DEFAULT;
  return Math.min(Number(raw), LAB_RATE_MAX);
}

