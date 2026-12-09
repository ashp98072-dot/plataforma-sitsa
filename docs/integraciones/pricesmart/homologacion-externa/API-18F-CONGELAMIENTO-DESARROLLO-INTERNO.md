# API-18F — Congelamiento del desarrollo interno de PriceSmart (acta de cierre técnico)

Base: `b1f90b607f0d50306f18fa87461966784bd0e54b` (API-18E). Bloque de código de 18F: `bcd709edaea0879354b39129256562eace1edd4a`. El SHA final del PR y los resultados de los cinco workflows sobre él se publican en el acta del PR #718 (un documento no puede contener el SHA del commit que lo incluye). PR #718 sigue **en borrador**, sin fusión, despliegue ni SQL productivo.

**Este documento no declara nada aprobado para producción.** Con esta entrega el desarrollo interno de PriceSmart queda **detenido** hasta recibir las definiciones externas y la autorización de homologación.

## 0. Estado de cada afirmación (CLAUDE.md §10)

| Elemento | IMPLEMENTADO | VERIFICADO TÉCNICAMENTE (tsc, ESLint, pruebas unitarias) | PROBADO en laboratorio (MariaDB 11.8.9 real, CI) | APROBADO PARA PRODUCCIÓN |
|---|---|---|---|---|
| `programarSolicitud`: COMMIT incierto y ROLLBACK fallido (§1) | sí | sí: 10 pruebas nuevas; **9 fallan con el código anterior** y las 44 de la suite del archivo pasan con el nuevo | sí: regresión de programaciones concurrentes 3 × 12/12 (§1.3) | no |
| Cierre de capacidad: 10 rps como referencia preliminar (§2) | n/a | n/a | **preliminar**, `next dev`, runner compartido (sin mediciones nuevas en 18F) | no |
| Traspaso de las adquisiciones anidadas de Programación (§3) | n/a (solo documentación) | n/a | n/a | n/a |
| Revisión final acotada (§4) | n/a | revisión de código y de pruebas existentes; **sin ejecución nueva contra servicios externos** | n/a | no |

## 1. Corrección puntual: COMMIT incierto y ROLLBACK fallido en `programarSolicitudUnIntento`

### 1.1 Defecto observado (base `b1f90b6`)
- El error del COMMIT solo se anotaba en un `WeakSet`; después el `catch` exterior **intentaba `rollback()` sobre esa conexión** y el `finally` la **devolvía al pool** aunque su estado era incierto.
- Si el `rollback()` del `catch` fallaba, **su** error sustituía al original: se perdía la causa y, si el código del rollback era «transitorio» (`ER_LOCK_DEADLOCK`, `ER_CHECKREAD`, `ER_LOCK_WAIT_TIMEOUT`), el bucle de `programarSolicitud` **reintentaba** la programación completa sobre un estado incierto.
- Las salidas controladas (404/409) hacían `await conn.rollback()` sin protección: un rollback fallido ahí convertía una respuesta funcional en una excepción.
- Un `beginTransaction()` fallido devolvía la conexión al pool sin más.

### 1.2 Corrección (`src/lib/tms/solicitudes-cliente-operaciones.ts`)
| Garantía pedida | Cómo queda |
|---|---|
| Ningún reintento tras COMMIT incierto | `confirmando` marca el COMMIT en vuelo; si falla, el error se marca en `erroresSinReintento` (renombrado desde `erroresDeCommit`) y `esContencionTransitoria` lo rechaza aunque su código sea transitorio |
| Destrucción de conexiones de estado incierto | `rota = true` → `conn.destroy()` en el `finally` cuando: falla el COMMIT, falla el ROLLBACK o falla `beginTransaction()`. Tras un COMMIT incierto **no** se intenta rollback sobre esa conexión: el servidor revierte lo que siga abierto al cerrarse |
| Conservación del error original | El rollback nunca lanza (`revertir()` devuelve `false` y marca la conexión rota); el error propagado es siempre el que originó la reversión |
| Ningún reintento si falla el rollback | Si `revertir()` falla tras un error, ese error se marca sin reintento |
| Liberación normal cuando corresponde | Éxito, salida controlada y error con rollback correcto → `conn.release()` (sin `destroy`) |
| Salidas controladas (404/409) | Con rollback fallido se **conserva la respuesta funcional** (nada se escribió) y la conexión se destruye |

