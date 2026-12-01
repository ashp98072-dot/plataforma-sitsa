import { describe, expect, it } from 'vitest';
import { compuertaOperacion, contextoAuditoria, esSinTablas, evaluarEntornoOperacion, identidadBdVerificada } from './entorno';
import { arbolBase, fsSimulado, RUTA_INDICADOR } from '../__tests__/fs-indicador';

// PRICESMART-CIERRE-02 — matriz de la compuerta de la operación interna (diseño §4 y §9).
const HOMOLOG = Object.freeze({ NODE_ENV: 'production', NOVALVION_ENV: 'sandbox', SANDBOX_ID: 'homolog-test1', DB_HOST: '127.0.0.1', DB_NAME: 'sandbox_api02_homolog_test1', DB_USER: 'sandbox_api02_homolog_test1_ha',
  PRICESMART_DB_SCHEMA: 'sandbox_api02_homolog_test1', PRICESMART_DB_RUNTIME_USER: 'sandbox_api02_homolog_test1_ha', PRICESMART_RUNTIME_ENVIRONMENT: 'sandbox' } as Record<string, string | undefined>);
const LAB = Object.freeze({ NODE_ENV: 'development', NOVALVION_ENV: 'sandbox', SANDBOX_ID: 'api06a-0123456789abcdef0123', DB_HOST: '127.0.0.1', DB_NAME: 'sandbox_api02_0123456789abcdef0123', DB_USER: 'sandbox_api02_0123456789abcdef0123',
  PRICESMART_LAB_DEMO: 'SINTETICO-LOCAL-SIN-PRODUCCION', PRICESMART_LAB_KEY: 'k'.repeat(64) } as Record<string, string | undefined>);
const env = (base: Record<string, string | undefined>, patch: Record<string, string | undefined> = {}) => ({ ...base, ...patch });

const libre = () => fsSimulado(arbolBase('ESTADO=LIBRE\nGENERACION=7\n')); const enCurso = () => fsSimulado(arbolBase('ESTADO=EN_CURSO\nGENERACION=8\n'));
const sinIndicador = () => { const a = arbolBase(); delete a[RUTA_INDICADOR]; return fsSimulado(a); };

type Fila = Record<string, unknown>;
const poolCon = (fila: Fila | null | Error) => ({ query: async () => { if (fila instanceof Error) throw fila; return [fila ? [fila] : [], []] as never; } });
const FILA_OK: Fila = { db: HOMOLOG.DB_NAME, environment: 'sandbox', sandbox_id: HOMOLOG.SANDBOX_ID };
const verificado = () => true; const noVerificado = () => false;

