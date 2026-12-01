# PRICESMART-CIERRE-02 — Diagnóstico de privilegios de las rutas de Operaciones y condiciones del indicador

**Estado:** DIAGNÓSTICO y PROPUESTAS para autorización específica.
- **No** se modificaron `bundle.mjs`, los privilegios ni las guardas.
- **No** se usa root ni se simula la autorización.
- El PR del instalador sigue **en pausa**.

## 1. Evidencia del CI
GitHub Actions, run **46709181278**, SHA `03ec34b5`, fase «arranque real del runtime de homologación»:

| Caso | Escenario | Resultado | Causa |
|---|---|---|---|
| OP.1 | `open` | ✓ | Datos por M2M y el TMS: no pasa por la sesión del personal |
| OP.9 | `open` | ✓ | Reconocimiento en proceso con la **cuenta restringida real**: carrera de generación → `BLOQUEADA`, fallo de auditoría → reversión completa, confirmación correcta |
| OP.2–OP.8 | `open` | ✗ (500) | `SELECT command denied to user 'sandbox_api02_homolog_test1'@'127.0.0.1' for table usuarios` |
| OP.10 | `prod-disabled` | ✗ | La misma causa |

El resto del laboratorio está en verde en la misma corrida:
- unitarias Linux: 1126/1126;
- fase de laboratorio: 80/80, incluida **API13.9**;
- composición de homologación, ensayo del aprovisionamiento y trabajador: en verde.

**Causa raíz.** La cuenta de la aplicación del sandbox (`ROLE_POLICY.app`, `scripts/ci/pricesmart-homologation/bundle.mjs:31-48`) se diseñó solo para la **API M2M y la vinculación al TMS**. No puede leer ninguna tabla de **sesión, empresa ni permisos del personal**. Toda ruta con sesión de personal falla en `getSession()` antes de llegar a la compuerta de CIERRE-02.

Esto afecta a **todo** acceso de personal al sandbox (login incluido), no solo a las rutas de PriceSmart. La premisa de CIERRE-02 («Operaciones opera con la interfaz existente en el sandbox») no es posible con el aprovisionamiento actual.

## 2. Inventario de consultas de las guardas (rutas de Operaciones de PriceSmart)
| Paso | Función (archivo) | Consulta | Cuándo |
|---|---|---|---|
| Sesión | `readSession` (`src/lib/session.ts:90-96`) | `SELECT username, nombre, rol_global, activo, acceso_todas_empresas FROM usuarios WHERE id = ?` | **Siempre** (cada solicitud con sesión) |
| Empresa | `obtenerEmpresaPorSlugUncached` (`src/lib/empresas.ts:92`) | `SELECT id, codigo, nombre, slug, logo_url, activa, modulos_json FROM empresas WHERE slug = ?` | Siempre |
| Acceso a empresas | `empresasParaUsuarioCached` (`empresas.ts:109-120`) | Admin o acceso total: `SELECT … FROM empresas WHERE activa = 1`; si no: `… FROM empresas e JOIN usuario_empresa ue … WHERE ue.usuario_id = ?` | Siempre |
| Permisos | `permisosEfectivos` → `listarPermisosUsuario` (`src/lib/permisos.ts`) | `SELECT modulo, puede_ver, puede_crear, puede_editar, puede_eliminar FROM usuario_modulo WHERE usuario_id = ? AND empresa_id IS NULL` | Solo roles **no Admin** (`requireTenantProgramacion` devuelve antes para Admin) |
| Compuerta CIERRE-02 | `identidadBdVerificada` | `SELECT DATABASE(), environment, sandbox_id FROM novalvion_environment` | Siempre (**ya concedido**) |
| Bandeja | `obtenerBandejaPriceSmart` | `ps_api12_tms_links` JOIN `tms_solicitudes_cliente`; `ps_api13_link_jobs` | **Ya concedido** |
| Reconocer | `reconocerVinculacionTx` | `SELECT … FOR UPDATE` + `UPDATE(ack_by, ack_at)` en `ps_api13_link_jobs`; `INSERT auditoria` | **Ya concedido** (OP.9 lo demuestra con la cuenta real) |
| Resolver | `resolveCancellation` | `ps_api12_tms_links` (`FOR UPDATE`, `UPDATE` de columnas `cancellation_*`); `tms_solicitudes_cliente` LEFT JOIN `tms_planes_viaje`; `INSERT auditoria` | **Ya concedido** |
| Login del personal | `verificarCredenciales` (`src/lib/auth.ts:27-30`) | `SELECT id, username, password_hash, salt, nombre, email, rol_global, activo, acceso_todas_empresas FROM usuarios WHERE username = ?` y `empresasParaUsuario` | Para **obtener** la sesión. La re-generación de hashes antiguos (`UPDATE usuarios`, `auth.ts:45`) falla en silencio sin bloquear el login: no se necesita `UPDATE` |

