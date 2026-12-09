# Documentación técnica para PriceSmart — API de órdenes (pruebas conjuntas de homologación)

Destinatario: equipo técnico de PriceSmart. Estado: **borrador para pruebas conjuntas**. No es un acuerdo contractual. Las partes que dependen de decisiones pendientes están marcadas **[PENDIENTE]**. Todos los datos de ejemplo son ficticios. **No existe todavía un sandbox accesible**: este documento describe lo implementado y probado en el laboratorio de Novalvion.

Archivos: `openapi.pricesmart.json` (OpenAPI 3.1) · `postman_collection.pricesmart.json` y `postman_environment.pricesmart.json` · `MATRIZ-HOMOLOGACION.md`.

## 1. Dirección de la integración
PriceSmart **envía** cada orden por `POST`, **consulta** su estado por `GET` (propuesta: cada hora) y **notifica** cancelaciones. Novalvion no llama a PriceSmart. Una orden se convierte en una solicitud de transporte que Operaciones programa; el piloto registra salida, llegada y evidencia en su portal.

## 2. Recursos
| Método y ruta | Propósito | Estado |
|---|---|---|
| `POST /api/integrations/pricesmart/v1/orders` | Recibir una orden | implementado |
| `GET /api/integrations/pricesmart/v1/orders/{orderId}` | Consultar el estado | implementado; estados = propuesta |
| `POST /api/integrations/pricesmart/v1/orders/{orderId}/cancellation-requests` | Solicitar la cancelación | implementado como propuesta **[PENDIENTE D09]** |

El `{orderId}` de la ruta es el `orderId` que PriceSmart envió; las respuestas lo devuelven como `externalOrderId`.

## 3. Autenticación **[PENDIENTE D02]**
No se ha seleccionado el mecanismo (mTLS, token firmado, firma por petición…). El OpenAPI **no** declara `securitySchemes` a propósito, y eso **no** permite acceso anónimo: sin credencial válida la respuesta es 401. Necesitamos de PriceSmart: mecanismo, ancla de confianza, vigencia y rotación, identificador por petición/marca de tiempo, IP de origen fijas y cómo se identifica el club. Mientras tanto la colección no incluye ningún valor de autenticación; el environment tiene `authHeaderName`/`authHeaderValue` vacíos y Novalvion entregará el valor por un canal seguro.

## 4. Cuerpo de la orden
Nombres exactos del ejemplo recibido; objeto **estricto** (un campo no definido → 400).

| Campo | Tipo | Regla | Pendiente |
|---|---|---|---|
| `clubId` | texto 1–64 | debe coincidir con el club autorizado de la credencial (si no, 403) | catálogo oficial de clubes |
| `contactInfo.name` | texto 1–200 | destinatario | — |
| `contactInfo.address` | texto 1–300 | lugar de entrega | estructura de la dirección |
| `contactInfo.phone_number` | texto 3–32, `0-9 + ( ) espacio -` | se guarda cifrado; no viaja al TMS | formato E.164 o local; tratamiento del dato personal |
| `latitude`, `longitude` | número JSON | −90..90 / −180..180; una cadena se rechaza | uso futuro |
| `orderId` | texto 1–120, `A-Z a-z 0-9 . _ : -` | identificador; unicidad acotada por empresa/cliente/integración | unicidad global o por club (D03) |
| `typeDelivery` | `SAME_DAY` \| `NEXT_DAY` | valor individual | **el ejemplo trae `"SAME_DAY/NEXT_DAY"`: se rechaza (400) hasta que PriceSmart confirme su significado** |
| `deliveryWindowTime`, `endWindowTime` | instante UTC `AAAA-MM-DDTHH:MM:SS[.mmm]Z` | fecha real; fin > inicio; offsets distintos de `Z` se rechazan | offsets y zona de negocio (D07) |

La ventana define el **día** de entrega (convertido a `America/Guatemala`, UTC−6 sin horario de verano) y viaja como observación; **no** define la hora de carga ni de salida, que decide Operaciones. Una fecha ya pasada se acepta (202) y el GET indica `REVIEW_REQUIRED`/`REJECTED_BY_TMS`.

