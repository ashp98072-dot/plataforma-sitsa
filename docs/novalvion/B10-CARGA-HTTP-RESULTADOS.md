# B10 — Carga HTTP con 503 controlado por saturación (resultados)

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en CI** (SHA de código `13092574`, workflow «B10 rendimiento, concurrencia y carga HTTP», run 52667982439). Referencia técnica en `next dev` sobre un runner de CI con MariaDB 11.8.9 desechable; **no** es capacidad aprobada por el negocio. A+B1 sigue **NO APROBADO**.

## 1. Qué cambió respecto a B09
En B09, con 100 usuarios virtuales (UV), el pool (15 conexiones, cola de 50 — límites del hosting, **sin cambios**) devolvió 189 HTTP 500 «Queue limit reached». Ahora:
- Solo los errores **acreditados** del pool (`POOL_ENQUEUELIMIT`, `ER_CON_COUNT_ERROR`) se convierten en **HTTP 503** con `Retry-After` entero (1–4 s), `Cache-Control: private, no-store` y cuerpo `{codigo: "SERVIDOR_SATURADO", reintentarEnSegundos}`. Ningún otro 500 se convierte.
- **401/403 nunca se reescriben**, ni con una saturación previa en la misma petición. La autorización que falla por saturación (consulta de permisos) **relanza** el error del pool (antes devolvía «sin permisos») y sale como 503 por la rama «el handler lanzó».
- Un 500 capturado por el handler solo pasa a 503 si la saturación fue el **último** evento del pool de esa petición; si el pool se recuperó después, un 500 posterior ajeno se conserva.
- Autenticación y fases previas a la transacción quedan cubiertas (569 rutas API envueltas; la instrumentación está en el pool).
- Cliente (`fetchConReintento`, usado por `api()` del laboratorio): reintenta **solo** ante 503 `SERVIDOR_SATURADO` con `Retry-After`, **solo** operaciones seguras (GET/HEAD o escritura con clave de idempotencia), máximo 3 reintentos, espera progresiva (máx(base·2ⁿ, Retry-After) + variación, tope 15 s) y **la misma clave**. Una escritura sin clave no se reintenta.

## 2. Resultados (misma corrida, 10/25/50/100 UV, sesiones independientes)
| UV | intentos HTTP | reintentos por saturación | 503 recibidos | operaciones con 503 final (no confirmadas) | HTTP 500 | confirmadas | repetidas idempotentes | rechazos esperados | p50/p95/p99 intento (ms) |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 54 | 0 | 0 | 0 | 0 | 20 | 10 | 14 | 286/566/656 |
| 25 | 135 | 0 | 0 | 0 | 0 | 50 | 25 | 35 | 665/1159/1300 |
| 50 | 270 | 0 | 0 | 0 | 0 | 100 | 50 | 70 | 1142/2273/2456 |
| 100 | 690 | 150 | 170 | 20 | 0 | 199 | 81 | 140 | 1304/3459/3638 |

Lectura:
- **HTTP 500: 0 en todos los niveles.** Ningún error 500 por saturación.
- 10/25/50 UV: 0 reintentos, 0 rechazos 503.
- 100 UV: los 503 se informan aparte: son *intentos* rechazados, no operaciones. Con reintentos acotados, una parte de las operaciones lógicas terminó con 503 final (columna «operaciones con 503 final»): **no se confirmaron** y el cliente debe reintentar con la misma clave. No se cuentan como confirmadas.
- «Confirmadas» = claves distintas con un 201; «repetidas idempotentes» = reenvíos de la misma clave que devolvieron el resultado original (no duplican); «rechazos esperados» = escenarios negativos deliberados (sobre-aplicación, empresa ajena, sin autorización).
- Invariantes verificados en la corrida (todos OK): 0 HTTP 500; todo 503 es `SERVIDOR_SATURADO` con `Retry-After` entero; las claves en base = claves con 201 (sin duplicados); Σ aplicado ≤ total; Σdebe = Σhaber; el delta de la cuenta 1201 = 0.50 × confirmadas.

## 3. Pruebas de soporte
- `saturacion-http.test.ts`: códigos acreditados; 503 con Retry-After; 401/403 intactos con saturación previa; 500 posterior a una recuperación intacto; 4xx intactos; aislamiento por petición.
- `fetch-reintento.test.ts`: clasificación de operaciones seguras, espera progresiva, misma clave, tope de reintentos, sin reintento para escrituras sin clave, 500/4xx/otros 503 sin reintento.
- `saturacion-pool.db.test.ts` (pool mysql2 real, límite 2/cola 3, MariaDB): 20 peticiones simultáneas → solo 201/200/503; reintento con la misma clave sin duplicados; un error SQL ajeno se propaga; el pool se recupera. **Reejecutada tras la refactorización** (`instrumentarPoolSaturacion`).

## 4. Modo compilado (`next build` + `next start`): incompatible, no se debilita la guarda
La corrida compilada falló en el calentamiento con 404 «Laboratorio no disponible»: en un build de producción `modoLaboratorioSintetico()` exige el perfil de homologación verificado (artefacto horneado + marca + esquema). No se modificó la guarda ni se fuerza `NODE_ENV`. La **aplicación compilada** sí se valida por el camino real de homologación: build desde el ZIP + `next start` + `/login` 200 + captura de navegador (workflows de homologación y Windows PS 5.1). Una medición de carga sobre el perfil de homologación compilado queda como **pendiente opcional** (requeriría el instalador con datos y sesiones sintéticas).

## 5. Límites
Referencia en `next dev`; no sustituye una prueba de capacidad en el hosting real. El tamaño del pool se conserva por el límite de conexiones del hosting.
