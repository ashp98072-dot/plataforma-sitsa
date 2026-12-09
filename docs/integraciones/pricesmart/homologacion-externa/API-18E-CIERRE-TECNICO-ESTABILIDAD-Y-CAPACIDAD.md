# API-18E — Cierre técnico de estabilidad y capacidad (laboratorio, preliminar)

> **Actualización API-18F:** el cierre técnico de PriceSmart y los pendientes clasificados están en [`API-18F-CONGELAMIENTO-DESARROLLO-INTERNO.md`](API-18F-CONGELAMIENTO-DESARROLLO-INTERNO.md). Las cifras de este documento no cambian.

> **Qué es y qué NO es.** Cierre del desarrollo interno de PriceSmart sobre el PR #718 (borrador): corrección de la última adquisición anidada de conexiones, revisión del limitador de vinculaciones, auditoría de caminos de conexión y una última medición de capacidad a 15 rps con regresión a 10 rps. Las cifras son **sintéticas y preliminares** (runners compartidos de GitHub Actions, app en **`next dev`**, generador y MariaDB en la misma máquina, mezcla **hipotética**). **No certifican Hostinger KVM 4**, no son una cota garantizada y los volúmenes reales de PriceSmart **no están confirmados**. D02, D12 y D13 siguen pendientes con PriceSmart. **Nada de esto está aprobado para producción.**

## 0. Estado de cada afirmación (CLAUDE.md §10)

| Elemento | IMPLEMENTADO | VERIFICADO TÉCNICAMENTE (tsc, ESLint, pruebas unitarias) | PROBADO en laboratorio (MariaDB 11.8.9 real, CI) | APROBADO PARA PRODUCCIÓN |
|---|---|---|---|---|
| `programarSolicitud` sin adquisición anidada del pool (código con la conexión transaccional + serialización en memoria por empresa + progreso tras colisión de `uq_plan`) | sí | sí (`programar-sin-anidada.test.ts`: el patrón anterior se atasca y el nuevo no) | sí: defecto reproducido (15 simultáneas → 15 sin terminar a los 90 s) y corregido (§2) | no |
| Plazo máximo de espera y cancelación de huecos en `link-slots` | sí | sí (7 pruebas nuevas) | no de forma específica (el plazo no se alcanza en las cargas medidas) | no |
| `noteCancellation` ante COMMIT incierto: sin reintento | sí (desde 18D) | **sí, con prueba propia** (`note-cancellation.test.ts`, validada por mutación: sin la guarda la prueba falla) | no específicamente | no |
| Auditoría de adquisiciones de conexión del alcance PriceSmart | n/a | sí (§5) | n/a | n/a |
| Capacidad a 15 rps (100 / 1 000 / 10 000 órdenes, 3 repeticiones) y regresión a 10 rps | n/a | n/a | **preliminar**, `next dev`, runner compartido | no |
| Cálculo de integridad corregido (perdidas / guardadas con respuesta de error / cancelaciones previas / duplicadas) | sí | sí | sí (§4.3) | n/a |

## 1. Trazabilidad

- PR #718, rama `claude/pricesmart-integracion-consolidada`. Base de esta fase: `25ed673c033e588b8a410bda6a25d5e129568283` (los cinco workflows verdes: `48377267601`, `48377267734`, `48377267657`, `48377267737`, `48377267750`).
- **Bloque 1 de 18E (código y pruebas)**: `fc140ed24bf1d98c91464517516dc0af8ceb23b2`. Workflows verdes sobre ese SHA: Laboratorio PriceSmart E2E `48386579168`, Sandbox instalador del host `48386578865`, Límites y contratos `48386579283`, Laboratorio Canecas `48386579060`, Capacidad (humo) `48386579435`.
- **Bloque 2 de 18E**: ajustes de la prueba y del arnés (guarda equivalente a PS-H07, ruta de colisión observable, conteo de indicios del log) y un aviso seguro al colisionar `uq_plan`; más este documento. El SHA final del PR figura en el informe de entrega y en el comentario del PR.
- Evidencia de CI en ramas temporales (conservadas, no se fusionan):
  - `claude/pricesmart-capacidad-ci` — matriz **relanzada** de 18D (20 y 50 rps), run `48377263918`, SHA `c42ca0b92f82359c564786444c436428a3e904ee`.
  - `claude/pricesmart-capacidad-ci-prog` — reproducción del defecto con el código **sin corregir**: run `48383236931`, SHA `1cca0a59dfd5d1ca0da0114ed9259c5a6d6ec5d5`; **matriz final** (15 rps, regresión a 10 rps, programaciones): run `48386455775`, SHA `b64c9abddd840a174e01d893f531411991868834`.
  - `claude/pricesmart-capacidad-ci-prog2` — verificación de las programaciones con el código corregido: runs `48388525036` (SHA `3fe8065e333eb8773bfd0669811ad1fb89d84ba5`), `48390567609` (`7fe9e0bd3e31d8bfa39f42b9b11ff8871ad290ff`), `48390691428` (`c8e6769881567c058b79a1f47fdedbbafccca8cf`), `48392692174` (`74fb52d585e0719e0cd60fe2c232e84ec1d24746`) y la regresión a 10 rps repetida con conteo de indicios, run `48394920615` (`feef93958e6c2d58cf76ffdb735304875c244bf0`).
- **Alcance de la evidencia de capacidad respecto del código final.** La matriz final (`b64c9ab`) ya contiene la corrección de `programarSolicitud`, el plazo de `link-slots` y las pruebas; el código final del PR añade únicamente un `console.warn` seguro en el camino de colisión de `uq_plan` (no se ejecuta en la carga medida) y cambios en archivos de prueba/arnés. La regresión a 10 rps se **repitió sobre el árbol de código final** (`feef939`, mismo `src/` que el PR salvo documentación).
- Sin modificar `src/lib/db.ts`, el pool (15), la cola (50), `Retry-After`, el contrato externo, variables de entorno, esquema ni datos de producción.

## 2. Adquisición anidada en `programarSolicitud`

### 2.1 Defecto y reproducción
`programarSolicitud` abre una transacción con una conexión del pool y, **mientras la retiene**, llamaba a `asegurarCodigoPlanUnico`, que usa `query()` del pool y por tanto pide **otra** conexión. Con tantas programaciones simultáneas como conexiones (15) todas esperan una conexión que solo otra programación podría liberar: bloqueo permanente (misma clase de defecto que el de la vinculación, corregido en 18D con `link-slots`).

Reproducido contra **MariaDB 11.8.9 real** con el código sin corregir (run `48383236931`, pool de 15 y cola de 50 de la propia app): **15 programaciones simultáneas → 15 sin terminar a los 90 s; 20 consultas posteriores no se atendieron en 15 s (`recuperado: false`)** y los casos siguientes fallaron por el pool atascado. Determinista y sin base de datos: `programar-sin-anidada.test.ts` (pool falso de 4 conexiones).

### 2.2 Qué se evaluó antes de reutilizar `asegurarCodigoPlanUnicoTx` / `generarCodigoPlanTx`
Sustituir la llamada de forma mecánica **no es equivalente**: la variante `…Tx` consulta con la conexión de la transacción, que lee con la **instantánea** de la transacción (MariaDB 11.8 con `innodb_snapshot_isolation=ON`). Un plan confirmado por **otra** conexión después de iniciada la transacción **no se ve**. Consecuencias y cómo se resolvió:

| Aspecto | Qué pasaba / riesgo | Decisión |
|---|---|---|
| Generar el código | Con `…Tx` las lecturas ven los propios `INSERT` aún sin confirmar (correcto), pero no los de otras conexiones posteriores a la instantánea | Se usa `asegurarCodigoPlanUnicoTx(conn, …)`: **ninguna conexión adicional** |
| Colisión de `uq_plan` (otro escritor: alta manual, importación, otro proceso) | Reintentar el mismo cálculo devolvería **el mismo código** y agotaría los 5 intentos | `siguienteCodigoTrasColisionTx`: el candidato es el mayor entre «el siguiente que ve la transacción» y «el número siguiente al que chocó» (progreso estrictamente creciente, misma numeración `PLAN-YYYYMMDD-###`), comprobado con la propia `conn` |
| Muchas programaciones del mismo día | Todas proponen el mismo número: tormenta de colisiones | Serialización **en memoria** por empresa dentro del proceso (`serial-por-clave.ts`): una a la vez, espera acotada (cola 200, 15 s → 503 controlado `MSG_PROGRAMAR_CONTENCION`), **sin retener conexión mientras espera** |
| Unicidad | Entre procesos solo la garantiza el índice | Sigue siendo `uq_plan`; el INSERT no cambia |
| Numeración | `PLAN-YYYYMMDD-###`, máximo de los 40 últimos por `id` + 1 | **Sin cambios** (misma función `generarCodigoPlanCon`) |
| Aislamiento por empresa | Todas las consultas filtran `empresa_id` | Sin cambios; la serialización es por `empresa_id` |
| Errores SQL | Solo una colisión real de `uq_plan` se trata como «código repetido»; cualquier otro error se propaga | Sin cambios (`esDuplicadoCodigoPlan`); ER_CHECKREAD / interbloqueo / espera de bloqueo repiten la **transacción completa** (máx. 4, 18C); un error del COMMIT **no** se reintenta (`erroresDeCommit` (renombrado `erroresSinReintento` en 18F, que además cubre el ROLLBACK fallido)) |