## 5. Idempotencia y errores
- Mismo `orderId` + mismo cuerpo → 202 con el **mismo** recibo. Mismo `orderId` + cuerpo distinto → 409 `CONFLICT`, la orden original no cambia. No hay cabecera `Idempotency-Key` ratificada (D10).
- Errores: `{ "code": "...", "correlationId": "<uuid>" }`. `code` ∈ `INVALID_INPUT`, `TOO_LARGE`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `NOT_ACCEPTABLE`, `UNSUPPORTED_FORMAT`, `REQUEST_TIMEOUT`, `LIMITED`, `REPLAY_REJECTED`, `CONFLICT`, `UNAVAILABLE`, `DISABLED`, `READ_ONLY`. Todas las respuestas llevan `X-Correlation-Id`; no se incluyen datos personales ni detalles internos.
- Códigos HTTP: 202, 200, 400, 401, 403, 404, 405, 406, 408, 409, 413, 414, 415, 429, 431, 503. Cuerpo máximo 65 536 bytes; `Content-Type: application/json`.
- `503 DISABLED`/`READ_ONLY` indican que el servicio está cerrado o solo lectura; `Retry-After: 60` solo cuando lo añade el control de operación.

## 6. Estado de la orden (consulta) **[PENDIENTE D08]**
`provisionalStatus` (recepción): `RECEIVED`, `REVIEW_REQUIRED`, `CANCELLATION_REQUESTED`, `CANCELLED`. `proposedStatus` (propuesta derivada del TMS): `RECEIVED`, `IN_REVIEW`, `REJECTED`, `CANCELLED`, `SCHEDULED`, `LOADED`, `IN_TRANSIT`, `UNLOADED_UNCONFIRMED`, `CLOSED_ADMINISTRATIVE`, `REVIEW_REQUIRED`. Se pide a PriceSmart confirmar la lista o indicar los suyos.

**Ningún estado afirma que la entrega fue aceptada [PENDIENTE D13].** `confirmsDelivery` es siempre `false`. `UNLOADED_UNCONFIRMED` y `CLOSED_ADMINISTRATIVE` significan «descargado/cerrado administrativamente por Novalvion», no «entrega aceptada por PriceSmart». `tms.deliveryEvidence` es evidencia **interna** (confirmaciones del piloto por parada): `level` ∈ `NONE`, `PARTIAL`, `PILOT_CONFIRMED_ALL`, `REVIEW_REQUIRED`, `UNAVAILABLE`; `officialAcceptance` es `NOT_ACCEPTED_BY_PRICESMART`, `publishable` es `false` y `blockedBy` incluye `D13_PENDING`.

## 7. Cancelación **[PENDIENTE D09]**
Propuesta: `POST …/cancellation-requests` con `{ "reason": "ORIGIN_REQUEST" | "DUPLICATE" }` → 202 `CANCELLATION_REQUESTED`. Es una **solicitud**: no cancela el viaje por sí sola; Operaciones decide y el resultado se refleja en el GET. Pendiente: ¿POST o DELETE?, ¿hasta qué estado se puede cancelar?, ¿respuesta asíncrona?, motivos válidos, plazos o penalizaciones.

## 8. Pruebas conjuntas
Niveles: **N0** coordinación inicial (esta documentación) → **N1** infraestructura cerrada → **N2** pruebas técnicas parciales (requieren D02 y un sandbox accesible) → **N3** homologación funcional (D06–D09 ratificadas) → **N4** aprobación productiva (D13 resuelta). D13 no impide coordinar ni preparar; solo bloquea publicar la entrega como confirmada y el paso a producción. Detalle en `MATRIZ-HOMOLOGACION.md` §3.

1. Novalvion entrega la URL del sandbox y la credencial (cuando existan D02 y la infraestructura).
2. PriceSmart importa la colección y el environment y completa `baseUrl`, `clubId` y la autenticación.
3. Ejecuta la colección completa (Postman o Newman) y marca cada fila de `MATRIZ-HOMOLOGACION.md`. El aislamiento entre empresas/clubes (H-05b) no se puede probar con una sola credencial: lo demuestra Novalvion con credenciales de laboratorio y, en N2, se repite con dos credenciales reales.
4. Las diferencias se registran como decisiones (D0x), no como cambios silenciosos del contrato.

## 9. Datos personales
Los datos de contacto y la ubicación se guardan cifrados y no aparecen en logs ni en las observaciones del TMS. Retención y formato definitivo: pendientes de acuerdo (D06-5, D14).
