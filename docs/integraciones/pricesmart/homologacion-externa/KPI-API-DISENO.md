# Diseño independiente de la API de los 11 KPI de PriceSmart

Estado: **DISEÑO / PROPUESTA — pendiente de aprobación de PriceSmart. No implementado como API externa.** Es un proyecto **separado** de la API operativa de órdenes (minuta del 30/10/2026): no comparte rutas, credenciales ni contrato con ella, y no define el mecanismo de entrega (REST, SFTP o Data), que sigue sin acordarse. Hoy solo existe la capa interna de consulta/exportación descrita en `../kpi/README.md` (ruta interna autenticada del TMS, 404 fuera del laboratorio). **D13 se conserva: ningún KPI afirma una entrega aceptada por PriceSmart.**

## 1. Principios
1. **Solo lectura**; sin escritura ni efectos sobre el TMS.
2. **Independiente**: servicio, credenciales y cuenta de base de datos de solo lectura propios; la operativa no importa el módulo KPI (ya lo comprueba `kpi.test.ts`).
3. **Por empresa y por credencial**: la empresa/cliente salen de la credencial, nunca de parámetros; una credencial no ve órdenes de otro club/empresa.
4. **Sin inventar**: un dato que SITSA no tiene se devuelve `null` con un motivo (`NO_DISPONIBLE`, `SIN_DATO`, `NO_CALCULABLE`), nunca un valor estimado como real.
5. **Sin datos personales** (destinatario, teléfono, dirección, coordenadas).
6. **Trazable**: cada fila identifica la orden por `orderId` y por el vínculo persistido; cada respuesta lleva `correlationId`.

## 2. Los 11 KPI y su disponibilidad (de `contrato-recibido/README.md` §5 y `kpi/README.md`)
| # | KPI | Campo propuesto | Estado | Origen / nota |
|---|---|---|---|---|
| 1 | Entrega a tiempo | `onTimeDelivery` (`ON_TIME` / `LATE` / `OUT_OF_TIME` / `NOT_CALCULABLE` + `reason`) | **Parcial: hoy solo existen `ON_TIME`, `LATE` y `NOT_CALCULABLE`** | Ver §2.1: PriceSmart requiere TRES clasificaciones; `OUT_OF_TIME` no se produce hasta que PriceSmart lo defina |
| 2 | Ventana de entrega | `deliveryWindow.start/end` (UTC) | Necesita desarrollo | Se recibe y se guarda cifrada; falta lectura estructurada |
| 3 | Fecha/hora real de entrega | `deliveredAtEvidence` | Existe como **evidencia del piloto** | NO es entrega aceptada (D13); la propiedad debe nombrarse como evidencia |
| 4 | ID de club | `clubId` | Existe (provisional) | Hoy sale de observaciones; con el contrato recibido pasa a `clubId` |
| 5 | Número de orden | `orderId` | Existe | `referencia_cliente` |
| 6 | SAME_DAY / NEXT_DAY | `typeDelivery` | Necesita desarrollo | Se valida pero no se expone; depende del literal definitivo (D06) |
| 7 | Fecha planificada | `plannedDate` | Existe | fecha del plan TMS |
| 8 | Estado del servicio | `serviceStatus` | Existe | estado del plan/solicitud; correspondencia con D08 por definir |
| 9 | Hora de salida del despacho | `dispatchDepartureAt` | Existe | `MIN(hora_salida)`; marca del piloto, no GPS |
| 10 | Cantidad de ítems/bultos | `itemCount` | Necesita definición del cliente | el contrato recibido no trae cantidad; `null` + `NO_DISPONIBLE` |
| 11 | Distancia recorrida | `distanceKm` | Necesita definición del cliente | solo hay odómetro (salida/llegada), no distancia de ruta; si se publica, etiquetarla `ODOMETER_DELTA` |

### 2.1 Clasificación de cumplimiento: a tiempo, tarde y fuera de tiempo (requerida por PriceSmart)
PriceSmart requiere **tres** clasificaciones. **No se inventan umbrales ni reglas**: lo siguiente es el estado real y lo que falta.

| Clasificación | Valor propuesto | Estado hoy |
|---|---|---|
| A tiempo | `ON_TIME` | Implementada en `kpi-model` (`A_TIEMPO`), **por día**: la fecha de la evidencia del piloto ≤ la fecha comprometida (`fecha_solicitada`) |
| Tarde | `LATE` | Implementada en `kpi-model` (`TARDE`), por día: la fecha de la evidencia > la fecha comprometida |
| Fuera de tiempo | `OUT_OF_TIME` | **NO implementada y sin regla.** No se sabe si es una categoría distinta de «tarde» (p. ej. una entrega que ya no es útil por superar un margen adicional) ni cuál es el margen; tampoco si se mide contra la ventana horaria (`deliveryWindowTime`–`endWindowTime`) o contra el día |
| No calculable | `NOT_CALCULABLE` + `reason` | Implementada: sin hora de entrega evidenciada o sin fecha comprometida |