### 2.3 Evidencia con MariaDB real (código corregido)
Prueba `programacion-concurrente.e2e.ts` (opt-in, mismo pool de 15 y cola de 50 de la app; plazo de 90 s por ráfaga). Casos: 15, 25 y 50 programaciones simultáneas de la misma fecha; las mismas **con 10 vinculaciones (POST) y 10 cancelaciones de otras órdenes a la vez**; y con una **guarda equivalente a PS-H07** (misma consulta `FOR UPDATE` del vínculo; la de producción devuelve `null` en el proceso de pruebas) con **5 cancelaciones sobre las mismas órdenes que se programan**. Runs `48388525036`, `48390691428` y `48392692174`.

| caso | repeticiones | resultados (suma de las repeticiones) | bloqueadas | códigos duplicados | plan = solicitud PROGRAMADA = auditoría | recuperación del pool (ms, mín–máx) | duración de la ráfaga (ms, mín–máx) |
|---|---|---|---|---|---|---|---|
| 15 programaciones | 6 | {'ok': 90} | 0 | 0 | sí | 20–46 | 142–750 |
| 25 programaciones | 6 | {'ok': 150} | 0 | 0 | sí | 13–35 | 188–610 |
| 50 programaciones | 6 | {'ok': 300} | 0 | 0 | sí | 9–25 | 300–725 |
| 15 programaciones mixtas | 6 | {'ok': 90} | 0 | 0 | sí | 9–27 | 1520–2647 |
| 25 programaciones mixtas | 6 | {'ok': 150} | 0 | 0 | sí | 9–21 | 1068–2313 |
| 50 programaciones mixtas | 6 | {'ok': 300} | 0 | 0 | sí | 10–23 | 990–2712 |
| 15 programaciones con guarda y cancelaciones | 3 | {'controlado-409': 15, 'ok': 30} | 0 | 0 | sí | 17–20 | 1742–2545 |
| 25 programaciones con guarda y cancelaciones | 3 | {'controlado-409': 15, 'ok': 60} | 0 | 0 | sí | 19–21 | 1590–2409 |
| 50 programaciones con guarda y cancelaciones | 3 | {'controlado-409': 15, 'ok': 135} | 0 | 0 | sí | 16–19 | 1747–2229 |

- **Sin bloqueo permanente:** 0 programaciones sin terminar en todas las repeticiones; duración de la ráfaga de 50: 0.3–0.7 s (sin vinculaciones) y ≈ 1–2.7 s (con vinculaciones y cancelaciones).
- **Sin planes duplicados** y **plan = solicitud PROGRAMADA = auditoría** en todos los casos.
- **Con la guarda y cancelaciones sobre las mismas órdenes:** exactamente las 5 canceladas respondieron **409 controlado** («cancelación pendiente») en las 9 ráfagas; el resto quedó programado; **0 excepciones sin tratar** (ER_CHECKREAD se absorbe con la repetición de la transacción completa).
- **Liberación y recuperación:** tras cada ráfaga, 20 consultas simultáneas se atienden en 9–46 ms y **0 conexiones de la app con una consulta en curso**; al final del archivo, una lectura con bloqueo sobre las solicitudes no espera (ningún bloqueo de filas retenido).
- **Efecto de la instantánea, demostrado:** en `PC.col` otra conexión confirma el código que la transacción iba a usar **después** de iniciada; la transacción no lo ve, el `INSERT` choca con `uq_plan` y el siguiente candidato parte del número que chocó: `ajeno=PLAN-…-257`, `propio=PLAN-…-258`, `rutaDeColision=true` en 3/3 repeticiones, 0 duplicados, el plan ajeno intacto.
- **Reintentos acotados y seguros:** programar = máx. 4 repeticiones de la transacción completa ante contención; INSERT = máx. 5 candidatos ante colisión; **ningún reintento tras un error del COMMIT**.
- **Límite conocido:** la serialización es por proceso. Con varias instancias de la app, la garantía de unicidad sigue siendo `uq_plan` y el progreso tras colisión; bajo colisiones masivas entre procesos podrían agotarse los 5 candidatos (409 «No se pudo generar un código de plan único», mensaje existente). No se midió con varias instancias.

## 3. Limitador de vinculaciones (`link-slots`)

| Punto revisado | Hallazgo | Acción |
|---|---|---|
| Cola en memoria de hasta 1 000 elementos | Sin plazo: un solicitante podía esperar indefinidamente y ejecutarse **después** de que su POST ya había vencido (20 s) | Añadido **plazo máximo de espera de 10 s** (menor que el de la vía rápida, 20 s): quien lo agota sale de la cola **sin ocupar un hueco** y recibe `LinkBusyError('WAIT_TIMEOUT')`; la cola llena sigue lanzando `LinkBusyError('QUEUE_FULL')` |
| Liberación del hueco ante excepciones | Ya se liberaba en `finally` | Probado: tarea que rechaza, que lanza de forma **síncrona** y espera vencida; el hueco queda libre |
| Traspaso de hueco y temporizador | Riesgo de rechazo tardío tras el traspaso | El traspaso cancela el temporizador; probado con orden de llegada conservado |
| Cliente que recibe un timeout | El POST responde 503 a los 20 s; la vinculación en curso **no se cancela** (ya tiene su trabajo persistido) | Sin cambios; documentado |
| Trabajos persistidos por una desconexión del cliente | El trabajo vive en `ps_api13_link_jobs`; el limitador solo ordena la ejecución en memoria | **Nunca se elimina ni cierra un trabajo por la espera agotada** |
| Recuperación sin duplicar | Un `LinkBusyError` llega a `classify({thrown})` → intento `PENDING` con espera exponencial | Probado (`link-retry-diagnostico.test.ts`): el intento queda `PENDING`/`ERROR`/`LinkBusyError`, el diagnóstico es seguro (orden derivada) y el siguiente intento vincula **una sola vez** (`DONE`). La unicidad por lease + fencing + claim de la solicitud (API13.x, 18D `API13.18`) se mantiene |
| Un `LinkBusyError` consume un intento del trabajo (máx. 6) | Una espera de limitador agotada cuenta como intento | Aceptado y documentado; con 4 huecos y 10 s no se alcanzó en ninguna medición |

## 4. Capacidad sostenida: 15 rps y regresión a 10 rps (más la ejecución repetida de 20 y 50 rps)

### 4.1 Parámetros respetados
Pool de **15** y cola de **50** sin cambios (`src/lib/db.ts` intacto); protecciones contra saturación y correcciones H29, F1–F5 y RB.7 intactas. Mezcla hipotética original (90 % GET, 7 % POST, 2 % reenvío, 1 % cancelación), generador de **lazo abierto** y **sin reintentos automáticos**. 300 s de calentamiento + 300 s de medición + 120 s de enfriamiento y una sonda de recuperación. **Umbrales originales sin cambios:** GET p95 ≤ 500 ms, POST p95 ≤ 1 000 ms, p99 ≤ 2 000 ms, CPU ≤ 70 %, RAM ≤ 75 %, conexiones ≤ 15, 0 × 5xx, sin indicios de saturación en el log. Cada trabajo × repetición es un **job independiente** con su propio límite de tiempo (≤ 3 repeticiones; sin costo adicional).

### 4.2 Lectura de los resultados
- **15 rps, N = 10 000: cumple los umbrales en 3/3** (GET p95 121–426 ms, POST p95 127–715 ms, p99 350–734 ms, 0 × 5xx).
- **15 rps, N = 100: cumple en 2/3**; la tercera repetición no cumple (GET p95 1 495 ms, POST p95 2 322 ms, p99 3 945 ms, **8 × 503**).
- **15 rps, N = 1 000: cumple en 1/3**; una repetición con GET p95 999 ms y POST p95 2 281 ms, otra por p99 (2 011.8 ms, 11.8 ms sobre el umbral). Sin 5xx.
- **Regresión a 10 rps, N = 1 000, sobre el código corregido:** 3/3 sin latencias lentas (GET p95 74–87 ms, p99 ≤ 272 ms, 0 solicitudes > 1 s, 0 × 5xx) en la ejecución repetida con el conteo de indicios (`48394920615`). En la primera ejecución (`48386455775`) una repetición se marcó como «no cumple» **solo** por un indicio de saturación en el log del servidor, con latencias y 5xx limpios; en la repetición ese conteo quedó **vacío** en las 3 (no se pudo clasificar el indicio de la primera: entonces no se registraba su tipo). Resultado estricto: **5/6** repeticiones a 10 rps cumplen todos los criterios y **6/6** cumplen los de latencia y errores.
- **Conclusión de laboratorio:** 10 rps sostenidos es el régimen **estable** en este entorno. **15 rps no se declara estable** (6/9 repeticiones cumplen; los fallos están en N = 100 y N = 1 000). **20 rps** falla en N = 100 y 1 000 (6/6) y cumple en 10 000 (3/3); **50 rps** falla en 3/3 (saturación de pool y cola controlada, §4.5). No se repitieron los 50 rps.
- **Recuperación:** GET uno a uno tras asentar p95 ≈ 58–134 ms (en reposo, antes de la carga, 63–119 ms); la sonda de 20 GET simultáneos da 416–745 ms de p95 **antes de cargar** y 380–938 ms después (artefacto de la sonda, ya explicado en 18D: es la cola de un único proceso con 20 solicitudes a la vez, no una degradación). Conexiones: a los 60 s 3 inactivas y 0 activas; a los 120 y 180 s 1 inactiva, siempre 0 activas, en las 12 + 3 mediciones.

