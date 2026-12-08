# Matriz de homologación PriceSmart ↔ Novalvion (pruebas conjuntas)

Estado: **PREPARADA** para pruebas conjuntas; **no hay sandbox desplegado ni credenciales**. Nada aquí es un acuerdo contractual ni una aprobación. Vocabulario: *IMPLEMENTADO* (existe en el código) · *VERIFICADO TÉCNICAMENTE* (pruebas automáticas en laboratorio) · *PROBADO CON PRICESMART* (se ejecutó en conjunto — **ninguna fila lo está todavía**) · *APROBADO PARA PRODUCCIÓN* (**ninguna**).

Evidencia automática: `P` = ítem de la colección Postman `postman_collection.pricesmart.json`; **HX.1** = prueba E2E `scripts/ci/pricesmart-demo/homologacion-externa.e2e.ts` (ejecuta esa misma colección contra la app real y MariaDB 11.8.9 desechable); `U` = prueba unitaria `homologacion-externa.test.ts` (ata el OpenAPI y la colección al esquema del código).

## 1. Escenarios del contrato recibido (los ejecuta PriceSmart con la colección)

| ID | Escenario | Solicitud | Resultado esperado | Evidencia automática | Estado | Pendiente de PriceSmart |
|---|---|---|---|---|---|---|
| H-01 | Orden válida | `POST /orders` con los nombres recibidos | 202, `RECEIVED`/`PENDING`, `version` 1, `correlationId` | P PS-A1 · HX.1 · U | VERIFICADO TÉCNICAMENTE | D06 (diccionario definitivo) |
| H-02 | Reenvío idéntico | mismo cuerpo, mismo `orderId` | 202 y el MISMO recibo (no crea otra solicitud) | P PS-A2 · HX.1 | VERIFICADO TÉCNICAMENTE | D10 (Idempotency-Key no ratificada) |
| H-03 | Mismo `orderId`, otro cuerpo | cambia `contactInfo.address` | 409 `CONFLICT`; la orden original no cambia | P PS-A3 · HX.1 | VERIFICADO TÉCNICAMENTE | D06-7 (¿aceptan 409?) |
| H-04 | Consulta de estado | `GET /orders/{orderId}` | 200; `confirmsDelivery:false`; `tms.deliveryEvidence` sin publicar (`publishable:false`, `blockedBy:["D13_PENDING"]`) | P PS-A4 · HX.1 | VERIFICADO TÉCNICAMENTE | D08 (estados), D13 |
| H-05 | Orden inexistente / de otra empresa | `GET` de un id desconocido | 404 `NOT_FOUND` (sin distinguir existencia en otra empresa) | P PS-A5 · HX.1 | VERIFICADO TÉCNICAMENTE | — |
| H-06 | `typeDelivery` con el literal compuesto del ejemplo | `"SAME_DAY/NEXT_DAY"` | 400 `INVALID_INPUT` | P PS-B1 · HX.1 · U | VERIFICADO TÉCNICAMENTE | **D06: ¿literal compuesto o dos valores?** |
| H-07 | `typeDelivery` individual | `"NEXT_DAY"` | 202 | P PS-B2 · HX.1 | VERIFICADO TÉCNICAMENTE | D06 |
| H-08 | Campo desconocido | `campoExtra` | 400 (cuerpo estricto) | P PS-B3 · HX.1 · U | VERIFICADO TÉCNICAMENTE | D06-6 (¿rechazar o ignorar?) |
| H-09 | Ventana invertida | `endWindowTime` = inicio | 400 | P PS-B4 · HX.1 · U | VERIFICADO TÉCNICAMENTE | D07 |
| H-10 | Instante con offset | `…+06:00` | 400 (solo `…Z`) | P PS-B5 · HX.1 · U | VERIFICADO TÉCNICAMENTE | D07 (¿enviarán offsets?) |
| H-11 | Latitud fuera de rango / como cadena | `91`; `"14.6349"` | 400 | P PS-B6, PS-B7 · HX.1 · U | VERIFICADO TÉCNICAMENTE | — |
| H-12 | Teléfono con formato inválido | `"abc"` | 400 | P PS-B8 · HX.1 · U | VERIFICADO TÉCNICAMENTE | Formato E.164/local (provisional) |
| H-13 | Falta un campo obligatorio | sin `clubId` | 400 | P PS-B9 · HX.1 · U | VERIFICADO TÉCNICAMENTE | — |
| H-14 | Solicitud de cancelación | `POST /orders/{id}/cancellation-requests` `{reason:"ORIGIN_REQUEST"}` | 202 `CANCELLATION_REQUESTED`/`PAUSED`, `version`≥2; **no cancela el viaje por sí sola** | P PS-C1, PS-C2 · HX.1 | IMPLEMENTADO como PROPUESTA | **D09 (método, motivos, plazos)** |
| H-15 | Cancelación con motivo no definido / orden inexistente | `reason:"OTRO"`; id desconocido | 400; 404 | P PS-C3, PS-C4 · HX.1 | VERIFICADO TÉCNICAMENTE | D09-4 |

