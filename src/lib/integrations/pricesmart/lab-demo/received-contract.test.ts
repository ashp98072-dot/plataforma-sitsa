import { afterEach, describe, expect, it } from 'vitest';
import { parseBody, type Principal } from '../contracts';
import { OrderApplication } from '../service';
import { ModelRepository } from '../__tests__/model-repository';
import { parseClub } from '../kpi/kpi-model';
import { labCompatContract, labContract, labOrderSchema, localDateInZone, parseUtcInstant, receivedObservations, receivedRequestSchema, receivedStoredSchema, translateOrderForTms, RECEIVED_SCHEMA_VERSION } from './contract';

// PRICESMART API-15 — contrato RECIBIDO (ejemplo de Leticia Mesén). Propuesta de adaptación NO ratificada (D06); estas pruebas fijan lo que SE decidió y lo que queda pendiente.
const EJEMPLO_LITERAL = { clubId: '6301', contactInfo: { address: 'Santa Bárbara, Heredia, Costa Rica', name: 'Jairo Garcia', phone_number: '12345678' }, latitude: 9.9452915, longitude: -84.16120939999999,
  orderId: 'C045638239', typeDelivery: 'SAME_DAY/NEXT_DAY', deliveryWindowTime: '2024-10-21T13:00:00Z', endWindowTime: '2024-10-21T14:00:00Z' };
const orden = (over: Record<string, unknown> = {}) => ({ ...EJEMPLO_LITERAL, typeDelivery: 'SAME_DAY', ...over });
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const principal = (club = '6301'): Principal => ({ integrationId: 'qa-integration', tenantId: 1, clientId: 1, environment: 'sandbox', originClubReference: club, scopes: ['orders:create', 'orders:read', 'orders:cancel'] });
const app = (club = '6301', repo = new ModelRepository()) => ({ app: new OrderApplication({ resolve: async () => structuredClone(principal(club)) }, repo, labCompatContract), repo });
const TZ_ORIGINAL = process.env.TZ; afterEach(() => { if (TZ_ORIGINAL === undefined) delete process.env.TZ; else process.env.TZ = TZ_ORIGINAL; });

