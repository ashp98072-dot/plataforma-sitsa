# API-18D — Capacidad sostenida, recuperación y control de ráfagas (laboratorio, preliminar)

> **Qué es y qué NO es.** Mediciones sintéticas de ingeniería sobre runners compartidos de GitHub Actions, con la app en **`next dev`** (servidor de desarrollo, no `next build` + `next start`), generador y MariaDB en la misma máquina y una mezcla **hipotética** (90 % GET, 7 % POST, 2 % reenvío, 1 % cancelación). **No certifican Hostinger KVM 4**, no son una cota pesimista garantizada y los volúmenes reales de PriceSmart **no están confirmados**. D02 (mecanismo de autenticación) y D13 (entrega) siguen pendientes. Nada de esto está aprobado para producción.

## 0. Estado de cada afirmación (CLAUDE.md §10)

| Elemento | IMPLEMENTADO | VERIFICADO TÉCNICAMENTE (tsc, ESLint, pruebas unitarias) | PROBADO en laboratorio (MariaDB 11.8.9 real, CI) | APROBADO PARA PRODUCCIÓN |
|---|---|---|---|---|
| Límite de vinculaciones simultáneas (`link-slots`) | sí | sí (inanición reproducida y resuelta en prueba determinista) | sí (ráfagas 25/100 POST sin atasco; 3 repeticiones) | no |
| Diagnóstico seguro de la vía rápida y del trabajador | sí | sí | sí (causas observadas en CI) | no |
| COMMIT incierto sin reintento (ack, resolución de cancelación, `noteCancellation`) | sí | sí en ack, resolución y `noteCancellation` (esta última con prueba propia desde API-18E: `note-cancellation.test.ts`, validada por mutación) | no específicamente | no |
| ER_CHECKREAD como contención reintentable en transacción NUEVA (órdenes) | sí | sí | sí (2 160 operaciones concurrentes sobre una misma orden, 0 × 5xx; antes 34/60 y 35/60 × 503) | no |
| Harness sostenido / ráfagas / reintentos / matriz de jobs | sí | sí | sí | n/a |
| Cifras de capacidad | n/a | n/a | **preliminares**, `next dev`, runner compartido | no |

## 1. Trazabilidad

- PR #718, rama `claude/pricesmart-integracion-consolidada`. Base de esta fase: `47c1b1f275268a25b2d5ede29d32730cb76ed7d9`. Bloque 1: `7c4ca80f0d90f54543b5403061862a4502c05e43`. Corrección de la prueba API13.18: `9a3a94e08c636c33fda1451cb8d64992b5b2c6db`.
- Ejecuciones de capacidad (ramas temporales conservadas `claude/pricesmart-capacidad-ci*`):
  - Humo previo a la corrección (evidencia del atasco): run `48359070346`, SHA `632718d71981b99b368a8f292d44b1084988e8b0`.
  - Humo con la corrección: run `48363463136`, SHA `5e32f64a158bc0c7314a3ce13fa9aa3dcb15074c`.
  - **Matriz completa (18 jobs independientes)**: run `48367874961`, SHA `f7f179c864204449af8e4f5faaa7fc4006aa2990`. 17 jobs verdes; `sost-10000-r3` rojo por una aserción demasiado estricta del arnés (ver §5.2): su medición es válida y está en el registro del job.
- Plan: `scripts/ci/pricesmart-demo/capacidad.plan.json` en la rama temporal (en la rama del PR queda un humo pequeño). Cada trabajo × repetición es un job independiente con su propio límite de tiempo; ninguna ejecución concentra las repeticiones.

## 2. Parámetros respetados

Pool de **15** conexiones y cola de **50** sin cambios; `src/lib/db.ts` no se modificó; protecciones contra saturación y correcciones H29 y F1–F5 intactas. Mezcla hipotética original, generador de **lazo abierto** y **sin reintentos automáticos** en la medición base. Sostenido: 300 s de calentamiento + 300 s de medición + 120 s de enfriamiento y una sonda de recuperación tras cada escalón. Las ráfagas (25, 50, 65, 80, 100) y los reintentos del cliente son experimentos **separados**.

## 3. Resultados

### Sostenido — métricas por job (cada fila = 1 escalón de 300 s tras 300 s de calentamiento)

