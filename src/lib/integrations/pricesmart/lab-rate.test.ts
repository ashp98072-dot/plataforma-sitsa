import { describe, expect, it } from 'vitest';
import { LAB_DEMO_FLAG, LAB_RATE_DEFAULT, labRatePerWindow } from './lab-gate';
import { parseCompositionConfig } from './composition-config';

const lab = (extra: Record<string, string | undefined> = {}) => ({ NODE_ENV: 'development', NOVALVION_ENV: 'sandbox', PRICESMART_LAB_DEMO: LAB_DEMO_FLAG, DB_HOST: '127.0.0.1', DB_NAME: 'sandbox_api02_abc', DB_USER: 'sandbox_api02_abc', PRICESMART_LAB_KEY: 'k'.repeat(40), ...extra });

describe('cuota de laboratorio (solo capacidad, protegida por las guardas del sandbox)', () => {
  it('por omisión 600 y sin variable no cambia nada', () => { expect(LAB_RATE_DEFAULT).toBe(600); expect(labRatePerWindow(lab())).toBe(600); });
  it('con las guardas del laboratorio cumplidas se respeta el valor pedido', () => { expect(labRatePerWindow(lab({ PRICESMART_LAB_RATE_PER_WINDOW: '60000' }))).toBe(60000); });
  it.each(['0', '-5', 'abc', '1.5', '', '99999999', '1e6', ' 100'])('valor inválido o fuera de rango %j → 600', (v) => { expect(labRatePerWindow(lab({ PRICESMART_LAB_RATE_PER_WINDOW: v }))).toBe(600); });
  it.each([
    ['producción', { NODE_ENV: 'production' }], ['no sandbox', { NOVALVION_ENV: undefined }], ['sin bandera', { PRICESMART_LAB_DEMO: undefined }], ['base remota', { DB_HOST: '10.0.0.5' }],
    ['base sin patrón de laboratorio', { DB_NAME: 'produccion' }], ['sin clave', { PRICESMART_LAB_KEY: undefined }],
  ])('sin las guardas (%s) la variable se IGNORA (600)', (_n, extra) => { expect(labRatePerWindow(lab({ PRICESMART_LAB_RATE_PER_WINDOW: '60000', ...extra }))).toBe(600); });
  it('una configuración de PRODUCCIÓN rechaza la variable (prefijo de laboratorio)', () => {
    const base = { PRICESMART_COMPOSITION_TARGET: 'PRODUCTION', PRICESMART_KMS_TARGET: 'PRODUCTION', PRICESMART_KMS_CURRENT_ALIAS: 'prod.k1', PRICESMART_KMS_ALLOWED_ALIASES: 'prod.k1',
      PRICESMART_DB_HOST: 'db.interno.example', PRICESMART_DB_PORT: '3306', PRICESMART_DB_SCHEMA: 'prod_pricesmart', PRICESMART_DB_RUNTIME_USER: 'ps_runtime', PRICESMART_DB_RUNTIME_HOST: 'localhost',
      PRICESMART_DB_REGISTRY_WRITER_USER: 'ps_registry', PRICESMART_DB_REGISTRY_WRITER_HOST: 'localhost', PRICESMART_DB_MIGRATION_USER: 'ps_migrator', PRICESMART_DB_MIGRATION_HOST: 'localhost' };
    expect(parseCompositionConfig(base as never).ok).toBe(true);
    const r = parseCompositionConfig({ ...base, PRICESMART_LAB_RATE_PER_WINDOW: '60000' } as never);
    expect(r.ok).toBe(false); expect(JSON.stringify(r)).toContain('PRICESMART_LAB_RATE_PER_WINDOW: variable de laboratorio presente');
  });
});