### 4.3 Integridad desglosada
Definiciones: **perdidas** = órdenes con respuesta de aceptación (202) que no están en la base; **guardadas con respuesta de error** = órdenes que quedaron guardadas aunque el cliente recibió un 5xx (**resultado incierto para el cliente**; se resuelve reenviando el mismo POST, idempotente); **cancelaciones previas a vinculación** = órdenes canceladas antes de vincular (`BLOCKED/ORDER_NOT_ELIGIBLE`, por diseño); **duplicadas** = más de una fila o solicitud por orden.

| Ejecución | Jobs | Perdidas | Guardadas con respuesta de error | Cancelaciones previas a vinculación | Duplicadas | Sin vincular sin explicación |
|---|---|---|---|---|---|---|
| 15 rps y regresión 10 rps (`48386455775`) | 12 | 0 | 0 | 0 | 0 | 0 |
| Regresión 10 rps repetida (`48394920615`) | 3 | 0 | 0 | 0 | 0 | 0 |
| 20 y 50 rps repetida (`48377263918`) | 9 | 0 | **1** (`sost-10000-r2`, bajo 50 rps) | **3** (2 + 1; `sost-10000-r2/r3`) | 0 | 0 |

Con el cálculo corregido, ningún job queda en rojo por una aserción del arnés: los 9 jobs de la ejecución repetida de 20/50 rps (incluido `sost-10000-r3`) terminaron verdes.

### 4.4 Diferencia observada a 15–20 rps: instrumentación acotada
Se añadió al arnés (solo medición) un diagnóstico por escalón: las 10 solicitudes más lentas, su reparto en ventanas de 10 s, el RSS del grupo de procesos de la app muestreado cada 5 s y la carga del sistema. Hallazgos **observados** (no demostrados como causa):

1. Las solicitudes > 1 s **no se reparten**: en los 6 jobs de N = 100/1 000 a 15 rps se concentran en **3–5 de las 30 ventanas de 10 s**, y las ventanas se repiten **cada ≈ 100 s** (p. ej. a los 40, 140 y 240 s; o a los 60, 160 y 260 s). Es el patrón de **paradas** del proceso, no de saturación gradual.
2. Esos jobs tenían el proceso de la app en **3.65–3.78 GB de RSS antes del escalón** (3.5–4.0 GB durante), frente a **≈ 2.0–2.2 GB** en los jobs de N = 10 000 (0–8 solicitudes > 1 s) y en **todos** los de 10 rps (0 solicitudes > 1 s). A 20 rps ocurrió lo mismo (RSS ≈ 4 GB con N = 100/1 000, ≈ 2 GB con 10 000).
3. La carga del sistema (loadavg 1 min) es similar entre ambos grupos (1.9–3.6): no es CPU saturada.
4. No se estableció **por qué** el mismo código deja procesos de ≈ 4 GB en unos jobs y de ≈ 2 GB en otros, ni qué ocurre cada ≈ 100 s. Es coherente con paradas de un servidor de desarrollo con un montículo grande (recolección de basura, compilación bajo demanda), pero **no se midió** (`--trace-gc`, retardo del bucle de eventos). Se **detiene aquí** la investigación para no convertirla en un proyecto de optimización; con `next start` el comportamiento podría ser distinto.

### 4.5 Ejecución repetida de 20 y 50 rps (`48377263918`, mismo código que 18D bloque 2)
Confirma 18D: **20 rps** cumple con N = 10 000 (3/3) y **no** con N = 100/1 000 (0/6; con 503 en 3 de ellos: 53, 1 y 133 de 6 000; esa ejecución aún no llevaba el diagnóstico por ventanas); **50 rps** con N = 10 000 no cumple (3/3; 10 742–11 987 de 15 000 solicitudes con 503 controlado por saturación de pool y cola). Integridad en §4.3.

#### 4.5.1 Tablas de la ejecución repetida (métricas, histogramas, integridad, recuperación, ráfagas, reintentos y operaciones concurrentes)

| job | N | rps obj | rps logrado | solicitudes | GET p95 ms | POST p95 ms | p99 ms | 5xx | CPU % | RAM % | app RSS MB | conex. pico | cumple |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sost-100-r1 | 100 | 20 | 20 | 6000 | 281.8 | 851.1 | 2378.9 | 0 | 54 | 33 | 4025 | 15 | NO: p99 2378.9 > 2000 |
| sost-100-r2 | 100 | 20 | 20 | 6000 | 1039.1 | 1885.2 | 3555.6 | 53 | 60 | 32 | 4013 | 15 | NO: GET p95 1039.1 > 500; POST p95 1885.2 > 1000; p99 3555.6 > 2000; HTTP 5xx 53+0; respuestas inesperadas 53; indicios de saturación en el log del servidor |
| sost-100-r3 | 100 | 20 | 20 | 6000 | 235.5 | 638.5 | 2468.5 | 1 | 55 | 33 | 3994 | 15 | NO: p99 2468.5 > 2000; HTTP 5xx 1+0; respuestas inesperadas 1 |
| sost-1000-r1 | 1000 | 20 | 20 | 6000 | 1312.7 | 3727.1 | 4603.4 | 133 | 67 | 33 | 4058 | 15 | NO: GET p95 1312.7 > 500; POST p95 3727.1 > 1000; p99 4603.4 > 2000; HTTP 5xx 133+0; respuestas inesperadas 133; indicios de saturación en el log del servidor |
| sost-1000-r2 | 1000 | 20 | 20 | 6000 | 147.2 | 730.5 | 2121.4 | 0 | 54 | 33 | 3970 | 15 | NO: p99 2121.4 > 2000 |
| sost-1000-r3 | 1000 | 20 | 20 | 6000 | 212.6 | 665.9 | 2340.2 | 0 | 54 | 33 | 3967 | 15 | NO: p99 2340.2 > 2000 |
| sost-10000-r1 | 10000 | 20 | 20 | 6000 | 290.1 | 379.2 | 481.8 | 0 | 59 | 21 | 1993 | 15 | sí |
| sost-10000-r1 | 10000 | 50 | 50 | 15000 | 5103.6 | 5791.6 | 11141.5 | 10742 | 70 | 49 | 7017 | 15 | NO: GET p95 5103.6 > 500; POST p95 5791.6 > 1000; p99 11141.5 > 2000; CPU 70% > 70; HTTP 5xx 10742+0; respuestas inesperadas 10742; indicios de saturación en el log del servidor |
| sost-10000-r2 | 10000 | 20 | 20 | 6000 | 444.1 | 571.7 | 650 | 0 | 63 | 21 | 2095 | 15 | sí |
| sost-10000-r2 | 10000 | 50 | 50 | 15000 | 6928.4 | 7751.7 | 13320.2 | 11987 | 71 | 49 | 7321 | 15 | NO: GET p95 6928.4 > 500; POST p95 7751.7 > 1000; p99 13320.2 > 2000; CPU 71% > 70; HTTP 5xx 11987+0; respuestas inesperadas 11987 |
| sost-10000-r3 | 10000 | 20 | 20 | 6000 | 374.8 | 571.9 | 600.5 | 0 | 62 | 21 | 2068 | 15 | sí |
| sost-10000-r3 | 10000 | 50 | 50 | 15000 | 6740.6 | 7661 | 13342.1 | 11885 | 70 | 50 | 6825 | 15 | NO: GET p95 6740.6 > 500; POST p95 7661 > 1000; p99 13342.1 > 2000; HTTP 5xx 11885+0; respuestas inesperadas 11885 |

##### Sostenido — histogramas de latencia (ms, conteos por cubo) y códigos HTTP