| job | N | rps obj | rps logrado | solicitudes | GET p95 ms | POST p95 ms | p99 ms | 5xx | CPU % | RAM % | app RSS MB | conex. pico | cumple |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sost-100-r1 | 100 | 20 | 20 | 6000 | 498.5 | 950.8 | 3169.6 | 39 | 56 | 33 | 4001 | 15 | NO: p99 3169.6 > 2000; HTTP 5xx 39+0; respuestas inesperadas 39 |
| sost-100-r2 | 100 | 20 | 20 | 6000 | 138 | 214.5 | 2121.7 | 0 | 54 | 34 | 4203 | 15 | NO: p99 2121.7 > 2000 |
| sost-100-r3 | 100 | 20 | 20 | 6000 | 415.5 | 1655.5 | 2824.1 | 5 | 55 | 33 | 4048 | 15 | NO: POST p95 1655.5 > 1000; p99 2824.1 > 2000; HTTP 5xx 5+0; respuestas inesperadas 5; indicios de saturación en el log del servidor |
| sost-1000-r1 | 1000 | 20 | 20 | 6000 | 230.7 | 324.7 | 2459.4 | 0 | 55 | 33 | 3978 | 15 | NO: p99 2459.4 > 2000 |
| sost-1000-r2 | 1000 | 20 | 20 | 6000 | 179.9 | 282.7 | 2280.1 | 0 | 55 | 33 | 3974 | 15 | NO: p99 2280.1 > 2000 |
| sost-1000-r3 | 1000 | 20 | 20 | 6000 | 1466.8 | 3034 | 4126.8 | 90 | 66 | 32 | 3994 | 15 | NO: GET p95 1466.8 > 500; POST p95 3034 > 1000; p99 4126.8 > 2000; HTTP 5xx 90+0; respuestas inesperadas 90; indicios de saturación en el log del servidor |
| sost-10000-r1 | 10000 | 20 | 20 | 6000 | 396.7 | 537.8 | 593.9 | 0 | 67 | 21 | 2145 | 15 | sí |
| sost-10000-r1 | 10000 | 50 | 50 | 15000 | 7031.4 | 7749.3 | 14598 | 12132 | 69 | 49 | 6755 | 15 | NO: GET p95 7031.4 > 500; POST p95 7749.3 > 1000; p99 14598 > 2000; HTTP 5xx 12132+0; respuestas inesperadas 12132 |
| sost-10000-r2 | 10000 | 20 | 20 | 6000 | 252.7 | 386.6 | 483.2 | 0 | 57 | 21 | 2110 | 15 | sí |
| sost-10000-r2 | 10000 | 50 | 50 | 15000 | 5835.8 | 6813.6 | 12046.2 | 11281 | 70 | 49 | 6877 | 15 | NO: GET p95 5835.8 > 500; POST p95 6813.6 > 1000; p99 12046.2 > 2000; CPU 70% > 70; HTTP 5xx 11281+0; respuestas inesperadas 11281 |
| sost-10000-r3 | 10000 | 20 | 20 | 6000 | 258.3 | 397.4 | 490.4 | 0 | 59 | 20 | 2012 | 15 | sí |
| sost-10000-r3 | 10000 | 50 | 50 | 15000 | 7365.9 | 8586.8 | 14758.8 | 12062 | 70 | 49 | 6764 | 15 | NO: GET p95 7365.9 > 500; POST p95 8586.8 > 1000; p99 14758.8 > 2000; HTTP 5xx 12062+0; respuestas inesperadas 12062 |

### Sostenido — histogramas de latencia (ms, conteos por cubo) y códigos HTTP

| job | rps | GET | escrituras | HTTP |
|---|---|---|---|---|
| sost-100-r1 | 20 | GET: ≤25:561 ≤50:3223 ≤100:990 ≤200:272 ≤500:97 ≤1000:63 ≤2000:67 ≤5000:140 | escritura: ≤25:3 ≤50:268 ≤100:181 ≤200:65 ≤500:29 ≤1000:12 ≤2000:8 ≤5000:20 >5000:1 | {"200": 5378, "202": 583, "503": 39} |
| sost-100-r2 | 20 | GET: ≤25:1108 ≤50:2999 ≤100:922 ≤200:105 ≤500:39 ≤1000:51 ≤2000:86 ≤5000:61 | escritura: ≤25:10 ≤50:361 ≤100:169 ≤200:54 ≤500:9 ≤1000:6 ≤2000:7 ≤5000:13 | {"200": 5371, "202": 629} |
| sost-100-r3 | 20 | GET: ≤25:888 ≤50:2518 ≤100:982 ≤200:630 ≤500:93 ≤1000:41 ≤2000:98 ≤5000:116 | escritura: ≤25:5 ≤50:292 ≤100:144 ≤200:96 ≤500:48 ≤1000:8 ≤2000:14 ≤5000:27 | {"200": 5361, "202": 634, "503": 5} |
| sost-1000-r1 | 20 | GET: ≤25:619 ≤50:3407 ≤100:966 ≤200:135 ≤500:33 ≤1000:56 ≤2000:97 ≤5000:87 | escritura: ≤25:3 ≤50:280 ≤100:204 ≤200:73 ≤500:12 ≤1000:4 ≤2000:7 ≤5000:17 | {"200": 5400, "202": 600} |
| sost-1000-r2 | 20 | GET: ≤25:761 ≤50:3227 ≤100:979 ≤200:179 ≤500:38 ≤1000:55 ≤2000:92 ≤5000:73 | escritura: ≤25:4 ≤50:298 ≤100:171 ≤200:83 ≤500:13 ≤1000:4 ≤2000:12 ≤5000:11 | {"200": 5404, "202": 596} |
| sost-1000-r3 | 20 | GET: ≤50:1419 ≤100:1538 ≤200:1233 ≤500:703 ≤1000:121 ≤2000:136 ≤5000:236 >5000:1 | escritura: ≤50:30 ≤100:136 ≤200:198 ≤500:156 ≤1000:32 ≤2000:20 ≤5000:35 >5000:6 | {"200": 5312, "202": 598, "503": 90} |
| sost-10000-r1 | 20 | GET: ≤50:1549 ≤100:2152 ≤200:1094 ≤500:520 ≤1000:125 | escritura: ≤50:52 ≤100:232 ≤200:154 ≤500:92 ≤1000:30 | {"200": 5440, "202": 560} |
| sost-10000-r1 | 50 | GET: ≤50:1 ≤100:2066 ≤200:4831 ≤500:3105 ≤1000:40 ≤2000:29 ≤5000:532 >5000:2932 | escritura: ≤50:69 ≤100:454 ≤200:485 ≤500:157 ≤1000:1 ≤2000:6 ≤5000:23 >5000:269 | {"200": 2660, "202": 208, "503": 12132} |
| sost-10000-r2 | 20 | GET: ≤25:92 ≤50:3433 ≤100:981 ≤200:540 ≤500:322 ≤1000:32 | escritura: ≤25:4 ≤50:198 ≤100:190 ≤200:120 ≤500:66 ≤1000:22 | {"200": 5400, "202": 600} |
| sost-10000-r2 | 50 | GET: ≤50:366 ≤100:3038 ≤200:3881 ≤500:2022 ≤1000:23 ≤2000:28 ≤5000:2759 >5000:1361 | escritura: ≤25:7 ≤50:248 ≤100:366 ≤200:377 ≤500:126 ≤2000:6 ≤5000:110 >5000:282 | {"200": 3398, "202": 321, "503": 11281} |
| sost-10000-r3 | 20 | GET: ≤25:40 ≤50:3284 ≤100:1067 ≤200:652 ≤500:322 ≤1000:40 | escritura: ≤25:1 ≤50:154 ≤100:210 ≤200:144 ≤500:71 ≤1000:14 ≤2000:1 | {"200": 5405, "202": 595} |
| sost-10000-r3 | 50 | GET: ≤25:2 ≤50:63 ≤100:2180 ≤200:4678 ≤500:3145 ≤1000:117 ≤2000:41 ≤5000:789 >5000:2479 | escritura: ≤50:130 ≤100:397 ≤200:454 ≤500:199 ≤1000:4 ≤2000:3 ≤5000:24 >5000:295 | {"200": 2694, "202": 244, "503": 12062} |