describe('API-15 comparación campo por campo: el ejemplo recibido', () => {
  it('con SAME_DAY o NEXT_DAY por separado se acepta y se traduce a la forma interna (orderId→externalOrderId, clubId→originClubReference, phone_number→phoneNumber, ventana→deliveryWindowStart/End)', () => {
    for (const tipo of ['SAME_DAY', 'NEXT_DAY']) {
      const r = receivedRequestSchema.parse(orden({ typeDelivery: tipo }));
      expect(r).toEqual({ schemaVersion: RECEIVED_SCHEMA_VERSION, externalOrderId: 'C045638239', originClubReference: '6301', contactInfo: { address: 'Santa Bárbara, Heredia, Costa Rica', name: 'Jairo Garcia', phoneNumber: '12345678' },
        latitude: 9.9452915, longitude: -84.16120939999999, typeDelivery: tipo, deliveryWindowStart: '2024-10-21T13:00:00.000Z', deliveryWindowEnd: '2024-10-21T14:00:00.000Z' });
    }
  });
  it('el literal compuesto «SAME_DAY/NEXT_DAY» del ejemplo se RECHAZA (pendiente de confirmación contractual: ¿son dos valores individuales?); ningún otro valor se inventa', () => {
    expect(receivedRequestSchema.safeParse(EJEMPLO_LITERAL).success).toBe(false);
    for (const malo of ['same_day', 'TODAY', 'SAME_DAY ', '', 'SAME_DAY,NEXT_DAY', null, 1]) expect(receivedRequestSchema.safeParse(orden({ typeDelivery: malo })).success, String(malo)).toBe(false);
  });
  it('las coordenadas se conservan EXACTAS (sin redondeo) y deben ser números dentro de rango; cadenas, NaN y fuera de rango se rechazan', () => {
    expect(receivedRequestSchema.parse(orden()).longitude).toBe(-84.16120939999999);
    for (const malo of [{ latitude: '9.9452915' }, { latitude: 90.0001 }, { latitude: -91 }, { longitude: 180.5 }, { longitude: '-84.1' }, { latitude: null }, { latitude: undefined }]) expect(receivedRequestSchema.safeParse(orden(malo)).success, JSON.stringify(malo)).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ latitude: 90, longitude: -180 })).success).toBe(true);
  });
  it('identificadores: orderId y clubId son cadenas de referencia (sin espacios ni caracteres raros, ≤120/≤64); un número JSON para clubId se rechaza (pendiente: el ejemplo lo trae como texto)', () => {
    for (const malo of [{ orderId: '' }, { orderId: 'a b' }, { orderId: '../x' }, { orderId: 'x'.repeat(121) }, { clubId: 6301 }, { clubId: '' }, { clubId: 'c'.repeat(65) }]) expect(receivedRequestSchema.safeParse(orden(malo)).success, JSON.stringify(malo)).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ orderId: 'x'.repeat(120), clubId: 'c'.repeat(64) })).success).toBe(true);
  });
  it('destinatario: dirección ≤300 y nombre ≤200 (límites reales del TMS), sin caracteres de control ni de dirección de texto; teléfono provisional (dígitos, espacios y + ( ) -)', () => {
    const base = orden().contactInfo as Record<string, string>;
    for (const malo of [{ address: '' }, { address: 'a'.repeat(301) }, { name: ' ' }, { name: 'n'.repeat(201) }, { name: 'Jairo\u0000' }, { name: 'Jai‮ro' }, { phone_number: 'abc' }, { phone_number: '12' }, { phone_number: '1'.repeat(33) }, { phone_number: '123; DROP' }])
      expect(receivedRequestSchema.safeParse(orden({ contactInfo: { ...base, ...malo } })).success, JSON.stringify(malo)).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ contactInfo: { ...base, phone_number: '+506 (2) 555-1234' } })).success).toBe(true);
    for (const campo of ['address', 'name', 'phone_number']) { const { [campo]: _omit, ...resto } = base; void _omit; expect(receivedRequestSchema.safeParse(orden({ contactInfo: resto })).success, `falta ${campo}`).toBe(false); }
  });
  it('objeto ESTRICTO: campo desconocido (p. ej. country, o la forma interna) y campos faltantes se rechazan', () => {
    expect(receivedRequestSchema.safeParse(orden({ country: 'CR' })).success).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ empresa_id: 999 })).success).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ contactInfo: { ...(orden().contactInfo as object), email: 'x@y.z' } })).success).toBe(false);
    for (const campo of Object.keys(orden())) { const o = orden() as Record<string, unknown>; delete o[campo]; expect(receivedRequestSchema.safeParse(o).success, `falta ${campo}`).toBe(false); }
  });
});

describe('API-15 ventana de entrega y fechas UTC', () => {
  it('acepta instantes UTC con «Z» (con o sin milisegundos) y los normaliza; rechaza desplazamientos, fechas inexistentes, horas fuera de rango y formatos laxos', () => {
    expect(parseUtcInstant('2024-10-21T13:00:00Z')).toBe('2024-10-21T13:00:00.000Z'); expect(parseUtcInstant('2024-10-21T13:00:00.5Z')).toBe('2024-10-21T13:00:00.500Z');
    for (const malo of ['2024-10-21T13:00:00+00:00', '2024-10-21T13:00:00-06:00', '2024-10-21 13:00:00Z', '2024-10-21T13:00:00', '2024-10-21T24:00:00Z', '2024-10-21T13:60:00Z', '2024-02-30T13:00:00Z', '2026-02-29T00:00:00Z', '21/10/2024', '', '2024-10-21T13:00:00.1234Z'])
      expect(parseUtcInstant(malo), malo).toBeNull();
    expect(parseUtcInstant('2028-02-29T23:59:59Z')).toBe('2028-02-29T23:59:59.000Z');
  });
  it('el fin de la ventana debe ser POSTERIOR al inicio (igual o anterior se rechaza); ventanas que cruzan la medianoche UTC son válidas', () => {
    expect(receivedRequestSchema.safeParse(orden({ endWindowTime: '2024-10-21T13:00:00Z' })).success).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ endWindowTime: '2024-10-21T12:59:59Z' })).success).toBe(false);
    expect(receivedRequestSchema.safeParse(orden({ deliveryWindowTime: '2024-10-21T23:30:00Z', endWindowTime: '2024-10-22T00:30:00Z' })).success).toBe(true);
  });
  it.each(['UTC', 'America/Guatemala', 'America/Costa_Rica', 'America/New_York', 'Asia/Tokyo'])('la fecha LOCAL del TMS no depende de la zona del proceso (TZ=%s): 13:00Z → 21-oct (07:00 local); 05:59Z → 20-oct (23:59 local); 06:00Z → 21-oct', (zona) => {
    process.env.TZ = zona;
    expect(localDateInZone('2024-10-21T13:00:00.000Z')).toBe('2024-10-21'); expect(localDateInZone('2024-10-21T05:59:59.000Z')).toBe('2024-10-20'); expect(localDateInZone('2024-10-21T06:00:00.000Z')).toBe('2024-10-21');
    expect(localDateInZone('2026-12-31T05:59:59.000Z')).toBe('2026-12-30'); expect(localDateInZone('2026-12-31T06:00:00.000Z')).toBe('2026-12-31');
  });
});

