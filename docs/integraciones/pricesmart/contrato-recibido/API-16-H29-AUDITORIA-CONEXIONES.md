# H29 — Auditoría completa de adquisición y liberación de conexiones MariaDB

Estado: **IMPLEMENTADA como prueba permanente** (`src/lib/db-conexiones-auditoria.test.ts`, análisis AST con el compilador de TypeScript); **VERIFICADA TÉCNICAMENTE**. **Las dos fugas reales (F1, F2) fueron CORREGIDAS** con autorización explícita (H29-F1F2); la lista de hallazgos abiertos queda vacía. Estado de las correcciones: IMPLEMENTADAS y VERIFICADAS TÉCNICAMENTE (pruebas unitarias con conexiones simuladas, tsc, ESLint de los archivos tocados). **No** probadas contra MariaDB real por Claude (el E2E corre solo en CI) ni aprobadas para producción.

## Método
La auditoría anterior era un conteo `getConnection`/`release` por archivo. Ahora se analiza el AST de **todos los archivos de `src/`** (excepto pruebas) y se clasifica **cada** `getConnection()`:
- **FINALLY / ADYACENTE**: la conexión se adquiere dentro de un `try` (o justo antes, solo con declaraciones sin llamadas que puedan lanzar) cuyo `finally` hace `release()` o `destroy()` de forma **incondicional** (`if (conn)` solo protege la adquisición; un `if` con otra condición debe liberar en ambas ramas).
- **REVISAR**: todo lo demás; se revisó a mano uno por uno.
Resultado: **209 sitios**: 15 con la adquisición dentro del `try`, 182 adyacentes, 12 revisados a mano (todos seguros: los 9 originales + 3 de F1/F2; antes 11 con 2 fugas y 183 adyacentes). El sitio de `flota/servicios` desapareció (ahora se adquiere en `adquirirCandado`) y se añadió el de `src/lib/db-candado.ts`, por eso el total sigue en 209. La prueba falla ante cualquier sitio nuevo sin liberación demostrable, ante entradas obsoletas en las listas y si se corrige un hallazgo sin retirarlo de la lista de abiertos (`ABIERTOS` está vacío y la prueba exige longitud 0).

## Revisados a mano y seguros (9)
| Sitio | Por qué es seguro |
|---|---|
| `admin/limpiar-modulo.ts` | conexión opcional prestada; el `finally` hace `if (!conexion) conn.release()` |
| `db-plazo.ts` | la conexión que llega tarde se devuelve; la obtenida se cierra en `cerrar()` (release o destroy) desde el `finally`; fallo de preparación → destroy |
| `sandbox-db.ts` | se entrega envuelta en un proxy que delega release/destroy; fallo de verificación → destroy |
| `tms/lector-vista-previa.ts` | `liberar()` release o destroy idempotente, invocada en el `finally` del único llamador; la tardía se devuelve |
| `flota/vehiculos/route.ts`, `facturacion/facturas.ts`, `multas/backend.ts`, `tms/vincular-viaje-plan.ts` | `finally { if (!descartada) conn.release() }`; la bandera solo se activa junto a `conn.destroy()` (verificado) |
| `rrhh/vacaciones-sync-estado.ts` | `finally`: libera el lock y hace destroy o release |

## Hallazgos F1 y F2 — CORREGIDOS
Con **un solo pool de 15** por proceso (H29) estas fugas eran MÁS graves que antes: 15 conexiones perdidas bloqueaban toda la aplicación.

**Helper común `src/lib/db-candado.ts`** (nuevo, sin cambiar reglas de negocio):
- `liberarCandado(conn, clave, estado)`: nunca lanza. Estado incierto → `destroy`; sin candado → `release`; con candado → `RELEASE_LOCK` acotado a 5 s y **solo `= 1` permite `release`**; excepción, tiempo agotado, `0`, `NULL` o respuesta vacía → `destroy` (el servidor libera el candado al cerrar la sesión). Mismo criterio que ya usan `tms-link.ts` y `vacaciones-sync-estado.ts`.
- `adquirirCandado(pool, clave, segundos)`: mejor esfuerzo; devuelve la conexión solo con `GET_LOCK = 1`; falla de conexión → `null`; `GET_LOCK` con excepción → `destroy` + `null`; `GET_LOCK` 0/NULL → `release` + `null`.