### Sostenido — integridad

| job | aceptadas | órdenes nuevas en BD | solicitudes nuevas en TMS | perdidas | sin vincular sin explicación | duplicadas | trabajos (delta) |
|---|---|---|---|---|---|---|---|
| sost-100-r1 | 952 | 952 | 952 | 0 | 0 | 0 | {"DONE/LINKED": 952} |
| sost-100-r2 | 957 | 957 | 957 | 0 | 0 | 0 | {"DONE/LINKED": 957} |
| sost-100-r3 | 987 | 987 | 987 | 0 | 0 | 0 | {"DONE/LINKED": 987} |
| sost-1000-r1 | 1820 | 1820 | 1820 | 0 | 0 | 0 | {"DONE/LINKED": 1820} |
| sost-1000-r2 | 1803 | 1803 | 1803 | 0 | 0 | 0 | {"DONE/LINKED": 1803} |
| sost-1000-r3 | 1872 | 1872 | 1872 | 0 | 0 | 0 | {"DONE/LINKED": 1872} |
| sost-10000-r1 | 11142 | 11142 | 11142 | 0 | 0 | 0 | {"DONE/ALREADY_LINKED": 11, "DONE/LINKED": 11131} |
| sost-10000-r2 | 11350 | 11350 | 11349 | 0 | 0 | 0 | {"BLOCKED/ORDER_NOT_ELIGIBLE": 1, "DONE/ALREADY_LINKED": 8, "DONE/LINKED": 11341} |
| sost-10000-r3 | 11157 | 11159 | 11159 | -2 | -2 | 0 | {"DONE/ALREADY_LINKED": 16, "DONE/LINKED": 11143} |

### Sostenido — recuperación (GET p50/p95/p99 ms; 20 GET uno a uno vs 20 GET simultáneos) y conexiones tras la carga

| job | secuencial base | sec. tras enfriar | sec. tras asentar | simultáneo base | sim. tras enfriar | sim. tras asentar | conexiones a 60/120/180 s |
|---|---|---|---|---|---|---|---|
| sost-100-r1 | 33.3/68.8/757 | 37.3/83/84.9 | 27.2/60.4/63.5 | 441.7/455.8/457 | 602.8/619.8/622.5 | 589/601.4/602.4 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-100-r2 | 37.5/56.4/780.6 | 35.9/79.6/83.1 | 28.2/64.6/70.3 | 458.8/474.3/474.6 | 637/652.5/654.8 | 581.3/598.9/599.2 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-100-r3 | 35.2/75.1/747.3 | 32.8/86.5/91.3 | 29.1/74.9/77.3 | 366.5/380.5/383.1 | 544.8/556.8/557.1 | 483.7/501.3/501.8 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r1 | 35/66.6/833.1 | 40.2/116.6/204.8 | 32.6/69.3/141 | 434.1/451.8/451.9 | 426.6/439.2/441.6 | 463.9/473.2/474.3 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r2 | 40.5/62.9/802.4 | 32.9/71.2/86.1 | 31.1/63.6/68.3 | 401.9/414.2/416.4 | 585.2/598.8/600.4 | 616.6/630.3/631.6 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r3 | 52.1/111.4/1070.6 | 48.4/105.7/110.5 | 45.2/103.4/106.7 | 684.5/702.3/703.5 | 831.9/854.2/855.4 | 917.8/939.5/939.9 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r1 | 46.6/94.8/1042.2 | 57.9/152.9/191.4 | 48.2/107.9/119.5 | 521.2/540.2/540.8 | 563.4/576.8/578.6 | 721.1/735.7/742.7 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r2 | 34.7/96.6/866.8 | 56.8/147.1/159.7 | 59/134/191.2 | 329.4/344.8/346.3 | 579.8/598.4/599.3 | 580.1/595.1/597.2 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r3 | 42.2/103.2/923.2 | 38.5/107/111.3 | 34.8/89.4/91.9 | 445.8/455.2/455.7 | 643.1/659.4/659.5 | 673.4/676/680.3 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |

