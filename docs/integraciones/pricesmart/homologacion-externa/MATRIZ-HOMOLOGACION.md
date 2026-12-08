# Matriz de homologación PriceSmart ↔ Novalvion (pruebas conjuntas)

Estado: **PREPARADA** para pruebas conjuntas; **no hay sandbox desplegado ni credenciales**. Nada aquí es un acuerdo contractual ni una aprobación. Vocabulario: *IMPLEMENTADO* (existe en el código) · *VERIFICADO TÉCNICAMENTE* (pruebas automáticas en laboratorio) · *PROBADO CON PRICESMART* (se ejecutó en conjunto — **ninguna fila lo está todavía**) · *APROBADO PARA PRODUCCIÓN* (**ninguna**).

Evidencia automática: `P` = ítem de la colección Postman `postman_collection.pricesmart.json`; **HX.1** = prueba E2E `scripts/ci/pricesmart-demo/homologacion-externa.e2e.ts` que ejecuta esa colección con un **ejecutor mínimo propio** (reproduce `pm.*`); **HX.2** = aislamiento entre empresas y clientes; **HX.3** = la **misma colección ejecutada por Newman 6.2.3, el ejecutor oficial de Postman** (`newman-lab.mjs`; 0 aserciones fallidas y 0 errores de script); `U` = prueba unitaria `homologacion-externa.test.ts` (ata el OpenAPI y la colección al esquema del código). HX.1 y HX.3 usan una firma de laboratorio **solo en una copia temporal**: no forma parte de la colección entregada y no sirve para exposición externa (D02).

## 1. Escenarios del contrato recibido (los ejecuta PriceSmart con la colección)

| ID | Escenario | Solicitud | Resultado esperado | Evidencia automática | Estado | Pendiente de PriceSmart |
|---|---|---|---|---|---|---|
| H-01 | Orden válida | `POST /orders` con los nombres recibidos | 202, `RECEIVED`/`PENDING`, `version` 1, `correlationId` | P PS-A1 · HX.1 · U | VERIFICADO TÉCNICAMENTE | D06 (diccionario definitivo) |
| H-02 | Reenvío idéntico | mismo cuerpo, mismo `orderId` | 202 y el MISMO recibo (no crea otra solicitud) | P PS-A2 · HX.1 | VERIFICADO TÉCNICAMENTE | D10 (Idempotency-Key no ratificada) |
| H-03 | Mismo `orderId`, otro cuerpo | cambia `contactInfo.address` | 409 `CONFLICT`; la orden original no cambia | P PS-A3 · HX.1 | VERIFICADO TÉCNICAMENTE | D06-7 (¿aceptan 409?) |
| H-04 | Consulta de estado | `GET /orders/{orderId}` | 200; `confirmsDelivery:false`; `tms.deliveryEvidence` sin publicar (`publishable:false`, `blockedBy:["D13_PENDING"]`) | P PS-A4 · HX.1 | VERIFICADO TÉCNICAMENTE | D08 (estados), D13 |
| H-05 | Orden inexistente (nunca recibida) | `GET` de un id desconocido | 404 `NOT_FOUND` | P PS-A5 · HX.1 | VERIFICADO TÉCNICAMENTE | — |
| H-05b | **Aislamiento entre empresas y clubes** (distinto de H-05) | `GET`/cancelación con credenciales de OTRA empresa o de otro cliente sobre una orden recibida por A | 404 `NOT_FOUND` idéntico al de una orden inexistente; la orden de A no cambia; el mismo `orderId` en otra empresa es independiente | **solo HX.2** (E2E con credenciales reales de laboratorio). **No lo prueba la colección Postman**: requiere dos credenciales distintas, que dependen de D02 | VERIFICADO TÉCNICAMENTE en laboratorio | D02 (credencial por club) · D06-3 (identificación del club) |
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
| H-21 | Aislamiento por empresa/cliente (ver H-05b) | otra empresa → 404 | HX.2 y E2E de aislamiento (API-12/13) | VERIFICADO TÉCNICAMENTE |
| H-22 | Cuerpo grande, formato, content-type, método | 413 / 415 / 405 / 406 | pruebas de transporte (API-04) | VERIFICADO TÉCNICAMENTE |
| H-23 | Límite de tasa | 429 `LIMITED` | contador de cuota atómico (API-25) | VERIFICADO TÉCNICAMENTE |
| H-24 | Modos del servicio | `DISABLED` → 503; `READ_ONLY` → GET normal y POST 503 | pruebas de runtime | VERIFICADO TÉCNICAMENTE |
| H-25 | Fecha de entrega pasada | 202 y el GET indica `REVIEW_REQUIRED`/`REJECTED_BY_TMS` | E2E del contrato recibido | VERIFICADO TÉCNICAMENTE; **D07** (zona horaria de negocio) |
| H-26 | Ciclo operativo (programar → cargar → salir → llegar → cierre administrativo) | `proposedStatus` hasta `CLOSED_ADMINISTRATIVE`; `confirmsDelivery:false` | E2E RP.2 (laboratorio) y recorrido manual en Windows | VERIFICADO TÉCNICAMENTE; el recorrido manual lo acreditó el propietario (API-15) |
| H-27 | Restricciones de exposición del sandbox | 30 reglas de `verify-exposure` | `provision.mjs verify-exposure` | VERIFICADO TÉCNICAMENTE sobre plantillas; **no ejecutado en un host real** |