describe('CIERRE-02 G1/G2 — modo único y nunca producción (puro)', () => {
  it('sandbox de homologación verificado → HOMOLOGACION; laboratorio local → LAB', () => {
    expect(evaluarEntornoOperacion(env(HOMOLOG))).toEqual({ ok: true, modo: 'HOMOLOGACION', sandboxId: 'homolog-test1' });
    expect(evaluarEntornoOperacion(env(LAB))).toEqual({ ok: true, modo: 'LAB', sandboxId: LAB.SANDBOX_ID });
  });
  it('producción (Hostinger: sin NOVALVION_ENV) y cualquier entorno sin verificar → cerrado', () => {
    expect(evaluarEntornoOperacion({ NODE_ENV: 'production', DB_NAME: 'novalvion', DB_HOST: 'localhost' })).toEqual({ ok: false, motivo: 'ENTORNO_NO_VERIFICADO' });
    expect(evaluarEntornoOperacion({})).toEqual({ ok: false, motivo: 'ENTORNO_NO_VERIFICADO' });
    // las tablas o un esquema sandbox_api02_* NO bastan sin las condiciones de proceso
    expect(evaluarEntornoOperacion({ NOVALVION_ENV: 'sandbox', DB_NAME: 'sandbox_api02_homolog_test1', DB_HOST: '127.0.0.1' })).toEqual({ ok: false, motivo: 'ENTORNO_NO_VERIFICADO' });
  });
  it('cualquier declaración de producción cierra con motivo PRODUCCION', () => {
    expect(evaluarEntornoOperacion(env(HOMOLOG, { PRICESMART_RUNTIME_ENVIRONMENT: 'production' }))).toEqual({ ok: false, motivo: 'PRODUCCION' });
    expect(evaluarEntornoOperacion(env(HOMOLOG, { NOVALVION_ENV: 'production' }))).toEqual({ ok: false, motivo: 'PRODUCCION' });
    expect(evaluarEntornoOperacion(env(LAB, { PRICESMART_RUNTIME_ENVIRONMENT: 'production' }))).toEqual({ ok: false, motivo: 'PRODUCCION' });
  });
  it('homologación: cada condición de proceso de `homologationGate` es obligatoria', () => {
    for (const patch of [{ SANDBOX_ID: 'lab-1' }, { SANDBOX_ID: undefined }, { DB_HOST: '10.0.0.5' }, { DB_NAME: 'sandbox_api02_homolog_otro' }, { DB_USER: 'root' },
      { PRICESMART_RUNTIME_ENVIRONMENT: undefined }, { PRICESMART_DB_RUNTIME_USER: 'sandbox_api02_homolog_test1_hw' }])
      expect(evaluarEntornoOperacion(env(HOMOLOG, patch)).ok, JSON.stringify(patch)).toBe(false);
  });
  it('ninguna bandera de laboratorio se acepta en homologación, ni convierte un proceso de homologación en laboratorio (MODO_AMBIGUO)', () => {
    // con NODE_ENV=production el laboratorio ya está prohibido: cerrado
    expect(evaluarEntornoOperacion(env(HOMOLOG, { PRICESMART_LAB_DEMO: 'SINTETICO-LOCAL-SIN-PRODUCCION', PRICESMART_LAB_KEY: 'k'.repeat(64) })).ok).toBe(false);
    // con NODE_ENV=development pasaría `labDemoGate` (los nombres homolog_* encajan en su patrón general): se rechaza como ambiguo, no como LAB (que omitiría la marca)
    expect(evaluarEntornoOperacion(env(HOMOLOG, { NODE_ENV: 'development', PRICESMART_LAB_DEMO: 'SINTETICO-LOCAL-SIN-PRODUCCION', PRICESMART_LAB_KEY: 'k'.repeat(64) })))
      .toEqual({ ok: false, motivo: 'MODO_AMBIGUO' });
    expect(evaluarEntornoOperacion(env(LAB, { SANDBOX_ID: 'homolog-x' }))).toEqual({ ok: false, motivo: 'MODO_AMBIGUO' });
    expect(evaluarEntornoOperacion(env(HOMOLOG, { PRICESMART_LAB_WORKER_MS: '3000' })).ok).toBe(false);
  });
  it('laboratorio: sin bandera, sin clave o en NODE_ENV=production → cerrado', () => {
    for (const patch of [{ PRICESMART_LAB_DEMO: undefined }, { PRICESMART_LAB_KEY: 'corta' }, { NODE_ENV: 'production' }, { DB_HOST: 'db.example' }])
      expect(evaluarEntornoOperacion(env(LAB, patch)).ok, JSON.stringify(patch)).toBe(false);
  });
});

describe('CIERRE-02 G3 — identidad de la base', () => {
  it('exige pool sandbox verificado y novalvion_environment = (DB_NAME, sandbox, SANDBOX_ID)', async () => {
    expect(await identidadBdVerificada(poolCon(FILA_OK), HOMOLOG, verificado)).toBe(true);
    expect(await identidadBdVerificada(poolCon(FILA_OK), HOMOLOG, noVerificado)).toBe(false);
    expect(await identidadBdVerificada(poolCon({ ...FILA_OK, sandbox_id: 'homolog-otro' }), HOMOLOG, verificado)).toBe(false);
    expect(await identidadBdVerificada(poolCon({ ...FILA_OK, db: 'novalvion' }), HOMOLOG, verificado)).toBe(false);
    expect(await identidadBdVerificada(poolCon(null), HOMOLOG, verificado)).toBe(false);
    expect(await identidadBdVerificada(poolCon(Object.assign(new Error('x'), { code: 'ER_TABLEACCESS_DENIED_ERROR' })), HOMOLOG, verificado)).toBe(false);
  });
});