No cambian: numeración de códigos de plan, `uq_plan`, aislamiento por empresa, serialización en memoria por empresa, el máximo de 4 intentos por contención transitoria ni el progreso tras colisión.

### 1.3 Evidencia
- **Pruebas dirigidas** (`solicitudes-cliente-operaciones.test.ts`, bloque «COMMIT incierto y ROLLBACK fallido (API-18F)»): COMMIT incierto con `ER_CHECKREAD`, `ER_LOCK_DEADLOCK`, `ER_LOCK_WAIT_TIMEOUT`, `PROTOCOL_CONNECTION_LOST` y `ER_UNKNOWN` (mismo error propagado con `toBe`, 1 `BEGIN`, 1 `COMMIT`, 1 `INSERT` de plan, 1 `destroy`, 0 `release`, 0 `rollback`); rollback fallido tras error transitorio y tras error no transitorio (error original conservado, 1 solo intento, `destroy`); rollback fallido en una salida controlada (409 conservado); fallo al abrir la transacción; y la liberación normal (la décima prueba fija el comportamiento que debe conservarse).
- **Validación por mutación:** ejecutadas contra el archivo de `b1f90b6`, **9 de las 10 fallan**; con el código corregido pasan las 44 del archivo y las 3 de `programar-sin-anidada.test.ts`.
- **Suite del alcance:** `src/lib/tms` + `src/lib/integrations/pricesmart`: 261 archivos verdes (12 omitidos por requerir base de datos), 5 676 pruebas verdes. `npx tsc --noEmit` sin errores; ESLint sin errores en los dos archivos modificados.
- **Regresión con MariaDB 11.8.9 real** (rama temporal `claude/pricesmart-capacidad-ci-f`, SHA `e7de1165c057d83a214a0645f48f39fc8a43c627` = código de este bloque + un plan temporal que solo ejecuta esta prueba; run `48406224013`): 3 jobs independientes, **12/12 pruebas verdes en cada uno** (15, 25 y 50 programaciones simultáneas, con vinculaciones y cancelaciones, con guarda equivalente a PS-H07, colisión de `uq_plan` con `rutaDeColision=true`, y `PC.fin` sin conexiones con consulta en curso).
- **Qué NO se probó con base real:** un COMMIT cuyo resultado sea incierto de verdad (corte de red a mitad del COMMIT) ni un ROLLBACK fallido real. Son pruebas de comportamiento con conexión simulada; provocar esos fallos en MariaDB exigiría inyección de fallos de red que no se montó.

## 2. Cierre de capacidad (sin repetir matrices)

- **Referencia preliminar de laboratorio: 10 rps sostenidos.** Resultado **estricto 5/6** repeticiones (N = 1 000) cumplen *todos* los criterios; **6/6** cumplen latencia y errores. La repetición que no cumple (`48386455775`) se marcó **solo** por un indicio de saturación en el log del servidor, con latencias y 5xx limpios; **no se reprodujo** y no se pudo clasificar. Las **tres repeticiones posteriores** (`48394920615`, código final de 18E) cumplen todos los criterios (GET p95 74–87 ms, p99 ≤ 272 ms, 0 solicitudes > 1 s, 0 × 5xx).
- **15 rps no se declara estable** (6/9); **20 rps** falla en N = 100/1 000 (0/6) y cumple en N = 10 000; **50 rps** falla en 3/3. No se repiten las matrices de 15, 20 ni 50 rps.
- **Pool 15 y cola 50 sin cambios** (`src/lib/db.ts` intacto). `Retry-After` sin cambios (D12 abierta).
- Es una cifra de **laboratorio**: `next dev`, runner compartido de 4 vCPU, generador y MariaDB en la misma máquina, volúmenes hipotéticos. No certifica Hostinger KVM 4 ni autoriza producción.

