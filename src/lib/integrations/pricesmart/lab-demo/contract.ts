import { z } from 'zod';
import { reference, type OrderContractOptions } from '../contracts';
import { isCalendarDate } from '../tms-solicitud-draft';
import { TMS_LIMITS } from '../tms-contract-proposal';
import { safeString } from '../order-contract-dictionary';

// PRICESMART API-12 — CONTRATO DE PRUEBA DEL LABORATORIO (`lab-demo-1`). NO es el contrato definitivo (D06 pendiente): existe solo para demostrar el circuito completo
// con los datos logísticos mínimos (referencia, club, destinatario, dirección y fecha de entrega). Vive aparte del borrador `api01-draft-1`, que NO cambia.
export const LAB_SCHEMA_VERSION = 'lab-demo-1';
/** Marcador de reclamo `[PS:<32 hex>]` (ver claimMarker en tms-link.ts): su longitud es fija, y se reserva al validar. */
const CLAIM_MARKER_PLACEHOLDER = `[PS:${'0'.repeat(32)}]`;
/**
 * API-24 — texto de observaciones de la solicitud TMS. Antes se hacía `.slice(0, 500)` EN SILENCIO (el destinatario y las notas podían perderse sin aviso). Ahora la recepción RECHAZA (400) una orden cuyo contenido no cabe
 * en las observaciones del TMS (VARCHAR(500)), de modo que lo que PriceSmart envía es lo que Operaciones ve, completo; nunca se trunca.
 */
export const labObservations = (marker: string, o: { originClubReference: string; recipient: { name: string }; notes?: string }) =>
  `${marker} PriceSmart (laboratorio) · club ${o.originClubReference} · destinatario ${o.recipient.name}${o.notes ? ` · ${o.notes}` : ''}`;
export const labOrderSchema = z.object({
  schemaVersion: z.literal(LAB_SCHEMA_VERSION),
  externalOrderId: reference,
  originClubReference: reference.max(64),
  recipient: z.object({ name: z.string().trim().min(1).max(TMS_LIMITS.placeNameMax) }).strict(),
  address: z.string().trim().min(1).max(TMS_LIMITS.stopReferenceMax),
  deliveryDate: z.string().refine(isCalendarDate, 'fecha calendario inválida'),
  notes: z.string().trim().max(200).optional(),
}).strict().refine((o) => labObservations(CLAIM_MARKER_PLACEHOLDER, o).length <= TMS_LIMITS.notesMax, { message: 'los datos no caben en las observaciones de la solicitud del TMS', path: ['notes'] });
export type LabOrderInput = z.infer<typeof labOrderSchema>;

/** Identidad de contenido: TODOS los campos. Mismo id con otro destinatario/dirección/fecha ⇒ CONFLICT (no se devuelve en silencio la orden original). */
export const labContract: OrderContractOptions = {
  orderSchema: labOrderSchema,
  canonicalInput: (input) => {
    const o = input as LabOrderInput;
    return [o.schemaVersion, o.externalOrderId, o.originClubReference, o.recipient.name, o.address, o.deliveryDate, o.notes ?? null];
  },
};


