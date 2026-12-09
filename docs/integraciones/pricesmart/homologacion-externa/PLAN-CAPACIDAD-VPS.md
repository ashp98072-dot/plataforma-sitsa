# Plan de pruebas de capacidad y dimensionamiento del futuro VPS (hipotético)

Estado: **MEDICIONES PRELIMINARES EJECUTADAS (API-18C) en GitHub Actions con `next dev` (§7). No certifican Hostinger KVM 4 ni son volumen real de PriceSmart. No son «aprobado para producción».** Los escenarios son **hipotéticos**: PriceSmart **no ha confirmado** ningún volumen real de órdenes. Ninguna cifra que salga de estas pruebas se presenta como volumen real ni como compromiso de capacidad. Objetivo: aportar evidencia para decidir si Hostinger KVM 4 (4 vCPU, 16 GB de RAM) basta o si hace falta otra configuración. Sin contratación, sin despliegue, sin SQL productivo. Los umbrales y la mezcla son **objetivos internos de ingeniería autorizados por el propietario, no compromisos contractuales de PriceSmart**.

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

## 7. Resultados preliminares (API-18C) — SERVIDOR DE DESARROLLO, runner compartido, mezcla hipotética
**Condiciones:** `next dev` (no producción) + MariaDB 11.8.9 + generador en el mismo runner de GitHub Actions (ubuntu-24.04); datos sintéticos; trabajador de reintentos de la vinculación activo (1 000 ms, como el consumidor del runtime); cuota de laboratorio subida solo en el laboratorio; mezcla 90/7/2/1; 300 s estables por escalón tras 30 s de calentamiento y con 60 s de enfriamiento; **1 repetición** por escenario (las 3 repeticiones no se ejecutaron: 5 escenarios × 3 escalones × 3 repeticiones superan 6 h de CI; se pueden pedir cambiando `repeticiones` en el plan). La escalera se **detuvo en 10 rps** en todos los escenarios (regla de saturación), así que **20 y 50 rps NO se midieron**.

