# Plan de pruebas de capacidad y dimensionamiento del futuro VPS (hipotético)

Estado: **PREPARADO y AUTORIZADO (API-18B); las primeras mediciones preliminares se publican aparte (`ps-capacidad/resultados.json` del workflow) y se resumen al final de este documento.** Los escenarios son **hipotéticos**: PriceSmart **no ha confirmado** ningún volumen real de órdenes. Ninguna cifra que salga de estas pruebas se presenta como volumen real ni como compromiso de capacidad. Objetivo: aportar evidencia para decidir si Hostinger KVM 4 (4 vCPU, 16 GB de RAM) basta o si hace falta otra configuración. Sin contratación, sin despliegue, sin SQL productivo. Los umbrales y la mezcla son **objetivos internos de ingeniería autorizados por el propietario, no compromisos contractuales de PriceSmart**.

## 1. Escenarios (órdenes activas simultáneamente en el sistema)
100 · 500 · 1 000 · 5 000 · 10 000. «Activa» = orden recibida y no terminada (estados `RECEIVED`…`IN_TRANSIT` del contrato recibido). La mezcla de tráfico por escenario también es una **suposición** a ratificar: p. ej. 1 `POST` por orden nueva, N `GET` de estado por orden activa por intervalo de consulta de PriceSmart (frecuencia **sin confirmar**), algunas cancelaciones, reenvíos idénticos (idempotencia).

## 2. Qué se mide (y cómo)
| Métrica | Fuente |
|---|---|
| Solicitudes por segundo (aceptadas / limitadas / error) | contador del generador de carga por clase de respuesta |
| Latencia p50 / p95 / p99 por operación (`POST`, `GET`, cancelación) | cronómetro del cliente (`performance.now()`), histograma por operación |
| CPU y RAM de la app y de MariaDB | `/proc/<pid>/stat` y `/proc/<pid>/status` (RSS) muestreados cada 1 s; promedio y pico |
| Conexiones MariaDB | `information_schema.PROCESSLIST` (patrón de `conexiones.e2e.ts`); debe respetar el tope de 15 del pool |
| Errores HTTP | distribución de estados; cualquier 5xx invalida el escenario |
| Crecimiento de almacenamiento | tamaño de las tablas `ps_api01_*` y del esquema (`information_schema.TABLES`: `data_length + index_length`) antes y después; bytes por orden |
| Procesamiento de tareas y reintentos | cola/outbox (`ps_api01_*` pendientes, edad del más antiguo, intentos y reintentos), tiempo hasta vincular cada orden con el TMS |

## 3. Mezcla, escalones y umbrales AUTORIZADOS (API-18B)
- **Mezcla hipotética:** 90 % `GET`, 7 % `POST` de órdenes nuevas, 2 % reenvíos idempotentes (mismo cuerpo), 1 % cancelaciones (donde el contrato provisional las permite). Además: consulta individual por orden cada hora (≈ N/3 600 solicitudes/s en régimen) y **ráfagas concentradas** (10 × la tasa del escalón, máx. 300 `GET` simultáneos tras cada meseta).
- **Escalones:** 1, 5, 10, 20 y 50 solicitudes/s. Cada escenario: siembra de N órdenes por la API real, calentamiento, **meseta estable (≥ 300 s en las corridas completas)**, enfriamiento y recuperación; **tres repeticiones cuando sea viable** (parámetro `repeticiones`). **El incremento se detiene al detectar saturación.**
- **Umbrales preliminares (por escalón):** `GET` p95 ≤ 500 ms · `POST` p95 ≤ 1 000 ms · p99 ≤ 2 000 ms · CPU sostenida del sistema ≤ 70 % · RAM sostenida ≤ 75 % · pool principal ≤ 15 conexiones · cero errores de saturación · cero órdenes perdidas · cero duplicados · cero HTTP 5xx inesperados. Un escalón que incumple uno es «saturado» y se informa con sus motivos.
- **Además se mide:** cola/vinculación al TMS (órdenes sin vincular al final), reintentos, bytes de almacenamiento por orden, recuperación tras la carga (latencia y conexiones).