describe('API-15 traducción al TMS, trazabilidad y datos personales', () => {
  const marker = `[PS:${'ab'.repeat(16)}]`;
  const guardada = () => receivedStoredSchema.parse(receivedRequestSchema.parse(orden()));
  it('la solicitud del TMS lleva la referencia (orderId), la fecha local de la ventana, el destinatario/dirección y la ventana UTC en observaciones; NUNCA hora de carga (PS-H12A)', () => {
    const t = translateOrderForTms(guardada(), marker)!;
    expect(t).toMatchObject({ fechaSolicitada: '2024-10-21', referenciaCliente: 'C045638239', entrega: { lugarNombre: 'Jairo Garcia', referencia: 'Santa Bárbara, Heredia, Costa Rica' } });
    expect(t.observaciones).toBe(`${marker} PriceSmart · club 6301 · destinatario Jairo Garcia · entrega SAME_DAY · ventana 2024-10-21T13:00:00.000Z/2024-10-21T14:00:00.000Z`);
    expect(Object.keys(t).sort()).toEqual(['entrega', 'fechaSolicitada', 'observaciones', 'referenciaCliente']);   // sin hora: la ventana de entrega NO es la hora operativa de carga
  });
  it('minimización: el teléfono y las coordenadas NO viajan a las observaciones ni a ningún campo del TMS (solo quedan en la carga cifrada de la orden)', () => {
    const t = translateOrderForTms(guardada(), marker)!; const todo = JSON.stringify(t);
    expect(todo).not.toContain('12345678'); expect(todo).not.toContain('9.9452915'); expect(todo).not.toContain('84.1612');
  });
  it('el club queda en el mismo formato que lee la capa KPI (trazabilidad del club), con y sin el contrato anterior', () => {
    expect(parseClub(translateOrderForTms(guardada(), marker)!.observaciones)).toBe('6301');
    const lab = labOrderSchema.parse({ schemaVersion: 'lab-demo-1', externalOrderId: 'L-1', originClubReference: 'QA-CLUB', recipient: { name: 'Ana' }, address: 'Calle 1', deliveryDate: '2026-12-10' });
    expect(translateOrderForTms(lab, marker)).toMatchObject({ fechaSolicitada: '2026-12-10', referenciaCliente: 'L-1' }); expect(parseClub(translateOrderForTms(lab, marker)!.observaciones)).toBe('QA-CLUB');
  });
  it('una forma desconocida NO se traduce (null): no se adivinan campos', () => { expect(translateOrderForTms({ schemaVersion: 'otro', externalOrderId: 'x' }, marker)).toBeNull(); expect(translateOrderForTms(null, marker)).toBeNull(); });
  it('el caso MÁXIMO (club 64, destinatario 200, dirección 300) cabe en las observaciones del TMS (≤500) sin truncar; la guarda `fitsTms` protege la invariante si algún límite cambia', () => {
    const largo = { address: 'a'.repeat(300), name: 'n'.repeat(200), phone_number: '12345678' };
    const r = receivedRequestSchema.safeParse(orden({ contactInfo: largo, clubId: 'c'.repeat(64) })); expect(r.success).toBe(true);
    const t = translateOrderForTms(r.data, `[PS:${'0'.repeat(32)}]`)!; expect(t.observaciones.length).toBeLessThanOrEqual(500); expect(t.observaciones).toContain('n'.repeat(200)); expect(t.entrega.referencia).toBe('a'.repeat(300));
  });
});