**Corridas (SHA completo del commit ejecutado; workflow «Capacidad PriceSmart (preliminar, GitHub Actions)», rama temporal de pruebas, sin fusionar el PR #718):**
| Serie | Run | SHA |
|---|---|---|
| 100, 500 y 1 000 órdenes | 48340075919 | `59cd4bdcd3746244e1c674b812d013f5c4ecaff9` |
| 5 000 y 10 000 órdenes | 48340068234 | `423c3715fe63485033fd1335f37330c38a9ec001` |
| Diagnóstico de ráfaga (80 simultáneas) | 48340130709 | `7346324b9834671f57903ad1889d67bfd9ff635d` |
| Series anteriores SIN trabajador (referencia; mismas latencias; 1 orden quedó `PENDING`, ver §8) | 48313050294, 48316955635, 48324866928, 48333646548 | `f1d3c597…`, `66d64797…`, `efa6d4b8…`, `9360ab63…` |
Artefactos de cada corrida: `pricesmart-capacidad-resultados` (resultados.json con histogramas por escalón y resumen.md; el resumen también está en el «Summary» del job) y `pricesmart-capacidad-registros` (registros del servidor tachados).

**Tabla (por escalón; «cumple» evalúa los umbrales de §3):**
| Órdenes | rps | GET p95 ms | POST p95 ms | p99 ms | CPU sist. % | RAM sist. % | app CPU % | app RSS MB | BD CPU % | conex. pico | 5xx sostenido | 5xx ráfaga | cola vinc. | cumple |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | 1 | 53.7 | 147 | 112.2 | 12 | 16 | 9 | 1488 | 1 | 10 | 0 | 0/10 | 0 | sí |
| 100 | 5 | 50.8 | 56 | 84 | 31 | 18 | 19 | 1878 | 3 | 5 | 0 | 0/50 | 0 | sí |
| 100 | 10 | 71.6 | 85.7 | 259.7 | 44 | 22 | 38 | 2637 | 7 | 15 | 0 | 35/100 | 0 | NO (ráfaga) |
| 500 | 1 | 59.5 | 45.6 | 88.5 | 12 | 22 | 6 | 2129 | 1 | 3 | 0 | 0/10 | 0 | sí |
| 500 | 5 | 56.6 | 59 | 111 | 32 | 22 | 20 | 2202 | 4 | 15 | 0 | 0/50 | 0 | sí |
| 500 | 10 | 71.5 | 82.1 | 182 | 44 | 22 | 37 | 2206 | 7 | 15 | 0 | 35/100 | 0 | NO (ráfaga) |
| 1000 | 1 | 60.7 | 56.4 | 108.2 | 12 | 22 | 6 | 2115 | 1 | 11 | 0 | 0/10 | 0 | sí |
| 1000 | 5 | 61.2 | 73.9 | 109.4 | 33 | 22 | 20 | 2200 | 5 | 3 | 0 | 0/50 | 0 | sí |
| 1000 | 10 | 72.8 | 82.9 | 188 | 43 | 23 | 39 | 2205 | 8 | 15 | 0 | 35/100 | 0 | NO (ráfaga) |
| 5000 | 1 | 101.3 | 114.1 | 172.4 | 19 | 22 | 10 | 3032 | 3 | 3 | 0 | 0/10 | 0 | sí |
| 5000 | 5 | 95.4 | 118.4 | 132.2 | 37 | 21 | 27 | 2175 | 9 | 15 | 0 | 0/50 | 0 | sí |
| 5000 | 10 | 143.5 | 210.1 | 1690.8 | 53 | 24 | 53 | 2956 | 16 | 15 | 0 | 35/100 | 0 | NO (ráfaga) |
| 10000 | 1 | 130.2 | 136.4 | 145.1 | 20 | 23 | 8 | 2392 | 7 | 4 | 0 | 0/10 | 0 | sí |
| 10000 | 5 | 115.2 | 132.2 | 155.3 | 39 | 24 | 28 | 2421 | 16 | 15 | 0 | 0/50 | 0 | sí |
| 10000 | 10 | 188.8 | 274.7 | 433.3 | 60 | 24 | 54 | 2490 | 47 | 15 | 0 | 36/100 | 0 | NO (ráfaga) |

**Lectura:**
- **Régimen sostenido (1, 5 y 10 rps):** todos los escalones cumplen latencia (GET p95 ≤ 189 ms, POST p95 ≤ 275 ms, p99 ≤ 1 691 ms), CPU del sistema (≤ 60 %), RAM (≤ 24 %), pool (≤ 15) y **cero 5xx sostenidos**, hasta 10 000 órdenes activas. La latencia crece con el volumen de órdenes (GET p95 a 1 rps: ~54 ms con 100 órdenes y ~130 ms con 10 000).
- **Ráfaga concentrada (único incumplimiento, en TODOS los escenarios a 10 rps):** con 100 `GET` simultáneos, **35 responden 503** (36 en un caso) y los 65 restantes 200. El patrón se repitió en todas las corridas (35 rechazos; 36 en una). **Causa (confirmada por diagnóstico):** el pool de conexiones compartido (`src/lib/db.ts`: `connectionLimit` 15 + `queueLimit` 50) admite 65 operaciones simultáneas; el resto se rechaza con un 503 controlado y sin escribir nada (100 − 65 = 35). Con ráfaga de 80 se obtuvieron 16 rechazos (80 − 64: una conexión la usa el trabajador de reintentos). **No es un HTTP 500 ni una pérdida de datos**, pero incumple «cero errores de saturación» y por eso se detuvo el incremento. Subir `queueLimit`/`connectionLimit` o aplicar espera en el cliente es una **decisión de diseño** (afecta a todo el portal y a la base de datos): no se modificó.
- **Integridad (todas las corridas con trabajador):** 0 órdenes perdidas, 0 duplicadas, 0 sin vincular sin explicación; cola de vinculación 0 al final de cada escalón; el trabajo de vinculación necesitó como máximo 2 intentos; los reenvíos idempotentes (2 % de la mezcla) respondieron 202 sin duplicar nada. **Recuperación:** tras la carga, GET p95 ≤ 743 ms y las conexiones vuelven a 3–15.
- **Almacenamiento:** ~5–15 KB por orden (cifra gruesa por el tamaño de página de InnoDB; mejor estimación con 10 000 órdenes: ~4,7–6 KB).
- **Memoria de la app:** 1,5–3,2 GB de RSS (incluye el compilador de `next dev`; no extrapolable a producción).
- **Ilustrativo, no concluyente:** el consumo de CPU/RAM y el pool a 10 rps con 10 000 órdenes (CPU 60 %, BD 47 %) muestran que el siguiente cuello al subir la tasa sería la CPU, pero **no se midió** más allá de 10 rps.

## 8. Hallazgos de la medición (actualizado en API-18F)
Detalle, tablas por job, histogramas y SHAs en [`API-18D-CAPACIDAD-SOSTENIDA-Y-RAFAGAS.md`](API-18D-CAPACIDAD-SOSTENIDA-Y-RAFAGAS.md) y [`API-18E-CIERRE-TECNICO-ESTABILIDAD-Y-CAPACIDAD.md`](API-18E-CIERRE-TECNICO-ESTABILIDAD-Y-CAPACIDAD.md). Resumen:
1. **503 por ráfaga > 65 solicitudes simultáneas:** sigue siendo el techo (15 conexiones + 50 de cola); sin cambios de pool ni de cola en esta fase. Los 503 de saturación **no traen `Retry-After`** (D12 pendiente): decisión del propietario.
2. **Órdenes PENDING de la vía rápida: causa demostrada** (la vinculación retiene una conexión y pide otra; con ≥ 15 simultáneas el pool se atasca). Corregido con un límite de 4 vinculaciones simultáneas por proceso y diagnóstico seguro; ya no hay pendientes tras ráfagas de 25 y 100 POST.
3. **Sostenido (API-18D):** 20 rps cumple con N = 10 000 (3/3) y **no** con N = 100/1 000 (6/6, por el p99); 50 rps no cumple (75–81 % de 503). Sin explicación demostrada de la diferencia entre N; `next dev` y runner compartido. **API-18E:** 15 rps cumple con N = 10 000 (3/3) pero solo 2/3 con N = 100 y 1/3 con N = 1 000 (no se declara estable); **10 rps** (regresión sobre el código corregido) cumple en 6/6 en latencia y errores. Las solicitudes lentas se concentran en 3–5 ventanas de 10 s repetidas cada ≈ 100 s y coinciden con un proceso de ≈ 4 GB de RSS (≈ 2 GB en los jobs que cumplen); causa no demostrada.
4. **Las cifras de recuperación de 690.8 / 742.7 ms** son un artefacto de la sonda de 20 GET simultáneos (ya en reposo marca 345–702 ms); con GET uno a uno la recuperación iguala la línea base.
5. **Reintentos del cliente:** la política corta falla con ráfagas ≥ 80; la larga (5 reintentos, 0.5 → 8 s, jitter) **no garantiza** el 100 %: 100/100 en 10 de 12 ráfagas de 100 (peor caso 98/100) y 79/80 en una de 80 GET (API-18E §6).
6. **Programar solicitudes (API-18E):** la adquisición anidada de `asegurarCodigoPlanUnico` se corrigió (código con la conexión transaccional, serialización en memoria por empresa y progreso tras colisión de `uq_plan`); 15/25/50 simultáneas terminan sin bloqueo ni duplicados en MariaDB real. Quedan fuera de alcance dos anidaciones de Programación (importación de Excel y copia en lote).
7. **Producción:** sin cifras de `next build` + `next start` (§4.1).
8. **Cierre (API-18F):** **10 rps** queda como referencia preliminar de laboratorio (estricto 5/6; las tres repeticiones posteriores cumplen todo; 6/6 en latencia y errores); 15, 20 y 50 rps no se repiten. Pool 15 y cola 50 sin cambios. El agotamiento de intentos por `LinkBusyError` (trabajo `EXHAUSTED`) exige monitoreo y recuperación operativa, hoy sin reencolado implementado (API-18F §2.1). Desarrollo interno detenido hasta recibir definiciones externas.