Reglas del diseño hasta que PriceSmart defina lo faltante:
1. Ninguna entrega se clasifica `OUT_OF_TIME` por inferencia: mientras la regla no exista el API no emite ese valor; el valor existe en el contrato para no tener que cambiarlo después, y se documenta como «reservado».
2. La base de comparación (día o ventana horaria), la zona horaria de negocio y los márgenes dependen de D07 y de la definición de PriceSmart; hoy no se comparan horas.
3. La clasificación se calcula sobre la **evidencia del piloto**, no sobre una entrega aceptada (D13): cada fila lleva `officialAcceptance: "NOT_ACCEPTED_BY_PRICESMART"` y `dataQuality: "PILOT_DECLARED"`.
4. **Preguntas para PriceSmart:** (a) ¿«fuera de tiempo» es una categoría distinta de «tarde»?, ¿con qué criterio y margen?; (b) ¿se mide contra la ventana horaria o solo contra el día?; (c) ¿en qué zona horaria?; (d) ¿qué hora cuenta como entrega (evidencia del piloto, confirmación del cliente, otra)?; (e) ¿las entregas anticipadas son `ON_TIME`?; (f) ¿cómo se tratan las reprogramaciones acordadas?
5. Cuando se definan: ajustar `kpi-model`, el OpenAPI de KPI y las pruebas, y solo entonces habilitar `OUT_OF_TIME`.

## 3. Contrato propuesto (REST de solo lectura)
```
GET /api/integrations/pricesmart/kpi/v1/orders?from=YYYY-MM-DD&to=YYYY-MM-DD&cursor=<opaco>&limit=<1..500>&updatedSince=<instante UTC>
GET /api/integrations/pricesmart/kpi/v1/orders/{orderId}
```
- Filtro por fecha planificada (`from`/`to`, máximo 31 días por consulta) y por `updatedSince` para consultas incrementales; paginación por cursor opaco y orden estable; respuesta `{ "data": [...], "nextCursor": "…|null", "generatedAt": "<UTC>", "correlationId": "<uuid>" }`.
- Cada elemento: los 11 campos de la tabla anterior, más `dataQuality` por campo (`EXACT`, `PILOT_DECLARED`, `DERIVED`, `UNAVAILABLE`) y `officialAcceptance: "NOT_ACCEPTED_BY_PRICESMART"` mientras D13 esté pendiente.
- Errores con la misma forma `{ code, correlationId }` de la API de órdenes. 400 parámetros inválidos, 401/403 credencial, 404, 429, 503.
- Fechas en UTC (`…Z`); el cálculo «a tiempo» declara la zona de negocio una vez ratificada (D07).
- Alternativa **CSV** (columnas fijas ya existentes en `kpi-model`, con neutralización de fórmulas) si PriceSmart prefiere archivo; la elección del mecanismo (REST/SFTP/Data) es decisión de PriceSmart.

## 4. Seguridad y operación
- Credencial propia de solo lectura (mismo problema abierto que D02: no existe mecanismo definitivo); cuenta de base de datos de solo lectura dedicada (no existe: la cuenta `monitor` del sandbox no puede leer órdenes por diseño).
- Cuota por credencial y límite de filas; sin endpoint público; apagable con su propio kill switch, independiente del de órdenes.
- Auditoría de accesos con retención definida (D14 pendiente); sin datos personales en logs.

## 5. Lo que hace falta de PriceSmart
Mecanismo de entrega y autenticación; definición de «a tiempo» (hora y zona); significado de cantidad de ítems y distancia (¿odómetro o ruta?); literal de `typeDelivery`; correspondencia de estados con D08; frecuencia de consulta y retención; y la ratificación de D13 antes de publicar cualquier campo de entrega como confirmada.

## 6. Plan de implementación (no iniciado; requiere aprobación)
1. Aprobar este diseño con PriceSmart. 2. Estructurar la ventana y `typeDelivery` en el TMS (migración «PARA REVISIÓN», no ejecutada). 3. Capa de lectura con cuenta de solo lectura. 4. Rutas `kpi/v1` bajo kill switch propio, `DISABLED` por defecto. 5. OpenAPI, Postman y pruebas E2E con MariaDB real. Cada etapa se entrega y se verifica por separado.