### Ráfagas (separadas del sostenido; GET y POST concurrentes)

| job | ráfaga | HTTP | rechazos | p50/p95/p99/máx ms | histograma | recuperación p95 (secuencial/simultánea) | drenaje de pendientes | cumple umbrales originales |
|---|---|---|---|---|---|---|---|---|
| rafagas-r1 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 480.7/492.5/493.1/493 | ≤500:25 | 48.1 / 246.1 | 0 s → 0 | sí |
| rafagas-r1 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 728/780.8/784.4/784 | ≤1000:25 | 50.5 / 249.5 | 0 s → 0 | sí |
| rafagas-r1 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 838.6/881.9/885.1/885 | ≤1000:50 | 51.6 / 225.5 | 0 s → 0 | NO: GET p95 881.9 > 500 |
| rafagas-r1 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 1226.8/1359.5/1366.1/1366 | ≤2000:50 | 51.4 / 228.7 | 0 s → 0 | NO: POST p95 1359.5 > 1000 |
| rafagas-r1 | 65 GET | {"200": 65} | 0 (con Retry-After: 0) | 1041.5/1071.1/1073.8/1074 | ≤1000:1 ≤2000:64 | 184.4 / 230.7 | 0 s → 0 | NO: GET p95 1071.1 > 500 |
| rafagas-r1 | 65 POST | {"202": 65} | 0 (con Retry-After: 0) | 1415.1/1598.2/1606.3/1606 | ≤2000:65 | 49.1 / 271.5 | 0 s → 0 | NO: POST p95 1598.2 > 1000 |
| rafagas-r1 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 1297.6/1390.8/1396.3/1396 | ≤1000:15 ≤2000:65 | 50.3 / 242.1 | 0 s → 0 | NO: GET p95 1390.8 > 500; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r1 | 80 POST | {"202": 64, "503": 16} | 16 (con Retry-After: 0) | 1439.4/1667.6/1686.7/1687 | ≤500:7 ≤1000:9 ≤2000:64 | 51.4 / 246.8 | 0 s → 0 | NO: POST p95 1667.6 > 1000; HTTP 5xx 16; respuestas inesperadas 16 |
| rafagas-r1 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 1331.3/1384.3/1388.7/1391 | ≤500:14 ≤1000:21 ≤2000:65 | 50.9 / 246.2 | 0 s → 0 | NO: GET p95 1384.3 > 500; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r1 | 100 POST | {"202": 65, "503": 35} | 35 (con Retry-After: 0) | 1492.9/1763/1781.2/1785 | ≤500:9 ≤1000:26 ≤2000:65 | 57.5 / 237.6 | 0 s → 0 | NO: POST p95 1763 > 1000; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r2 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 462.6/477/477.6/478 | ≤500:25 | 50.1 / 243.9 | 0 s → 0 | sí |
| rafagas-r2 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 752.1/814.1/822/822 | ≤1000:25 | 49 / 287.3 | 0 s → 0 | sí |
| rafagas-r2 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 898.5/931.1/932.8/933 | ≤1000:50 | 50.1 / 248.5 | 0 s → 0 | NO: GET p95 931.1 > 500 |
| rafagas-r2 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 1271.3/1403.7/1412/1412 | ≤2000:50 | 51.7 / 240.2 | 0 s → 0 | NO: POST p95 1403.7 > 1000 |
| rafagas-r2 | 65 GET | {"200": 64, "503": 1} | 1 (con Retry-After: 0) | 1090.9/1149.8/1154.2/1154 | ≤500:1 ≤2000:64 | 47.1 / 251.1 | 0 s → 0 | NO: GET p95 1149.8 > 500; HTTP 5xx 1; respuestas inesperadas 1 |
| rafagas-r2 | 65 POST | {"202": 65} | 0 (con Retry-After: 0) | 1467.3/1655.7/1665.2/1665 | ≤2000:65 | 55.3 / 254 | 0 s → 0 | NO: POST p95 1655.7 > 1000 |
| rafagas-r2 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 1492.3/1598.2/1602.3/1602 | ≤1000:15 ≤2000:65 | 71.7 / 215.7 | 0 s → 0 | NO: GET p95 1598.2 > 500; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r2 | 80 POST | {"202": 65, "503": 15} | 15 (con Retry-After: 0) | 1530.2/1776.6/1797/1797 | ≤500:15 ≤2000:65 | 45.6 / 239.6 | 0 s → 0 | NO: POST p95 1776.6 > 1000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r2 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 1536.2/1592.8/1601.8/1602 | ≤500:7 ≤1000:28 ≤2000:65 | 55.5 / 261.1 | 0 s → 0 | NO: GET p95 1592.8 > 500; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r2 | 100 POST | {"202": 65, "503": 35} | 35 (con Retry-After: 0) | 1513.2/1810.5/1829/1833 | ≤500:25 ≤1000:10 ≤2000:65 | 53 / 244.4 | 0 s → 0 | NO: POST p95 1810.5 > 1000; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r3 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 487.4/502.3/503.8/504 | ≤500:22 ≤1000:3 | 53 / 253.4 | 0 s → 0 | NO: GET p95 502.3 > 500 |
| rafagas-r3 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 902.1/962.6/969.2/969 | ≤1000:25 | 51.5 / 258.6 | 0 s → 0 | sí |
| rafagas-r3 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 983.4/1023.2/1025.7/1026 | ≤1000:33 ≤2000:17 | 53.6 / 266.7 | 0 s → 0 | NO: GET p95 1023.2 > 500 |
| rafagas-r3 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 1316.4/1480.4/1489.3/1489 | ≤2000:50 | 52.7 / 232.7 | 0 s → 0 | NO: POST p95 1480.4 > 1000 |
| rafagas-r3 | 65 GET | {"200": 65} | 0 (con Retry-After: 0) | 1339.5/1398.4/1403.2/1403 | ≤2000:65 | 103 / 452.8 | 0 s → 0 | NO: GET p95 1398.4 > 500 |
| rafagas-r3 | 65 POST | {"202": 65} | 0 (con Retry-After: 0) | 1697.7/1886.3/1895/1895 | ≤2000:65 | 50 / 250.3 | 0 s → 0 | NO: POST p95 1886.3 > 1000 |
| rafagas-r3 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 1441/1536/1540.3/1540 | ≤1000:15 ≤2000:65 | 54 / 271.8 | 0 s → 0 | NO: GET p95 1536 > 500; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r3 | 80 POST | {"202": 64, "503": 16} | 16 (con Retry-After: 0) | 1495.1/1748.4/1775.2/1775 | ≤500:16 ≤2000:64 | 44.2 / 255.6 | 0 s → 0 | NO: POST p95 1748.4 > 1000; HTTP 5xx 16; respuestas inesperadas 16 |
| rafagas-r3 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 1426.9/1490.8/1493.9/1495 | ≤500:12 ≤1000:23 ≤2000:65 | 52.5 / 302.6 | 0 s → 0 | NO: GET p95 1490.8 > 500; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r3 | 100 POST | {"202": 65, "503": 35} | 35 (con Retry-After: 0) | 1606.5/1927.1/1947.8/1953 | ≤500:20 ≤1000:15 ≤2000:65 | 62.5 / 237.9 | 0 s → 0 | NO: POST p95 1927.1 > 1000; HTTP 5xx 35; respuestas inesperadas 35 |

