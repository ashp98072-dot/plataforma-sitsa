import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { receivedRequestSchema, receivedWireSchema, TYPE_DELIVERY_VALUES } from './contract';
import { EXTERNAL_STATUSES, PLAN_STATES, SOLICITUD_STATES } from '../tms-contract-proposal';
import { DELIVERY_EVIDENCE_LEVELS } from '../delivery-evidence';

// PRICESMART — HOMOLOGACIÓN EXTERNA: el OpenAPI 3.1, la colección Postman y el environment que se entregan a PriceSmart deben describir lo REALMENTE implementado y no contener secretos ni rutas internas.
const DIR = 'docs/integraciones/pricesmart/homologacion-externa';
const spec = JSON.parse(readFileSync(`${DIR}/openapi.pricesmart.json`, 'utf8'));
const col = JSON.parse(readFileSync(`${DIR}/postman_collection.pricesmart.json`, 'utf8'));
const env = JSON.parse(readFileSync(`${DIR}/postman_environment.pricesmart.json`, 'utf8'));
const draft = JSON.parse(readFileSync('docs/integraciones/pricesmart/api04/openapi.draft.json', 'utf8'));
const STATUSES = ['IMPLEMENTED_RECEIVED', 'PROVISIONAL_LAB', 'PROPOSED_D08', 'PROPOSED_D09', 'PENDING_PRICESMART'];
type Item = { name: string; item?: Item[]; event?: { listen: string; script: { exec: string[] } }[]; request?: { method: string; url: { raw: string }; body?: { raw: string }; description: string } };
const leaves = (i: Item[]): Item[] => i.flatMap((x) => (x.item ? leaves(x.item) : [x]));
const all = leaves(col.item);
const fill = (raw: string) => raw.replaceAll('{{clubId}}', 'QA-CLUB').replaceAll('{{orderId}}', 'PSabc123').replaceAll('{{cancelOrderId}}', 'PSdef456').replaceAll('{{negOrderId}}', 'PSneg789').replaceAll('{{windowStart}}', '2031-01-01T13:00:00Z').replaceAll('{{windowEnd}}', '2031-01-01T14:00:00Z');

describe('Homologación externa: OpenAPI 3.1 ↔ código', () => {
  it('es 3.1, no ejecutable, sin esquema de seguridad supuesto y con D02/D13 pendientes', () => {
    expect(spec.openapi).toBe('3.1.0'); expect(spec['x-executable']).toBe(false); expect(spec['x-m2m-profile']).toBe('UNRESOLVED_D02');
    expect(spec.components.securitySchemes).toBeUndefined(); expect(spec.security).toBeUndefined(); expect(spec.servers).toEqual([]);
    expect(Object.keys(spec['x-pending-ratification'])).toEqual(expect.arrayContaining(['D02', 'D06', 'D07', 'D09', 'D13']));
    expect(spec.info.description).toMatch(/NO es un acuerdo contractual/); expect(spec.info.description).toMatch(/D13/);
  });
  it('mismas rutas y métodos que el transporte implementado; todo operación/esquema lleva un estado de contrato válido; la cancelación queda PENDIENTE', () => {
    const shape = (s: { paths: Record<string, Record<string, unknown>> }) => Object.entries(s.paths).map(([p, m]) => `${p} ${Object.keys(m).sort().join(',')}`).sort();
    expect(shape(spec)).toEqual(shape(draft));
    for (const [p, item] of Object.entries<Record<string, { 'x-contract-status'?: string }>>(spec.paths)) for (const [m, op] of Object.entries(item)) expect(STATUSES, `${m} ${p}`).toContain(op['x-contract-status']);
    for (const [n, s] of Object.entries<{ 'x-contract-status'?: string }>(spec.components.schemas)) expect(STATUSES, n).toContain(s['x-contract-status']);
    expect(spec.paths['/api/integrations/pricesmart/v1/orders/{externalOrderId}/cancellation-requests'].post['x-contract-status']).toBe('PENDING_PRICESMART');
  });
  it('ReceivedOrderInput describe EXACTAMENTE el esquema recibido (campos, anidados, obligatorios, límites, estrictos)', () => {
    const input = spec.components.schemas.ReceivedOrderInput; const shape = receivedWireSchema.shape;
    expect(Object.keys(input.properties).sort()).toEqual(Object.keys(shape).sort());
    expect([...input.required].sort()).toEqual(Object.keys(shape).sort()); expect(input.additionalProperties).toBe(false);
    expect(Object.keys(input.properties.contactInfo.properties).sort()).toEqual(['address', 'name', 'phone_number']); expect(input.properties.contactInfo.additionalProperties).toBe(false);
    expect(input.properties.typeDelivery.enum).toEqual([...TYPE_DELIVERY_VALUES]);
    const sample = { clubId: 'QA-CLUB', contactInfo: { address: 'Av. Ficticia 1', name: 'Nombre Ficticio', phone_number: '55501234' }, latitude: 14.6, longitude: -90.5, orderId: 'PSabc123', typeDelivery: 'SAME_DAY', deliveryWindowTime: '2031-01-01T13:00:00Z', endWindowTime: '2031-01-01T14:00:00Z' };
    expect(receivedRequestSchema.safeParse(sample).success).toBe(true);
    for (const bad of [{ typeDelivery: 'SAME_DAY/NEXT_DAY' }, { extra: 1 }, { latitude: 91 }, { latitude: '14.6' }, { deliveryWindowTime: '2031-01-01T13:00:00+06:00' }, { endWindowTime: '2031-01-01T13:00:00Z' }, { contactInfo: { ...sample.contactInfo, phone_number: 'abc' } }]) expect(receivedRequestSchema.safeParse({ ...sample, ...bad }).success, JSON.stringify(bad)).toBe(false);
    expect(input.properties.clubId.maxLength).toBe(64); expect(input.properties.latitude.minimum).toBe(-90); expect(input.properties.longitude.maximum).toBe(180);
  });
  it('estados externos y niveles de evidencia son los del código; ninguno afirma entrega (D13)', () => {
    const v = spec.components.schemas.LabOrderStatusView;
    expect(v.properties.proposedStatus.enum).toEqual([...EXTERNAL_STATUSES]);
    expect(v.properties.tms.properties.requestState.enum.filter((s: unknown) => s !== null)).toEqual([...SOLICITUD_STATES]);
    expect(v.properties.confirmsDelivery.const).toBe(false);
    expect(v.properties.tms.properties.deliveryEvidence.properties.level.enum).toEqual([...DELIVERY_EVIDENCE_LEVELS, 'UNAVAILABLE']);   // UNAVAILABLE = el TMS del entorno aún no tiene la tabla de confirmaciones
    expect(v.properties.tms.properties.deliveryEvidence.properties.confirmsDelivery.const).toBe(false); expect(v.properties.tms.properties.deliveryEvidence.properties.publishable.const).toBe(false);
    expect(PLAN_STATES.length).toBeGreaterThan(0);
  });
});