describe('CIERRE-02 — compuerta completa', () => {
  const deps = (fila: Fila | null = FILA_OK, ver = verificado, fs = libre()) => ({ pool: poolCon(fila), esPoolVerificado: ver, fs });
  it('lectura en homologación: G1–G3; no depende del indicador', async () => {
    for (const fs of [libre(), enCurso(), sinIndicador()]) expect(await compuertaOperacion('LECTURA', HOMOLOG, deps(FILA_OK, verificado, fs))).toEqual({ ok: true, modo: 'HOMOLOGACION', sandboxId: 'homolog-test1' });
  });
  it('escritura en homologación: requiere el indicador LIBRE de root (devuelve su generación); EN_CURSO o ausente → ESCRITURA_BLOQUEADA', async () => {
    expect(await compuertaOperacion('ESCRITURA', HOMOLOG, deps())).toEqual({ ok: true, modo: 'HOMOLOGACION', sandboxId: 'homolog-test1', generacion: 7 });
    expect(await compuertaOperacion('ESCRITURA', HOMOLOG, deps(FILA_OK, verificado, enCurso()))).toEqual({ ok: false, motivo: 'ESCRITURA_BLOQUEADA' });
    expect(await compuertaOperacion('ESCRITURA', HOMOLOG, deps(FILA_OK, verificado, sinIndicador()))).toEqual({ ok: false, motivo: 'ESCRITURA_BLOQUEADA' });
  });
  it('ninguna variable de entorno redirige el indicador: PRICESMART_INSTALLER_STATE_DIR (u otra) se ignora', async () => {
    expect(await compuertaOperacion('ESCRITURA', { ...HOMOLOG, PRICESMART_INSTALLER_STATE_DIR: '/tmp/vacio' }, deps(FILA_OK, verificado, sinIndicador()))).toEqual({ ok: false, motivo: 'ESCRITURA_BLOQUEADA' });
  });
  it('O-1: el modo del runtime y el interruptor NO intervienen (DISABLED u OFF siguen permitiendo la operación interna en un sandbox verificado)', async () => {
    for (const extra of [{ PRICESMART_RUNTIME_MODE: 'DISABLED' }, { PRICESMART_RUNTIME_MODE: undefined }, { PS_HOMOLOG_KILLSWITCH_FILE: '/run/off' }])
      expect((await compuertaOperacion('ESCRITURA', { ...HOMOLOG, ...extra }, deps())).ok).toBe(true);
  });
  it('identidad de base distinta o pool no verificado → IDENTIDAD_BD (también para leer)', async () => {
    expect(await compuertaOperacion('LECTURA', HOMOLOG, deps({ ...FILA_OK, sandbox_id: 'homolog-otro' }))).toEqual({ ok: false, motivo: 'IDENTIDAD_BD' });
    expect(await compuertaOperacion('LECTURA', HOMOLOG, deps(FILA_OK, noVerificado))).toEqual({ ok: false, motivo: 'IDENTIDAD_BD' });
  });
  it('producción: cerrado SIN consultar la base', async () => {
    let consultas = 0; const pool = { query: async () => { consultas++; return [[], []] as never; } };
    expect(await compuertaOperacion('LECTURA', { NODE_ENV: 'production', DB_NAME: 'novalvion' }, { pool, esPoolVerificado: verificado })).toEqual({ ok: false, motivo: 'ENTORNO_NO_VERIFICADO' });
    expect(consultas).toBe(0);
  });
  it('laboratorio: escritura sin indicador (no hay instalador), con la identidad de la base verificada', async () => {
    const fila = { db: LAB.DB_NAME, environment: 'sandbox', sandbox_id: LAB.SANDBOX_ID };
    expect(await compuertaOperacion('ESCRITURA', LAB, deps(fila, verificado, sinIndicador()))).toEqual({ ok: true, modo: 'LAB', sandboxId: LAB.SANDBOX_ID });
  });
});

describe('CIERRE-02 — utilidades', () => {
  it('contexto de auditoría y tablas ausentes', () => {
    expect(contextoAuditoria({ modo: 'HOMOLOGACION', sandboxId: 'homolog-test1' })).toBe('[PriceSmart homologación · homolog-test1]');
    expect(contextoAuditoria({ modo: 'LAB', sandboxId: 'api06a-x' })).toBe('[PriceSmart laboratorio · api06a-x]');
    expect(esSinTablas({ code: 'ER_NO_SUCH_TABLE' })).toBe(true); expect(esSinTablas({ code: 'ER_BAD_DB_ERROR' })).toBe(true); expect(esSinTablas({ code: 'ER_LOCK_DEADLOCK' })).toBe(false);
  });
});