**F1 — `flota/servicios/route.ts` (compra, `lockConn`).** Ahora la adquisición, la comprobación de duplicado, los tres `INSERT` de respaldo y todo el camino hasta ese punto están en un `try/finally` que llama a `liberarCandado`. Cubre: `GET_LOCK` fallido (antes la conexión se perdía), retorno anticipado por duplicado, error SQL de la comprobación de duplicado y de los `INSERT`. **Política restrictiva (decisión de negocio del propietario, API-18B; alineada con la rama Milenium):** si el candado no puede acreditarse (sin conexión, `GET_LOCK` fallido o con 0/NULL, o error al comprobar el duplicado) la compra **NO se registra**: respuesta **503** controlada («No se pudo comprobar si esta compra ya fue registrada. Espera un momento y vuelve a intentarlo.»), sin escrituras, reintento seguro (la clave de idempotencia sigue valiendo) y la conexión se devuelve (sin candado) o se destruye (estado incierto). Validaciones y permisos sin cambios.

**F2 — `tms/planes/route.ts` (POST, `lockConn` + `conn`).** La segunda adquisición está envuelta: si falla, `lockConn.release()` (aún sin candado) y se propaga el error. El `finally` existente usa `liberarCandado` con `adquirido`/`incierto` (un `GET_LOCK` con excepción deja el estado incierto → `destroy`). Transacción, `rollback`, validaciones, 409 de traslape y códigos de respuesta sin cambios. El PATCH no se modificó (clasificado adyacente seguro por la auditoría).

**Pruebas** (fallan con el código anterior: F1 7 de 12, F2 6 de 9): `db-candado.test.ts` (helper, incluido tiempo agotado y 200 ciclos concurrentes con pool de 8), `flota/servicios/route-conexiones-candado.test.ts` y `tms/planes/route-conexiones-candado.test.ts` (fallos de `GET_LOCK`, `RELEASE_LOCK` —excepción/0/NULL—, segunda adquisición, error SQL posterior, duplicado, y 30–40 solicitudes concurrentes con pool acotado y fallos intermitentes: al final 0 conexiones en uso y pico ≤ límite). Son pruebas con conexiones simuladas: **no** prueban contra MariaDB real.

## Hallazgos F3–F5 — `return` sin `await` (use-after-release), CORREGIDOS
Descubiertos al diagnosticar el HTTP 500 de CB2/Consumos (autorizado solo como diagnóstico). **Corregidos** con autorización posterior del propietario (aviso de coordinación PriceSmart/Milenium): se añadió `await` en los tres `return` y la prueba de regresión `src/lib/flota/cb2/conexion-await.test.ts` (con el código anterior fallan 3 de 4; la conexión simulada rechaza toda consulta que termine tras `release()`, como la envoltura del sandbox). Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE; el efecto sobre el 500 de CB2/Consumos se comprueba en el E2E de CI (CX.1) del SHA que contiene la corrección. Patrón: `try { …; return funcion(conn, …) } finally { conn.release() }` — sin `await`, el `finally` libera la conexión antes de que la función termine y esta sigue consultando con una conexión ya devuelta al pool.
| Id | Sitio | Efecto |
|---|---|---|
| **F3** | `src/lib/flota/cb2/service.ts` `consultar()` (tipo `consumos`) | Causa CONFIRMADA del 500 de `GET …/flota/combustible/cb2/consumos` en el sandbox (`Conexión sandbox liberada.`). En un pool normal: consultas sobre una conexión ya reutilizable por otra petición |
| **F4** | `service.ts` `nombresImportacion()` | Misma clase (`return revisarNombresTx(c, …)`) |
| **F5** | `src/lib/flota/identidad-fisica.ts` `consultarIdentidadFisica()` sin `id` | Misma clase (`return rows(c, …)`) |
Corrección aplicada: `return await …` en los tres. Detección permanente: la prueba `db-conexiones-auditoria.test.ts` busca por AST todo `return llamada(conn)` sin `await` en un `try` con `finally` que libera `conn`; la lista `RETORNOS_ABIERTOS` queda vacía y cualquier caso nuevo hace fallar la prueba. Esta clase de defecto NO la detecta el análisis de adquisición/liberación (el `finally` sí libera).
Diagnóstico seguro incorporado (solo registro; la respuesta HTTP no cambia): `src/lib/flota/cb2/error-seguro.ts` registra nombre, código, errno, sqlState, mensaje de ESQUEMA (columna/tabla) o mensaje estático de la envoltura sandbox, y pila sin rutas ni `node_modules`; nunca valores, parámetros, cuerpo ni mensajes SQL con datos.

