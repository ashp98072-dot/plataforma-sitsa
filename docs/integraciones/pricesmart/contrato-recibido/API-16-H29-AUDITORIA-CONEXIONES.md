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

**F1 — `flota/servicios/route.ts` (compra, `lockConn`).** Ahora la adquisición, la comprobación de duplicado, los tres `INSERT` de respaldo y todo el camino hasta ese punto están en un `try/finally` que llama a `liberarCandado`. Cubre: `GET_LOCK` fallido (antes la conexión se perdía), retorno anticipado por duplicado, error SQL de la comprobación de duplicado y de los `INSERT`. Comportamiento preservado: si no hay candado la compra continúa sin él (como antes); respuestas, mensajes, validaciones y permisos sin cambios.

**F2 — `tms/planes/route.ts` (POST, `lockConn` + `conn`).** La segunda adquisición está envuelta: si falla, `lockConn.release()` (aún sin candado) y se propaga el error. El `finally` existente usa `liberarCandado` con `adquirido`/`incierto` (un `GET_LOCK` con excepción deja el estado incierto → `destroy`). Transacción, `rollback`, validaciones, 409 de traslape y códigos de respuesta sin cambios. El PATCH no se modificó (clasificado adyacente seguro por la auditoría).

**Pruebas** (fallan con el código anterior: F1 7 de 12, F2 6 de 9): `db-candado.test.ts` (helper, incluido tiempo agotado y 200 ciclos concurrentes con pool de 8), `flota/servicios/route-conexiones-candado.test.ts` y `tms/planes/route-conexiones-candado.test.ts` (fallos de `GET_LOCK`, `RELEASE_LOCK` —excepción/0/NULL—, segunda adquisición, error SQL posterior, duplicado, y 30–40 solicitudes concurrentes con pool acotado y fallos intermitentes: al final 0 conexiones en uso y pico ≤ límite). Son pruebas con conexiones simuladas: **no** prueban contra MariaDB real.

## Coordinación con la rama de Milenium (Codex)
- Archivos tocados por F1/F2: `src/lib/db-candado.ts` (+ test), `src/app/api/empresas/[slug]/flota/servicios/route.ts`, `src/app/api/empresas/[slug]/tms/planes/route.ts`, dos tests `route-conexiones-candado.test.ts`, `src/lib/db-conexiones-auditoria.test.ts` y estos documentos. Solo se tocaron las zonas de adquisición/liberación de conexión.
- Si la rama de Milenium modifica esas mismas rutas, conservar el `try/finally` con `liberarCandado` y la envoltura de la segunda adquisición al resolver el conflicto; no volver a `lockConn.release()` directo tras `RELEASE_LOCK`.
- Infraestructura compartida (sin cambios en esta ronda): `src/lib/db.ts` (pool singleton en `globalThis`, `CONEXIONES_MAX_POOL = 15`) y `src/lib/sandbox-db.ts` (registro de pools verificados). Todo `getConnection()` nuevo debe pasar `db-conexiones-auditoria.test.ts` (finally incondicional, o revisión manual con razón en `REVISADOS`); un candado con nombre debe usar `adquirirCandado`/`liberarCandado`.

## Límites
Es un análisis estático: no demuestra por sí mismo que no haya fugas por rutas de ejecución que el AST no ve (p. ej. una conexión pasada como parámetro a un helper que la guarda y no la libera). Las conexiones obtenidas por `pool.query()` o `execute()` no se adquieren manualmente y no se analizan. La prueba E2E `conexiones.e2e.ts` (pico ≤ 15 y retorno a pocas conexiones en reposo) cubre el comportamiento observable en las rutas recorridas.