describe('Homologación externa: colección Postman y environment exclusivos de PriceSmart', () => {
  it('es Postman v2.1, solo usa las 3 rutas del contrato, sin rutas internas, URL real ni credenciales', () => {
    expect(col.info.schema).toBe('https://schema.getpostman.com/json/collection/v2.1.0/collection.json'); expect(all.length).toBe(18);
    const text = JSON.stringify(col) + JSON.stringify(env);
    expect(text).not.toMatch(/Bearer |Basic [A-Za-z0-9+/=]{8,}|client_secret|password|api[_-]?key|x-lab-evidence|PRICESMART_LAB|sandbox_api02_|localhost|127\.0\.0\.1|\/api\/empresas|\/tms\/|\/api\/admin|CryptoJS|HMAC/i);
    expect(text.replace('https://schema.getpostman.com/json/collection/v2.1.0/collection.json', '')).not.toMatch(/https?:\/\//);
    const pathOf = (raw: string) => raw.replace('{{baseUrl}}', '').replace(/\/orders\/(?:\{\{\w+\}\}|PSnoexiste\d+)/, '/orders/{externalOrderId}');
    for (const i of all) { const r = i.request!; expect(spec.paths[pathOf(r.url.raw)]?.[r.method.toLowerCase()], `${r.method} ${r.url.raw}`).toBeDefined(); }
  });
  it('el environment no contiene secretos ni valores reales (todo vacío; el valor de autenticación es de tipo secret)', () => {
    const vals = Object.fromEntries(env.values.map((v: { key: string; value: string; type: string }) => [v.key, v]));
    expect(Object.keys(vals).sort()).toEqual(['authHeaderName', 'authHeaderValue', 'baseUrl', 'clubId']);
    for (const v of env.values as { value: string }[]) expect(v.value).toBe('');
    expect(vals.authHeaderValue.type).toBe('secret');
  });
  it('los cuerpos de las órdenes válidas cumplen el esquema recibido y los de la carpeta B lo incumplen salvo B2; cada request declara su código esperado', () => {
    const posts = all.filter((i) => i.request!.method === 'POST' && i.request!.url.raw.endsWith('/orders'));
    expect(posts.length).toBe(13);
    for (const i of posts) {
      const ok = receivedRequestSchema.safeParse(JSON.parse(fill(i.request!.body!.raw))).success;
      const expected = /HTTP 202/.test(JSON.stringify(i.event)) ? true : /HTTP 409/.test(JSON.stringify(i.event)) ? true : false;
      if (/^PS-A3/.test(i.name)) expect(ok, i.name).toBe(true);   // 409 por cuerpo distinto, no por validación
      else expect(ok, i.name).toBe(expected);
    }
    for (const i of all) expect(JSON.stringify(i.event), i.name).toMatch(/to\.have\.status\(\d{3}\)/);
  });
  it('los scripts son JavaScript válido y no escriben variables de colección fuera de las propias (cada negativo usa variables locales)', () => {
    for (const i of all) for (const e of i.event ?? []) { expect(() => new Function('pm', e.script.exec.join('\n')), i.name).not.toThrow(); }
    for (const i of all.filter((x) => /^PS-B/.test(x.name))) expect(JSON.stringify(i.event), i.name).not.toMatch(/collectionVariables\.set/);
  });
});
