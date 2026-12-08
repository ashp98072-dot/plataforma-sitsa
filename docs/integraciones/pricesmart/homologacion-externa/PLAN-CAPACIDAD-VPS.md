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
1. **Producción vs. laboratorio (conflicto de diseño, no resuelto a propósito).** La API de órdenes solo se compone en el proceso de **laboratorio** (`next dev`, autenticación HMAC de prueba). El artefacto de producción (`next build`) **no incluye** el código de laboratorio (CIERRE-04 P7, verificado por `inspect-artifact`) y el runtime de homologación rechaza proveedores sintéticos en un proceso de producción: sin D02 (verificador externo) un `next start` no puede servir órdenes. **Quitar esa guarda para medir sería debilitar un control de seguridad**, así que no se hace. Consecuencia: las mediciones de la API de órdenes se hacen en `next dev` (más lento que producción: cota **pesimista**); una medición con `next build` + `next start` de la API de órdenes queda **bloqueada hasta que exista un verificador real** (D02). Lo que sí admite `next build` + `next start` es una línea base de la plataforma (sin órdenes), propuesta como paso siguiente.
2. **Cuota.** La política de laboratorio limita a 600 solicitudes/min por identidad. Para medir capacidad se sube **solo en el laboratorio** con `PRICESMART_LAB_RATE_PER_WINDOW` (se lee únicamente si se cumplen todas las guardas del sandbox: no producción, `NOVALVION_ENV=sandbox`, base loopback con el patrón del laboratorio, bandera y clave; tope 1 000 000; cualquier variable `PRICESMART_LAB_*` hace fallar una configuración de producción). **No se modifica ninguna cuota productiva** ni se deduce una de estas pruebas.
3. **Hardware.** GitHub Actions (ubuntu-24.04: 4 vCPU / 16 GB en repositorios públicos; menos en privados) es del mismo orden que KVM 4, pero es compartido y ejecuta app, MariaDB y generador en la misma máquina. Sirve para **comparar escenarios y encontrar cuellos de botella**; **no certifica Hostinger KVM 4**. La confirmación exige una prueba en una instancia equivalente (con autorización y sin datos reales).
4. **Datos sintéticos** únicamente; sin reintentos automáticos del generador (un 5xx se cuenta como 5xx); si la tasa pedida no se puede emitir, se informa («el generador emitió x/y») y el escalón se marca saturado.

## 5. Cómo ejecutarlo
Workflow **«Capacidad PriceSmart (preliminar, GitHub Actions)»** (`.github/workflows/pricesmart-capacidad.yml`): manual (`workflow_dispatch`) con parámetros `escenarios`, `escalones`, `segundos`, `calentamiento`, `enfriamiento`, `repeticiones`; en un PR que toque estos archivos corre solo un humo pequeño (100 órdenes, 20 s por escalón). Publica `ps-capacidad/resultados.json` y `resumen.md` (también en el resumen del job) y los registros del servidor tachados. Los escenarios grandes (5 000 y 10 000) pueden tardar horas por la siembra y la meseta de 300 s por escalón y repetición.

## 6. Criterio de lectura
La conclusión sobre KVM 4 será «suficiente / ajustada / insuficiente para el escenario X **bajo la mezcla hipotética Y y esta cota pesimista de `next dev`**», nunca «soporta N órdenes de PriceSmart».