### Reintentos del cliente (experimento separado; espera exponencial con jitter completo)

| job | ráfaga | política | éxito sin reintentos | éxito con reintentos | amplificación (solicitudes/cliente) | intentos por cliente | p50/p95/p99/máx ms |
|---|---|---|---|---|---|---|---|
| reintentos-r1 | 65 GET | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1409.1/1438.3/1441.5/1442 |
| reintentos-r1 | 65 GET | B-larga | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1710.8/1781.9/1804/1804 |
| reintentos-r1 | 65 POST | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1947.4/2177.9/2185.6/2186 |
| reintentos-r1 | 65 POST | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 1728.6/1993.2/2005.5/2006 |
| reintentos-r1 | 80 GET | A-corta | 65/80 | 76/80 | 1.76 | {"1": 64, "2": 1, "5": 15} | 2279.5/2739.2/3482.9/3483 |
| reintentos-r1 | 80 GET | B-larga | 65/80 | 80/80 | 1.6 | {"1": 65, "4": 12, "5": 3} | 2088.7/2990/5544/5544 |
| reintentos-r1 | 80 POST | A-corta | 65/80 | 76/80 | 1.75 | {"1": 65, "5": 15} | 2384.5/3128.3/3149.3/3149 |
| reintentos-r1 | 80 POST | B-larga | 65/80 | 80/80 | 1.68 | {"1": 65, "4": 6, "5": 9} | 2188.8/3557.5/4894.7/4895 |
| reintentos-r1 | 100 GET | A-corta | 65/100 | 68/100 | 2.4 | {"1": 65, "5": 35} | 3171.7/3230.4/3426.2/3629 |
| reintentos-r1 | 100 GET | B-larga | 65/100 | 100/100 | 2.29 | {"1": 65, "4": 15, "5": 16, "6": 4} | 2754.7/6193.3/8016.6/9413 |
| reintentos-r1 | 100 POST | A-corta | 65/100 | 72/100 | 2.4 | {"1": 65, "5": 35} | 3233.2/3658.7/3682.9/3688 |
| reintentos-r1 | 100 POST | B-larga | 65/100 | 100/100 | 2.31 | {"1": 64, "2": 1, "4": 15, "5": 15, "6": 5} | 3350.2/5194.8/6773.9/9902 |
| reintentos-r2 | 65 GET | A-corta | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1424.9/1478.9/1483.3/1483 |
| reintentos-r2 | 65 GET | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 1254.7/1313/1317.3/1317 |
| reintentos-r2 | 65 POST | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1375.7/1564.6/1583/1583 |
| reintentos-r2 | 65 POST | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 1699.8/1870.3/1885.1/1885 |
| reintentos-r2 | 80 GET | A-corta | 65/80 | 79/80 | 1.73 | {"1": 65, "4": 2, "5": 13} | 1775.4/2454.4/3281.1/3281 |
| reintentos-r2 | 80 GET | B-larga | 65/80 | 80/80 | 1.6 | {"1": 64, "3": 3, "4": 10, "5": 3} | 1873.5/3311.5/5683.2/5683 |
| reintentos-r2 | 80 POST | A-corta | 65/80 | 78/80 | 1.76 | {"1": 64, "2": 1, "5": 15} | 1851/2227.7/2659.8/2660 |
| reintentos-r2 | 80 POST | B-larga | 65/80 | 80/80 | 1.54 | {"1": 65, "3": 3, "4": 11, "5": 1} | 3175.4/3748.7/5205.3/5205 |
| reintentos-r2 | 100 GET | A-corta | 65/100 | 81/100 | 2.4 | {"1": 65, "5": 35} | 2596.4/3206.8/3436.8/3742 |
| reintentos-r2 | 100 GET | B-larga | 65/100 | 100/100 | 2.23 | {"1": 64, "2": 1, "4": 20, "5": 13, "6": 2} | 2520.3/4785/6007/8530 |
| reintentos-r2 | 100 POST | A-corta | 65/100 | 81/100 | 2.4 | {"1": 65, "5": 35} | 2718.6/3092/3109.3/3318 |
| reintentos-r2 | 100 POST | B-larga | 65/100 | 100/100 | 2.12 | {"1": 65, "4": 28, "5": 7} | 2638.2/3378.8/5108.9/5121 |
| reintentos-r3 | 65 GET | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1606.3/1643.4/1645/1645 |
| reintentos-r3 | 65 GET | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 1357.5/1390/1396.7/1397 |
| reintentos-r3 | 65 POST | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 2076.8/2494.5/2512.7/2513 |
| reintentos-r3 | 65 POST | B-larga | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1736.5/2026.6/2029.7/2030 |
| reintentos-r3 | 80 GET | A-corta | 64/80 | 67/80 | 1.75 | {"1": 65, "5": 15} | 2753.8/2808.7/3453.5/3454 |
| reintentos-r3 | 80 GET | B-larga | 64/80 | 79/80 | 1.9 | {"1": 65, "5": 3, "6": 12} | 5785.6/9179.2/12576.2/12576 |
| reintentos-r3 | 80 POST | A-corta | 64/80 | 71/80 | 1.76 | {"1": 64, "2": 1, "5": 15} | 2789.2/3142.9/3161/3161 |
| reintentos-r3 | 80 POST | B-larga | 64/80 | 80/80 | 1.66 | {"1": 65, "4": 9, "5": 4, "6": 2} | 2541.1/4986/6867.7/6868 |
| reintentos-r3 | 100 GET | A-corta | 65/100 | 67/100 | 2.41 | {"1": 64, "2": 1, "5": 35} | 3842/3914.1/3937.5/4008 |
| reintentos-r3 | 100 GET | B-larga | 65/100 | 100/100 | 2.48 | {"1": 64, "3": 1, "4": 3, "5": 23, "6": 9} | 3828.9/7151.8/7853.1/9640 |
| reintentos-r3 | 100 POST | A-corta | 65/100 | 65/100 | 2.41 | {"1": 64, "2": 1, "5": 35} | 3737.4/4504.7/4533.8/4539 |
| reintentos-r3 | 100 POST | B-larga | 65/100 | 100/100 | 2.27 | {"1": 65, "4": 14, "5": 20, "6": 1} | 4233.9/5006.6/5946.6/10501 |

