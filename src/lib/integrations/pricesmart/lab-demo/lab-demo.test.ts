import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseBody } from '../contracts';
import { labContract, labOrderSchema } from './contract';
import { createLabDemoHandler, labDemoGate, LAB_DEMO_FLAG } from './composition';
import { autoInstallLabDemo } from './autoinstall';
import { labCipher, labVerifier } from './lab-crypto';
import { createTmsLinker } from '../tms-link/tms-link';
import { backoffMs, classify, DEFAULT_RETRY_POLICY } from '../tms-link/link-retry';
import { handlePriceSmart, installPriceSmartHandler } from '../runtime';

const goodEnv = { NODE_ENV: 'development', NOVALVION_ENV: 'sandbox', PRICESMART_LAB_DEMO: LAB_DEMO_FLAG, DB_HOST: '127.0.0.1', DB_NAME: 'sandbox_api02_abc', DB_USER: 'sandbox_api02_abc', PRICESMART_LAB_KEY: 'k'.repeat(40) };
const order = (over: Record<string, unknown> = {}) => ({ schemaVersion: 'lab-demo-1', externalOrderId: 'ORD-1', originClubReference: 'QA-CLUB', recipient: { name: 'Club Ficticio' }, address: 'Calle ficticia 1', deliveryDate: '2030-01-15', ...over });
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

describe('API-12 contrato de prueba lab-demo-1 (separado del borrador api01-draft-1)', () => {
  it('acepta los datos logísticos mínimos y rechaza campos extra, fechas inexistentes y versiones ajenas', () => {
    expect(parseBody(bytes(order()), labOrderSchema).recipient.name).toBe('Club Ficticio');
    for (const bad of [order({ extra: 1 }), order({ deliveryDate: '2030-02-31' }), order({ schemaVersion: 'api01-draft-1' }), order({ recipient: {} }), order({ address: '' })]) expect(() => parseBody(bytes(bad), labOrderSchema)).toThrow('INVALID_INPUT');
  });
  it('la identidad de contenido cubre TODOS los campos (mismo id con otros datos no es la misma orden)', () => {
    const a = labContract.canonicalInput(labOrderSchema.parse(order())); const b = labContract.canonicalInput(labOrderSchema.parse(order({ address: 'Otra' })));
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
    expect(JSON.stringify(labContract.canonicalInput(labOrderSchema.parse(order())))).toBe(JSON.stringify(a));
  });
});