## 3. Niveles de avance (qué bloquea cada decisión)
D13 (entrega confirmada) **no impide** coordinar la reunión inicial ni preparar infraestructura cerrada: solo bloquea publicar/aceptar «entrega confirmada» y la aprobación productiva.

| Nivel | Qué es | Requiere | D13 lo bloquea |
|---|---|---|---|
| **N0 — Inicio de coordinación** | Reunión inicial con PriceSmart; entrega de OpenAPI, colección, environment, matriz y documentación; lista de decisiones por ratificar | Los entregables de esta carpeta (ya existen) | **No** |
| **N1 — Preparación de infraestructura cerrada** | Verificar la instancia Oracle existente y preparar F0–F3 con el runtime `DISABLED`, sin exposición pública ni acceso de PriceSmart | Autorización de Walter para cada paso que modifique el servidor (`ORACLE-VERIFICACION-WINDOWS.md`) | **No** |
| **N2 — Pruebas técnicas parciales** | PriceSmart ejecuta POST/GET/errores (H-01…H-13) contra un sandbox accesible; sin cancelación definitiva ni estados ratificados | D02 (autenticación y verificador externo), F4 (dominio, TLS, allowlist de IP), KMS, aprobación humana de `evaluateSandboxExposure` y autorización de despliegue | **No** (la consulta devuelve `confirmsDelivery:false`) |
| **N3 — Homologación funcional** | Todas las filas de la sección 1 ejecutadas y aceptadas por PriceSmart, con estados y cancelación ratificados | D06, D07, D08, D09 ratificadas por escrito | **No**, pero ningún estado puede presentarse como «entrega aceptada» |
| **N4 — Aprobación productiva** | Paso a producción | D13 resuelta, KMS definitivo, aprobación del propietario y de PriceSmart, autorización expresa de despliegue | **Sí** |

