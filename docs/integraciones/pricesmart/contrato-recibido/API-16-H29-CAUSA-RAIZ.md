# H29 — Causa raíz de la saturación de conexiones MariaDB (API-16)

Estado: **IMPLEMENTADO**; **VERIFICADO TÉCNICAMENTE** donde se indica (pruebas unitarias y E2E en CI con MariaDB 11.8.9 desechable). **No PROBADO** en el laboratorio Windows activo (c55a493), **no** APROBADO PARA PRODUCCIÓN. Recuperación del laboratorio: `API-16-H29-RECUPERACION-NEXT.md`.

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
| Transacciones/excepciones | los patrones revisados liberan en `finally`; sin cambios |

## Pruebas
- `src/lib/db-pool-singleton.test.ts` (6): 30 copias del módulo → un solo `createPool` (con el código anterior fallaba: 30 pools); tope/cola/ociosas; control registrado en la copia que no creó el pool; reutilización tras un error; cambio de entorno rechazado; único constructor. Los tests de aislamiento sandbox existentes pasan (se limpia el estado global entre pruebas).
- `scripts/ci/pricesmart-demo/conexiones.e2e.ts` (CI, `next dev` + MariaDB real): **CX.1** recorre ~50 rutas distintas × 3 rondas (más API de PriceSmart repetida), muestrea el número de conexiones de la app cada 250 ms y exige pico ≤ 15; al quedar inactiva exige ≤ 5 en 150 s. **CX.2** mata las conexiones de la app desde el servidor durante la carga y exige recuperación (200) y pico ≤ 15. Imprime `[H29] … antes/pico/después`.

## Límites de lo demostrado
- La prueba de CI usa MariaDB 11.8.9 en Linux; el laboratorio de Windows es el mismo motor y el mismo código, pero la verificación en Windows es la de Walter tras el reinicio (paso 6–7 del procedimiento).
- Producción usa `next start` (un solo paquete por servidor): el defecto allí es menor pero la corrección es válida igualmente; `maxIdle`/`idleTimeout` sí cambian su comportamiento de ociosas (más conexiones devueltas al servidor).
- Otros módulos con patrón de estado en variable de módulo no se han auditado (fuera de alcance).