| job | rps | GET | escrituras | HTTP |
|---|---|---|---|---|
| sost-100-r1 | 20 | GET: ≤25:840 ≤50:3235 ≤100:933 ≤200:120 ≤500:41 ≤1000:57 ≤2000:101 ≤5000:90 | escritura: ≤25:2 ≤50:312 ≤100:164 ≤200:63 ≤500:10 ≤1000:3 ≤2000:18 ≤5000:11 | {"200": 5417, "202": 583} |
| sost-100-r2 | 20 | GET: ≤10:1 ≤25:1 ≤50:2341 ≤100:1104 ≤200:1058 ≤500:482 ≤1000:112 ≤2000:77 ≤5000:196 | escritura: ≤50:90 ≤100:191 ≤200:149 ≤500:128 ≤1000:29 ≤2000:14 ≤5000:27 | {"200": 5326, "202": 621, "503": 53} |
| sost-100-r3 | 20 | GET: ≤25:713 ≤50:3230 ≤100:996 ≤200:167 ≤500:39 ≤1000:49 ≤2000:98 ≤5000:91 | escritura: ≤25:5 ≤50:301 ≤100:181 ≤200:81 ≤500:17 ≤1000:4 ≤2000:14 ≤5000:14 | {"200": 5382, "202": 617, "503": 1} |
| sost-1000-r1 | 20 | GET: ≤50:1081 ≤100:1373 ≤200:1270 ≤500:1099 ≤1000:213 ≤2000:123 ≤5000:207 >5000:20 | escritura: ≤50:22 ≤100:123 ≤200:160 ≤500:155 ≤1000:84 ≤2000:25 ≤5000:33 >5000:12 | {"200": 5275, "202": 592, "503": 133} |
| sost-1000-r2 | 20 | GET: ≤25:786 ≤50:3316 ≤100:931 ≤200:115 ≤500:33 ≤1000:55 ≤2000:103 ≤5000:56 | escritura: ≤25:4 ≤50:314 ≤100:192 ≤200:57 ≤500:5 ≤1000:5 ≤2000:9 ≤5000:19 | {"200": 5395, "202": 605} |
| sost-1000-r3 | 20 | GET: ≤25:817 ≤50:3253 ≤100:959 ≤200:105 ≤500:38 ≤1000:57 ≤2000:98 ≤5000:80 | escritura: ≤25:1 ≤50:307 ≤100:190 ≤200:56 ≤500:9 ≤1000:4 ≤2000:14 ≤5000:12 | {"200": 5407, "202": 593} |
| sost-10000-r1 | 20 | GET: ≤25:34 ≤50:3764 ≤100:1005 ≤200:258 ≤500:331 ≤1000:32 | escritura: ≤50:126 ≤100:299 ≤200:88 ≤500:46 ≤1000:16 ≤2000:1 | {"200": 5424, "202": 576} |
| sost-10000-r1 | 50 | GET: ≤50:292 ≤100:3806 ≤200:3479 ≤500:1043 ≤1000:15 ≤2000:44 ≤5000:4077 >5000:719 | escritura: ≤25:1 ≤50:302 ≤100:447 ≤200:280 ≤500:40 ≤2000:4 ≤5000:245 >5000:206 | {"200": 3923, "202": 335, "503": 10742} |
| sost-10000-r2 | 20 | GET: ≤50:2795 ≤100:1117 ≤200:897 ≤500:437 ≤1000:173 | escritura: ≤50:50 ≤100:235 ≤200:175 ≤500:81 ≤1000:38 ≤2000:2 | {"200": 5419, "202": 581} |
| sost-10000-r2 | 50 | GET: ≤25:1 ≤50:9 ≤100:2437 ≤200:4953 ≤500:2647 ≤1000:34 ≤2000:23 ≤5000:754 >5000:2649 | escritura: ≤50:99 ≤100:473 ≤200:481 ≤500:149 ≤2000:3 ≤5000:42 >5000:246 | {"200": 2805, "202": 208, "503": 11987} |
| sost-10000-r3 | 20 | GET: ≤50:3149 ≤100:1252 ≤200:505 ≤500:398 ≤1000:98 | escritura: ≤50:63 ≤100:244 ≤200:205 ≤500:50 ≤1000:34 ≤2000:2 | {"200": 5402, "202": 598} |
| sost-10000-r3 | 50 | GET: ≤50:4 ≤100:2278 ≤200:5300 ≤500:2297 ≤1000:21 ≤2000:15 ≤5000:684 >5000:2894 | escritura: ≤50:94 ≤100:565 ≤200:457 ≤500:98 ≤1000:1 ≤2000:3 ≤5000:23 >5000:266 | {"200": 2898, "202": 217, "503": 11885} |

##### Sostenido — integridad

| job | aceptadas | órdenes nuevas en BD | solicitudes nuevas en TMS | perdidas | sin vincular sin explicación | duplicadas | trabajos (delta) |
|---|---|---|---|---|---|---|---|
| sost-100-r1 | 915 | 915 | 915 | 0 | 0 | 0 | {"DONE/LINKED": 915} |
| sost-100-r2 | 951 | 951 | 951 | 0 | 0 | 0 | {"DONE/LINKED": 951} |
| sost-100-r3 | 947 | 947 | 947 | 0 | 0 | 0 | {"DONE/LINKED": 947} |
| sost-1000-r1 | 1789 | 1789 | 1789 | 0 | 0 | 0 | {"DONE/LINKED": 1789} |
| sost-1000-r2 | 1853 | 1853 | 1853 | 0 | 0 | 0 | {"DONE/LINKED": 1853} |
| sost-1000-r3 | 1807 | 1807 | 1807 | 0 | 0 | 0 | {"DONE/LINKED": 1807} |
| sost-10000-r1 | 11352 | 11352 | 11352 | 0 | 0 | 0 | {"DONE/ALREADY_LINKED": 10, "DONE/LINKED": 11342} |
| sost-10000-r2 | 11192 | 11193 | 11191 | 0 | 0 | 0 | {"BLOCKED/ORDER_NOT_ELIGIBLE": 2, "DONE/ALREADY_LINKED": 11, "DONE/LINKED": 11180} |
| sost-10000-r3 | 11156 | 11156 | 11155 | 0 | 0 | 0 | {"BLOCKED/ORDER_NOT_ELIGIBLE": 1, "DONE/ALREADY_LINKED": 11, "DONE/LINKED": 11144} |

##### Sostenido — recuperación (GET p50/p95/p99 ms; 20 GET uno a uno vs 20 GET simultáneos) y conexiones tras la carga

| job | secuencial base | sec. tras enfriar | sec. tras asentar | simultáneo base | sim. tras enfriar | sim. tras asentar | conexiones a 60/120/180 s |
|---|---|---|---|---|---|---|---|
| sost-100-r1 | 35.9/57.9/765.4 | 34.3/71.7/76.2 | 28.5/57.7/71 | 402.6/416.5/418.4 | 589.7/602.3/606.1 | 648.5/673.9/678.4 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-100-r2 | 41.2/82.8/903 | 41.4/93.3/95.6 | 37.9/89.9/97.5 | 547/555.3/557.7 | 628.9/640.8/642.4 | 637/655/655.7 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-100-r3 | 37/79.6/858.9 | 32.4/72.2/84.5 | 30.7/62/70.8 | 522.2/541.1/541.8 | 597/609.5/609.9 | 639.3/652.2/652.4 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r1 | 53/112/1110 | 50.8/106.8/119.4 | 45.7/97.7/118.5 | 625.6/645.4/648.1 | 801.5/819/819.7 | 886/899.6/900.5 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r2 | 31.1/68/807.4 | 33.6/70.6/74.4 | 31/60.4/63.9 | 457.3/470.4/470.8 | 574.4/590.1/590.9 | 627.8/641.6/643.1 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-1000-r3 | 39.2/79.8/833.4 | 35.7/76.9/78.1 | 30.2/60.4/64.7 | 431.3/449.9/451.1 | 649.2/660.4/662.2 | 653.6/670/670.8 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r1 | 42.4/80.8/894.5 | 50.8/109.2/155 | 44.4/83.3/83.5 | 403/417.2/419.9 | 601.3/616.5/617.6 | 677.2/691.5/692.8 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r2 | 42.3/114.1/969.9 | 56.4/141.4/159.5 | 51.7/155/197.7 | 489.2/503.7/504.2 | 639/652.6/653.7 | 615.9/633.2/634.5 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |
| sost-10000-r3 | 43.8/85/955.8 | 62.3/136.6/164.4 | 54.4/122.8/160.3 | 537.7/554.6/555.1 | 705.7/718.1/719.5 | 673.1/690.3/692.6 | 60 s: 3 (act 0, inact 3) · 120 s: 2 (act 0, inact 2) · 180 s: 1 (act 0, inact 1) |

##### Ráfagas (separadas del sostenido; GET y POST concurrentes)

