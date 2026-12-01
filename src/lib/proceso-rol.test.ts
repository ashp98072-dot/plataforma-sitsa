import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { problemasProcesoOperaciones, redireccionOperaciones, rolProceso, rutaPermitidaOperaciones } from './proceso-rol';

// PRICESMART-CIERRE-02B — rol del proceso: el proceso de Operaciones del sandbox no atiende rutas M2M ni arranca workers (controles del servidor).
const OPS = { NOVALVION_ENV: 'sandbox', NOVALVION_PROCESS_ROLE: 'OPERACIONES', PRICESMART_RUNTIME_MODE: 'DISABLED' } as Record<string, string | undefined>;

describe('CIERRE-02B rol del proceso', () => {
  it('sin variable → GENERAL; OPERACIONES exacto → OPERACIONES; cualquier otro valor → INVALIDO', () => {
    expect(rolProceso({})).toBe('GENERAL'); expect(rolProceso({ NOVALVION_PROCESS_ROLE: '' })).toBe('GENERAL');
    expect(rolProceso({ NOVALVION_PROCESS_ROLE: 'OPERACIONES' })).toBe('OPERACIONES');
    for (const v of ['operaciones', 'M2M', 'OPERACIONES ', 'ADMIN']) expect(rolProceso({ NOVALVION_PROCESS_ROLE: v }), v).toBe('INVALIDO');
  });
  it('el proceso de Operaciones solo arranca en sandbox, con el runtime DESHABILITADO y sin variables del worker, del laboratorio ni de proveedores sintéticos', () => {
    expect(problemasProcesoOperaciones(OPS)).toEqual([]);
    expect(problemasProcesoOperaciones({ ...OPS, PRICESMART_RUNTIME_MODE: undefined })).toEqual([]);
    expect(problemasProcesoOperaciones({ ...OPS, NOVALVION_ENV: undefined })).toContain('NO_SANDBOX');
    expect(problemasProcesoOperaciones({ ...OPS, PRICESMART_RUNTIME_MODE: 'ENABLED' })).toContain('RUNTIME_NO_DESHABILITADO');
    for (const k of ['PS_HOMOLOG_WORKER_USER', 'PS_HOMOLOG_WORKER_PASSWORD', 'PS_HOMOLOG_SYNTHETIC_PROVIDERS', 'PS_HOMOLOG_KILLSWITCH_FILE', 'PRICESMART_LAB_DEMO', 'PRICESMART_LAB_KEY', 'PRICESMART_RUNTIME_ACK', 'PRICESMART_RATIFIED_DECISIONS'])
      expect(problemasProcesoOperaciones({ ...OPS, [k]: 'x' }), k).toContain(`VARIABLE_PROHIBIDA:${k}`);
  });
  it('lista cerrada de rutas: login, empresa, bandeja y sus tres rutas de PriceSmart; nada de M2M, KPI, administración ni otras áreas', () => {
    const si = [['GET', '/'], ['GET', '/login'], ['GET', '/select-empresa'], ['GET', '/e/kt-monaco'], ['GET', '/e/kt-monaco/tms/solicitudes-clientes'], ['POST', '/api/auth/login'], ['POST', '/api/auth/logout'],
      ['GET', '/api/auth/me'], ['POST', '/api/auth/select-empresa'], ['POST', '/api/auth/activity'], ['GET', '/api/empresas/kt-monaco/tms/solicitudes-clientes'], ['GET', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart'],
      ['POST', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart/reconocer'], ['POST', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart/cancelacion'], ['GET', '/_next/static/chunks/a.js'], ['HEAD', '/login']];
    // Las rutas de la API M2M se prueban dentro de su módulo (operacion/proceso-operaciones.test.ts): fuera de él no se nombran (guardia de contract.test.ts).
    const no = [
      ['GET', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart/kpi'], ['GET', '/api/admin/pricesmart/readiness'], ['POST', '/api/auth/cambiar-password'], ['GET', '/e/kt-monaco/tms/solicitudes-clientes/5'],
      ['GET', '/e/kt-monaco/rrhh'], ['GET', '/api/empresas/kt-monaco/tms/solicitudes-clientes/5'], ['POST', '/api/empresas/kt-monaco/tms/solicitudes-clientes'], ['DELETE', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart/reconocer'],
      ['GET', '/cliente-portal'], ['GET', '/portal/login'], ['GET', '/api/empresas/KT/tms/solicitudes-clientes'], ['GET', '/api/empresas/kt-monaco/tms/solicitudes-clientes/pricesmart/../../x'], ['GET', '/public/x.js']];
    for (const [m, p] of si) expect(rutaPermitidaOperaciones(m, p), `${m} ${p}`).toBe(true);
    for (const [m, p] of no) expect(rutaPermitidaOperaciones(m, p), `${m} ${p}`).toBe(false);
  });
  it('/e/<slug> lleva a la bandeja; ninguna otra ruta se redirige', () => {
    expect(redireccionOperaciones('/e/kt-monaco')).toBe('/e/kt-monaco/tms/solicitudes-clientes'); expect(redireccionOperaciones('/e/kt-monaco/')).toBe('/e/kt-monaco/tms/solicitudes-clientes');
    expect(redireccionOperaciones('/e/kt-monaco/tms/solicitudes-clientes')).toBeNull(); expect(redireccionOperaciones('/login')).toBeNull();
  });
  it('controles en el SERVIDOR: el arranque y el middleware consultan el rol (no solo la interfaz); el del manejador M2M se comprueba dentro de su módulo (operacion/aislamiento.test.ts)', () => {
    const src = path.resolve(__dirname, '..');
    const inst = readFileSync(path.join(src, 'instrumentation.ts'), 'utf8');
    expect(inst.indexOf('rolProceso(process.env)')).toBeGreaterThan(-1); expect(inst.indexOf('rolProceso(process.env)')).toBeLessThan(inst.indexOf('bootHomologationRuntime'));
    const mw = readFileSync(path.join(src, 'middleware.ts'), 'utf8'); expect(mw).toMatch(/rutaPermitidaOperaciones\(request\.method, pathname\)/);
    expect(mw.indexOf('rutaPermitidaOperaciones(')).toBeLessThan(mw.indexOf('pathname.startsWith("/api")'));   // antes de cualquier salida temprana
  });
});
