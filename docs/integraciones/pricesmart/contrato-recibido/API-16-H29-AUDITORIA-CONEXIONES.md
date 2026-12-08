# H29 — Auditoría completa de adquisición y liberación de conexiones MariaDB

Estado: **IMPLEMENTADA como prueba permanente** (`src/lib/db-conexiones-auditoria.test.ts`, análisis AST con el compilador de TypeScript); **VERIFICADA TÉCNICAMENTE**. **Dos fugas reales confirmadas y NO corregidas** (otros módulos; ver «Autorización pendiente»).

## Método
La auditoría anterior era un conteo `getConnection`/`release` por archivo. Ahora se analiza el AST de **todos los archivos de `src/`** (excepto pruebas) y se clasifica **cada** `getConnection()`:
- **FINALLY / ADYACENTE**: la conexión se adquiere dentro de un `try` (o justo antes, solo con declaraciones sin llamadas que puedan lanzar) cuyo `finally` hace `release()` o `destroy()` de forma **incondicional** (`if (conn)` solo protege la adquisición; un `if` con otra condición debe liberar en ambas ramas).
- **REVISAR**: todo lo demás; se revisó a mano uno por uno.
Resultado: **209 sitios**: 15 con la adquisición dentro del `try`, 183 adyacentes, 11 revisados a mano (9 seguros, 2 con fuga). La prueba falla ante cualquier sitio nuevo sin liberación demostrable, ante entradas obsoletas en las listas y si se corrige un hallazgo sin retirarlo de la lista de abiertos.

## Revisados a mano y seguros (9)
| Sitio | Por qué es seguro |
|---|---|
| `admin/limpiar-modulo.ts` | conexión opcional prestada; el `finally` hace `if (!conexion) conn.release()` |
| `db-plazo.ts` | la conexión que llega tarde se devuelve; la obtenida se cierra en `cerrar()` (release o destroy) desde el `finally`; fallo de preparación → destroy |
| `sandbox-db.ts` | se entrega envuelta en un proxy que delega release/destroy; fallo de verificación → destroy |
| `tms/lector-vista-previa.ts` | `liberar()` release o destroy idempotente, invocada en el `finally` del único llamador; la tardía se devuelve |
| `flota/vehiculos/route.ts`, `facturacion/facturas.ts`, `multas/backend.ts`, `tms/vincular-viaje-plan.ts` | `finally { if (!descartada) conn.release() }`; la bandera solo se activa junto a `conn.destroy()` (verificado) |
| `rrhh/vacaciones-sync-estado.ts` | `finally`: libera el lock y hace destroy o release |

## HALLAZGOS ABIERTOS — fugas reales (2)
Con **un solo pool de 15** por proceso (H29) estas fugas son MÁS graves que antes: antes quedaban ocultas entre decenas de pools; ahora **15 conexiones perdidas bloquean toda la aplicación**.

**F1 — `src/app/api/empresas/[slug]/flota/servicios/route.ts` (alta de servicio de compra, `lockConn`).**
- `lockConn = await getPool().getConnection()` y `GET_LOCK` están en un `try`; si `GET_LOCK` falla, el `catch` hace `lockConn = null` **sin liberar** la conexión ya adquirida.
- Entre la adquisición y el `RELEASE_LOCK`/`release()` de las líneas finales hay `await compraDuplicadaReciente(...)` y tres `execute(...)` **sin `try/finally`**: cualquier excepción (error SQL, caída de red, validación) deja la conexión adquirida (y el candado `GET_LOCK` tomado en ella) sin liberar hasta reiniciar el proceso.
- Escenario: 15 altas de compra que fallen por una causa transitoria agotan el pool.
- Corrección propuesta (no aplicada): envolver desde la adquisición hasta el final en `try { … } finally { if (lockConn) { try { RELEASE_LOCK } catch {} lockConn.release(); } }` y, en el `catch` de `GET_LOCK`, hacer `lockConn?.release()` antes de anularla.

**F2 — `src/app/api/empresas/[slug]/tms/planes/route.ts` (POST, `lockConn` + `conn`).**
- `const lockConn = recursosNuevoPlan.length ? await getPool().getConnection() : null;` y a continuación `const conn = await getPool().getConnection();` **antes** del `try`. Si la segunda adquisición falla (pool agotado, cola llena, red), `lockConn` queda sin liberar (el `finally` que libera ambas empieza después).
- Es exactamente el escenario de saturación de H29: cada fallo por pool agotado pierde otra conexión y agrava el agotamiento.
- Corrección propuesta (no aplicada): adquirir `conn` dentro del `try` o envolver la segunda adquisición con `try { … } catch (e) { lockConn?.release(); throw e; }`.

## Autorización pendiente
`CLAUDE.md` §2 pide reportar y **no corregir** problemas de otros módulos sin autorización. F1 y F2 son rutas de Flota y de Programación TMS (módulos en uso por el propietario). No se tocaron. **Se solicita autorización para aplicar las dos correcciones mínimas** (cada una cambia solo la estructura `try/finally`, sin tocar lógica de negocio), con pruebas que fuercen el error de la segunda adquisición / de `GET_LOCK` y verifiquen que el número de conexiones vuelve a 0. Hasta entonces la prueba de auditoría las mantiene registradas como abiertas.

## Límites
Es un análisis estático: no demuestra por sí mismo que no haya fugas por rutas de ejecución que el AST no ve (p. ej. una conexión pasada como parámetro a un helper que la guarda y no la libera). Las conexiones obtenidas por `pool.query()` o `execute()` no se adquieren manualmente y no se analizan. La prueba E2E `conexiones.e2e.ts` (pico ≤ 15 y retorno a pocas conexiones en reposo) cubre el comportamiento observable en las rutas recorridas.