describe('API-12 la composición de laboratorio no puede activarse fuera de un laboratorio local', () => {
  it('la compuerta exige TODAS las condiciones', () => {
    expect(labDemoGate(goodEnv).ok).toBe(true);
    for (const [k, v] of [['NODE_ENV', 'production'], ['NOVALVION_ENV', 'production'], ['PRICESMART_LAB_DEMO', 'true'], ['DB_HOST', '10.0.0.5'], ['DB_NAME', 'produccion'], ['DB_USER', 'root'], ['PRICESMART_LAB_KEY', 'corta']] as const) {
      expect(labDemoGate({ ...goodEnv, [k]: v }).ok, k).toBe(false);
    }
    expect(labDemoGate({ ...goodEnv, PRICESMART_LAB_KEY: undefined }).ok).toBe(false);
  });
  it('sin las condiciones, ni se construye el manejador ni se instala, y las rutas siguen cerradas', async () => {
    expect(await createLabDemoHandler({ ...goodEnv, NODE_ENV: 'production' })).toBeNull();
    expect(await autoInstallLabDemo({ ...goodEnv, NODE_ENV: 'production' })).toBe(false);
    expect(await autoInstallLabDemo({})).toBe(false);
    installPriceSmartHandler(null);
    const res = await handlePriceSmart(new Request('http://localhost/api/integrations/pricesmart/v1/orders', { method: 'POST', body: '{}' }));
    expect(res.status).toBe(503);
  });
  it('el verificador de laboratorio rechaza firmas ajenas y el cifrador exige una clave suficiente', async () => {
    const v = labVerifier('k'.repeat(40)); const payload = Buffer.from(JSON.stringify({ k: 'a', proof: {} })).toString('base64url');
    expect(await v.verify(new TextEncoder().encode(`${payload}.${'0'.repeat(64)}`))).toBeNull();
    expect(await v.verify(new TextEncoder().encode('basura'))).toBeNull();
    expect(() => labCipher('corta')).toThrow();
    const c = labCipher('k'.repeat(40)); const sealed = await c.seal({ schemaVersion: 'x', externalOrderId: 'a', originClubReference: 'b' } as never, 'ctx');
    expect(await c.open(sealed.ciphertext, sealed.keyReference, 'ctx')).toMatchObject({ externalOrderId: 'a' });
    await expect(c.open(sealed.ciphertext, sealed.keyReference, 'otro-contexto')).rejects.toThrow();
  });
  it('la clave y el flag de laboratorio no están escritos en el repositorio', () => {
    for (const f of ['lab-demo/composition.ts', 'lab-demo/autoinstall.ts', 'lab-demo/lab-crypto.ts', 'tms-link/tms-link.ts']) {
      const text = readFileSync(`src/lib/integrations/pricesmart/${f}`, 'utf8');
      expect(text).not.toMatch(/PRICESMART_LAB_KEY\s*=\s*['"`][^'"`]{8,}/);
    }
  });
});

// ---- RELEASE_LOCK: un fallo al liberar el bloqueo no oculta errores ni sustituye el resultado
vi.mock('@/lib/tms/solicitudes-cliente', () => ({ crearSolicitudCliente: vi.fn() }));
vi.mock('@/lib/auditoria', () => ({ registrarAuditoria: vi.fn(), registrarAuditoriaTx: vi.fn() }));
describe('API-12 liberación del bloqueo de vinculación', () => {
  const scope = { environment: 'sandbox' as const, tenantId: 1, clientId: 1, integrationId: 'pricesmart-lab' };
  function harness(opts: { release: 'ok' | 'zero' | 'throws'; work: 'unmapped' | 'throws' }) {
    const calls = { destroyed: 0, released: 0 };
    const conn = {
      async query(sql: string) {
        if (sql.includes('GET_LOCK')) return [[{ ok: 1 }]];
        if (sql.includes('RELEASE_LOCK')) { if (opts.release === 'throws') throw new Error('fallo al liberar'); return [[{ ok: opts.release === 'ok' ? 1 : 0 }]]; }
        throw new Error('consulta inesperada');
      },
      async execute() { if (opts.work === 'throws') throw new Error('fallo del trabajo'); return [[]]; },
      destroy() { calls.destroyed++; }, release() { calls.released++; },
    };
    const pool = { getConnection: async () => conn } as never;
    return { calls, linker: createTmsLinker({ pool, schema: 'sandbox_api02_x', repository: { runAtomic: async () => { throw new Error('no se usa'); } } as never }) };
  }
  it('liberación correcta: sin advertencia y la conexión vuelve al pool', async () => {
    const h = harness({ release: 'ok', work: 'unmapped' });
    expect(await h.linker.link(scope, 'A1')).toEqual({ state: 'UNMAPPED' }); expect(h.calls).toEqual({ destroyed: 0, released: 1 });
  });
  it('fallo (excepción o 0) al liberar con trabajo correcto: el resultado se conserva, se informa la advertencia y se destruye la conexión', async () => {
    for (const release of ['throws', 'zero'] as const) {
      const h = harness({ release, work: 'unmapped' });
      expect(await h.linker.link(scope, 'A1')).toEqual({ state: 'UNMAPPED', warning: 'LOCK_RELEASE_FAILED' }); expect(h.calls).toEqual({ destroyed: 1, released: 0 });
    }
  });
  it('fallo al liberar con el trabajo fallido: se propaga el error ORIGINAL del trabajo (no el de liberación)', async () => {
    for (const release of ['throws', 'zero'] as const) {
      const h = harness({ release, work: 'throws' });
      await expect(h.linker.link(scope, 'A1')).rejects.toThrow('fallo del trabajo'); expect(h.calls).toEqual({ destroyed: 1, released: 0 });
    }
  });
});

// ---- API-13: política de reintentos (pura)
describe('API-13 clasificación y retroceso de reintentos', () => {
  const p = { ...DEFAULT_RETRY_POLICY, maxAttempts: 3, baseDelayMs: 1000, maxDelayMs: 5000 };
  it('retroceso exponencial acotado', () => { expect([1, 2, 3, 4, 5].map((n) => backoffMs(p, n))).toEqual([1000, 2000, 4000, 5000, 5000]); });
  it('éxito → DONE; rechazo del TMS y ambigüedad → BLOQUEADA sin reintento; transitorios → PENDIENTE y AGOTADA al llegar al máximo', () => {
    expect(classify({ state: 'LINKED', solicitudId: 1 }, 1, p).status).toBe('DONE'); expect(classify({ state: 'ALREADY_LINKED', solicitudId: 1 }, 2, p).status).toBe('DONE');
    expect(classify({ state: 'REJECTED_BY_TMS', detail: 'x'.repeat(500) }, 1, p)).toMatchObject({ status: 'BLOCKED', delayMs: 0 }); expect(classify({ state: 'REJECTED_BY_TMS', detail: 'x'.repeat(500) }, 1, p).detail).toHaveLength(200);
    expect(classify({ state: 'RECOVERY_AMBIGUOUS' }, 1, p).status).toBe('BLOCKED');
    for (const state of ['UNMAPPED', 'LOCK_TIMEOUT', 'ORDER_NOT_FOUND'] as const) {
      expect(classify({ state }, 1, p)).toMatchObject({ status: 'PENDING', delayMs: 1000 }); expect(classify({ state }, 2, p)).toMatchObject({ status: 'PENDING', delayMs: 2000 }); expect(classify({ state }, 3, p)).toMatchObject({ status: 'EXHAUSTED', delayMs: 0 });
    }
  });
  it('una excepción nunca guarda su mensaje: solo un código corto', () => {
    const c = classify({ thrown: Object.assign(new Error('contiene datos sensibles del cliente'), { code: 'ER_LOCK_DEADLOCK' }) }, 1, p);
    expect(c).toMatchObject({ status: 'PENDING', outcome: 'ERROR', detail: 'ER_LOCK_DEADLOCK' }); expect(JSON.stringify(c)).not.toContain('sensibles');
    expect(classify({ thrown: 'texto' }, 3, p).status).toBe('EXHAUSTED');
  });
});

// ---- API-13 (auditoría de #604): un fallo al restaurar el nivel de aislamiento no oculta el error original ni cambia el resultado
import { createLinkRetry } from '../tms-link/link-retry';
describe('API-13 restauración del aislamiento en el trabajador de reintentos', () => {
  function pool(o: { restoreFails: boolean; executeThrows?: Error }) {
    const calls = { destroyed: 0, released: 0 };
    const conn = {
      async query(sql: string) { if (/REPEATABLE READ/.test(sql) && o.restoreFails) throw new Error('fallo al restaurar el aislamiento'); return [[]]; },
      async execute() { if (o.executeThrows) throw o.executeThrows; return [[]]; },
      destroy() { calls.destroyed++; }, release() { calls.released++; },
    };
    return { calls, retry: createLinkRetry({ pool: { getConnection: async () => conn } as never, schema: 'sandbox_api02_x', linker: { link: async () => ({ state: 'UNMAPPED' }) } }) };
  }
  it('restauración correcta: la conexión vuelve al pool', async () => {
    const h = pool({ restoreFails: false }); expect(await h.retry.claim(1)).toEqual([]); expect(h.calls).toEqual({ destroyed: 0, released: 1 });
  });
  it('fallo al restaurar con trabajo correcto: el resultado se conserva y la conexión se destruye (no vuelve al pool con el nivel alterado)', async () => {
    const h = pool({ restoreFails: true }); expect(await h.retry.claim(1)).toEqual([]); expect(h.calls).toEqual({ destroyed: 1, released: 0 });
  });
  it('fallo al restaurar con trabajo fallido: se propaga el error ORIGINAL, no el de la restauración', async () => {
    const h = pool({ restoreFails: true, executeThrows: new Error('error original del trabajo') });
    await expect(h.retry.claim(1)).rejects.toThrow('error original del trabajo'); expect(h.calls).toEqual({ destroyed: 1, released: 0 });
  });
  it('el código del registro de intentos solo inserta: no actualiza ni borra el historial', () => {
    const src = readFileSync('src/lib/integrations/pricesmart/tms-link/link-retry.ts', 'utf8');
    expect(src).not.toMatch(/UPDATE\s+\$\{A\}|DELETE\s+FROM\s+\$\{A\}|UPDATE\s+[`'"]?\S*ps_api13_link_attempts|DELETE\s+FROM\s+\S*ps_api13_link_attempts/);
    expect(src).toMatch(/INSERT INTO \$\{A\}/);
    const ddl = readFileSync('docs/integraciones/pricesmart/api13/staging-link-retry.sql.in', 'utf8'); expect(ddl).toContain("CHECK (event IN ('STARTED','FINISHED'))"); expect(ddl).not.toMatch(/finished_at/);
  });
});
