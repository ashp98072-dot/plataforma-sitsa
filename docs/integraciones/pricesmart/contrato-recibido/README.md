# PriceSmart — API-15: contrato recibido, hallazgos cerrados, personal sintético y preparación de KPI

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en local** (tsc, pruebas unitarias/estáticas). Las pruebas E2E con MariaDB 11.8.9 y Chrome se confirman en CI (ver el reporte de la entrega). Nada está **APROBADO PARA PRODUCCIÓN**. Runtime DESHABILITADO, interruptor en OFF, sin credenciales ni datos reales.

El contrato de laboratorio provisional (`lab-demo-1`) **se conserva**: el servidor acepta ambos, despachando por `schemaVersion` / forma del cuerpo.

## 1. Comparación campo por campo (contrato recibido de Leticia Mesén)

| Campo recibido | Qué hace SITSA | Validación | Pendiente de confirmar |
|---|---|---|---|
| `clubId` | Se compara con el club autorizado de la credencial (403 si no coincide) y se guarda como referencia del club | texto 1–64, sin espacios laterales | Catálogo oficial de clubes y asociación club↔país↔empresa autorizada: **no se inventa**; hoy un club por credencial |
| `contactInfo.name` | Destinatario | ≤200 | — |
| `contactInfo.address` | Lugar de entrega (`referencia` de la parada) | ≤300 | Formato/estructura de la dirección |
| `contactInfo.phone_number` | Se guarda cifrado con el payload; **no** viaja al TMS ni a observaciones | patrón provisional `^[0-9+() -]{3,32}$`, 3–32 | Formato E.164 vs. local; protección de dato personal |
| `latitude`, `longitude` | Se guardan cifrados con el payload; **no** viajan al TMS | números, −90..90 / −180..180 | Precisión y uso (geocerca del cliente: no se usa) |
| `orderId` | Identificador externo de la orden: llave única por (ambiente, empresa, cliente, integración, `orderId`) | texto seguro | **No se asume único globalmente**: la unicidad se acota por empresa/cliente/integración. Confirmar si es único por club o global |
| `typeDelivery` | Solo `SAME_DAY` o `NEXT_DAY` | enum estricto | El ejemplo trae `"SAME_DAY/NEXT_DAY"`: se **rechaza (400)** hasta que PriceSmart confirme si es un literal compuesto o dos valores. No se interpreta |
| `deliveryWindowTime`, `endWindowTime` | Inicio/fin de la ventana de entrega | instante UTC estricto (`…Z`, fecha real, ≤3 decimales); **fin > inicio**; offsets distintos de `Z` se rechazan | Si PriceSmart enviará offsets; zona horaria de negocio (D07) |

Validaciones transversales: cuerpo `strict` (campos extra → 400), idempotencia por `orderId` (mismo cuerpo → mismo recibo; distinto → 409), aislamiento por empresa (otra empresa → 404), trazabilidad por correlación, nada de datos personales en logs ni en observaciones del TMS.

**Fechas UTC → local.** La ventana se almacena en UTC. Para el TMS se convierte a la zona `America/Guatemala` (UTC−6, sin horario de verano) **solo para obtener el día** (`fechaSolicitada`). **Nunca se envía hora**: la ventana de entrega no es la hora de carga/salida operativa. La ventana viaja en las observaciones como texto informativo.

**Fechas pasadas.** El TMS rechaza fechas pasadas: la orden queda recibida, el enlace pasa a `REVIEW_REQUIRED` con causa `REJECTED_BY_TMS`, sin crear solicitud.

## 2. Decisiones pendientes de PriceSmart / propietario

1. Literal de `typeDelivery` (¿`SAME_DAY/NEXT_DAY` compuesto, o dos valores?).
2. Unicidad de `orderId` (global, por club o por empresa).
3. Catálogo oficial de clubes, país y empresa autorizada.
4. Formato de teléfono; tratamiento del dato personal.
5. Offsets UTC distintos de `Z`; zona de negocio (D07).
6. Hora de carga: la ventana **no** define la hora de salida; la decide el operador (ver PS-H12A).
7. Autenticación definitiva, cancelación y catálogo de estados: **no son definitivos** (D02/D13 siguen pendientes; `confirmsDelivery` siempre `false`).

## 3. Hallazgos API-14 cerrados

