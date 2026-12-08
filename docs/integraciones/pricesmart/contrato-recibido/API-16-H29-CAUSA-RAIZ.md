# H29 — Causa raíz de la saturación de conexiones MariaDB (API-16)

Estado: **IMPLEMENTADO**; **VERIFICADO TÉCNICAMENTE** (pruebas unitarias y E2E en CI con MariaDB 11.8.9 desechable). **Recuperación funcional Windows APROBADA** (ver abajo), con **estabilidad prolongada PENDIENTE**. **No** APROBADO PARA PRODUCCIÓN.

## Recuperación en el laboratorio Windows (reportada por Walter y ChatGPT; no verificada por Claude)
Ejecutada sobre el SHA `c4febdecc69ffaaadbe36e51822c39ad1b7b020d` con `restart-app`: MariaDB (PID 23084) conservado con la misma fecha de inicio; procesos Next.js anteriores detenidos; nuevo servidor en el puerto 64595; **liberadas las 400 conexiones anteriores**; navegación autenticada y consulta Postman funcionando con **3 conexiones establecidas**; respaldo SQL de 440 002 bytes (207 `CREATE TABLE`, 41 `INSERT INTO`) con integridad SHA-256 aprobada en sus seis archivos; orden PM8argd3mse6 y PLAN-20261211-001 conservados (dos fotografías, piloto, auxiliar, unidad, kilometraje, tarifa Q1500); cierre administrativo confirmado en pantalla y por API (`proposedStatus=CLOSED_ADMINISTRATIVE`, `PILOT_CONFIRMED_ALL`); `D13_PENDING` mantiene bloqueada la aceptación y la publicación oficial.
**Clasificación: recuperación funcional Windows APROBADA; ESTABILIDAD PROLONGADA PENDIENTE** (una sesión larga de uso con el monitoreo del paso 7 del procedimiento, sin crecimiento de conexiones). **H29 sigue siendo bloqueante para la exposición externa y la homologación ejecutable con PriceSmart hasta cerrar esa estabilidad.** Recuperación del laboratorio: `API-16-H29-RECUPERACION-NEXT.md`.

## Síntoma (evidencia del propietario)
Un único proceso hijo de Next.js (PID 29924) mantenía 400 conexiones TCP a MariaDB, que seguían abiertas al cerrar las pestañas; `Too many connections` repetido; MariaDB y el proceso de Milenium sanos.

## Causa raíz
`src/lib/db.ts` guardaba el pool en una **variable de módulo** (`let pool`). `next dev` evalúa un módulo una vez por **paquete de ruta** (cada API/página compilada es un paquete distinto) y de nuevo en cada **recarga en caliente**. Cada copia ejecutaba su propio `mysql.createPool({ connectionLimit: 15 })`, y ningún pool se cierra: 400 conexiones ≈ 27 copias. Además mysql2 conserva por omisión hasta `connectionLimit` conexiones ociosas abiertas para siempre, por lo que las conexiones no bajan al cerrar las pestañas.

Esto no era desconocido: `scripts/ci/portal-e2e/harness.mjs` documenta «el servidor de desarrollo de Next duplica el pool por paquete» y lo esquivaba con `SET GLOBAL max_connections = 400` (y `--max-connections=400` en el arnés de Linux). Es un parche que oculta el síntoma; un recorrido largo con muchas rutas distintas lo agota igualmente. **No se sube `max_connections`.**

El mismo patrón ya estaba resuelto en otro lugar (`runtime-state.ts`: «Singleton en globalThis: los paquetes de Next … pueden evaluar este módulo varias veces») pero no en la base de datos.

## Corrección (`src/lib/db.ts`)
1. El pool, su modo sandbox y la configuración de la conexión de control viven en `globalThis` bajo `Symbol.for("novalvion.db.pool")`: **un pool por proceso**, cualquiera que sea el número de copias del módulo o de recargas.
2. Cada copia del módulo, aunque no cree el pool, registra la conexión de CONTROL (`KILL QUERY`) de su `db-plazo`; antes, solo la copia que creaba el pool la tenía, y las demás perdían la cancelación de sentencias vencidas.
3. Tope explícito `CONEXIONES_MAX_POOL = 15`, cola `queueLimit: 50` (sin cambios) y, nuevo, `maxIdle: 3` + `idleTimeout: 60 s`: las ociosas se devuelven al servidor.
4. **Registro de pools verificados compartido** (`src/lib/sandbox-db.ts`): el `WeakSet` de `isSandboxVerifiedPool` era también una variable de módulo. Con un pool único, una copia del módulo que no lo creó no lo reconocía y los repositorios de PriceSmart (que exigen un pool verificado) fallaban cerrados: todas las rutas respondían `503 DISABLED`. Lo detectó el CI en el primer intento de esta corrección (`2c52f8f`/`97dfbef`: recorridos, API-13 y sandbox-readiness fallaban con `DISABLED`). El registro vive ahora en `globalThis` (`Symbol.for("novalvion.db.sandbox-verified-pools")`); solo `sandboxPool` añade pools. Es una garantía algo más débil que un registro privado del módulo (cualquier código del mismo proceso podría añadir un objeto), pero ese código ya podía invocar `sandboxPool`.
5. Se conserva: error al cambiar el entorno (sandbox ↔ normal) de un pool activo, `timezone: "local"`, `enableKeepAlive`, y que `db.ts` es el único constructor de pools de la aplicación (además del arranque de homologación, que ya era singleton en `globalThis`).