| job | ráfaga | HTTP | rechazos | p50/p95/p99/máx ms | histograma | recuperación p95 (secuencial/simultánea) | drenaje de pendientes | cumple umbrales originales |
|---|---|---|---|---|---|---|---|---|
| rafagas-r1 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 825.2/848.5/851/851 | ≤1000:25 | 90.7 / 376.8 | 0 s → 0 | NO: GET p95 848.5 > 500 |
| rafagas-r1 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 1190.3/1327.3/1336.4/1336 | ≤2000:25 | 95.7 / 406 | 0 s → 0 | NO: POST p95 1327.3 > 1000 |
| rafagas-r1 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 1702.9/1770.6/1776.7/1777 | ≤2000:50 | 84 / 369.6 | 0 s → 0 | NO: GET p95 1770.6 > 500 |
| rafagas-r1 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 2245.6/2505.4/2529.1/2529 | ≤2000:2 ≤5000:48 | 72.3 / 370.6 | 0 s → 0 | NO: POST p95 2505.4 > 1000; p99 2529.1 > 2000 |
| rafagas-r1 | 65 GET | {"200": 64, "503": 1} | 1 (con Retry-After: 0) | 2057/2128.7/2136.6/2137 | ≤1000:1 ≤2000:18 ≤5000:46 | 71.6 / 416.3 | 0 s → 0 | NO: GET p95 2128.7 > 500; p99 2136.6 > 2000; HTTP 5xx 1; respuestas inesperadas 1 |
| rafagas-r1 | 65 POST | {"202": 65} | 0 (con Retry-After: 0) | 2584.3/2906.2/2921.9/2922 | ≤5000:65 | 77.8 / 359.1 | 0 s → 0 | NO: POST p95 2906.2 > 1000; p99 2921.9 > 2000 |
| rafagas-r1 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 2449.6/2632.4/2647.7/2648 | ≤1000:5 ≤2000:10 ≤5000:65 | 95.7 / 369.6 | 0 s → 0 | NO: GET p95 2632.4 > 500; p99 2647.7 > 2000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r1 | 80 POST | {"202": 65, "503": 15} | 15 (con Retry-After: 0) | 4452.8/4931.2/4972.6/4973 | ≤1000:15 ≤5000:65 | 96.4 / 337.8 | 0 s → 0 | NO: POST p95 4931.2 > 1000; p99 4972.6 > 2000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r1 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 2266.1/2369.7/2371.3/2376 | ≤1000:25 ≤2000:10 ≤5000:65 | 85.8 / 342.4 | 0 s → 0 | NO: GET p95 2369.7 > 500; p99 2371.3 > 2000; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r1 | 100 POST | {"202": 65, "503": 35} | 35 (con Retry-After: 0) | 2538.5/3070.8/3102.1/3108 | ≤1000:35 ≤5000:65 | 75.6 / 417.6 | 0 s → 0 | NO: POST p95 3070.8 > 1000; p99 3102.1 > 2000; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r2 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 502.9/520.8/523/523 | ≤500:11 ≤1000:14 | 73.8 / 243.8 | 0 s → 0 | NO: GET p95 520.8 > 500 |
| rafagas-r2 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 872/936.6/939.5/939 | ≤1000:25 | 59.4 / 242.9 | 0 s → 0 | sí |
| rafagas-r2 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 898.5/948.7/951.2/951 | ≤1000:50 | 48.1 / 264 | 0 s → 0 | NO: GET p95 948.7 > 500 |
| rafagas-r2 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 1273.6/1413.8/1421/1421 | ≤2000:50 | 51.9 / 233 | 0 s → 0 | NO: POST p95 1413.8 > 1000 |
| rafagas-r2 | 65 GET | {"200": 64, "503": 1} | 1 (con Retry-After: 0) | 1216.1/1274.6/1277.2/1277 | ≤1000:1 ≤2000:64 | 191.9 / 215.9 | 0 s → 0 | NO: GET p95 1274.6 > 500; HTTP 5xx 1; respuestas inesperadas 1 |
| rafagas-r2 | 65 POST | {"202": 65} | 0 (con Retry-After: 0) | 1578.7/1760.4/1774.6/1775 | ≤2000:65 | 50.7 / 252 | 0 s → 0 | NO: POST p95 1760.4 > 1000 |
| rafagas-r2 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 1313.5/1363.5/1368.2/1368 | ≤500:7 ≤1000:8 ≤2000:65 | 55.5 / 265.8 | 0 s → 0 | NO: GET p95 1363.5 > 500; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r2 | 80 POST | {"202": 65, "503": 15} | 15 (con Retry-After: 0) | 1427.2/1670.9/1684.8/1685 | ≤500:15 ≤2000:65 | 46.3 / 270.8 | 0 s → 0 | NO: POST p95 1670.9 > 1000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r2 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 1490.3/1600.6/1604.4/1607 | ≤1000:35 ≤2000:65 | 49.8 / 248.3 | 0 s → 0 | NO: GET p95 1600.6 > 500; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r2 | 100 POST | {"202": 64, "503": 36} | 36 (con Retry-After: 0) | 1574.8/1868.7/1890.3/1895 | ≤500:7 ≤1000:29 ≤2000:64 | 61.2 / 255.8 | 0 s → 0 | NO: POST p95 1868.7 > 1000; HTTP 5xx 36; respuestas inesperadas 36 |
| rafagas-r3 | 25 GET | {"200": 25} | 0 (con Retry-After: 0) | 750.1/768.1/769/769 | ≤1000:25 | 80.2 / 396.5 | 0 s → 0 | NO: GET p95 768.1 > 500 |
| rafagas-r3 | 25 POST | {"202": 25} | 0 (con Retry-After: 0) | 1209/1316.2/1320.3/1320 | ≤2000:25 | 81.8 / 345.3 | 0 s → 0 | NO: POST p95 1316.2 > 1000 |
| rafagas-r3 | 50 GET | {"200": 50} | 0 (con Retry-After: 0) | 1433.5/1462.5/1462.6/1463 | ≤2000:50 | 80.5 / 359.5 | 0 s → 0 | NO: GET p95 1462.5 > 500 |
| rafagas-r3 | 50 POST | {"202": 50} | 0 (con Retry-After: 0) | 1914.3/2134.2/2139.4/2139 | ≤2000:34 ≤5000:16 | 79.4 / 387.9 | 0 s → 0 | NO: POST p95 2134.2 > 1000; p99 2139.4 > 2000 |
| rafagas-r3 | 65 GET | {"200": 64, "503": 1} | 1 (con Retry-After: 0) | 1784.9/1852.8/1858.8/1859 | ≤1000:1 ≤2000:64 | 77.2 / 395.4 | 0 s → 0 | NO: GET p95 1852.8 > 500; HTTP 5xx 1; respuestas inesperadas 1 |
| rafagas-r3 | 65 POST | {"202": 64, "503": 1} | 1 (con Retry-After: 0) | 2314.1/2655.7/2681/2681 | ≤1000:1 ≤2000:10 ≤5000:54 | 80.5 / 382.3 | 0 s → 0 | NO: POST p95 2655.7 > 1000; p99 2681 > 2000; HTTP 5xx 1; respuestas inesperadas 1 |
| rafagas-r3 | 80 GET | {"200": 65, "503": 15} | 15 (con Retry-After: 0) | 2174.2/2238.6/2243/2243 | ≤1000:15 ≤5000:65 | 79.9 / 410.5 | 0 s → 0 | NO: GET p95 2238.6 > 500; p99 2243 > 2000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r3 | 80 POST | {"202": 65, "503": 15} | 15 (con Retry-After: 0) | 2281.5/2682.9/2709.8/2710 | ≤500:8 ≤1000:7 ≤5000:65 | 87.8 / 348.1 | 0 s → 0 | NO: POST p95 2682.9 > 1000; p99 2709.8 > 2000; HTTP 5xx 15; respuestas inesperadas 15 |
| rafagas-r3 | 100 GET | {"200": 65, "503": 35} | 35 (con Retry-After: 0) | 2226/2349.3/2355/2356 | ≤1000:19 ≤2000:16 ≤5000:65 | 93.7 / 397.1 | 0 s → 0 | NO: GET p95 2349.3 > 500; p99 2355 > 2000; HTTP 5xx 35; respuestas inesperadas 35 |
| rafagas-r3 | 100 POST | {"202": 65, "503": 35} | 35 (con Retry-After: 0) | 2204.4/2679.2/2711.5/2715 | ≤500:16 ≤1000:19 ≤5000:65 | 81 / 368 | 0 s → 0 | NO: POST p95 2679.2 > 1000; p99 2711.5 > 2000; HTTP 5xx 35; respuestas inesperadas 35 |

##### Reintentos del cliente (experimento separado; espera exponencial con jitter completo)