describe('API-15 recepción: club autorizado, idempotencia, conflicto y compatibilidad', () => {
  it('club ↔ integración: el clubId debe ser EXACTAMENTE el club autorizado de la integración autenticada (no hay catálogo de clubes: pendiente); otro club ⇒ FORBIDDEN y no se escribe nada', async () => {
    const { app: a, repo } = app('6301'); await expect(a.receive(bytes(orden()))).resolves.toMatchObject({ value: { externalOrderId: 'C045638239', provisionalStatus: 'RECEIVED' } });
    const otra = app('QA-CLUB'); await expect(otra.app.receive(bytes(orden()))).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(otra.repo.orders.size).toBe(0); expect(repo.orders.size).toBe(1);
  });
  it('idempotencia: el mismo contenido (incluso con otro orden de claves o «Z» con/sin milisegundos) devuelve el mismo recibo sin duplicar; el mismo orderId con OTRO contenido da CONFLICT', async () => {
    const { app: a, repo } = app(); const primero = await a.receive(bytes(orden()));
    const reordenado = JSON.stringify({ endWindowTime: '2024-10-21T14:00:00.000Z', typeDelivery: 'SAME_DAY', orderId: 'C045638239', longitude: -84.16120939999999, latitude: 9.9452915, deliveryWindowTime: '2024-10-21T13:00:00.000Z', contactInfo: { phone_number: '12345678', name: 'Jairo Garcia', address: 'Santa Bárbara, Heredia, Costa Rica' }, clubId: '6301' });
    expect(await a.receive(bytes(reordenado))).toEqual(primero); expect(repo.orders.size).toBe(1); expect(repo.events).toHaveLength(1); expect(repo.outbox).toHaveLength(1);
    for (const cambio of [{ latitude: 9.9452916 }, { typeDelivery: 'NEXT_DAY' }, { endWindowTime: '2024-10-21T15:00:00Z' }, { contactInfo: { ...(orden().contactInfo as object), name: 'Otra Persona' } }, { contactInfo: { ...(orden().contactInfo as object), phone_number: '87654321' } }])
      await expect(a.receive(bytes(orden(cambio))), JSON.stringify(cambio)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(repo.orders.size).toBe(1);
  });
  it('orderId NO se asume único globalmente: la unicidad es por alcance de integración (misma integración y mismo orderId = misma orden; otro alcance = otra orden)', async () => {
    const repo = new ModelRepository(); const a = new OrderApplication({ resolve: async () => ({ ...principal(), integrationId: 'int-a' }) }, repo, labCompatContract); const b = new OrderApplication({ resolve: async () => ({ ...principal(), integrationId: 'int-b' }) }, repo, labCompatContract);
    await a.receive(bytes(orden())); await b.receive(bytes(orden({ latitude: 1.5 }))); expect(repo.orders.size).toBe(2);
  });
  it('el cliente NO puede enviar la forma interna (schemaVersion pricesmart-received-1) ni mezclar contratos; cuerpos con claves duplicadas se rechazan', async () => {
    const interna = receivedRequestSchema.parse(orden()); const { app: a, repo } = app();
    await expect(a.receive(bytes(interna))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(a.receive(bytes({ ...orden(), schemaVersion: 'lab-demo-1' }))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(a.receive(bytes('{"clubId":"6301","clubId":"6301","orderId":"x"}'))).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(repo.orders.size).toBe(0);
  });
  it('COMPATIBILIDAD: el contrato provisional lab-demo-1 sigue aceptándose igual y su identidad de contenido no cambia', async () => {
    const lab = { schemaVersion: 'lab-demo-1', externalOrderId: 'L-1', originClubReference: 'QA-CLUB', recipient: { name: 'Ana' }, address: 'Calle 1', deliveryDate: '2026-12-10' };
    expect((await app('QA-CLUB').app.receive(bytes(lab))).value.externalOrderId).toBe('L-1');
    const parsed = labOrderSchema.parse(lab); expect(JSON.stringify(labCompatContract.canonicalInput(parsed))).toBe(JSON.stringify(labContract.canonicalInput(parsed)));
    expect(parseBody(bytes(lab), labCompatContract.orderSchema)).toEqual(parsed);
  });
  it('lo almacenado se relee con orderSchema: la forma interna válida pasa; manipulada (ventana invertida, coordenada fuera de rango, instante no canónico) no', () => {
    const interna = receivedRequestSchema.parse(orden()); expect(labCompatContract.orderSchema.safeParse(interna).success).toBe(true);
    for (const mal of [{ deliveryWindowEnd: '2024-10-21T12:00:00.000Z' }, { latitude: 100 }, { deliveryWindowStart: '2024-10-21T13:00:00Z' }, { extra: 1 }]) expect(labCompatContract.orderSchema.safeParse({ ...interna, ...mal }).success, JSON.stringify(mal)).toBe(false);
  });
});