## Prueba contra MariaDB real (F1/F2)
`scripts/ci/pricesmart-demo/conexiones-candado.e2e.ts` (CI, MariaDB 11.8.9): CD.1 liberación acreditada; CD.2 contención; CD.3 `RELEASE_LOCK` fallido → destroy (la sesión desaparece del servidor, el servidor libera el candado, no vuelve al pool, el pool abre otra sesión); CD.4 `GET_LOCK` fallido → destroy; CD.5 segunda adquisición con cola llena; CD.6 150 tareas sobre un pool de 4 (21 destruidas, 3 conexiones libres al final, nunca dos titulares). SHA `3b445f5` y `8d3e918`: workflow E2E en verde. **Alcance:** prueba el helper `db-candado.ts` con un pool real; las rutas HTTP de Flota/TMS siguen cubiertas por pruebas con conexiones simuladas (el esquema del laboratorio es incompleto para esas rutas; ver causa raíz).

## Revisión de la rama Milenium (solo lectura, `origin/codex/milenium-integracion-consolidada` @ `7002f5c`)
- **F3, F4 y F5 EXISTEN también en esa rama** (mismos tres `return` sin `await` en `cb2/service.ts` líneas 400 y 436 y `identidad-fisica.ts` línea 66). Incorporar solo estos cambios (3 líneas + prueba), **sin fusionar la rama completa de PriceSmart**.
- **Resuelto (API-18B):** `db-candado.ts` es **byte a byte idéntico** en ambas ramas y `flota/servicios` adopta la política restrictiva (503). Antecedente: la rama Milenium contiene `src/lib/db-candado.ts` y usa `adquirirCandado`/`liberarCandado` en `flota/servicios/route.ts` (commit `5a29adc`, «Harden named lock lifecycle»), pero **con una decisión funcional distinta**: si no se obtiene el candado responde **503** («No se pudo comprobar si esta compra ya fue registrada…»), mientras que la corrección de PriceSmart (F1) conserva el comportamiento previo (la compra continúa sin candado). Al unir ramas hay que **elegir una**; no se resolvió aquí por ser una decisión de negocio. Revisar también que `db-candado.ts` sea el mismo en ambas ramas.
- Orden sugerido: (1) auditar y publicar la corrección en PriceSmart; (2) Codex incorpora `cb2/service.ts`, `identidad-fisica.ts` y `conexion-await.test.ts` por cherry-pick selectivo; (3) conflicto de `flota/servicios`: decidir 503 frente a continuar sin candado.

## Coordinación con la rama de Milenium (Codex)
- Archivos tocados por F1/F2: `src/lib/db-candado.ts` (+ test), `src/app/api/empresas/[slug]/flota/servicios/route.ts`, `src/app/api/empresas/[slug]/tms/planes/route.ts`, dos tests `route-conexiones-candado.test.ts`, `src/lib/db-conexiones-auditoria.test.ts` y estos documentos. Solo se tocaron las zonas de adquisición/liberación de conexión.
- Si la rama de Milenium modifica esas mismas rutas, conservar el `try/finally` con `liberarCandado` y la envoltura de la segunda adquisición al resolver el conflicto; no volver a `lockConn.release()` directo tras `RELEASE_LOCK`.
- Infraestructura compartida (sin cambios en esta ronda): `src/lib/db.ts` (pool singleton en `globalThis`, `CONEXIONES_MAX_POOL = 15`) y `src/lib/sandbox-db.ts` (registro de pools verificados). Todo `getConnection()` nuevo debe pasar `db-conexiones-auditoria.test.ts` (finally incondicional, o revisión manual con razón en `REVISADOS`); un candado con nombre debe usar `adquirirCandado`/`liberarCandado`.

## Límites
Es un análisis estático: no demuestra por sí mismo que no haya fugas por rutas de ejecución que el AST no ve (p. ej. una conexión pasada como parámetro a un helper que la guarda y no la libera). Las conexiones obtenidas por `pool.query()` o `execute()` no se adquieren manualmente y no se analizan. La prueba E2E `conexiones.e2e.ts` (pico ≤ 15 y retorno a pocas conexiones en reposo) cubre el comportamiento observable en las rutas recorridas.
