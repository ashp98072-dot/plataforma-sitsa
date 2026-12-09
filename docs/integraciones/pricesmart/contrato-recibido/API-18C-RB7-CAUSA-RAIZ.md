# API-18C — RB.7: causa raíz del HTTP 500 en la carrera cancelación ↔ programación

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en MariaDB 11.8.9 real (CI). NO es «aprobado para producción».** El E2E original (`recorridos-operativos.e2e.ts`, RB.7) se revalida en el CI completo del SHA que se informe.

## 1. Síntoma
`POST /api/empresas/{slug}/tms/solicitudes-clientes/{id}/programar` respondía **HTTP 500 con cuerpo vacío** cuando, a la vez, PriceSmart pedía cancelar la misma orden. Intermitente: el E2E RB.7 original falló en varias corridas completas (p. ej. 48174643302) y pasó al relanzar; la prueba aislada de 60 carreras (`carrera-cancelacion.e2e.ts`) dio 0 respuestas 5xx (distribución 59 `c202/p200` y 1 `c202/p409`).

## 2. Causa raíz (reproducida de forma determinista)
`programarSolicitud` abre una transacción, bloquea la solicitud (`SELECT … FOR UPDATE`) y **después** la guarda PS-H07 lee con bloqueo la fila del vínculo (`ps_api12_tms_links … FOR UPDATE`). Si la constancia de cancelación se **confirma entre ambas lecturas**, MariaDB 11.8 (con `innodb_snapshot_isolation=ON`, valor por defecto) aborta la lectura con **`ER_CHECKREAD` (1020): «Record has changed since last read in table 'ps_api12_tms_links'; try restarting transaction»**. El error se propagaba sin tratar y la ruta (sin `try/catch`) devolvía el 500 vacío de Next. La rama de cancelación (`noteCancellation`) ya reintentaba estos errores; la de programación no.

Evidencia (CI, `rb7-causa.e2e.ts`, SHA `20f391b6aa1ba6bf05c284c2299ffe9c7334beb0`, run 48310594071): forzando el commit de la cancelación justo antes de la lectura con bloqueo, programar lanzó `{"code":"ER_CHECKREAD","errno":1020,…}` (RC.1 y RC.3 fallaron; el control RC.2 sin cancelación concurrente pasó).

Por qué el recorrido original fallaba más que las 60 carreras aisladas: la ventana es el tiempo entre la primera lectura bloqueante y la guarda, y depende del reparto de tiempos del servidor `next dev`; **no está medido por qué el recorrido completo la alcanza con más frecuencia** y no se afirma. Lo comprobado es el mecanismo y que cualquier confirmación en esa ventana produce el 500.

## 3. Qué no se pudo comprobar
Los registros del servidor de las corridas originales con 500 (artefacto `pricesmart-registros-servidor`) no pudieron descargarse desde el entorno de trabajo (el proxy bloquea el almacenamiento de artefactos). Que **esos** 500 concretos fueran `ER_CHECKREAD` es la explicación consistente con la reproducción, pero no está confirmada línea por línea. Se añadió al RB.7 original un volcado del registro del servidor (tachado) en el propio log del job (`[RB7-ORIGINAL]`) para confirmarlo o descartarlo si volviera a ocurrir; no se relajó ninguna aserción.

## 4. Corrección
`programarSolicitud` repite la operación **completa** en una transacción nueva ante `ER_CHECKREAD`, `ER_LOCK_DEADLOCK` o `ER_LOCK_WAIT_TIMEOUT` (los tres que el servidor documenta como «reinicie la transacción»; nada se había escrito, se revierte entera), con intentos acotados (4) y espera breve con variación. En el segundo intento la guarda ya ve la cancelación y responde **409 «cancelación pendiente»** (el veredicto correcto). Si la contención no cede, **503 controlado y reintentable**. Nunca se repite tras un error del `COMMIT` (resultado incierto) ni ante otro tipo de error (se propaga: no se oculta un fallo real). No es un reintento del CI: es manejo correcto de un error transitorio documentado, cubierto por pruebas.

## 5. Pruebas
| Prueba | Qué demuestra | Estado |
|---|---|---|
| `solicitudes-cliente-operaciones.test.ts` (34) | 6 casos nuevos: reconocimiento exacto de errores transitorios; ER_CHECKREAD → 409 en el segundo intento con transacción nueva y conexión liberada; un solo plan y un commit; 503 tras 4 intentos; error ajeno no se repite; error del COMMIT no se repite | pasa (unitaria, con mocks) |
| `rb7-causa.e2e.ts` RC.1–RC.3 (MariaDB 11.8.9 real) | RC.1 la cancelación confirma entre las lecturas → 409, sin plan, solicitud intacta y sin auditoría; RC.2 control; RC.3 contención persistente → respuesta controlada (409/503), nada escrito | SHA `ba9c7044e732aeb6e99b3fd78c95974441b13beb`, run 48311302560: **pasa** (RC.1: 2 intentos de guarda, 409; RC.3: 4 intentos, 503) |
| `carrera-cancelacion.e2e.ts` CC.1 (60 carreras HTTP, sin reintentos del CI) | cero 5xx y consistencia cancelación/programación/viajes (≤ 1 plan, estado y `plan_id` coherentes, una auditoría por plan) | mismo run: 60 carreras, `c202/p200`=57, `c202/p409`=3, **cincos=0** |
| RB.7 original (`recorridos-operativos.e2e.ts`) | recorrido completo | pendiente de la corrida completa del CI de la rama del PR |

## 6. Hallazgos vecinos (NO corregidos; fuera de alcance)
- `resolverCancelacionAlRechazar` / `resolverCancelacionPriceSmart` y otras rutas que combinan bloqueos de `tms_solicitudes_cliente` y `ps_api12_tms_links` podrían tener la misma exposición a `ER_CHECKREAD`; no se probó. Recomendación: un auxiliar común de reintento de transacción (hoy hay una copia en `noteCancellation` y otra en `programarSolicitud`).
- La ruta `programar` no tiene `try/catch`: cualquier error no previsto sigue dando un 500 vacío. Se propone devolver JSON genérico con identificador de correlación (decisión de producto/seguridad de mensajes).