## 2. Escenarios que **no** puede ejecutar la colección (se acreditan por otras vías)

| ID | Escenario | Resultado esperado | Dónde está probado hoy | Estado |
|---|---|---|---|---|
| H-20 | Sin credenciales / credencial inválida | 401 `UNAUTHENTICATED`; credencial de otro club 403 | pruebas de transporte M2M (API-03/04), E2E del laboratorio | VERIFICADO TÉCNICAMENTE con el verificador de **laboratorio**; el mecanismo real depende de **D02** |
| H-21 | Aislamiento por empresa/cliente | otra empresa → 404 | E2E de aislamiento (API-12/13) | VERIFICADO TÉCNICAMENTE |
| H-22 | Cuerpo grande, formato, content-type, método | 413 / 415 / 405 / 406 | pruebas de transporte (API-04) | VERIFICADO TÉCNICAMENTE |
| H-23 | Límite de tasa | 429 `LIMITED` | contador de cuota atómico (API-25) | VERIFICADO TÉCNICAMENTE |
| H-24 | Modos del servicio | `DISABLED` → 503; `READ_ONLY` → GET normal y POST 503 | pruebas de runtime | VERIFICADO TÉCNICAMENTE |
| H-25 | Fecha de entrega pasada | 202 y el GET indica `REVIEW_REQUIRED`/`REJECTED_BY_TMS` | E2E del contrato recibido | VERIFICADO TÉCNICAMENTE; **D07** (zona horaria de negocio) |
| H-26 | Ciclo operativo (programar → cargar → salir → llegar → cierre administrativo) | `proposedStatus` hasta `CLOSED_ADMINISTRATIVE`; `confirmsDelivery:false` | E2E RP.2 (laboratorio) y recorrido manual en Windows | VERIFICADO TÉCNICAMENTE; el recorrido manual lo acreditó el propietario (API-15) |
| H-27 | Restricciones de exposición del sandbox | 30 reglas de `verify-exposure` | `provision.mjs verify-exposure` | VERIFICADO TÉCNICAMENTE sobre plantillas; **no ejecutado en un host real** |

## 3. Compuertas que impiden hoy pruebas externas (no dependen solo de Novalvion)

| Compuerta | Responsable | Estado |
|---|---|---|
| D02 — autenticación definitiva de PriceSmart | PriceSmart | PENDIENTE |
| D06 — diccionario definitivo (`typeDelivery`, unicidad de `orderId`, clubes, teléfono, offsets) | Ambos | PENDIENTE |
| D07 — zona horaria y semántica de la ventana | Ambos | PENDIENTE |
| D08 — estados externos | Ambos | PROPUESTO |
| D09 — cancelación | Ambos | PROPUESTO |
| **D13 — entrega confirmada** | Ambos | **PENDIENTE: ningún campo ni estado afirma entrega aceptada** |
| KMS/HSM revisado | Novalvion | NO SELECCIONADO |
| Servidor, dominio, TLS, allowlist de IP de PriceSmart | Propietario / PriceSmart | NO EXISTE |
| Aprobación humana de `evaluateSandboxExposure` y autorización expresa de despliegue | Propietario | PENDIENTE |

## 4. Criterio de salida de la homologación (propuesto, sin aprobación de PriceSmart)
Todas las filas de la sección 1 ejecutadas por PriceSmart con el resultado esperado, las decisiones D02/D06/D07/D08/D09 ratificadas por escrito y D13 resuelta. Mientras D13 siga pendiente, la homologación solo puede cerrar la **recepción de órdenes y la consulta de estado**, no la confirmación de entregas ni los KPI de entrega aceptada.