### Operaciones concurrentes sobre una misma orden (sin reintentos del cliente)

| job | caso | rondas×concurrencia | HTTP | 5xx | órdenes duplicadas |
|---|---|---|---|---|---|
| concurrencia-orden-r1 | cancelaciones idénticas | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r1 | POST idénticos | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r1 | POST + cancelación | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r2 | cancelaciones idénticas | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r2 | POST idénticos | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r2 | POST + cancelación | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r3 | cancelaciones idénticas | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r3 | POST idénticos | 20×12 | {"202": 240} | 0 | 0 |
| concurrencia-orden-r3 | POST + cancelación | 20×12 | {"202": 240} | 0 | 0 |


## 4. Lectura de los resultados

### 4.1 Régimen sostenido (20 y 50 rps)
- **20 rps, N = 10 000:** cumple los umbrales en **3/3** repeticiones (GET p95 253–397 ms, POST p95 387–538 ms, p99 ≤ 594 ms, 0 × 5xx, CPU 57–67 %).
- **20 rps, N = 100 y N = 1 000:** **no cumple en 6/6** repeticiones, siempre por el p99 (2.1–4.1 s); en 3 de ellas además hubo 503 (39, 5 y 90 de 6 000). En las repeticiones limpias el GET p95 fue de 138–231 ms: la cola larga es de un 3–5 % de GET entre 1 y 5 s. El mismo código y la misma carga pasan en 10 000 y fallan en 100/1 000, así que **la diferencia no se explica por N**; es coherente con paradas del servidor de desarrollo (RSS ≈ 4 GB en esos jobs frente a ≈ 2 GB) o con ruido del runner, pero **no se demostró la causa**.
- **50 rps (solo medido con N = 10 000, donde 20 rps cumplió; para 100 y 1 000 aplicó la regla de parada):** **no cumple en 3/3**: 75–81 % de las solicitudes recibieron 503 controlado, GET p95 5.8–7.4 s. Es saturación de pool y cola (65 operaciones simultáneas), no pérdida de datos.
- Integridad: 0 órdenes perdidas, 0 duplicadas, 0 sin vincular sin explicación en los 9 jobs sostenidos, los 3 de ráfagas y los 3 de reintentos (en `sost-10000-r3`, ver §5.2; la 1 «sin vincular» de `sost-10000-r2` es una orden cancelada antes de vincular: `BLOCKED/ORDER_NOT_ELIGIBLE`, por diseño API13.12).