## 4. Compuertas pendientes
| Compuerta | Responsable | Estado | Nivel que bloquea |
|---|---|---|---|
| D02 — autenticación definitiva de PriceSmart | PriceSmart | PENDIENTE | N2 |
| D06 — diccionario definitivo (`typeDelivery`, unicidad de `orderId`, clubes, teléfono, offsets) | Ambos | PENDIENTE | N3 |
| D07 — zona horaria y semántica de la ventana | Ambos | PENDIENTE | N3 |
| D08 — estados externos | Ambos | PROPUESTO | N3 |
| D09 — cancelación | Ambos | PROPUESTO | N3 |
| **D13 — entrega confirmada** | Ambos | **PENDIENTE: ningún campo ni estado afirma entrega aceptada** | **N4** |
| KMS/HSM revisado | Novalvion | NO SELECCIONADO | N2 |
| **H29 — saturación de conexiones MariaDB (API-16)** | Novalvion | **Causa corregida (pool único por proceso); recuperación funcional Windows APROBADA; ESTABILIDAD PROLONGADA PENDIENTE; fugas F1 (Flota) y F2 (TMS) CORREGIDAS con autorización (IMPLEMENTADO + VERIFICADO TÉCNICAMENTE con conexiones simuladas; no probado contra MariaDB real ni aprobado para producción); causa del 500 de CB2/Consumos IDENTIFICADA (F3, `return` sin `await`; no es esquema) y F3–F5 CORREGIDOS (`await`; IMPLEMENTADO y VERIFICADO TÉCNICAMENTE, pendiente confirmar en CI); F1/F2 probados también contra MariaDB real (helper)** (`contrato-recibido/API-16-H29-*.md`) | **N2** (exposición externa y homologación ejecutable) |
| Instancia Oracle `pricesmart-sandbox` (reportada por el propietario) | Propietario | **existe según el propietario; sin verificar por Claude** | N1 |
| Dominio, TLS público y allowlist de IP de PriceSmart | Propietario / PriceSmart | NO EXISTE | N2 |
| Aprobación humana de `evaluateSandboxExposure` y autorización expresa de despliegue | Propietario | PENDIENTE | N2 |

## 5. Criterio de salida de la homologación (propuesto, sin aprobación de PriceSmart)
N3 se cierra cuando todas las filas de la sección 1 están ejecutadas por PriceSmart con el resultado esperado y D02/D06/D07/D08/D09 están ratificadas por escrito. Mientras D13 siga pendiente, la homologación solo puede cerrar la **recepción de órdenes y la consulta de estado**, no la confirmación de entregas ni los KPI de entrega aceptada; N4 queda bloqueado.

## 6. Cobertura de los puntos de homologación de API-17 (sin definiciones nuevas)
| Punto | Estado | Dónde |
|---|---|---|
| Contrato OpenAPI | VERIFICADO TÉCNICAMENTE (reflejo del contrato **recibido**; lo no confirmado por PriceSmart no se inventa) | `openapi.pricesmart.json` |
| Colección Postman + Newman | VERIFICADO TÉCNICAMENTE en CI (copia temporal de laboratorio con firma HMAC propia; nunca en el sandbox externo) | `postman_collection.pricesmart.json`, `newman-lab.mjs` |
| Credenciales específicas de homologación | PREPARADO (aprovisionamiento API-26 en esquema aparte; cuentas de mínimo privilegio); **emisión real y mecanismo de autenticación externo: D02 PENDIENTE** | `README.md` de esta carpeta, `SANDBOX-ORACLE-ARM64.md` §6 |
| Aislamiento entre clubes y empresas | VERIFICADO TÉCNICAMENTE (H-05b, H-20, H-21) | HX.2 + E2E |
| **Aislamiento entre países** | **NO DEFINIDO**: el contrato recibido no tiene el concepto «país» en la API; el catálogo oficial de clubes, país y empresa autorizada es una pregunta pendiente a PriceSmart (`contrato-recibido/README.md`, punto 3). No se implementa ni se supone | pendiente PriceSmart |
| Recepción idempotente | VERIFICADO TÉCNICAMENTE (H-02, H-03; reenvíos concurrentes en `carga-acotada`) | E2E |
| Consulta periódica de estados | La consulta la hace **PriceSmart** con `GET /orders/{orderId}` (H-04, H-25, H-26). Frecuencia, ventana y política de reintento del cliente: **no confirmadas por PriceSmart** (sin definir) | E2E; pregunta pendiente |
| Errores, reintentos y concurrencia | Errores H-08…H-23 y límite de tasa 429 VERIFICADOS TÉCNICAMENTE; concurrencia en `carga-acotada` y `conexiones*`; política de reintentos externa: pendiente de PriceSmart | E2E |
| Bloqueo de aceptación oficial mientras D13 siga pendiente | **VIGENTE**: sin D13 no hay aceptación oficial ni entrega confirmada (`confirmsDelivery:false`); el KPI no calcula cumplimiento sin ese dato | filas D13 de §4; `KPI-API-DISENO.md` |