## 4. Condiciones y LÍMITES que condicionan la lectura
1. **Producción vs. laboratorio (auditoría de alternativas, API-18C).** La API de órdenes solo se sirve en procesos de **desarrollo/sandbox** (`next dev`): el artefacto de producción (`next build`) no incluye el código de laboratorio (CIERRE-04 P7, verificado por `inspect-artifact`) y, bajo `next start` (`NODE_ENV=production`), el runtime de homologación **rechaza los proveedores sintéticos** (la fase «arranque real» lo prueba en CI: servicio deshabilitado). Medir la API de órdenes en producción exigiría el verificador real (**D02**), cuya definición contractual no existe; **no se inventa ni se implementa**. Alternativas auditadas:
   | Alternativa | ¿Conserva las guardas? | Veredicto |
   |---|---|---|
   | Quitar o relajar la prohibición de proveedores sintéticos en producción, o añadir un modo «benchmark» al artefacto de producción | No: crea una ruta nueva y sin verificar | **Rechazada** |
   | `next start` con el runtime real sin verificador | Sí, pero responde 503 DISABLED: no mide órdenes | Inútil para órdenes |
   | `next start` midiendo solo endpoints de la plataforma (sin PriceSmart) | Sí | Posible como línea base de Next en producción; **no mide la API de órdenes** (no implementada: queda como paso opcional) |
   | Medición en proceso (Node) de repositorio, outbox y vinculación al TMS sin HTTP ni Next | Sí (NODE_ENV=test, datos sintéticos) | Aísla la base de datos y el dominio; no incluye la sobrecarga de Next. Ya existe en parte (`outbox-contention`, `carga-acotada`) |
   | **`next dev` + MariaDB 11.8.9 real, con las guardas del sandbox (lo que se usa)** | Sí | **Adoptada, con la salvedad siguiente** |
   **Salvedad obligatoria:** las cifras de la API de órdenes son **resultados del servidor de desarrollo de Next.js**. `next dev` compila rutas bajo demanda y no aplica las optimizaciones de producción; la relación entre estas cifras y las de producción **no está medida**, así que **no son una cota pesimista garantizada** ni una estimación del rendimiento productivo. Sirven para comparar escenarios, detectar cuellos de botella y fallos (pool, bloqueos, 5xx) y comprobar integridad.
2. **Cuota.** La política de laboratorio limita a 600 solicitudes/min por identidad. Para medir capacidad se sube **solo en el laboratorio** con `PRICESMART_LAB_RATE_PER_WINDOW` (se lee únicamente si se cumplen todas las guardas del sandbox: no producción, `NOVALVION_ENV=sandbox`, base loopback con el patrón del laboratorio, bandera y clave; tope 1 000 000; cualquier variable `PRICESMART_LAB_*` hace fallar una configuración de producción). **No se modifica ninguna cuota productiva** ni se deduce una de estas pruebas.
3. **Hardware.** GitHub Actions (ubuntu-24.04: 4 vCPU / 16 GB en repositorios públicos; menos en privados) es del mismo orden que KVM 4, pero es compartido y ejecuta app, MariaDB y generador en la misma máquina. Sirve para **comparar escenarios y encontrar cuellos de botella**; **no certifica Hostinger KVM 4**. La confirmación exige una prueba en una instancia equivalente (con autorización y sin datos reales).
4. **Datos sintéticos** únicamente; sin reintentos automáticos del generador (un 5xx se cuenta como 5xx); si la tasa pedida no se puede emitir, se informa («el generador emitió x/y») y el escalón se marca saturado.

## 5. Cómo ejecutarlo
Workflow **«Capacidad PriceSmart (preliminar, GitHub Actions)»** (`.github/workflows/pricesmart-capacidad.yml`): manual (`workflow_dispatch`) con parámetros `escenarios`, `escalones`, `segundos`, `calentamiento`, `enfriamiento`, `repeticiones`; en un PR que toque estos archivos corre solo un humo pequeño (100 órdenes, 20 s por escalón). Publica `ps-capacidad/resultados.json` y `resumen.md` (también en el resumen del job) y los registros del servidor tachados. Los escenarios grandes (5 000 y 10 000) pueden tardar horas por la siembra y la meseta de 300 s por escalón y repetición.

## 6. Criterio de lectura
La conclusión sobre KVM 4 no puede darse con estos datos: son del servidor de desarrollo, en un runner compartido y con una mezcla hipotética. Se informará, por escenario, qué umbrales se cumplieron o no **en esas condiciones**, nunca «soporta N órdenes de PriceSmart».