### 2.1 Agotamiento de intentos por `LinkBusyError`: requiere monitoreo y recuperación operativa
- Un `LinkBusyError` (cola de `link-slots` llena o espera > 10 s) cierra el intento como `PENDING` con `last_outcome='LinkBusyError'`; **consume uno de los 6 intentos** del trabajo (`DEFAULT_RETRY_POLICY.maxAttempts = 6`, retroceso de 30 s a 600 s).
- Agotados los 6, el trabajo pasa a **`EXHAUSTED`** («AGOTADA» en la bandeja de Operaciones) y el outbox lo clasifica `REVIEW / LINK_EXHAUSTED`. **El trabajo y la orden nunca se eliminan.**
- **Hoy no existe en el código un reencolado automático ni desde la interfaz** de un trabajo agotado: «Reconocer» solo deja constancia de que una persona lo vio. La recuperación es, por tanto, **operativa y humana**, y su procedimiento (quién, con qué autorización, con qué herramienta) **no está definido ni probado**.
- Evidencia disponible: en todas las corridas sostenidas de 18E la integridad dio **0 órdenes sin vincular sin explicación** (18E §4.3), y en las tablas por trabajo de la ejecución de 20/50 rps (18E §4.5) los únicos estados finales distintos de `DONE` son `BLOCKED/ORDER_NOT_ELIGIBLE` (cancelaciones previas a vincular). **No se conservó una cuenta de trabajos `EXHAUSTED` por corrida para 10 y 15 rps**, así que «ninguno se agotó» no se afirma. A 50 rps hay saturación (503 controlados) y el comportamiento de los trabajos queda pendiente de medir en el hardware objetivo.
- **Monitoreo mínimo requerido antes de cualquier uso real:** alertar por trabajos `PENDING` con `attempts > 0`, por cualquier trabajo `EXHAUSTED`/`BLOCKED`, por 503 de saturación y por conexiones activas del pool; y definir con Operaciones el procedimiento de recuperación (reencolado autorizado y auditado). Quedó registrado como pendiente bloqueante de producción (§5.2).

## 3. Pendientes compartidos transferidos a la continuidad transversal de Novalvion

Fuera del alcance PriceSmart; **no se corrigieron** (alcance de CLAUDE.md §2). Detalle y texto listo para incorporar al seguimiento transversal en `TRASPASO-CONTINUIDAD-NOVALVION-ADQUISICIONES-ANIDADAS.md` (misma carpeta). Resumen:

| Módulo | Ubicación | Patrón | Riesgo |
|---|---|---|---|
| Importación de Programación | `src/lib/tms/programacion-import.ts` (≈ l. 820 y 868) | Retiene `lockConn` (`GET_LOCK`) y pide otra `conn` al pool | Con tantas importaciones simultáneas como conexiones del pool, todas retienen una y esperan otra: **inanición del pool** (mismo mecanismo reproducido en `programarSolicitud`, 18E §2) |
| Copia en lote de Programación | `src/lib/tms/programacion-lote.ts` (≈ l. 665 y 706) | Igual | Igual |

Estado: **identificado por lectura de código, no reproducido** con base real. Responsable propuesto: la continuidad transversal de Novalvion (no PriceSmart).

## 4. Revisión final acotada

Alcance: lectura de código y de las pruebas que ya lo cubren; sin pruebas nuevas contra servicios externos ni producción. Cada fila indica **dónde** se comprobó.

