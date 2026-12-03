import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
// @ts-expect-error módulo .mjs de CI sin tipos (patrón ya usado en canecas)
import { buildManifest, compareManifest } from '../../../../scripts/ci/pricesmart-boundaries/contract-guard.mjs';

// PRICESMART CIERRE-03 — guarda de rutas y contratos (ver contract-guard.mjs). Falla si cambia, aparece o desaparece cualquier ruta M2M, método HTTP, SQL, OpenAPI, Postman, material de infraestructura
// o de aprovisionamiento. Un cambio intencional regenera el manifiesto con `--write` y queda visible en el diff.
describe('CIERRE-03: los contratos visibles de PriceSmart no cambian', () => {
  const expected = JSON.parse(fs.readFileSync('scripts/ci/pricesmart-boundaries/contract-manifest.json', 'utf8'));
  const actual = buildManifest(process.cwd());
  it('las huellas de rutas M2M, SQL, OpenAPI, Postman, infraestructura y aprovisionamiento coinciden con el manifiesto', () => {
    expect(compareManifest(actual, expected)).toEqual([]);
  });
  it('las tres rutas M2M y las rutas de empresa/diagnóstico exportan exactamente los métodos HTTP esperados', () => {
    expect(actual.routes).toEqual({
      'src/app/api/admin/pricesmart/readiness/route.ts': ['GET'],
      'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/cancelacion/route.ts': ['POST'],
      'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/kpi/route.ts': ['GET'],
      'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/reconocer/route.ts': ['POST'],
      'src/app/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/route.ts': ['GET'],
      'src/app/api/integrations/pricesmart/v1/orders/[externalOrderId]/cancellation-requests/route.ts': ['GET', 'POST'],
      'src/app/api/integrations/pricesmart/v1/orders/[externalOrderId]/route.ts': ['GET', 'POST'],
      'src/app/api/integrations/pricesmart/v1/orders/route.ts': ['GET', 'POST'],
    });
  });
  it('el manifiesto cubre lo que se promete (no pasa en vacío)', () => {
    const f = Object.keys(expected.files);
    expect(f.some((x) => x.endsWith('openapi.homologation.json'))).toBe(true); expect(f.some((x) => x.endsWith('postman_collection.homologation.json'))).toBe(true);
    expect(f.some((x) => x.endsWith('.sql.in'))).toBe(true); expect(f).toContain('scripts/ci/pricesmart-homologation/provision.mjs'); expect(f).toContain('src/app/api/integrations/pricesmart/v1/orders/route.ts');
  });
});