// =====================================================================================================================================================================================================
// PRICESMART API-15 — CONTRATO RECIBIDO de PriceSmart (ejemplo entregado por Leticia Mesén). ESTADO: PROPUESTA DE ADAPTACIÓN, NO RATIFICADA (D06). Convive con `lab-demo-1`, que NO se elimina: el contrato de
// compatibilidad `labCompatContract` acepta ambos cuerpos y distingue la forma interna por `schemaVersion`.
//
//   Ejemplo recibido (nombres EXACTOS del cable):  clubId · contactInfo{address, name, phone_number} · latitude · longitude · orderId · typeDelivery · deliveryWindowTime · endWindowTime
//   Forma interna almacenada (cifrada):             schemaVersion · externalOrderId(=orderId) · originClubReference(=clubId) · contactInfo{address,name,phoneNumber} · latitude · longitude · typeDelivery · deliveryWindowStart · deliveryWindowEnd
//
// PENDIENTE DE CONFIRMAR POR PRICESMART (nada de esto se presenta como definitivo): el valor literal de `typeDelivery` (el ejemplo trae «SAME_DAY/NEXT_DAY»; aquí SAME_DAY y NEXT_DAY son valores INDIVIDUALES y el literal
// compuesto se RECHAZA), si `orderId` es único globalmente (aquí solo se asume único por integración/alcance, como en el resto de la API), el catálogo oficial de clubes (aquí el club debe ser EXACTAMENTE el de la
// integración autenticada; no hay catálogo), el país (el contrato no lo trae), el formato del teléfono, el uso de desplazamientos distintos de «Z» en las fechas, y la zona horaria local del TMS (D07).
export const RECEIVED_SCHEMA_VERSION = 'pricesmart-received-1';
export const TYPE_DELIVERY_VALUES = ['SAME_DAY', 'NEXT_DAY'] as const;
/** D07 (pendiente): zona con la que se obtiene la FECHA LOCAL del TMS a partir del instante UTC. Guatemala y Costa Rica están ambas en UTC-6 todo el año (sin horario de verano), así que hoy da el mismo resultado; no depende de la zona del servidor. */
export const TMS_LOCAL_TIME_ZONE = 'America/Guatemala';

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?Z$/;
/** Instante UTC estricto (`AAAA-MM-DDTHH:MM:SS[.mmm]Z`, fecha de calendario REAL, solo «Z») → ISO canónico con milisegundos; `null` si no cumple. Los desplazamientos (+06:00) se rechazan: pendiente de confirmar. */
export function parseUtcInstant(value: string): string | null {
  const m = INSTANT.exec(value); if (!m || !isCalendarDate(`${m[1]}-${m[2]}-${m[3]}`)) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number((m[7] ?? '0').padEnd(3, '0')))).toISOString();
}
/** Fecha local `AAAA-MM-DD` de un instante, en la zona indicada (no en la del proceso). */
export function localDateInZone(isoInstant: string, timeZone: string = TMS_LOCAL_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(isoInstant));
  const get = (t: string) => parts.find((p) => p.type === t)?.value; return `${get('year')}-${get('month')}-${get('day')}`;
}

const instantWire = z.string().transform((value, ctx) => { const iso = parseUtcInstant(value); if (iso === null) { ctx.addIssue({ code: 'custom', message: 'instante UTC inválido (AAAA-MM-DDTHH:MM:SSZ)' }); return z.NEVER; } return iso; });
const instantStored = z.string().refine((v) => parseUtcInstant(v) === v, 'instante UTC no canónico');
const text = (max: number) => safeString({ type: 'string', required: true, trim: true, min: 1, max });
const phone = safeString({ type: 'string', required: true, trim: true, min: 3, max: 32, pattern: '^[0-9+() -]{3,32}$' });   // PROVISIONAL: PriceSmart no definió el formato
const latitude = z.number().min(-90).max(90); const longitude = z.number().min(-180).max(180);   // números JSON; una cadena «9.94» se rechaza (z.number no coacciona)

/** Cuerpo recibido: nombres EXACTOS del ejemplo (incluido `phone_number` en snake_case), objeto ESTRICTO (campo desconocido ⇒ rechazo). */
export const receivedWireSchema = z.object({
  clubId: reference.max(64),
  contactInfo: z.object({ address: text(TMS_LIMITS.stopReferenceMax), name: text(TMS_LIMITS.placeNameMax), phone_number: phone }).strict(),
  latitude, longitude,
  orderId: reference,
  typeDelivery: z.enum(TYPE_DELIVERY_VALUES),
  deliveryWindowTime: instantWire,
  endWindowTime: instantWire,
}).strict();

type ReceivedInternal = {
  schemaVersion: typeof RECEIVED_SCHEMA_VERSION; externalOrderId: string; originClubReference: string; contactInfo: { address: string; name: string; phoneNumber: string };
  latitude: number; longitude: number; typeDelivery: typeof TYPE_DELIVERY_VALUES[number]; deliveryWindowStart: string; deliveryWindowEnd: string;
};
/** Observaciones de la solicitud TMS: SIN teléfono ni coordenadas (minimización de datos personales); con club, destinatario, programa de entrega y ventana UTC para que Operaciones vea la ventana pedida. */
export const receivedObservations = (marker: string, o: Pick<ReceivedInternal, 'originClubReference' | 'contactInfo' | 'typeDelivery' | 'deliveryWindowStart' | 'deliveryWindowEnd'>) =>
  `${marker} PriceSmart · club ${o.originClubReference} · destinatario ${o.contactInfo.name} · entrega ${o.typeDelivery} · ventana ${o.deliveryWindowStart}/${o.deliveryWindowEnd}`;