| Área | Comprobación | Dónde | Resultado |
|---|---|---|---|
| Autenticación y autorización (API M2M) | La identidad sale **solo** de la aserción verificada + catálogo administrativo; el recurso pedido «es una comparación, nunca una fuente de autoridad»; entorno, club permitido, alcance (`orders:create/read/cancel`), vigencia y revocación se comprueban antes y después de los almacenes de seguridad; el contador de abuso y el anti-reenvío (`replay.claim`) son puertos atómicos; sin evidencia `PORT_ATTESTED` → 503 | `m2m-security.ts` (`authenticate`, `authorize`, `admit`), `http-transport.ts` (fases, `admission.assurance`) | Sin hallazgos. **Sigue sin verificador externo (D02)**: el acceso externo permanece cerrado |
| Autenticación y autorización (interfaz interna) | Las 4 rutas bajo `/api/empresas/[slug]/tms/solicitudes-clientes/pricesmart/*` pasan por `requireTenantProgramacion` (`reconocer`, `cancelacion`: «editar»), `requireTenantProgramacionOTms` (listado) o `requireTenantProgramacionExportar` (`kpi`); la empresa sale de la sesión y el cuerpo se valida con `zod` estricto (`reconocer`). `/api/admin/pricesmart/readiness`: sesión + rol `Admin`, solo `GET`, sin valores de configuración | las 5 rutas (guardas) y `reconocer/route.ts` (cuerpo leído completo) | Sin hallazgos en las guardas. Solo se leyó el cuerpo completo de `reconocer`; la lógica interna de las otras tres no se auditó línea a línea |
| Aislamiento por empresa | Vinculación: el mapeo ámbito→empresa viene de una tabla administrativa, no del cliente; la reclamación y los `UPDATE` se acotan por ámbito + `order_id`; reconocimiento y resolución de cancelación se acotan por **empresa y solicitud/orden** (otra empresa → `NO_ENCONTRADA`), con esquema validado por expresión regular; `programarSolicitud` filtra `empresa_id` en cada consulta y serializa por empresa | `tms-link.ts`, `reconocimiento.ts`, `cancellation-resolution.ts`, `solicitudes-cliente-operaciones.ts`, pruebas de aislamiento (`aislamiento.test.ts`, pruebas de tenant en el archivo de solicitudes) | Sin fuga entre empresas encontrada |
| Idempotencia | Alta: la `UNIQUE` de la base decide (sin lectura previa); repetición idéntica → recibo original; mismo identificador con contenido distinto → 409 `CONFLICT`. Cancelación: repetición idéntica → mismo recibo, distinta razón → 409. Vinculación: lease + fencing + reclamo único. `programarSolicitud`: «ya programada» → 409. Reconocimiento y resolución: la primera gana, nunca se sobrescribe | `service.ts` (`receive`, `requestCancellation`), `mariadb-repository.ts` (`UniqueOrderCollision`), `tms-link.ts`, `link-retry.ts` | Sin hallazgos; 0 órdenes duplicadas en las 24 corridas sostenidas de 18D/18E |
| Protección de datos y registros | Las respuestas de error devuelven solo `code` + `correlationId` (sin mensajes del motor); los diagnósticos guardan fase + código, no el mensaje crudo; el preflight de producción informa identificadores/estados/códigos, nunca valores de configuración ni claves; el nuevo `console.warn` de colisión de `uq_plan` no incluye datos de negocio | `http-transport.ts`, `mariadb-repository.ts` (`safeCause`), `production-preflight.ts`, `solicitudes-cliente-operaciones.ts` | Sin hallazgos. Limitación: el pool sandbox reemplaza fallos de conexión por `SANDBOX_CONNECT_FAILED` (diagnóstico menos preciso; no se modificó) |
| Guardas de producción | Sin composición instalada, **toda** solicitud recibe 503 `DISABLED`; el proceso de Operaciones nunca atiende la API M2M; el preflight de producción es de solo lectura, falla cerrado y **no autoriza instalar** (`authorizesInstallation:false`, `ready:false`); `REVIEWED_KMS_ADAPTERS` vacío; el verificador sintético no se usa para acceso externo | `runtime.ts`, `production-preflight.ts`, `decision-registry.ts`; pruebas `runtime-disabled`, `production-preflight` | Sin hallazgos; las guardas **no se debilitaron** en 18E ni en 18F |
| Reconciliación de operaciones inciertas | Alta (`mariadb-repository`): COMMIT incierto → `PersistenceError('COMMIT_UNKNOWN')`, conexión destruida, jamás reintentado; el cliente reenvía el mismo POST y la idempotencia devuelve el recibo; la vinculación posterior al COMMIT es recuperable (`afterCommit` no cambia la respuesta ya comprometida; el trabajo persistido se reintenta de forma idempotente); `noteCancellation` y ahora `programarSolicitud` no reintentan tras un COMMIT incierto; reconocimiento/resolución son transaccionales con auditoría en la misma transacción | `mariadb-repository.ts`, `http-transport.ts`, `tms-link.ts`, `note-cancellation.test.ts`, esta entrega | Cubierto. **Brecha de procedimiento:** tras un COMMIT incierto en `programarSolicitud` la persona usuaria recibe un error y debe comprobar en Programación si el plan se creó antes de repetir (la solicitud queda `PROGRAMADA` si se confirmó; si no, sigue `EN_REVISION`); no existe una pantalla de reconciliación específica |
| Contrato externo y documentación de homologación | `contract-guard.mjs` (ver §6); las rutas son **candidatas** (D09/D06 pendientes) y están marcadas como tales; `Retry-After` sin cambios (D12); este conjunto de documentos corrige la política de reintentos (100/100 no es general) y marca todo lo de capacidad como preliminar | `docs/integraciones/pricesmart/homologacion-externa/*`, `decision-registry.ts` | Sin contradicciones encontradas entre documentos y código en lo revisado; la documentación depende de decisiones externas no recibidas |