### 4.2 Ráfagas
- **25 concurrentes:** cumplen los umbrales originales (GET p95 ≈ 480–500 ms, POST p95 ≈ 780–960 ms), salvo un GET de 502.3 ms en una repetición. **No se declara aprobada ninguna ráfaga ≥ 50**: su p95 (0.9–1.9 s) excede los umbrales originales porque las solicitudes se encolan en un único proceso; sin errores hasta 65.
- **80 y 100 concurrentes:** rechazos 503 `UNAVAILABLE` de 15–16 y 35 solicitudes (65 = 15 conexiones + 50 de cola); recuperación inmediata (GET uno a uno p95 ≈ 45–105 ms, 0 pendientes).
- **Ningún 503 por saturación trae `Retry-After`** (0 de 303 rechazos observados en las ráfagas).

### 4.3 Reintentos del cliente y contrato
- Política **A-corta** (4 reintentos, espera exponencial 200 ms → 3 s con jitter completo, plazo 15 s): con 80–100 concurrentes dejó **entre 1 % y 35 % sin respuesta correcta**.
- Política **B-larga** (5 reintentos, 500 ms → 8 s, plazo 30 s), **corregido en API-18E**: en la matriz de este documento (`48367874961`) logró 100/100 en las **seis** ráfagas de 100 concurrentes (GET y POST, 3 repeticiones), pero **no es 100 % en general**: con 80 GET concurrentes una repetición (`reintentos-r3`) dejó **79/80**. En la ejecución repetida por API-18E (`48377263918`, mismo código) 10 de 12 ráfagas de 100 dieron 100/100 y dos quedaron en **98/100 (GET) y 99/100 (POST)** en `reintentos-r2`; todas las de 80 dieron 80/80. Resumen de las dos ejecuciones: 100 concurrentes → 10/12 perfectas y el peor caso 98 %; 80 concurrentes → 11/12 perfectas y el peor caso 79/80. Amplificación de 1.5–2.5 solicitudes por cliente y p95 de 3–9 s en las ráfagas ≥ 80. Los reintentos de POST usan el mismo `externalOrderId` (idempotente). Un cliente con esta política **puede** seguir perdiendo una pequeña fracción bajo ráfagas ≥ 80 (el deber de conciliar por GET sigue en pie).
- El contrato recibido (`GUIA-PRUEBAS-PRICESMART.md`, `DOCUMENTACION-TECNICA.md`, OpenAPI) declara el 503 como reintentable «con espera» y limita `Retry-After: 60` al cierre operativo (`DISABLED`/`READ_ONLY`); D12 (`Retry-After`) está **pendiente con PriceSmart**. El comportamiento de reintento con espera incremental es por tanto **compatible con el contrato**, pero el servidor **no indica cuánto esperar** en los 503 por saturación. Añadir `Retry-After` a esos 503 es un cambio de contrato y **no se hizo**: requiere decisión.

### 4.4 Recuperación y las cifras de 690.8 / 742.7 ms
- Las cifras de la auditoría provienen de una sonda de **20 GET simultáneos**. Medida **antes de cualquier carga** esa misma sonda ya da p95 de 345–702 ms (la cola de un único proceso con 20 solicitudes a la vez). Con **GET uno a uno**, el p95 tras la carga (60–153 ms) coincide con el de antes de la carga (56–111 ms). **No es degradación.** Con N = 10 000 la sonda simultánea tras asentar llegó a 735.7 y 742.7 ms (p95/p99), pero la sonda en reposo ya marcaba 540 ms en esa misma repetición.
- **Conexiones tras la carga (todas las mediciones):** a los 60 s 3 inactivas y 0 activas; a los 120 s 1–2; a los 180 s 1, siempre 0 activas. El pool regresa a su nivel de reposo (`maxIdle` 3, `idleTimeout` 60 s) en todas las repeticiones.

### 4.5 Órdenes PENDING en la vía rápida
- **Causa demostrada:** `link()` retiene una conexión (GET_LOCK por orden) y, dentro, `crearSolicitudCliente` y `runAtomic` piden **otra**. Con ≥ 15 vinculaciones a la vez todas las conexiones quedan retenidas esperando la segunda: ninguna avanza, el POST vence a los 20 s (503), **las conexiones no se liberan** y el pool queda atascado hasta reiniciar. En el humo previo (run `48359070346`): 25 POST simultáneos → 4 × 202 y 21 × 503 a los 20 s; 120 s después, 25 trabajos seguían PENDING y los 100 GET siguientes dieron 100 × 503. Reproducido de forma determinista en `link-slots.test.ts`.
- **Corrección:** `link-slots` limita las vinculaciones simultáneas del proceso a **4** (la espera es en memoria, sin retener conexión). Con ella: 25 POST → 25 × 202; 100 POST → 65 × 202 + 35 × 503 (la protección de cola se conserva) y 0 pendientes.
- **Segundo mecanismo (observado, no oculto):** un fallo de BD *después* de vincular y *antes* de cerrar el intento deja el trabajo PENDING con el lease vigente. Ahora deja un diagnóstico seguro (`phase=close`, causa, nº de intento, orden derivada con SHA-256 truncado; nunca el identificador real, SQL ni el mensaje crudo) y el error se propaga. `API13.18` (MariaDB real) demuestra: PENDING con lease y sin resultado → nadie lo toma mientras el lease vive → al vencer, otro trabajador lo cierra, **una sola solicitud**, intentos registrados. En las mediciones, 8–16 trabajos por job de 10 000 terminaron `DONE/ALREADY_LINKED`: son estos casos recuperados por el trabajador sin duplicar (solicitudes = órdenes).
- Reinicio de la app, persistencia, reintentos e idempotencia: `API13.4`, `API13.5`, `API13.14`, `API13.15`, `API13.17` y `API13.18` (existentes más la nueva).
- **Nota de diagnóstico:** en modo sandbox, `sandboxPool` sustituye cualquier fallo de conexión (incluida la cola llena) por «No se pudo conectar a la base sandbox.»; el diagnóstico lo etiqueta `SANDBOX_CONNECT_FAILED` y no puede distinguir la causa de origen. No se modificó `sandbox-db.ts`.

