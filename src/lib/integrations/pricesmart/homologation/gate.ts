// PRICESMART — COMPUERTA DE PROCESO del sandbox de homologación, en un módulo PURO y sin importaciones (extraída SIN CAMBIOS de `runtime.ts`, que la re-exporta).
// Está aparte para que otros consumidores de solo comprobación (la operación interna de Operaciones, CIERRE-02) puedan reutilizarla SIN importar la composición del runtime
// (la prueba estática de `provisioning.test.ts` exige que nada fuera de `boot.ts` importe el módulo del runtime de esta carpeta).

const SCHEMA = /^sandbox_api02_homolog_[a-z0-9_]{1,30}$/;

/** Condiciones de PROCESO del sandbox de homologación (puro): sandbox declarado, identificador `homolog-*`, base y cuenta `sandbox_api02_homolog_*`, y NINGUNA variable del laboratorio. */
export function homologationGate(env: Record<string, string | undefined>): { ok: true } | { ok: false; reason: string } {
  if (env.NOVALVION_ENV !== 'sandbox') return { ok: false, reason: 'NOT_SANDBOX' };
  if (!/^homolog-[a-z0-9]{1,16}$/.test(env.SANDBOX_ID ?? '')) return { ok: false, reason: 'SANDBOX_ID_NOT_HOMOLOG' };
  if (env.DB_HOST !== '127.0.0.1') return { ok: false, reason: 'DB_NOT_LOOPBACK' };
  if (!SCHEMA.test(env.DB_NAME ?? '') || !SCHEMA.test(env.DB_USER ?? '') || env.PRICESMART_DB_SCHEMA !== env.DB_NAME || env.PRICESMART_DB_RUNTIME_USER !== env.DB_USER) return { ok: false, reason: 'DB_NAMES_MISMATCH' };
  if (env.PRICESMART_RUNTIME_ENVIRONMENT !== 'sandbox') return { ok: false, reason: 'RUNTIME_ENVIRONMENT_NOT_SANDBOX' };
  if (Object.keys(env).some((k) => k.startsWith('PRICESMART_LAB_') && env[k] !== undefined && env[k] !== '')) return { ok: false, reason: 'LAB_VARIABLES_PRESENT' };
  return { ok: true };
}