- **PS-H12A (hora automática 08:00).** Los planes que ya existen (incluidos los creados desde una orden PriceSmart, que nacen sin hora) ya no reciben 08:00 al abrirse: el selector queda vacío y guardar exige que el operador decida la hora (`MSG_HORA_CARGA_FALTANTE`); solo se omite la exigencia al editar únicamente notas. Un plan *nuevo creado a mano* en Programación conserva su valor 08:00 histórico (regla general del TMS, sin cambio). La ventana de entrega nunca se usa como hora de carga/salida. Probado en pruebas unitarias; E2E NB.5 pendiente de CI.
- **PS-H12B (catálogos lentos).** Los catálogos tienen estado `cargando | listo | error`; mientras cargan no se muestran avisos falsos ("Sin coincidencia exacta", "0 disponibles") ni se permite guardar; un error de red/5xx bloquea el guardado con mensaje. Probado en unidades + DOM y E2E NB.6 con API retrasada 6 s.
- **PS-H13 (PID reutilizado en Windows).** Se registra una huella (hora de creación UTC + ejecutable) al levantar DB/app. Un PID se declara *reutilizado* solo si la huella registrada prueba otra hora/ejecutable **y** ningún proceso menciona el directorio del run; en ese caso no se mata ni cuenta como servidor vivo. Sin huella (laboratorio actual) se mantiene el comportamiento cauteloso. Nunca se termina un proceso ajeno ni se debilitan las guardas. Probado con 17 pruebas estáticas; **Windows real sin ejecutar**.
- **PS-H14 (desfase de +6 h).** *Causa raíz*: `mysql2` interpretaba `DATETIME`/`TIMESTAMP` UTC con la zona local del proceso Node; con `TZ=America/Guatemala` una marca `14:33Z` se leía como `20:33Z` al serializar. La BD y el almacenamiento eran correctos. *Corrección*: las lecturas de ops-view formatean en SQL (`DATE_FORMAT(...,'%Y-%m-%dT%H:%i:%s.%fZ')`) y el código solo acepta ese formato (`fechas-utc.ts`); no hay restas arbitrarias. Prueba de regresión en 6 zonas; CI arranca la app con `TZ=America/Guatemala`.

## 4. Personal sintético y recorrido del piloto

Comando (laboratorio efímero, solo ambiente `sandbox`):

```
node scripts\ci\pricesmart-demo\demo.mjs add-personal [--empresa=a|b] [--pilotos=3] [--auxiliares=3] [--geocerca]
```

Solo `INSERT` en `empleados`, `tms_personal`, `colaborador_credenciales` (y `ubicaciones_marcaje` con `--geocerca`), en **una transacción**, idempotente (omite lo existente) y sin tocar órdenes, solicitudes ni planes. Códigos `LAB-P01…`/`LAB-A01…`, usuarios `piloto.lab01…`; las contraseñas aleatorias se imprimen una sola vez y viven solo con el laboratorio. **Windows sin ejecutar**; probado con conexión simulada y en E2E RP.1/RP.2 (CI).

Recorrido E2E RP.2: carga → salida desde el portal → evidencia → llegada fuera de la geocerca rechazada (409) → llegada dentro → viaje cerrado en Flota. El plan sigue «En ruta» (el cierre administrativo exige reporte/liquidación y **no** se ejercita aquí) y la API sigue `IN_TRANSIT` con `confirmsDelivery:false`.

### Propuesta (no implementada): protección de unidades TMS sin vincular

Hallazgo: `PATCH /tms/planes` con una placa desconocida crea una unidad TMS no vinculada a la flota. **No se cambió** la regla general del TMS. Propuesta para decisión del propietario: en la transición de un plan originado por PriceSmart, exigir que la placa corresponda a una unidad vinculada a un vehículo de Flota de la misma empresa (rechazo con mensaje claro), implementado como validación acotada a planes con enlace PriceSmart, sin tocar el flujo de otros clientes.

## 5. Preparación de KPI (11 campos de PriceSmart)

Proyecto KPI **separado** de la API operativa. Propuesta preliminar, **pendiente de aprobación de PriceSmart**: API REST de **solo lectura**, por empresa, paginada.

| # | Campo KPI | Estado | Origen / nota |
|---|---|---|---|
| 1 | Entrega a tiempo | Existe (parcial) | `cumplimientoEntrega`, base = día de la fecha comprometida; con la ventana recibida se podrá calcular por hora (necesita desarrollo + definición) |
| 2 | Ventana de entrega | Necesita desarrollo | Ahora se guarda (payload cifrado y texto en observaciones); `kpi-model` devuelve `null`; falta columna/lectura estructurada |
| 3 | Fecha/hora real de entrega | Existe (evidencia) | `entregaEvidenciadaEn` = hora de la evidencia del piloto, **no** entrega aceptada (D13) |
| 4 | ID de club | Existe (provisional) | Hoy se lee de observaciones; con el contrato recibido pasa a `clubId` |
| 5 | Número de orden | Existe | `referenciaCliente` = `orderId` |
| 6 | SAME_DAY / NEXT_DAY | Necesita desarrollo | Se valida pero no se expone en KPI; requiere el literal definitivo |
| 7 | Fecha planificada | Existe | fecha del plan TMS |
| 8 | Estado del servicio | Existe | estado del plan/solicitud |
| 9 | Hora de salida del despacho | Existe | `MIN(flota_viajes.hora_salida)` (registro del piloto) |
| 10 | Cantidad de ítems/bultos | Necesita definición del cliente | El contrato recibido **no** trae cantidad; no se inventa (`NO_DISPONIBLE`) |
| 11 | Distancia recorrida | Necesita definición del cliente | Solo hay km de odómetro (salida/llegada), no distancia por ruta; no se presentan estimaciones como reales |

## 6. Postman

`docs/integraciones/pricesmart/api12/postman_collection.json`, ítems 8–10: orden con los nombres recibidos (→ 202), su consulta (→ RECEIVED), `typeDelivery` compuesto (→ 400, pendiente de confirmar; variables propias) y 7 consultas por estado operativo (se omiten si no se define su variable). Se ejecutan con `demo.mjs postman`. Ver también `API-16-ESTABILIZACION.md`.