### 4.6 Auditoría de patrones equivalentes a PS-H07 (bloqueo de lectura + ER_CHECKREAD, o conexión anidada)

| Operación | Hallazgo | Acción |
|---|---|---|
| Programar solicitud (`programarSolicitud`) | `FOR UPDATE` de la solicitud: ER_CHECKREAD ante cancelación concurrente (API-18C) | Corregido en 18C (transacción completa repetida, máx. 4) |
| Programar: `asegurarCodigoPlanUnico` pide una **segunda conexión del pool mientras la transacción retiene la primera** | Misma inanición que la vinculación con ≥ 15 programaciones simultáneas (improbable: la ejecutan personas de Operaciones) | **Corregido en API-18E** (ver `API-18E-CIERRE-TECNICO-ESTABILIDAD-Y-CAPACIDAD.md`): en 18D se dejó sin corregir porque la variante `…Tx` lee con la instantánea de la transacción |
| Cancelación de PriceSmart (`requestCancellation`) y reenvíos | Cancelaciones idénticas simultáneas: 34/60 y 35/60 respondían 503 por ER_CHECKREAD en vez de repetir el recibo | Corregido: ER_CHECKREAD → contención reintentable; la capa de aplicación repite en una transacción **nueva** (máx. 3), la identidad se resuelve una sola vez fuera. 2 160 operaciones concurrentes, 0 × 5xx, 0 duplicadas |
| `GET` de una orden (`findForUpdate` + auditoría) | Mismo riesgo frente a una cancelación concurrente | Cubierto por el mismo mecanismo |
| Vinculación (`link` → `runAtomic`) | Conexión anidada (arriba). ER_CHECKREAD en `runAtomic` se propaga como error del intento y lo reintenta el **trabajador** con espera, no en línea | Slots; sin cambio de semántica |
| `noteCancellation`, `resolveCancellation`, `reconocerVinculacionTx` | Ya repetían la transacción ante ER_CHECKREAD/interbloqueo, **pero también tras un COMMIT fallido** | Corregido: un COMMIT incierto no se reintenta (prueba unitaria en ack y resolución) |
| Tomar en revisión / rechazar | Un único `UPDATE` condicional por estado y versión, sin lectura con bloqueo | Sin exposición a ER_CHECKREAD; sin cambios |
| Otros módulos TMS con `FOR UPDATE` (viáticos, fondos, cotizaciones, gastos, etc.) | **Fuera del alcance PriceSmart; no auditados** | Pendiente si se desea |

## 5. Limitaciones y riesgos

1. **`next dev`**, runner compartido de 4 vCPU, generador y BD en la misma máquina; sin cifras de `next build` + `next start`. No es una cota garantizada ni certifica Hostinger KVM 4. Volúmenes reales de PriceSmart no confirmados; D02 y D13 pendientes.
2. **`sost-10000-r3` rojo:** la aserción `perdidas == 0` del arnés interpretó como «pérdida negativa (−2)» que **2 órdenes quedaron guardadas aunque el cliente recibió un error** (503 tras el COMMIT, bajo el 50 rps que saturó). Es un resultado **incierto para el cliente**, no una pérdida; se resuelve reenviando el mismo POST (idempotente). El arnés ya separa `perdidas` de `guardadasConRespuestaDeError`; la medición de ese job es válida.
3. La política B-larga puede ser demasiado lenta para un cliente con plazo corto; la A-corta falla bajo ráfagas ≥ 80.
4. La cola larga del p99 a 20 rps con N = 100/1 000 no se explicó (§4.1).
5. El límite de 4 vinculaciones simultáneas **añade latencia** a la respuesta del POST cuando hay muchas (el POST espera la vinculación de la vía rápida). No se midió el efecto aislado.

## 6. Decisiones pendientes (no se tomaron)
1. ¿Añadir `Retry-After` a los 503 `UNAVAILABLE` por saturación (cambio de contrato / D12) y qué valor?
2. ¿Subir pool/cola? No se tocó; los resultados muestran que el límite de 65 es el que fija el techo de ráfaga.
3. ¿Cambiar `asegurarCodigoPlanUnico` por su variante transaccional en la programación?
4. ¿Medir 15 rps para ubicar el límite entre 10 rps (cumple, API-18C) y 20 rps (no cumple con N pequeñas)? No estaba autorizado.
5. Medición en `next build` + `next start` con un proveedor de pruebas autorizado (hoy `next start` rechaza proveedores sintéticos).