| job | ráfaga | política | éxito sin reintentos | éxito con reintentos | amplificación (solicitudes/cliente) | intentos por cliente | p50/p95/p99/máx ms |
|---|---|---|---|---|---|---|---|
| reintentos-r1 | 65 GET | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1402.8/1467.8/1471.2/1471 |
| reintentos-r1 | 65 GET | B-larga | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1252.1/1295/1309.6/1310 |
| reintentos-r1 | 65 POST | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 1525/1730.1/1741/1741 |
| reintentos-r1 | 65 POST | B-larga | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1659.3/1853.2/1861.9/1862 |
| reintentos-r1 | 80 GET | A-corta | 65/80 | 78/80 | 1.78 | {"1": 64, "3": 1, "5": 15} | 2066.3/2979.6/3328.4/3328 |
| reintentos-r1 | 80 GET | B-larga | 65/80 | 80/80 | 1.56 | {"1": 65, "3": 3, "4": 9, "5": 3} | 1885.8/2878.2/3463.9/3464 |
| reintentos-r1 | 80 POST | A-corta | 65/80 | 76/80 | 1.75 | {"1": 65, "5": 15} | 1891.6/2223.3/2445.3/2445 |
| reintentos-r1 | 80 POST | B-larga | 65/80 | 80/80 | 1.55 | {"1": 64, "2": 1, "3": 2, "4": 13} | 2027.7/3577/3614.7/3615 |
| reintentos-r1 | 100 GET | A-corta | 65/100 | 78/100 | 2.4 | {"1": 65, "5": 35} | 2910.4/3199.3/3537.1/3615 |
| reintentos-r1 | 100 GET | B-larga | 65/100 | 100/100 | 2.18 | {"1": 65, "4": 22, "5": 13} | 2483.3/4898.6/5809.5/6014 |
| reintentos-r1 | 100 POST | A-corta | 65/100 | 82/100 | 2.4 | {"1": 65, "5": 35} | 2572/3001.6/3150.4/3210 |
| reintentos-r1 | 100 POST | B-larga | 65/100 | 100/100 | 2.11 | {"1": 65, "3": 1, "4": 28, "5": 5, "6": 1} | 2966.4/3439.3/5314.2/7245 |
| reintentos-r2 | 65 GET | A-corta | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 2322.7/2415.6/2421.1/2421 |
| reintentos-r2 | 65 GET | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 2033.9/2126.5/2128.9/2129 |
| reintentos-r2 | 65 POST | A-corta | 65/65 | 65/65 | 1 | {"1": 65} | 2327.9/2664.7/2684.8/2685 |
| reintentos-r2 | 65 POST | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 2371.6/2670/2687.7/2688 |
| reintentos-r2 | 80 GET | A-corta | 64/80 | 70/80 | 1.75 | {"1": 65, "5": 15} | 3303.2/3539.4/3789.1/3789 |
| reintentos-r2 | 80 GET | B-larga | 64/80 | 80/80 | 1.61 | {"1": 64, "2": 1, "4": 12, "5": 3} | 3399.1/3949.7/5152/5152 |
| reintentos-r2 | 80 POST | A-corta | 65/80 | 72/80 | 1.75 | {"1": 65, "5": 15} | 3047.3/3478.7/3505.6/3506 |
| reintentos-r2 | 80 POST | B-larga | 65/80 | 80/80 | 1.66 | {"1": 65, "4": 8, "5": 6, "6": 1} | 3368.7/3969.5/8704.4/8704 |
| reintentos-r2 | 100 GET | A-corta | 65/100 | 67/100 | 2.4 | {"1": 65, "5": 35} | 4051.8/4195.7/4231.7/4458 |
| reintentos-r2 | 100 GET | B-larga | 65/100 | 98/100 | 2.45 | {"1": 64, "2": 1, "4": 3, "5": 25, "6": 7} | 3984.1/6813.1/7763.4/11197 |
| reintentos-r2 | 100 POST | A-corta | 65/100 | 65/100 | 2.4 | {"1": 65, "5": 35} | 3813.8/4403.6/4437.7/4445 |
| reintentos-r2 | 100 POST | B-larga | 65/100 | 99/100 | 2.45 | {"1": 65, "4": 4, "5": 22, "6": 9} | 4254.3/6749.1/8375.8/10663 |
| reintentos-r3 | 65 GET | A-corta | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 1930/1996.4/2004.2/2004 |
| reintentos-r3 | 65 GET | B-larga | 65/65 | 65/65 | 1.05 | {"1": 64, "4": 1} | 1679.7/1726.9/2856.7/2857 |
| reintentos-r3 | 65 POST | A-corta | 65/65 | 65/65 | 1.02 | {"1": 64, "2": 1} | 2009.1/2276.7/2298.2/2298 |
| reintentos-r3 | 65 POST | B-larga | 65/65 | 65/65 | 1 | {"1": 65} | 1914.4/2195.6/2213.4/2213 |
| reintentos-r3 | 80 GET | A-corta | 64/80 | 73/80 | 1.75 | {"1": 65, "5": 15} | 2706.6/3052.6/3480.1/3480 |
| reintentos-r3 | 80 GET | B-larga | 64/80 | 80/80 | 1.64 | {"1": 64, "2": 1, "4": 10, "5": 5} | 3608.5/4353.7/6887.7/6888 |
| reintentos-r3 | 80 POST | A-corta | 65/80 | 75/80 | 1.75 | {"1": 65, "5": 15} | 2565.4/3121.4/3143.3/3143 |
| reintentos-r3 | 80 POST | B-larga | 65/80 | 80/80 | 1.64 | {"1": 65, "4": 9, "5": 6} | 2529/3392.6/5139.2/5139 |
| reintentos-r3 | 100 GET | A-corta | 65/100 | 67/100 | 2.4 | {"1": 65, "5": 35} | 3364.5/3473.9/3581.2/3592 |
| reintentos-r3 | 100 GET | B-larga | 65/100 | 100/100 | 2.32 | {"1": 65, "4": 13, "5": 17, "6": 5} | 3290.5/6240.7/7697.5/9230 |
| reintentos-r3 | 100 POST | A-corta | 65/100 | 66/100 | 2.4 | {"1": 65, "5": 35} | 3282.4/3745.3/3777.9/3790 |
| reintentos-r3 | 100 POST | B-larga | 65/100 | 100/100 | 2.29 | {"1": 65, "4": 17, "5": 12, "6": 6} | 3967.7/5068.1/8998.2/10291 |

##### Operaciones concurrentes sobre una misma orden (sin reintentos del cliente)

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

### 4.6 Tablas completas (15 rps y regresión a 10 rps, ejecución `48386455775`)

#### Sostenido — métricas por job (cada fila = 1 escalón de 300 s tras 300 s de calentamiento)

| job | N | rps obj | rps logrado | solicitudes | GET p95 ms | POST p95 ms | p99 ms | 5xx | CPU % | RAM % | app RSS MB | conex. pico | cumple |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 1000 | 10 | 10 | 3000 | 72 | 83.9 | 193.7 | 0 | 43 | 23 | 2329 | 4 | sí |
| reg10-1000-r2 | 1000 | 10 | 10 | 3000 | 133.4 | 178.7 | 328 | 0 | 52 | 22 | 2281 | 5 | sí |
| reg10-1000-r3 | 1000 | 10 | 10 | 3000 | 77.9 | 84.8 | 223.9 | 0 | 44 | 23 | 2311 | 5 | NO: indicios de saturación en el log del servidor |
| sost15-100-r1 | 100 | 15 | 15 | 4500 | 68.4 | 102.9 | 1265 | 0 | 47 | 33 | 4059 | 15 | sí |
| sost15-100-r2 | 100 | 15 | 15 | 4500 | 89.2 | 125.7 | 1528.3 | 0 | 50 | 34 | 3994 | 15 | sí |
| sost15-100-r3 | 100 | 15 | 15 | 4500 | 1495.4 | 2322 | 3945.4 | 8 | 60 | 32 | 4457 | 15 | NO: GET p95 1495.4 > 500; POST p95 2322 > 1000; p99 3945.4 > 2000; HTTP 5xx 8+0; respuestas inesperadas 8 |
| sost15-1000-r1 | 1000 | 15 | 15 | 4500 | 72.2 | 111.5 | 1651.8 | 0 | 49 | 33 | 3931 | 15 | sí |
| sost15-1000-r2 | 1000 | 15 | 15 | 4500 | 999 | 2281 | 3323.7 | 0 | 60 | 33 | 4071 | 15 | NO: GET p95 999 > 500; POST p95 2281 > 1000; p99 3323.7 > 2000 |
| sost15-1000-r3 | 1000 | 15 | 15 | 4500 | 96.7 | 125.1 | 2011.8 | 0 | 51 | 33 | 3986 | 15 | NO: p99 2011.8 > 2000 |
| sost15-10000-r1 | 10000 | 15 | 15 | 4500 | 330.9 | 462.2 | 654.6 | 0 | 56 | 21 | 2123 | 15 | sí |
| sost15-10000-r2 | 10000 | 15 | 15 | 4500 | 425.6 | 714.5 | 734.2 | 0 | 58 | 23 | 2353 | 15 | sí |
| sost15-10000-r3 | 10000 | 15 | 15 | 4500 | 120.9 | 126.6 | 349.6 | 0 | 53 | 22 | 2141 | 10 | sí |

#### Sostenido — histogramas de latencia (ms, conteos por cubo) y códigos HTTP

| job | rps | GET | escrituras | HTTP |
|---|---|---|---|---|
| reg10-1000-r1 | 10 | GET: ≤25:58 ≤50:1865 ≤100:722 ≤200:28 ≤500:23 | escritura: ≤50:170 ≤100:124 ≤200:4 ≤500:6 | {"200": 2696, "202": 304} |
| reg10-1000-r2 | 10 | GET: ≤50:1453 ≤100:787 ≤200:374 ≤500:62 | escritura: ≤50:27 ≤100:257 ≤200:29 ≤500:10 ≤1000:1 | {"200": 2676, "202": 324} |
| reg10-1000-r3 | 10 | GET: ≤25:18 ≤50:1795 ≤100:814 ≤200:33 ≤500:33 | escritura: ≤50:154 ≤100:149 ≤200:2 ≤500:2 | {"200": 2693, "202": 307} |
| sost15-100-r1 | 15 | GET: ≤25:1084 ≤50:1988 ≤100:844 ≤200:23 ≤500:16 ≤1000:21 ≤2000:45 ≤5000:9 | escritura: ≤25:5 ≤50:351 ≤100:90 ≤200:15 ≤500:1 ≤1000:3 ≤2000:5 | {"200": 4030, "202": 470} |
| sost15-100-r2 | 15 | GET: ≤25:574 ≤50:2389 ≤100:910 ≤200:56 ≤500:14 ≤1000:25 ≤2000:44 ≤5000:18 | escritura: ≤25:3 ≤50:293 ≤100:134 ≤200:27 ≤500:1 ≤1000:3 ≤2000:6 ≤5000:3 | {"200": 4030, "202": 470} |
| sost15-100-r3 | 15 | GET: ≤50:1555 ≤100:1371 ≤200:739 ≤500:108 ≤1000:43 ≤2000:69 ≤5000:170 | escritura: ≤50:20 ≤100:211 ≤200:130 ≤500:47 ≤1000:4 ≤2000:8 ≤5000:24 >5000:1 | {"200": 4048, "202": 444, "503": 8} |
| sost15-1000-r1 | 15 | GET: ≤25:811 ≤50:2306 ≤100:829 ≤200:30 ≤500:17 ≤1000:27 ≤2000:41 ≤5000:23 | escritura: ≤25:4 ≤50:262 ≤100:120 ≤200:18 ≤2000:8 ≤5000:4 | {"200": 4084, "202": 416} |
| sost15-1000-r2 | 15 | GET: ≤50:1431 ≤100:1506 ≤200:784 ≤500:105 ≤1000:37 ≤2000:74 ≤5000:129 | escritura: ≤50:9 ≤100:192 ≤200:138 ≤500:56 ≤1000:5 ≤2000:9 ≤5000:24 >5000:1 | {"200": 4066, "202": 434} |
| sost15-1000-r3 | 15 | GET: ≤25:185 ≤50:2793 ≤100:909 ≤200:60 ≤500:17 ≤1000:28 ≤2000:42 ≤5000:43 | escritura: ≤25:1 ≤50:181 ≤100:195 ≤200:32 ≤500:2 ≤1000:1 ≤2000:8 ≤5000:3 | {"200": 4077, "202": 423} |
| sost15-10000-r1 | 15 | GET: ≤50:2246 ≤100:794 ≤200:614 ≤500:335 ≤1000:76 ≤2000:3 | escritura: ≤50:57 ≤100:199 ≤200:87 ≤500:69 ≤1000:15 ≤2000:5 | {"200": 4068, "202": 432} |
| sost15-10000-r2 | 15 | GET: ≤50:1466 ≤100:1025 ≤200:978 ≤500:458 ≤1000:139 ≤2000:1 | escritura: ≤50:27 ≤100:142 ≤200:140 ≤500:80 ≤1000:39 ≤2000:5 | {"200": 4067, "202": 433} |
| sost15-10000-r3 | 15 | GET: ≤25:43 ≤50:2825 ≤100:908 ≤200:111 ≤500:119 ≤1000:7 | escritura: ≤50:133 ≤100:307 ≤200:29 ≤500:16 ≤1000:2 | {"200": 4013, "202": 487} |