**No inventariado todavía:** la página completa de la bandeja (`/tms/solicitudes-clientes`), que también llama al listado general de solicitudes y a otras rutas del TMS, el layout y la selección de empresa. Antes de exponer la interfaz completa hay que hacer el mismo inventario. Aquí solo se cubren las tres rutas de PriceSmart y el login.

## 3. Matriz de privilegios mínimos (PROPUESTA, no aplicada)
Privilegios por **columna**, solo `SELECT`. Sin `SELECT` global, sin `*.*`, sin `UPDATE`, `INSERT` ni `DELETE` en tablas de identidad.

| Tabla | Columnas | Para qué | Nivel |
|---|---|---|---|
| `usuarios` | `id, username, nombre, rol_global, activo, acceso_todas_empresas` | Revalidar la sesión en cada solicitud | **A** (operar con sesión) |
| `empresas` | `id, codigo, nombre, slug, logo_url, activa, modulos_json` | Empresa del slug y empresas permitidas | **A** |
| `usuario_empresa` | `usuario_id, empresa_id` | Acceso por empresa (no Admin, sin acceso total) | **A** |
| `usuario_modulo` | `usuario_id, empresa_id, modulo, puede_ver, puede_crear, puede_editar, puede_eliminar` | Permisos de Programación (no Admin) | **A** |
| `usuarios` | **además** `password_hash, salt, email` | **Iniciar sesión** | **B** (login) |

- **Nivel A** permite operar con una sesión ya emitida. En la práctica no basta: sin el nivel B nadie puede iniciar sesión en el sandbox.
- **Nivel B** expone a la cuenta del proceso **que atiende el tráfico de PriceSmart** la lectura de los hashes de contraseña del personal del sandbox.

## 4. Opciones (decisión del propietario)
| Opción | Qué es | Ventajas | Inconvenientes |
|---|---|---|---|
| **1. Ampliar la cuenta `app`** con la matriz §3 (A + B) | Cambio en `ROLE_POLICY.app` de `bundle.mjs` y su prueba de deriva | Cambio pequeño; una sola app | El proceso **expuesto** a PriceSmart pasa a poder leer identidades y hashes del personal. Mayor impacto si ese proceso se compromete |
| **2. Proceso y cuenta separados para Operaciones** | Segunda instancia de la misma app (unidad propia) con una cuenta `ops` limitada a §3 más las tablas de operación, **sin** rutas M2M. Solo en `127.0.0.1`, sin publicarse en nginx; acceso del personal por túnel SSH | El proceso expuesto mantiene su mínimo privilegio actual. Identidades y operación quedan separadas de la API | Cambio mayor: aprovisionamiento (cuenta y privilegios), instalador (unidad, puerto), documentación y CI |
| **3. Sin interfaz de personal en el sandbox** | Operaciones no opera en el sandbox | No cambia privilegios | CIERRE-02 no se cumple en el sandbox: las cancelaciones quedarían sin resolver durante la homologación |

**Recomendación técnica: opción 2.** Mantiene el mínimo privilegio del proceso expuesto, que es el control más importante de cara a PriceSmart. No se implementa sin autorización: toca `bundle.mjs` y el instalador. Si se prefiere la opción 1, aplicar **solo** la matriz §3, con su prueba de deriva y una prueba negativa (sin `UPDATE` en `usuarios`, sin acceso a otras tablas).

**Mientras no se decida:** OP.2–OP.8 y OP.10 **no pueden** pasar legítimamente. No se pondrán en verde con root, con privilegios amplios ni simulando la autorización. El PR #715 queda con esta limitación documentada.

## 5. H15: sesiones nuevas durante la importación
La auditoría tiene razón: comprobar cero sesiones **antes y después** no prueba que nadie se conectara **entre medias**.

