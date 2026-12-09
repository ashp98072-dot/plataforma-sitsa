import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPriceSmartHandlerInstalled, state } from './runtime-state';
import { POST as ordersPost, GET as ordersGet } from '../../../app/api/integrations/pricesmart/v1/orders/route';
import { GET as orderGet, POST as orderPost } from '../../../app/api/integrations/pricesmart/v1/orders/[externalOrderId]/route';
import { GET as cancelGet, POST as cancelPost } from '../../../app/api/integrations/pricesmart/v1/orders/[externalOrderId]/cancellation-requests/route';

// PRICESMART CIERRE-03 — comprobación a nivel HTTP (los manejadores REALES de las tres rutas M2M, con `Request`/`Response` reales) de que sin composición instalada el runtime está CERRADO:
// 503 DISABLED, sin escribir nada, sin instalar manejador y sin que la bandera de laboratorio lo abra en producción. No usa base de datos ni red.
const URL_ = 'http://localhost/api/integrations/pricesmart/v1/orders';
const call = (h: (r: Request) => Promise<Response>, method: string) => h(new Request(URL_, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }));
const routes: [string, (r: Request) => Promise<Response>, string][] = [
  ['POST /orders', ordersPost, 'POST'], ['GET /orders', ordersGet, 'GET'], ['GET /orders/{id}', orderGet, 'GET'], ['POST /orders/{id}', orderPost, 'POST'],
  ['GET /orders/{id}/cancellation-requests', cancelGet, 'GET'], ['POST /orders/{id}/cancellation-requests', cancelPost, 'POST'],
];
beforeEach(() => { state.handler = null; state.lab = null; });
afterEach(() => { vi.unstubAllEnvs(); state.handler = null; state.lab = null; });

describe('CIERRE-03: runtime DISABLED por HTTP', () => {
  const scenarios: [string, Record<string, string | undefined>][] = [
    ['sin bandera de laboratorio (entorno de pruebas)', {}],
    ['sin bandera, NODE_ENV=production', { NODE_ENV: 'production' }],
    ['con la bandera de laboratorio PERO NODE_ENV=production', { NODE_ENV: 'production', PRICESMART_LAB_DEMO: 'SINTETICO-LOCAL-SIN-PRODUCCION' }],
    ['con una bandera de laboratorio de valor incorrecto', { PRICESMART_LAB_DEMO: 'true' }],
  ];
  for (const [name, env] of scenarios) {
    it.each(routes)(`${name}: %s → 503 DISABLED, cuerpo mínimo y sin instalar nada`, async (_n, handler, method) => {
      vi.stubEnv('PRICESMART_LAB_DEMO', ''); for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string);
      const r = await call(handler, method); const body = await r.json();
      expect(r.status).toBe(503); expect(Object.keys(body).sort()).toEqual(['code', 'correlationId']); expect(body.code).toBe('DISABLED'); expect(String(body.correlationId)).toMatch(/^[0-9a-f-]{36}$/);
      expect(r.headers.get('cache-control')).toBe('no-store, private'); expect(r.headers.get('x-content-type-options')).toBe('nosniff'); expect(r.headers.get('content-type')).toContain('application/json');
      expect(isPriceSmartHandlerInstalled()).toBe(false);
    });
  }
  it('un manejador que falla no filtra detalles: 503 DISABLED', async () => {
    state.handler = async () => { throw new Error('PASSWORD SECRET'); };
    const r = await call(ordersPost, 'POST'); expect(r.status).toBe(503); expect(JSON.stringify(await r.json())).not.toContain('SECRET');
  });
});