const windowOk = (o: { deliveryWindowStart: string; deliveryWindowEnd: string }) => o.deliveryWindowStart < o.deliveryWindowEnd;   // ISO canónico: el orden de texto es el orden cronológico
const fitsTms = (o: ReceivedInternal) => receivedObservations(CLAIM_MARKER_PLACEHOLDER, o).length <= TMS_LIMITS.notesMax;
/** Forma ALMACENADA (y la que se relee de la base). */
export const receivedStoredSchema = z.object({
  schemaVersion: z.literal(RECEIVED_SCHEMA_VERSION), externalOrderId: reference, originClubReference: reference.max(64),
  contactInfo: z.object({ address: text(TMS_LIMITS.stopReferenceMax), name: text(TMS_LIMITS.placeNameMax), phoneNumber: phone }).strict(),
  latitude, longitude, typeDelivery: z.enum(TYPE_DELIVERY_VALUES), deliveryWindowStart: instantStored, deliveryWindowEnd: instantStored,
}).strict()
  .refine(windowOk, { message: 'el fin de la ventana debe ser posterior a su inicio', path: ['deliveryWindowEnd'] })
  .refine(fitsTms, { message: 'los datos no caben en las observaciones de la solicitud del TMS', path: ['contactInfo'] });
/** Cuerpo del cliente → forma interna (traducción de nombres) y luego la MISMA validación de la forma almacenada. */
export const receivedRequestSchema = receivedWireSchema
  .transform((w): unknown => ({ schemaVersion: RECEIVED_SCHEMA_VERSION, externalOrderId: w.orderId, originClubReference: w.clubId,
    contactInfo: { address: w.contactInfo.address, name: w.contactInfo.name, phoneNumber: w.contactInfo.phone_number }, latitude: w.latitude, longitude: w.longitude,
    typeDelivery: w.typeDelivery, deliveryWindowStart: w.deliveryWindowTime, deliveryWindowEnd: w.endWindowTime }))
  .pipe(receivedStoredSchema);
export type ReceivedOrderInput = z.infer<typeof receivedStoredSchema>;

/**
 * Contrato de COMPATIBILIDAD del laboratorio: acepta el cuerpo `lab-demo-1` (sin cambios) Y el cuerpo recibido de PriceSmart. Lo almacenado se relee con `orderSchema` (ambas formas internas); el cuerpo del
 * cliente se valida con `requestSchema`, que NO admite la forma interna del contrato recibido (un cliente no puede enviar `schemaVersion: pricesmart-received-1`).
 * Identidad de contenido (idempotencia): TODOS los campos; los instantes se comparan canónicos (13:00:00Z ≡ 13:00:00.000Z) y las coordenadas tal como llegaron. Mismo orderId con otro contenido ⇒ CONFLICT.
 */
export const labCompatContract: OrderContractOptions = {
  orderSchema: z.union([labOrderSchema, receivedStoredSchema]),
  requestSchema: z.union([labOrderSchema, receivedRequestSchema]),
  canonicalInput: (input) => {
    const o = input as { schemaVersion: string };
    if (o.schemaVersion === RECEIVED_SCHEMA_VERSION) {
      const r = input as unknown as ReceivedOrderInput;
      return [r.schemaVersion, r.externalOrderId, r.originClubReference, r.contactInfo.name, r.contactInfo.address, r.contactInfo.phoneNumber, r.latitude, r.longitude, r.typeDelivery, r.deliveryWindowStart, r.deliveryWindowEnd];
    }
    return labContract.canonicalInput(input);
  },
};

export type TmsRequestTranslation = { fechaSolicitada: string; referenciaCliente: string; observaciones: string; entrega: { lugarNombre: string; referencia: string } };
/**
 * Traducción de una orden ALMACENADA al alta de solicitud del TMS, para ambos contratos; `null` si la forma no se conoce (no se adivina). NUNCA convierte la ventana de entrega del cliente en hora de carga/salida
 * (PS-H12A): `horaSolicitada` no se envía. La fecha solicitada es la FECHA LOCAL del inicio de la ventana (lab-demo-1: `deliveryDate`). El teléfono y las coordenadas se conservan solo en la carga cifrada.
 */
export function translateOrderForTms(stored: unknown, marker: string): TmsRequestTranslation | null {
  const lab = labOrderSchema.safeParse(stored);
  if (lab.success) return { fechaSolicitada: lab.data.deliveryDate, referenciaCliente: lab.data.externalOrderId, observaciones: labObservations(marker, lab.data), entrega: { lugarNombre: lab.data.recipient.name, referencia: lab.data.address } };
  const rec = receivedStoredSchema.safeParse(stored);
  if (rec.success) return { fechaSolicitada: localDateInZone(rec.data.deliveryWindowStart), referenciaCliente: rec.data.externalOrderId, observaciones: receivedObservations(marker, rec.data), entrega: { lugarNombre: rec.data.contactInfo.name, referencia: rec.data.contactInfo.address } };
  return null;
}