**Propuesta (requiere autorización: cambia el estado de cuentas SQL, aunque no sus privilegios).** Bloquear **temporalmente** las cuentas de la app y del worker (`ALTER USER … ACCOUNT LOCK`) desde el paso 4 hasta el 9 de la restauración:
1. Tras `systemctl stop`: `ACCOUNT LOCK` de la app y del worker. Con una cuenta bloqueada, MariaDB rechaza **toda conexión nueva** (11.8: «Access denied, this account is locked»; se comprobará en el CI). Solo root puede desbloquearla.
2. Cerrar con `KILL CONNECTION` las sesiones que sigan abiertas. Verificar **bloqueo + cero sesiones**.
3. Importación y cargas.
4. Verificar que las cuentas **siguen bloqueadas** y que hay cero sesiones. Así la ausencia de conexiones intermedias queda garantizada por el motor, no inferida.
5. `ACCOUNT UNLOCK`, retirar la marca y publicar `LIBRE`.

**Recuperación.** Una marca privada (`cuentas-app-bloqueadas`, en el directorio 0700) registra el bloqueo, con el mismo patrón ya probado para las cuentas administrativas.
- Si se corta con la marca de restauración presente, la app no arranca. Repetir `restaurar` vuelve a bloquear y termina desbloqueando.
- La reconciliación de arranque **no** desbloquea mientras exista la marca de restauración.

**Alternativas evaluadas y descartadas:**
- Firewall o `skip-networking`: tocan el firewall o reinician el servidor, fuera de alcance.
- `performance_schema` o `userstat` como evidencia: cambian la configuración del servidor y solo **detectan**, no impiden.

## 6. Durabilidad efectiva de MariaDB
| Parámetro | Plantilla (`bundle.mjs:497`) | Efectivo |
|---|---|---|
| `innodb_flush_log_at_trx_commit` | `1` (explícito) | **No verificado** en el servidor |
| `innodb_doublewrite` | Valor por omisión (ON) | No verificado |
| `log_bin` / `sync_binlog` | Valor por omisión (binlog OFF) | No verificado |
| `innodb_flush_method` | Valor por omisión | No verificado |

**Propuesta** (en el PR del instalador, cuando se reanude): comprobación en `postcheck` y en el CI que consulta los valores **efectivos** (`SELECT @@innodb_flush_log_at_trx_commit, @@innodb_doublewrite, @@log_bin, @@sync_binlog, @@innodb_flush_method`) con la cuenta root por socket. Falla si `innodb_flush_log_at_trx_commit <> 1` o `innodb_doublewrite = OFF`. Se registran en las evidencias de x86-64 y ARM64.

## 7. Interacción real de arranque, reconciliación, restauración y flock
Se añaden a las pruebas del PR del instalador. Se ejecutan con **systemd real** del runner (x86-64 y ARM64), sin simulación:
1. `restaurar` pausado con el cerrojo tomado; en paralelo:
   - `systemctl start pricesmart-sandbox-indicador` → termina en ≤ 30 s **sin publicar** y con error;
   - `instalar.sh reconciliar-indicador` → rechazado de inmediato;
   - `systemctl start pricesmart-sandbox` → no arranca (marca).

   Ninguno se queda colgado y `restaurar` termina al reanudarse. Se mide el tiempo de cada uno.
2. `restaurar` completo: `systemctl start pricesmart-sandbox` **dentro** de la operación no arrastra la unidad del indicador (se comprueba con `systemctl list-jobs` y el registro de la unidad), y la app queda activa.
3. Arranque simulado (`daemon-reexec` + `systemctl start multi-user.target`): orden indicador → app, comprobado en el diario con marcas de tiempo, con marca y sin marca.
4. Cerrojo tomado por otra operación (`respaldo` pausado) durante el arranque de la unidad del indicador → no publica nada; la app arranca con el indicador anterior. Seguro: o bloquea, o no hay marca.

## 8. Decisiones solicitadas
1. **Privilegios de Operaciones en el sandbox:** opción 1, 2 o 3 (§4).
2. **H15:** autorizar el bloqueo temporal de las cuentas de la app y del worker durante la importación (§5).
3. Confirmar que la verificación de durabilidad (§6) y las pruebas de §7 entran en el PR del instalador cuando se reanude.

Hasta entonces: no se cambian privilegios ni se reanuda el PR del instalador, y no se repite el CI de #715 sin un cambio que lo justifique.