## Auditoría de creación, reutilización y liberación
| Revisión | Resultado |
|---|---|
| Constructores de pool en `src/` (sin pruebas) | `db.ts` y `integrations/pricesmart/homologation/boot.ts` (memoizado en `globalThis`); prueba de regresión lo fija |
| `getConnection()` | 217 usos revisados por conteo `getConnection`/`release`: las diferencias son comentarios o rutas con un único `finally`; revisadas `viaticos.ts` y `requerimientos.ts` (el `getConnection` está dentro del `try`, el `finally` libera) y `db-plazo.ts` (destruye la conexión si falla la preparación). **Sin fuga demostrada** en el código revisado; no se garantiza que no exista en los 217 sitios (revisión por conteo y muestreo, no formal) |
| Conexión de control del plazo (`createConnection`) | se destruye (`destroy`); acotada por `connectTimeout: 2 s`; **nunca en modo sandbox** |
| Hot reload / módulos duplicados | causa raíz, corregida |
| Auditoría completa por AST (209 sitios) | prueba permanente; **2 fugas reales abiertas** (F1, F2), detalle y autorización pendiente en `API-16-H29-AUDITORIA-CONEXIONES.md` |
| Transacciones/excepciones | los patrones revisados liberan en `finally`; sin cambios |

## Las 21 respuestas HTTP 500 del E2E (CX.1): NO son conexiones
Son **7 rutas × 3 rondas** que fallan siempre igual (determinista). **Seis tienen la causa demostrada** en el log del servidor (columnas o tablas ausentes en el esquema del laboratorio: el log del arnés lista migraciones con sentencias pendientes `DELIMITER`/FK). **La séptima (CB2/Consumos) tenía causa desconocida; quedó IDENTIFICADA con un diagnóstico seguro en CI (SHA `8d3e918`) y NO era de esquema: es un `return` sin `await` (use-after-release, F3).** Ninguna se debe a agotamiento de conexiones (`pico = 15`, y el log del servidor no contiene `Too many connections`, `Queue limit reached` ni errores de conexión; la prueba lo exige):
| Ruta (7) | Causa (ligada a la ruta por la repetición en serie del E2E, SHA `d38932d`) |
|---|---|
| `flota/combustible` | `ER_BAD_FIELD_ERROR`: columna `c.solicitud_fondo_linea_id` inexistente (SELECT) |
| `flota/combustible/fondos` | `ER_BAD_FIELD_ERROR`: columna `solicitud_fondo_linea_id` inexistente (SELECT) |
| `flota/combustible/conciliacion-proveedor/vales-sin-reporte` | `ER_BAD_FIELD_ERROR`: columna `l.carga_vinculada_id` inexistente (WHERE) |
| `rrhh/entrevistas` | `ER_BAD_FIELD_ERROR`: columna `ent.entrevistador_usuario_id` inexistente (ON) |
| `rrhh/entrevistas/reportes` | `ER_BAD_FIELD_ERROR`: columna `ent.entrevistador_usuario_id` inexistente (SELECT) |
| `mi-firma/imagen` | `ER_NO_SUCH_TABLE`: tabla `usuario_firmas` inexistente |
| `flota/combustible/cb2/consumos` | **CAUSA IDENTIFICADA (no es esquema): F3.** Log del servidor en CI (SHA `8d3e918`): `accion=consumos nombre=Error mensaje="Conexión sandbox liberada." pila=[Proxy.eval (sandbox-db.ts) < async rows (repository.ts) < async cb2Http (http.ts)]`. En `src/lib/flota/cb2/service.ts` `consultar()` hace `return consultarConsumos(c, …)` **sin `await`** dentro de un `try` cuyo `finally` hace `c.release()`: el `finally` libera la conexión ANTES de que `consultarConsumos` ejecute sus consultas, que corren con la conexión ya devuelta. La envoltura de la conexión sandbox lo detecta y falla cerrado (500); en un pool normal no falla de forma visible pero usa una conexión que ya pertenece al pool (puede compartir sesión con otra petición). **Corregido** (añadido `await`, autorización posterior del propietario; falta confirmar en CI que desaparece el 500): ver «Hallazgos F3–F5» en `API-16-H29-AUDITORIA-CONEXIONES.md` |
Son rutas de Combustibles, RRHH y Firmas, ajenas a PriceSmart: **no se corrigen** (alcance); si el laboratorio de Windows tiene el mismo esquema, esas pantallas mostrarán el mismo error. Los 500 de CX.2 (7 a 11 según la ejecución; varían con el momento en que se mata cada conexión) son los esperados al matar conexiones desde el servidor (`Connection lost: The server closed the connection` y fallo cerrado de la verificación de identidad sandbox); la app se recuperó en todos los casos.