#### Sostenido — integridad

| job | aceptadas | órdenes nuevas en BD | solicitudes nuevas en TMS | perdidas | sin vincular sin explicación | duplicadas | trabajos (delta) |
|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 1422 | 1422 | 1422 | 0 | 0 | 0 | {"DONE/LINKED": 1422} |
| reg10-1000-r2 | 1455 | 1455 | 1455 | 0 | 0 | 0 | {"DONE/LINKED": 1455} |
| reg10-1000-r3 | 1400 | 1400 | 1400 | 0 | 0 | 0 | {"DONE/LINKED": 1400} |
| sost15-100-r1 | 747 | 747 | 747 | 0 | 0 | 0 | {"DONE/LINKED": 747} |
| sost15-100-r2 | 738 | 738 | 738 | 0 | 0 | 0 | {"DONE/LINKED": 738} |
| sost15-100-r3 | 723 | 723 | 723 | 0 | 0 | 0 | {"DONE/LINKED": 723} |
| sost15-1000-r1 | 1612 | 1612 | 1612 | 0 | 0 | 0 | {"DONE/LINKED": 1612} |
| sost15-1000-r2 | 1613 | 1613 | 1613 | 0 | 0 | 0 | {"DONE/LINKED": 1613} |
| sost15-1000-r3 | 1554 | 1554 | 1554 | 0 | 0 | 0 | {"DONE/LINKED": 1554} |
| sost15-10000-r1 | 10593 | 10593 | 10593 | 0 | 0 | 0 | {"DONE/ALREADY_LINKED": 10, "DONE/LINKED": 10583} |
| sost15-10000-r2 | 10614 | 10614 | 10614 | 0 | 0 | 0 | {"DONE/ALREADY_LINKED": 8, "DONE/LINKED": 10606} |
| sost15-10000-r3 | 10660 | 10660 | 10660 | 0 | 0 | 0 | {"DONE/ALREADY_LINKED": 8, "DONE/LINKED": 10652} |

#### Sostenido — recuperación (GET p50/p95/p99 ms; 20 GET uno a uno vs 20 GET simultáneos) y conexiones tras la carga

| job | secuencial base | sec. tras enfriar | sec. tras asentar | simultáneo base | sim. tras enfriar | sim. tras asentar | conexiones a 60/120/180 s |
|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 35.1/72.6/817.7 | 32.6/88.1/216.5 | 28.2/57.9/60.3 | 402.5/416.3/417.9 | 368.5/380.2/380.3 | 600.8/615.5/615.7 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| reg10-1000-r2 | 52.6/119.1/1139.8 | 43.2/97/110.5 | 46.8/99.7/103.2 | 719.9/745/745.4 | 854.2/873.1/873.5 | 925.8/937.6/939.3 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| reg10-1000-r3 | 34.6/83.9/795.3 | 31.3/70.3/126.2 | 29.5/63.1/65.4 | 400.2/415.6/418.5 | 590.7/607.7/608 | 625.8/635/635 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-100-r1 | 31.2/63.2/749.6 | 27.9/64.8/70.3 | 29.6/59.3/67.4 | 404.7/417.4/421.3 | 626.2/640.2/641.2 | 618.1/630.1/631.9 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-100-r2 | 35.6/66.8/750.4 | 33.6/128/207.9 | 28.3/63.4/63.8 | 461.5/474/477.8 | 472.9/492.4/496.6 | 657.1/671.9/673.2 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-100-r3 | 50.4/114.8/1064.9 | 53.3/116.8/117.9 | 46.3/101/108.3 | 657/670.2/673.2 | 868.8/882.7/883 | 929.4/948.7/949.6 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-1000-r1 | 36.2/75.5/781.4 | 33.2/87.1/199 | 27.6/62.8/82.9 | 446.9/460.6/460.9 | 388.7/404.5/405.5 | 630.6/642/643.6 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-1000-r2 | 58.3/111.2/1130 | 56.4/141.8/217.5 | 51.8/111.8/218.5 | 671.5/686.6/688.6 | 733.7/751.5/751.9 | 631.1/649.3/649.8 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-1000-r3 | 32.4/73.4/806.3 | 35.6/75/88.1 | 32.1/71.3/79.3 | 443/455.2/457.9 | 637.4/650/651.4 | 757.5/776.9/779 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-10000-r1 | 42/107.3/1002.5 | 55.7/272.4/274.9 | 51.7/93.1/96.8 | 479.1/494.1/494.8 | 450.5/469.1/469.8 | 715/749.2/749.4 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-10000-r2 | 49.2/107.7/1198.8 | 43.5/159.8/320.7 | 49.3/133.9/230 | 507.6/518.9/523 | 564.3/582/585.4 | 719.2/736.9/741.9 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |
| sost15-10000-r3 | 45.8/95.9/949.8 | 35.2/74.2/197.1 | 28.5/59/63.1 | 491/513.5/518 | 375.3/387.7/392.5 | 625/638.3/643.3 | 60 s: 3 (act 0, inact 3) · 120 s: 1 (act 0, inact 1) · 180 s: 1 (act 0, inact 1) |

#### Diagnóstico acotado de lentas (>1 s) por escalón

| job | rps | inicio del escalón (s desde el arranque del test) | RSS app antes (MB) | RSS app mín/máx durante (MB) | solicitudes > 1 s | ventanas de 10 s con lentas | peores ventanas (desde s: n>1s) | loadavg1 |
|---|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 10 | 752 | 2166 | 2099/2236 | 0 | 0/30 |  | 2.59 |
| reg10-1000-r2 | 10 | 773 | 2089 | 2063/2245 | 0 | 0/30 |  | 3.63 |
| reg10-1000-r3 | 10 | 755 | 2225 | 2135/2256 | 0 | 0/30 |  | 1.93 |
| sost15-100-r1 | 15 | 726 | 3770 | 3533/3938 | 59 | 4/30 | 160s:21, 250s:19, 60s:18, 260s:1 | 3.03 |
| sost15-100-r2 | 15 | 726 | 3736 | 3620/4016 | 71 | 3/30 | 60s:25, 260s:24, 160s:22 | 3.09 |
| sost15-100-r3 | 15 | 730 | 3653 | 3559/3866 | 272 | 4/30 | 140s:88, 40s:86, 240s:70, 230s:28 | 2.89 |
| sost15-1000-r1 | 15 | 752 | 3683 | 3583/3918 | 76 | 3/30 | 240s:32, 40s:24, 140s:20 | 2.24 |
| sost15-1000-r2 | 15 | 773 | 3777 | 3663/4035 | 237 | 5/30 | 160s:75, 60s:61, 260s:51, 250s:47, 150s:3 | 2.7 |
| sost15-1000-r3 | 15 | 753 | 3762 | 3599/3939 | 96 | 3/30 | 250s:39, 150s:29, 50s:28 | 2.36 |
| sost15-10000-r1 | 15 | 1102 | 1968 | 1900/2072 | 8 | 3/30 | 200s:6, 120s:1, 180s:1 | 2.15 |
| sost15-10000-r2 | 15 | 1207 | 2221 | 2155/2376 | 6 | 4/30 | 70s:3, 120s:1, 160s:1, 170s:1 | 2.76 |
| sost15-10000-r3 | 15 | 1013 | 2008 | 1917/2033 | 0 | 0/30 |  | 3.14 |

#### Regresión a 10 rps repetida sobre el código final (`48394920615`)

| job | N | rps obj | rps logrado | solicitudes | GET p95 ms | POST p95 ms | p99 ms | 5xx | CPU % | RAM % | app RSS MB | conex. pico | cumple |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 1000 | 10 | 10 | 3000 | 84.8 | 119.7 | 271.7 | 0 | 46 | 22 | 2260 | 6 | sí |
| reg10-1000-r2 | 1000 | 10 | 10 | 3000 | 86.5 | 96.6 | 186.5 | 0 | 44 | 22 | 2304 | 5 | sí |
| reg10-1000-r3 | 1000 | 10 | 10 | 3000 | 73.8 | 82.8 | 192 | 0 | 44 | 23 | 2218 | 4 | sí |

#### Diagnóstico acotado de lentas (>1 s) por escalón