**Hallazgos de esta revisión que no se corrigieron (informados):** (1) la lógica de las rutas internas `cancelacion`, listado y `kpi` no se auditó línea a línea (solo sus guardas); (2) no existe procedimiento de recuperación para trabajos `EXHAUSTED` (§2.1); (3) no hay pantalla de reconciliación tras un COMMIT incierto de programación; (4) las serializaciones por proceso (`serial-por-clave`, `link-slots`) no se midieron con varias instancias de la aplicación.

## 5. Pendientes clasificados

Las clasificaciones son la **propuesta técnica** del desarrollo, basada en el texto `blocks` del registro de decisiones y en lo medido; **corresponde a la auditoría independiente confirmarlas**. No se inventó ninguna respuesta de D02, D12 ni D13.

### 5.1 Bloqueantes de homologación
| # | Pendiente | Responsable | Base |
|---|---|---|---|
| H1 | **D02** — mecanismo de autenticación máquina a máquina de PriceSmart (emisor, ancla de confianza, vigencia/rotación, identificador por petición, IP) | PriceSmart | Registro: «no existe verificador de evidencia externo»; endpoints en 503 `DISABLED` y `ready=false` hasta que exista |
| H2 | **D06** — contrato definitivo de la orden (diccionario de datos) | Ambos | Solo existe el contrato provisional `lab-demo-1` |
| H3 | **D09** — método y ruta definitivos de la cancelación (POST candidato vs. DELETE) y estado hasta el que se puede cancelar | Ambos | Rutas marcadas «candidatas» |
| H4 | **D08** — estados externos visibles para PriceSmart | Ambos | `publishable:false` |
| H5 | **D12** — política de abuso/cuotas y si los 503 de saturación llevan `Retry-After` (y con qué valor) | PriceSmart + SITSA | «Sin cuotas por omisión: política propuesta, no aprobada»; no se cambió el contrato |
| H6 | Ventana y alcance de la homologación; volúmenes reales (órdenes activas, picos por hora, tasa de consulta) | PriceSmart | Las cifras de capacidad son hipotéticas |