## Seguridad del registro global de pools verificados (revisada)
- **Riesgo:** el registro de `isSandboxVerifiedPool` en `globalThis` es accesible por clave (`Symbol.for` es global). Lo que se debe impedir es que se **sustituya** por un objeto que diga «verificado» a todo, o que se manipulen sus métodos.
- **Endurecimiento:** el registro es un `WeakSet` **congelado** guardado en una propiedad **no escribible, no configurable y no enumerable** (no se reasigna, no se borra, no se lista); las consultas y altas usan los métodos **intrínsecos** de `WeakSet` capturados al cargar (un `has` sobrescrito en el prototipo no cambia el resultado); si al cargar ya existe bajo esa clave algo que no sea exactamente un `WeakSet` íntegro (objeto falso, escribible, configurable, accesor, subclase o con métodos propios), el módulo **falla cerrado** y lanza.
- **Límite (declarado):** código del mismo proceso que ya pueda llamar a `sandboxPool` puede registrar pools; eso equivale a lo que podía hacer antes. No es una frontera contra código hostil en el proceso (ninguna lo es en Node). Defensa en profundidad que se mantiene: cada repositorio exige además el esquema/cuenta con formato de sandbox y `verifiedConnection` valida la identidad de la base antes de **cada** sentencia.
- Pruebas: `src/lib/sandbox-registro-verificados.test.ts` (8 manipulaciones simuladas, intrínsecos, reutilización entre copias).

## `restart-app` (laboratorio Windows y Linux)
Antes: si `detenerApp` no detenía la app anterior (PID no verificable o no demostrado), `restart-app` arrancaba igualmente otro servidor y quedaban **dos apps** con sus pools. Ahora `acreditarDetencionApp` exige **proceso ausente + sin descendientes + puerto anterior libre** (con espera acotada) y **falla cerrado** ante cualquier duda: no arranca nada y no modifica `state.json`. «Ya ausente» o PID reutilizado solo se aceptan con el puerto registrado libre (un hijo huérfano de `next dev` puede seguir escuchando con su pool abierto). El arnés de Linux ya no arranca otra app si la anterior sigue viva tras SIGKILL. Pruebas estáticas con consultas inyectadas (`identidad-proceso.test.ts`, 9 casos) y comprobación de orden en el código (acreditación antes de `spawn`, sin `writeState` antes).

## Presupuesto de conexiones del sandbox Oracle (1 OCPU, 6 GB)
`max-connections=40` en `infra/pricesmart-sandbox/mariadb.cnf`; producción de sandbox usa `next start` (un paquete): pool de la app 15 + pool del trabajador de homologación 5 + reserva de 10 (administración, respaldo, monitor) = 30 ≤ 40. Lo comprueba `demo-static.test.ts`.

## Pruebas
- `src/lib/db-pool-singleton.test.ts` (6): 30 copias del módulo → un solo `createPool` (con el código anterior fallaba: 30 pools); tope/cola/ociosas; control registrado en la copia que no creó el pool; reutilización tras un error; cambio de entorno rechazado; único constructor. Los tests de aislamiento sandbox existentes pasan (se limpia el estado global entre pruebas).
- `scripts/ci/pricesmart-demo/conexiones.e2e.ts` (CI, `next dev` + MariaDB real): **CX.1** recorre ~50 rutas distintas × 3 rondas (más API de PriceSmart repetida), muestrea el número de conexiones de la app cada 250 ms y exige pico ≤ 15; al quedar inactiva exige ≤ 5 en 150 s. **CX.2** mata las conexiones de la app desde el servidor durante la carga y exige recuperación (200) y pico ≤ 15. Imprime `[H29] … antes/pico/después`.

## Límites de lo demostrado
- La prueba de CI usa MariaDB 11.8.9 en Linux; el laboratorio de Windows es el mismo motor y el mismo código, pero la verificación en Windows es la de Walter tras el reinicio (paso 6–7 del procedimiento).
- Producción usa `next start` (un solo paquete por servidor): el defecto allí es menor pero la corrección es válida igualmente; `maxIdle`/`idleTimeout` sí cambian su comportamiento de ociosas (más conexiones devueltas al servidor).
- Otros módulos con patrón de estado en variable de módulo no se han auditado (fuera de alcance).