| job | rps | inicio del escalón (s desde el arranque del test) | RSS app antes (MB) | RSS app mín/máx durante (MB) | solicitudes > 1 s | ventanas de 10 s con lentas | peores ventanas (desde s: n>1s) | loadavg1 |
|---|---|---|---|---|---|---|---|---|
| reg10-1000-r1 | 10 | 760 | 2152 | 2053/2216 | 0 | 0/30 |  | 2.8 |
| reg10-1000-r2 | 10 | 752 | 2127 | 2072/2215 | 0 | 0/30 |  | 1.54 |
| reg10-1000-r3 | 10 | 753 | 2073 | 2028/2157 | 0 | 0/30 |  | 1.69 |


## 5. Auditoría final de adquisición de conexiones (alcance PriceSmart)

Criterio: una función que **retiene** una conexión del pool y, antes de liberarla, pide otra (directamente o a través de `query()`/`execute()` del pool, que en modo sandbox también toman una conexión) puede agotar el pool con ≥ 15 operaciones simultáneas.

| Camino | Conexión retenida | ¿Pide otra mientras la retiene? | Estado |
|---|---|---|---|
| `programarSolicitud` | transacción | **Sí** (código de plan) | **Corregido en 18E** (§2) |
| `link()` → `linkConLock` (`tms-link.ts`) | GET_LOCK por orden | Sí: `repository.runAtomic` y `crearSolicitudCliente` toman otra | Acotado por `link-slots` (4 simultáneas → ≤ 8 conexiones); plazo de espera añadido en 18E |
| `noteCancellation`, `reconocimiento`, `cancellation-resolution` | transacción | No (solo `conn`; las lecturas previas con el pool ocurren **antes** de tomar la conexión) | Sin anidación; COMMIT incierto sin reintento |
| `mariadb-repository.runAtomic`, `adaptation-mariadb`, `outbox-mariadb`, `security-mariadb`, `attestation-mariadb`, `source-order-mariadb` | transacción | No (revisión del código: solo `conn`/`tx`) | Sin anidación |
| `link-retry` (reclamo) | conexión del reclamo | No (consultas sobre `conn`); el resto del intento usa el pool de forma **secuencial**, sin conexión retenida | Sin anidación |
| `guardarParadasPlan(…, conn)` y la guarda PS-H07 | la de `programarSolicitud` | No (usan `conn`) | Sin anidación |
| `service.atomic` (recepción, consulta, cancelación de PriceSmart) | transacción | No: la identidad se resuelve **fuera** de la transacción (18D) | Sin anidación |

**Hallazgo fuera del alcance (no corregido, solo reportado):** `programacion-import.ts` (importación de Excel) y `programacion-lote.ts` (copia en lote) retienen `lockConn` (GET_LOCK `tms_traslape_<empresa>`) y piden otra conexión (`conn`) mientras tanto: el mismo patrón. Son módulos de Programación, no de PriceSmart; requieren una decisión aparte. Tampoco se auditaron otros módulos TMS con `FOR UPDATE`.

La auditoría es por **revisión del código** y por pruebas deterministas con un pool falso; no existe una prueba automática general que detecte nuevas anidaciones: una nueva función que combine `getConnection()` con llamadas al pool debe revisarse a mano.

## 6. Documentación corregida

- **Política larga de reintentos (B-larga).** El texto de 18D («100 % con 100 concurrentes») era incompleto. Con las dos ejecuciones disponibles (`48367874961` y `48377263918`): 100 concurrentes → **10 de 12 ráfagas perfectas** y el peor caso **98/100 (GET) y 99/100 (POST)** en `reintentos-r2` de la segunda; 80 concurrentes → 11 de 12 perfectas y el peor caso **79/80** (80 GET, `reintentos-r3` de la primera). La política larga **no garantiza** el 100 %. Corregido en `API-18D-CAPACIDAD-SOSTENIDA-Y-RAFAGAS.md` §4.3.
- `noteCancellation` ya tiene prueba propia (18D la declaraba «por revisión de código»); `asegurarCodigoPlanUnico` figura corregido (18D la dejaba pendiente).

## 7. Limitaciones conocidas

1. **`next dev`**, runner compartido de 4 vCPU, generador y MariaDB en la misma máquina; sin cifras de `next build` + `next start`. No certifica Hostinger KVM 4 ni es una cota garantizada.
2. **Volúmenes reales de PriceSmart no confirmados.** Los escenarios (100 / 1 000 / 10 000 órdenes activas; 10, 15, 20 y 50 rps) son hipotéticos.
3. **D02** (mecanismo de autenticación M2M) y **D13** (prueba de entrega) siguen abiertos; **D12** (`Retry-After`) también.
4. **Sin `Retry-After` en los 503 por saturación** (cambiarlo es un cambio de contrato y está pendiente de D12).
5. **La variación del p99 a 15–20 rps no está explicada** (ver §4.4): hay una correlación observada con el tamaño del proceso, no una causa demostrada.
6. **Serialización de programaciones por proceso** (§2.3): no medida con varias instancias.
7. **Anidaciones fuera de alcance** (importación y copia en lote de Programación) y módulos TMS con `FOR UPDATE` no auditados (§5).
8. La política de reintentos del cliente más larga **no** garantiza el 100 % (§6).
9. El pool sandbox reemplaza los fallos de conexión por un mensaje genérico (`SANDBOX_CONNECT_FAILED`), de modo que el diagnóstico no distingue la causa de origen; no se modificó `sandbox-db.ts`.

## 8. Pendientes

### 8.1 Pendientes exclusivamente internos (de Novalvion / SITSA)
- Decidir si se mide `next build` + `next start` en CI (hoy `next dev`) y, en su caso, con qué tamaño de proceso; **no** se debilitó ninguna guarda de producción para medirlo.
- Decidir si se corrige la anidación de `programacion-import.ts` y `programacion-lote.ts` (módulos de Programación) y si se audita el resto de módulos TMS con `FOR UPDATE`.
- Decidir si se mide la serialización de programaciones con varias instancias de la app.
- Decidir si se investiga con más profundidad el p99 a 15–20 rps (hoy solo hay instrumentación acotada).
- Revisión humana final del PR #718 y decisión de fusión (**no se fusiona** desde aquí).

### 8.2 Pendientes externos (PriceSmart / Milenium)
- **D02**: mecanismo de autenticación M2M. **D12**: `Retry-After` en 503 de saturación y su valor. **D13**: prueba de entrega. Y las demás decisiones del registro (el laboratorio de homologación referencia D02, D06, D08, D09 y D12).
- Volúmenes reales (órdenes activas, picos por hora, tasa de consulta) para sustituir los escenarios hipotéticos.
- Ventana y alcance de la homologación.

### 8.3 Lista de comprobación para homologación y puesta en producción futura
**Antes de la homologación externa**
- [ ] SHA final del PR y los cinco workflows verdes sobre ese SHA.
- [ ] `node scripts/ci/pricesmart-boundaries/contract-guard.mjs` con salida 0.
- [ ] D02, D12 y D13 respondidas por escrito por PriceSmart o aceptadas como pendientes con el riesgo anotado.
- [ ] Confirmación de volúmenes reales y revisión de las cifras de este documento contra ellos.
- [ ] Revisión del contrato externo (503 «con espera», `Retry-After: 60` solo en cierre operativo) con PriceSmart.

**Antes de cualquier puesta en producción (no autorizada aquí)**
- [ ] Medición con `next build` + `next start` en el hardware objetivo (Hostinger KVM 4 u otro), con el pool de 15 y la cola de 50 o los valores que se decidan.
- [ ] Autorización explícita para migraciones, variables de entorno, credenciales y despliegue.
- [ ] Decisión sobre varias instancias de la app (serialización de programaciones y `link-slots` son por proceso).
- [ ] Plan de reversión y monitoreo (conexiones activas/inactivas, 503 por saturación, trabajos `PENDING`/`EXHAUSTED`).
- [ ] Auditoría final independiente de seguridad y aislamiento por empresa.

## 9. Matriz consolidada de pruebas

| Capa | Qué | Resultado |
|---|---|---|
| tsc | `npx tsc --noEmit` | sin errores |
| ESLint | archivos modificados | sin errores |
| Unitarias PriceSmart | `src/lib/integrations/pricesmart` | 75 archivos, 1 334 pruebas, todas verdes |
| Unitarias TMS (programar, código de plan, serialización) | `src/lib/tms` | 186 archivos verdes (12 omitidos: pruebas que requieren una base de datos), 4 332 pruebas verdes |
| Estáticas de CI | `vitest.static.config.mts` | 7 archivos, 68 pruebas verdes |
| Contract guard | `scripts/ci/pricesmart-boundaries/contract-guard.mjs` | salida 0 |
| Laboratorio E2E (MariaDB 11.8.9) | suite por omisión (incluye `rb7-causa`, `api13`, `carrera-cancelacion`, …) | verde sobre `fc140ed` (`48386579168`) |
| Programaciones concurrentes (MariaDB real, opt-in) | 15/25/50 con y sin vinculaciones, cancelaciones, guarda equivalente y colisión | 3 repeticiones × 4 ejecuciones verdes (§2.3); defecto reproducido antes de la corrección |
| Capacidad 15 rps y regresión 10 rps | 12 jobs independientes | §4 |
| Capacidad 20 y 50 rps (ejecución repetida) | 9 jobs sostenidos | §4.5 |
| Operaciones concurrentes sobre una misma orden | 3 jobs | 0 × 5xx, 0 duplicadas (18D, repetido en `48377263918`) |