### 5.2 Bloqueantes de producción (además de H1–H6)
| # | Pendiente | Tipo |
|---|---|---|
| P1 | **D13** — qué es una entrega confirmada, quién la confirma, parciales | Externo (el registro fija `confirmsDelivery:false` siempre) |
| P2 | **KMS/HSM** — proveedor y adaptador revisado (`REVIEWED_KMS_ADAPTERS` vacío; el cifrado de laboratorio no se acepta para acceso externo) | Externo/ambos. *A confirmar por la auditoría si también bloquea una homologación con acceso externo* |
| P3 | Medición con `next build` + `next start` en el hardware objetivo, con pool 15 / cola 50 o los valores que se decidan | Interno |
| P4 | Procedimiento operativo y monitoreo para trabajos `EXHAUSTED`/`BLOCKED`/`PENDING` y 503 de saturación (§2.1) | Interno |
| P5 | Decisión sobre varias instancias de la aplicación (serialización de programaciones y `link-slots` son por proceso) | Interno |
| P6 | Autorización explícita para migraciones, variables de entorno, credenciales, despliegue; plan de reversión | Interno (no autorizado aquí) |
| P7 | Auditoría final independiente de seguridad y aislamiento por empresa; revisión humana y decisión de fusión del PR #718 | Auditoría / usuario |

### 5.3 Mejoras posteriores no bloqueantes
- Investigación del p99 a 15–20 rps (paradas cada ≈ 100 s con procesos de ≈ 4 GB; causa no demostrada; `--trace-gc` y retardo del bucle de eventos sin medir).
- Valor de `Retry-After` una vez resuelta D12 (el cambio es de contrato).
- Auditoría línea a línea de las rutas internas `cancelacion`, listado y `kpi`; pantalla/herramienta de reconciliación tras COMMIT incierto de programación.
- Mejora del diagnóstico del pool sandbox (`SANDBOX_CONNECT_FAILED`).
- Auditoría de otros módulos TMS con `FOR UPDATE` (continuidad transversal, §3).
- Medición de la serialización de programaciones con varias instancias (pasa a P5 si se decide ese despliegue).

## 6. Verificaciones de esta entrega
| Capa | Qué | Resultado |
|---|---|---|
| tsc | `npx tsc --noEmit` | sin errores |
| ESLint | archivos modificados | sin errores |
| Unitarias | `src/lib/tms` + `src/lib/integrations/pricesmart` | 261 archivos / 5 676 pruebas verdes (12 archivos y 219 pruebas omitidos por requerir base de datos) |
| Mutación | pruebas nuevas contra el código de `b1f90b6` | 9 de 10 fallan |
| MariaDB real | programaciones concurrentes, 3 repeticiones (run `48406224013`) | 3 × 12/12 |
| Contract guard y escaneo de límites | `node scripts/ci/pricesmart-boundaries/contract-guard.mjs` y `scan.mjs` (con los documentos de 18F ya escritos) | salida 0 en ambos |
| Pruebas estáticas de demo | `scripts/ci/pricesmart-demo/vitest.static.config.mts` | 7 archivos, 68 pruebas verdes |
| Workflows sobre el bloque de código `bcd709e` | E2E `48406990503`, Sandbox `48406990816`, Límites `48406990641`, Canecas `48406990560`, Capacidad (humo) `48406990531` | **5/5 verdes** |
| Workflows sobre el SHA final del PR | los mismos cinco | ver acta del PR #718 |

## 7. Congelamiento
Con la corrección de §1, el cierre de §2, el traspaso de §3 y la revisión de §4, **se detiene el desarrollo interno de PriceSmart**. No se inician funcionalidades nuevas sin instrucciones del usuario. Las ramas temporales `claude/pricesmart-capacidad-ci*` se conservan como evidencia; el plan de capacidad temporal **no** se publica en el PR.
