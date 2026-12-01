# PRICESMART-CIERRE-01 — Auditoría integral y plan de cierre funcional

| Dato | Valor |
|---|---|
| Base auditada | `main` en `7f2e037b1e90e474be743ec4f1770692ef4b7dea` (merge del PR #709) |
| Fecha | 2026-12-01 |
| Revisión | **3** (2026-12-01): revisión 2 (H6, H8, D06-7, H13, diseños CIERRE-02 y D-INT-1) más H14 y el estado de CIERRE-02 en el host real. Ver §8 |
| Naturaleza | **Solo lectura y documentación.** Sin cambios funcionales, SQL, merge, despliegue ni activación. Runtime `DISABLED`, interruptor OFF |
| Instalador del host (PR #709) | Aprobado y congelado. No se audita de nuevo ni se modifica |

**Método.** Revisión del código y la documentación de `main`, el estado de los PR abiertos (GitHub) y las suites unitarias ejecutadas localmente (Windows, Node 24). No se abrió ninguna base de datos real. Cada afirmación cita el archivo que la respalda. Lo que no se pudo verificar se marca así.

**Niveles de evidencia** (CLAUDE.md §10): *IMPLEMENTADO* · *VERIFICADO TÉCNICAMENTE* (compila + pruebas automatizadas) · *PROBADO* (prueba manual o de laboratorio documentada) · *APROBADO PARA PRODUCCIÓN* (ningún componente lo está).

---

## 1. Resumen ejecutivo

1. **El núcleo de la integración está implementado y verificado técnicamente** con MariaDB 11.8.9 real en CI. Cubre la recepción y la validación de la orden, la seguridad M2M (independiente del mecanismo), la idempotencia, la persistencia cifrada, la outbox con *lease*/*fencing*, la vinculación al TMS con reintentos, el GET de estado, las cancelaciones, el KPI y el Portal del Cliente de solo consulta.
   - Pruebas unitarias en Windows: **1180 OK / 3 fallos** sobre `main`. Los 3 son propios de Windows (H6): uno es una omisión legítima pendiente (POSIX), otro un separador de ruta y otro un *timeout* que depende de la carga. En el CI Linux pasan.
   - Laboratorio: **125** casos E2E en 14 archivos.
2. **No se puede homologar hoy, y no por falta de código general.** El runtime solo se instala con proveedores **revisados**: verificador D02, cifrado con KMS y contrato D06. `REVIEWED_ADAPTERS` está vacío a propósito, y los proveedores sintéticos se rechazan en `next start`. Por eso el sandbox instalado con el PR #709 solo puede responder `503 DISABLED` hasta que existan D02, D06 y una decisión sobre el cifrado (H7).
3. **La auditoría encontró trabajo interno real que no depende de PriceSmart:**
   - **H1 (alta).** La bandeja de Operaciones, «Reconocer» y la **resolución de cancelaciones** quedan **deshabilitadas en el sandbox de homologación**: dependen de la compuerta del *laboratorio*, que el sandbox prohíbe. La documentación del sandbox afirma lo contrario.
   - **H8 (baja, revisado).** El monitoreo del PR #709 **ya** mide 7 indicadores de negocio y alerta de 4: outbox atascada, *leases* vencidos, outbox en `REVIEW` y vínculos `BLOCKED`/`EXHAUSTED`. Faltan controles concretos: cancelaciones sin resolver por antigüedad, umbrales para los indicadores sin alerta, errores y rechazos de la API, y un canal de aviso fuera del journal.
   - **H3 (media).** El CI de PriceSmart no corre en `main`, y las pruebas del Portal del Cliente no están en ningún CI.
   - **H4 (media).** El login del Portal no limita los intentos. El PR #708 está abierto.
   - **H9 (media).** La interfaz de Operaciones no tiene pruebas.
4. **Cuatro PR pequeños ya preparados esperan revisión** (#705, #706, #707, #708; todos Draft, `MERGEABLE`, CI en verde). Cierran H3 (en parte), H4, H5 y **parte** de H6: #707 resuelve el permiso POSIX (omitido en Windows) y el separador de ruta, pero **no** el *timeout*.
5. **Orden recomendado:** primero los cuatro PR pendientes; después CIERRE-02 (H1 + H13, [diseño](PRICESMART-CIERRE-02-DISENO.md)), y luego los controles que faltan de H8 y H9 (pruebas de la UI). En paralelo: el envío del paquete de preguntas a PriceSmart y la decisión D-INT-1 ([propuesta](PRICESMART-D-INT-1-PROPUESTA-CIFRADO-LOCAL.md)).

---

## 2. Hallazgos

| # | Gravedad | Hallazgo | Evidencia | Tipo | Acción propuesta |
|---|---|---|---|---|---|
| **H1** | **Alta** | La bandeja de Operaciones de PriceSmart (origen, pendientes), **«Reconocer» una vinculación** y **resolver una cancelación** están detrás de `labDemoGate`. Esa compuerta exige `PRICESMART_LAB_DEMO` y `PRICESMART_LAB_KEY`, que el sandbox de homologación **prohíbe**. En homologación, las tres rutas responden `{enabled:false}` / `DESHABILITADO`: las cancelaciones quedarían en `PENDING` sin vía de resolución y los vínculos bloqueados no se podrían reconocer. El KPI sí funciona allí, porque usa otra compuerta (el patrón del esquema) | `lab-demo/ops-view.ts:22-25` (`pricesmartBandejaHabilitada = labDemoGate`), `lab-demo/gate.ts:6-10`, `scripts/ci/pricesmart-homologation/bundle.mjs:167` (`LAB_COMPOSITION_FLAGS_PRESENT`) y `:542`. Contradice `sandbox-preparacion/README.md:44-45` («resolución por Operaciones») | Interno | Compuerta propia de «sandbox con tablas de PriceSmart», análoga a `kpi-entry.ts:9-18`, **sin** las banderas de laboratorio. Más E2E en modo homologación (bandeja, reconocer, resolver) |
| **H2** | Media | La lógica de vinculación al TMS que usa el runtime de homologación vive en `lab-demo/`, con comentarios «solo laboratorio»: `tms-link`, `link-retry`, `outbox-link-handler`, `ops-view`, `cancellation-resolution`. Es una excepción revisada (`homologation/runtime.ts:21`), pero confunde la frontera laboratorio/producción y complica auditar la activación | `homologation/runtime.ts:12-14, 21` | Interno (deuda) | Mover a un módulo neutral (p. ej. `tms-link/`) **sin cambiar el comportamiento**. Hacerlo junto con H1 o justo después; las pruebas estáticas de aislamiento se ajustan en el mismo PR |
| **H3** | Media | El laboratorio E2E de PriceSmart corre solo en `pull_request` y `workflow_dispatch`, **no en `main`**. El repositorio no tiene un CI general (`tsc` / unitarias de todo el proyecto). Las pruebas de `src/app/api/cliente-portal` y `src/lib/tms/cliente-portal*` no están en ningún workflow | `.github/workflows/pricesmart-lab.yml` (bloque `on:` y paso `vitest` en `:76`). Solo existen tres workflows | Interno | Revisar y mergear #705 (M2). Añadir las rutas del Portal del Cliente al paso de unitarias. Un CI general es una decisión aparte (fuera del alcance de PriceSmart) |
| **H4** | Media (seguridad) | El login del Portal del Cliente no limita los intentos en `main`. Sin esa mitigación **no debe habilitarse ningún acceso externo al portal**. No afecta a la API M2M | `CIERRE-INTERNO-FINAL.md` §C; PR #708 (A4) abierto | Interno | Revisar y mergear #708. Requiere su migración, que **no** se ejecuta sin autorización |
| **H5** | Baja | `REQUIRED_DECISIONS.ENABLED` exige D12, pero el registro de decisiones (fuente del paquete de preguntas) no la incluye, así que el paquete para PriceSmart la omite | `runtime-config.ts:17`; PR #706 (M1) | Interno | Revisar y mergear #706 antes de enviar el paquete |
| **H6** | Baja | 3 pruebas unitarias fallan **solo en Windows**; en el CI Linux pasan. (a) Permisos POSIX 0600 (`exposure-verification.test.ts:84`): en Windows no son significativos. #707 la **omite** con `skipIf(win32)`, una omisión legítima: en Windows queda *skipped*, no aprobada. (b) Separador `\` (`provisioning.test.ts:181`): #707 lo corrige. (c) *Timeout* de 5 s (`provisioning.test.ts:183`): pasa aislada (comprobado con `main` y con #707) y solo falla bajo la suite completa en paralelo. **#707 no lo cambia**: la prueba conserva el límite por omisión de 5 s, mientras la contigua usa 30 s | Ejecución local de `main`: 1180 OK / 3 fallos. Con los archivos de #707 (ejecutados aislados, dos veces): **54 OK + 1 omitida** | Interno | Mergear #707 tras su auditoría. Recomendación para esa auditoría: límite explícito (p. ej. 30 s) en la prueba de la línea 183. Resultado esperado en Windows: **1182 OK + 1 omitida**, no 1183/1183 |
| **H7** | Media (bloqueo) | No hay proveedores revisados: `REVIEWED_ADAPTERS` vacío. Los sintéticos se rechazan con `NODE_ENV=production`, es decir, en `next start`. Consecuencia: **el sandbox instalado no puede procesar órdenes**, ni siquiera sintéticas, hasta tener un verificador D02, un cifrado aprobado y el contrato D06 | `homologation/providers.ts:6-23`, `homologation/boot.ts` | Externo + **decisión interna** | D02 y D06 dependen de PriceSmart. El **cifrado** puede ser una decisión interna (ver D-INT-1) |
| **H8** | Baja (revisado) | **Existente (PR #709):** `monitoreo.mjs:36-42` ejecuta con la cuenta `monitor` las 7 consultas de `bundle.mjs:429-435` (`outbox_pending`, `outbox_leased_expired`, `outbox_review`, `link_jobs_blocked`, `link_jobs_retrying`, `quota_peak`, `revocations`) y alerta según `bundle.mjs:439-440`: `outbox_stuck` (> 300 s), `outbox_leases_expired`, `outbox_review` y `link_blocked` (> 0). También vigila el host. **Indicadores sin alerta:** `link_jobs_retrying`, `quota_peak` y `revocations`. **Realmente faltante:** (1) cancelaciones sin resolver por antigüedad (`ps_api12_tms_links.cancellation_requested_at` sin resolución): no hay consulta, y la cuenta `monitor` no tiene `SELECT` sobre esa tabla (`bundle.mjs:55-58`); (2) un umbral de `quota_peak` relativo a la cuota; (3) errores y rechazos de la API (4xx/5xx, credenciales denegadas): no se miden; (4) un **canal de aviso**: la alerta queda en el journal y en `systemctl --failed`, nadie recibe una notificación | Archivos citados | Interno, pero toca el aprovisionamiento congelado | **No duplicar** el monitoreo. Añadir las consultas y reglas que faltan **en `bundle.mjs`** (su fuente única), lo que **requiere autorización**: es aprovisionamiento del PR #709. El canal de aviso es una decisión operativa (correo, chat), no de código |
| **H9** | Media | La interfaz de Operaciones de PriceSmart no tiene pruebas: ni DOM, ni unitarias, ni una prueba manual documentada. Afecta a `solicitudes-clientes-bandeja.tsx` (botones «Reconocer», «Ya cancelada en el TMS», «No procede» y la etiqueta de resultado) y a `pricesmart-bandeja-ui.ts` | No existe `*bandeja*.test.*` | Interno | Pruebas unitarias de `pricesmart-bandeja-ui.ts`, pruebas DOM del componente y una prueba manual guiada en el laboratorio (§5) |
| **H10** | Info | Las tablas `ps_api*` **no** están en `sql/schema.sql` ni en migraciones. Existen solo como DDL del sandbox (`docs/.../staging*.sql.in`, aplicado por `bundle.mjs`). Producción necesitará migraciones revisadas | `grep` sin resultados en `sql/schema.sql`; `docs/integraciones/pricesmart/api*/staging*.sql.in` | Externo (posterior a la homologación) | Ninguna ahora. Preparar migraciones productivas solo después de la homologación y con autorización |
| **H11** | Info | **Modificación de órdenes: no implementada, por diseño.** El mismo `externalOrderId` con otro contenido responde `409 CONFLICT` y no modifica nada. Ya se pregunta a PriceSmart (D06-7) | `service.ts:63`; `api27/PAQUETE-PREGUNTAS-PRICESMART.md:108` | Externo | Ninguna hasta la respuesta a D06-7 |
| **H12** | Baja | Documentación desfasada o con referencias a PR anteriores: `CIERRE-INTERNO-FINAL.md` («este PR»), `api24/MATRIZ-REQUISITOS.md` (D06 «contradictorio»: conviven `api01-draft-1`, `lab-demo-1` y `api10-proposal-1`). PR #586 en Draft desde el 11-11, cuya rama ya entró por #588 | Archivos citados; `gh pr list` | Interno (documental) | Actualizar el cierre interno al terminar el plan. Valorar cerrar #586 (decisión del propietario) |
| **H13** | Baja | «Reconocer» una vinculación hace el `UPDATE` y **después** registra la auditoría, fuera de la transacción. Si la auditoría falla, el reconocimiento queda sin constancia. La resolución de cancelaciones sí es transaccional | `lab-demo/ops-view.ts:52-56` frente a `lab-demo/cancellation-resolution.ts:20-47` (`registrarAuditoriaTx`) | Interno | Incluido en CIERRE-02 |
| **H14** | Media | Una vinculación creada **sin mapeo** se guarda con `empresa_id = NULL` y no aparece en la bandeja de **ninguna** empresa. Así lo asume y documenta API13.9 («límite documentado»). Solo la detecta el monitoreo global (`link_blocked`): nadie puede verla ni reconocerla desde la app. Al restaurarse el mapeo, el siguiente intento le asigna la empresa (`COALESCE`) | `lab-demo/link-retry.ts:71-73` (`LEFT JOIN` del mapeo) y `:121`; `scripts/ci/pricesmart-demo/api13.e2e.ts` (API13.9) | Interno (requiere decisión de rol) | **Pendiente de CIERRE-04:** gestión administrativa **restringida** (p. ej. solo un rol administrativo de la integración, con auditoría) para ver y asignar o reconocer esas vinculaciones. **No** mostrarlas en la bandeja de una empresa ni inferir la empresa desde datos del cliente: no se debilita el aislamiento multiempresa. Fuera del alcance del PR #715 |

---

## 3. Matriz por componente

Estados: **CV** completado y verificado · **PAR** implementado parcialmente · **PPR** implementado, pendiente de pruebas · **NI** no implementado · **BPS** bloqueado por PriceSmart · **BIN** bloqueado por infraestructura · **NN** no necesario para el alcance acordado.

| Componente | Estado | Evidencia principal | Riesgo / dependencia | Criterio de aceptación pendiente |
|---|---|---|---|---|
| Recepción y validación de órdenes | **CV** técnico; contrato **BPS** (D06) | `service.ts`, `contracts.ts`, `order-contract-dictionary.ts` (diccionario declarativo D06), `http-transport.ts`; E2E `pricesmart-flow`, `contract-dictionary`, `contract-not-mapped` | Tres contratos provisionales coexisten (H12); el definitivo depende de D06 | Diccionario D06 ratificado y cargado; pruebas de contrato con ejemplos de PriceSmart |
| Autenticación y autorización M2M | Motor **CV**; mecanismo **BPS** (D02) | `m2m-security.ts`, `security-contracts.ts`, `security-mariadb.ts` (catálogo, revocación, contador, anti-repetición), `guarded-evidence-verifier.ts`; la empresa sale de la identidad, nunca del cuerpo (`ports.ts`) | Sin verificador real no hay homologación (H7) | Adaptador D02 revisado + pruebas de conformidad (`port-conformance.ts`) |
| Idempotencia y duplicados | **CV** (por `externalOrderId` + hash canónico) | `service.ts:42-63` (CONFLICT si cambia el contenido), cancelación idempotente `:80-90`; E2E `pricesmart-flow`, `api13` | D10 (cabecera `Idempotency-Key`) y D03 (unicidad del identificador) sin ratificar | Confirmación de D03/D10; si PriceSmart envía cabecera, prueba de equivalencia |
| Persistencia y trazabilidad | **CV** en sandbox; producción **NI** (H10) | `mariadb-repository.ts` (cifrado obligatorio, sin códec en claro), `adaptation-mariadb.ts`, `staging*.sql.in`; `trazabilidad.test.ts` | Cifrado con KMS pendiente (H7, D-INT-1); sin migraciones productivas | Proveedor de cifrado aprobado; migraciones productivas revisadas (posterior) |
| Procesamiento de órdenes (outbox → adaptación) | **CV** | `outbox.ts` (lease, fencing, REVIEW durable), `outbox-mariadb.ts`, `outbox-bridge.ts`, `lab-demo/outbox-link-handler.ts`; E2E `api13-worker`, `homologation-runtime` | — | Cubierto. Opcional: corte real de proceso o máquina durante el despacho (§5, L3) |
| Estados y transiciones | **CV** propuesta; oficial **BPS** (D08) | `contracts.ts:66` (`canTransition`), `tms-contract-proposal.ts` (`projectExternalStatus`, `confirmsDelivery:false`); `cancelacion-entrega.test.ts` | Estados oficiales no ratificados | D08 ratificado → ajuste de la proyección y de las pruebas |
| Integración con módulos operativos (TMS) | **CV** en laboratorio; en homologación **PAR** (H1) | `lab-demo/tms-link.ts` (1 orden = 1 solicitud `SOLICITADA`), `link-retry.ts`; E2E `demo`, `api13`, `homologation-runtime` | La vinculación funciona en homologación, pero **Operaciones no ve ni actúa** (H1). Código en `lab-demo` (H2) | H1 corregido + E2E de la bandeja en modo homologación |
| Outbox, reintentos y recuperación | **CV** | `outbox.ts`, `link-retry.ts` (`BLOCKED`/`EXHAUSTED`); E2E `NM.*`, `H2` | Alertas existentes de atasco y revisión (PR #709) | — |
| Vinculación orden ↔ operación interna | **CV** técnico; operación **PAR** | Vínculo atómico (API-13), `ops-view.ts` (reconocer) | «Reconocer» deshabilitado en homologación (H1) | H1 |
| Cancelaciones | Recepción **CV**; resolución **CV en laboratorio / PAR en homologación** (H1); método oficial **BPS** (D09) | `service.ts:80-90`, `lab-demo/cancellation-resolution.ts`, ruta `tms/.../pricesmart/cancelacion`; E2E `CR.1–CR.6` | En homologación una cancelación no se puede resolver (H1) | H1 + D09 ratificado |
| Modificaciones de órdenes | **NN** hoy (409 por diseño); **BPS** (D06-7) | H11 | Si PriceSmart exige modificaciones, es desarrollo nuevo | Respuesta a D06-7 |
| Seguridad | M2M **CV**; portal **PAR** (H4) | `m2m-security.ts`, `grants-audit.ts`, `database-identity.ts`, `production-preflight.ts`; `solo-lectura-rutas.test.ts` | Login del portal sin límite (H4); migración `solo_lectura` sin ejecutar | #708 mergeado; migraciones aplicadas con autorización |
| Auditoría | **CV** (auditoría en la misma transacción en vínculo, reconocimiento y resolución) | `lab-demo/tms-link.ts`, `ops-view.ts`, `cancellation-resolution.ts` | — | Cubierto |
| Monitoreo | Host y outbox/vínculos **CV** (PR #709: 7 indicadores, 4 alertas); cancelaciones, API y canal de aviso **NI** (H8); readiness **CV** | `monitoreo.mjs`, `bundle.mjs:427-441`, `readiness-diagnostic.ts`, `api/admin/pricesmart/readiness` | Cancelaciones vencidas sin alerta; alertas solo en el journal | Consultas y reglas que faltan en `bundle.mjs` (con autorización) + canal de aviso |
| Interfaz administrativa y operativa | **PPR** (H9) y **PAR** en homologación (H1) | `components/tms/solicitudes-clientes-bandeja.tsx`, `lib/tms/pricesmart-bandeja-ui.ts`; KPI por ruta `tms/.../pricesmart/kpi` (CSV/JSON); readiness administrativo | Sin pruebas de UI | H9 + prueba manual documentada |
| Portal del Cliente (solo consulta) | **CV**; migración **sin ejecutar**; acceso externo **bloqueado** por H4 | `cliente-portal-*`, `requireClienteEscritura`; E2E `CP.1–CP.4` | Fuera de cualquier CI (H3) | #708 + rutas en CI + decisión de exponerlo (no requerido para la API M2M) |
| KPI | **CV**; ventana e ítems **BPS** (D06/D07); club **BPS** (referencia real) | `kpi/`, `lab-demo/kpi-entry.ts`; `kpi.test.ts`, E2E `K.1–K.5` | Club extraído de observaciones (`OBSERVACIONES_PROVISIONAL_D06`); mecanismo de entrega (SFTP/API) sin definir | D06/D07 + referencia del club + canal de entrega acordado |
| Evidencia y entrega confirmada | Análisis **CV**; definición **BPS** (D13) | `delivery-evidence.ts`; nunca declara «entregada» | — | D13 |
| Documentación y contratos | **CV** con desfases (H12) | `api25/openapi.homologation.json`, Postman, `homologacion-final/`, `api27/PAQUETE-PREGUNTAS-PRICESMART.md` (generado desde el registro) | Paquete sin D12 (H5) | #706 + actualización final |
| Migraciones y BD | Sandbox **CV** (`provision.mjs`/`bundle.mjs`, P1–P15, anti-deriva); producción **NI** (H10) | `alcance-esquema.test.ts`; `sql/migrate-2026-11-tms-cliente-usuarios-solo-lectura.sql` (pre/postcheck) sin ejecutar | Ninguna migración se ejecuta sin autorización | Posterior a la homologación |
| Pruebas | Unitarias **CV** en Linux; en Windows 1180 OK / 3 fallos (H6); E2E **CV** (125); UI **NI** (H9); CI en `main` **NI** (H3) | Ejecución local; `pricesmart-lab.yml` | Prueba con *timeout* sensible a la carga | #705, #707 (+ límite explícito), H9 |
| Sandbox de homologación (host) | **CV** (PR #709 congelado); Oracle **BIN** | `infra/pricesmart-sandbox/host/`, `sandbox-instalador/` | Capacidad Always Free sin confirmar | `PRIMERA-INSTALACION.md` |

---

## 4. Bloqueos externos: qué bloquean realmente

| Bloqueo | Estado en el repositorio | ¿Bloquea **desarrollo**? | ¿Bloquea **homologación**? | ¿Bloquea **activación productiva**? |
|---|---|---|---|---|
| **D02** Autenticación M2M | PENDIENTE (registro API-27) | **Solo el adaptador del verificador.** El motor está completo | **Sí** | Sí |
| **D06** Contrato de la orden | PROPUESTA no ratificada | **La configuración** del diccionario (el mecanismo existe: `order-contract-dictionary.ts`). **Además, D06-7 puede añadir desarrollo:** si PriceSmart necesita **modificar** órdenes ya enviadas en lugar de aceptar `409 CONFLICT` (H11), haría falta un flujo de modificación nuevo (contrato, estados, reglas frente a viajes iniciados, auditoría) | **Sí** | Sí |
| **D08** Estados externos | PROPUESTA | No (proyección implementada) | Sí (ratificación) | Sí |
| **D09** Cancelación | PROPUESTA | No (recepción y resolución internas implementadas) | Sí (método y reglas) | Sí |
| **D12** Respuestas, acuses, callbacks | PROVISIONAL (GET + 202, sin callbacks); falta en el registro (H5) | **Solo si PriceSmart pide callbacks salientes**: eso sería desarrollo nuevo | Sí | Sí |
| **D13** Entrega confirmada | PENDIENTE | No (nunca se declara entrega) | Parcial: define el KPI de entrega | Sí, para el KPI |
| **Referencia real del club** | No confirmada | No (campo `originClubReference` y KPI provisional) | Sí, para datos reales y el KPI por club | Sí |
| **KMS / HSM** | Adaptador sin revisar; `REVIEWED_ADAPTERS` vacío | No (contrato, kit de conformidad y selección hechos) | **Depende de D-INT-1** | Sí |
| **DNS** | Sin dominio (`sandbox-pricesmart.invalid`) | No | Sí (exposición) | Sí |
| **TLS** | Sin certificado | No | Sí | Sí |
| **Allowlist** | Sin IP de PriceSmart (D02-6) | No | Sí | Sí |
| **Oracle Always Free** | Capacidad sin confirmar | No | Sí (o un servidor equivalente gratuito y aprobado) | No aplica |

**Conclusión.** Ningún bloqueo externo impide terminar el trabajo interno de §6.
- D02 y D06 bloquean la **homologación**, y solo el último eslabón de desarrollo: el adaptador del verificador y la carga del diccionario.
- **D12 y D06-7 pueden añadir desarrollo:** D12, si PriceSmart exige notificaciones salientes; D06-7, si exige modificar órdenes en vez de recibir `409`. D08 y D09 podrían añadir ajustes si los estados o las reglas ratificados difieren de la propuesta.
- La infraestructura (DNS, TLS, allowlist, Oracle) bloquea solo la **exposición**.

**D-INT-1 (decisión interna, no de PriceSmart; [propuesta documental](PRICESMART-D-INT-1-PROPUESTA-CIFRADO-LOCAL.md)).** ¿Se acepta, **solo para el sandbox de homologación con datos de prueba**, un proveedor de cifrado con clave local custodiada en lugar de un KMS? Si se acepta, el cifrado deja de bloquear la homologación (el adaptador pasaría por `kms-client-conformance.ts` y por revisión). Si no, el KMS sigue en la ruta crítica. **No se presupone la respuesta.**

---

## 5. Laboratorio local (dos VMs VirtualBox aprobadas)

**Límite técnico.** En las VMs la app corre con `next start` (`NODE_ENV=production`), así que **el runtime no procesa órdenes ni con proveedores sintéticos** (H7). Las pruebas funcionales del flujo de órdenes deben usar el **arnés del laboratorio** (`scripts/ci/pricesmart-demo/run-linux.mjs`: `next dev` en modo sandbox con MariaDB desechable), igual que el CI, o esperar a un adaptador revisado.

**No se repiten** las pruebas de instalador, respaldo, firewall, recuperación, cuentas ni aislamiento.

| # | Prueba | Valor nuevo frente al CI | Requisitos | Prioridad |
|---|---|---|---|---|
| L1 | **Prueba manual guiada de la UI de Operaciones**: bandeja PriceSmart, «Reconocer», «Ya cancelada en el TMS» / «No procede», KPI CSV/JSON, Portal del Cliente de solo consulta. Datos sintéticos del arnés | El CI no cubre la UI (H9) | Arnés del laboratorio en una VM; tras H1, repetir en modo homologación | **Alta** |
| L2 | **E2E de la bandeja en modo homologación** (después de H1) | Comprueba que Operaciones funciona **sin** banderas de laboratorio | PR de H1 | **Alta** |
| L3 | **Corte real durante el despacho de la outbox**: `kill -9` del proceso y reinicio de la VM con trabajos en *lease* | El CI prueba *lease*/*fencing* con procesos de prueba, no con un apagado real | Arnés del laboratorio, script automatizado con verificación de unicidad (1 orden = 1 solicitud) | Media |
| L4 | **Carga sostenida y cuotas** sobre el arnés: ráfagas, contador atómico, anti-repetición y `REVIEW` bajo concurrencia | Mayor duración y volumen que el CI | Arnés; métricas en archivo | Media |
| L5 | **Proxy entre VMs**: VM1 como cliente HTTPS (certificado autofirmado) hacia el nginx de VM2. Comprobar métodos permitidos, `limit_req`, tamaños, cabeceras y allowlist con una IP distinta de loopback | El CI y el laboratorio probaron solo loopback. Abrir 443 **en la red aislada de VirtualBox** requiere autorización expresa | Autorización; red *host-only*; sin exposición a Internet | Baja (útil antes de DNS/TLS) |
| L6 | **Controles faltantes de H8**: provocar una cancelación vencida y ráfagas de rechazos de la API, y verificar las alertas nuevas y el canal de aviso | Valida H8 revisado | Consultas aprobadas (toca `bundle.mjs`) | Media |

Todas con datos sintéticos, evidencias sin secretos y resultados guardados en `docs/integraciones/pricesmart/cierre-01/` (propuesta).

---

## 6. Plan de cierre

### 6.1 Secuencia
| Orden | PR / tarea | Contenido | Depende de | Criterio de aceptación | Pruebas |
|---|---|---|---|---|---|
| 1 | **#706** (M1) | D12 en el registro y paquete regenerado | — | D12 en el paquete; `decision-registry.test.ts` en verde | Unitarias |
| 1 | **#707** (B1, B2) | Pruebas portables a Windows y comentario de la outbox | — | 1183/1183 en Windows y Linux | Unitarias |
| 1 | **#705** (M2) | Laboratorio E2E también en `main` | — | El workflow corre en `push` a `main` | CI |
| 1 | **#708** (A4) | Límite persistente de intentos en los tres logins | Migración **revisada y autorizada** | Bloqueo tras N intentos; sin regresión del login | Unitarias + E2E del portal |
| 2 | **CIERRE-02: operación en homologación (H1 + H13)** | Según el [diseño](PRICESMART-CIERRE-02-DISENO.md): compuerta con modo único (laboratorio o `homologationGate`), nunca producción, identidad de BD verificada, tablas solo como fallo cerrado; permisos y empresa de la sesión; auditoría transaccional con el modo y el sandbox | 1 (#707 recomendable) + decisiones O-1 y O-2 | Criterios de §10 del diseño | Matriz unitaria, E2E en modo homologación, regresión `CR.*`/`NM.*`/`DEMO.*`, negativas y estáticas |
| 3 | **CIERRE-03: neutralizar `lab-demo` (H2)** | Mover la vinculación y la operación a un módulo neutral, sin cambiar el comportamiento | 2 | Diff sin cambios lógicos; pruebas estáticas de aislamiento actualizadas; E2E idénticos | Todo el CI de PriceSmart |
| 3 | **CIERRE-04: controles que faltan de H8 + gestión de H14** (con autorización) | (a) Solo lo que falta de H8: consulta y alerta de cancelaciones sin resolver por antigüedad (con `SELECT` de columnas acotadas para `monitor`), umbral de `quota_peak` y métrica de rechazos y errores de la API. Todo **en `bundle.mjs`**, sin duplicar `monitoreo.mjs`. (b) **H14**: gestión administrativa **restringida** de las vinculaciones sin empresa asignada (ver H14). **No** se muestran en la bandeja de ninguna empresa | 2 + **autorización** (aprovisionamiento del PR #709; y, para H14, decisión sobre el rol administrativo) | Prueba de deriva de privilegios en verde; alertas comprobadas; H14 sin fuga entre empresas | Unitarias + E2E de provisión + L6; para H14, E2E de aislamiento multiempresa |
| 3 | **CIERRE-05: pruebas de UI (H9) y CI del portal (H3)** | Pruebas de `pricesmart-bandeja-ui.ts` y DOM de la bandeja; rutas del Portal del Cliente en el CI | 2 | Cobertura de botones y estados; el CI ejecuta las pruebas del portal | Unitarias/DOM |
| 4 | **Laboratorio L1–L4 (y L6)** | Pruebas de §5 | 2–5 | Evidencias versionadas, sin secretos | Manual guiada + scripts |
| 5 | **Documentación de cierre interno** | Actualizar `CIERRE-INTERNO-FINAL.md`, `api24/MATRIZ-REQUISITOS.md` y el informe de readiness | 2–4 | Estados coherentes con el código | Revisión |
| ∥ | **Paquete de preguntas a PriceSmart** (después de #706) | Enviar D02, D06 (incl. D06-7), D08, D09, D12, D13, referencia del club, IP de origen y canal KPI | #706 | Enviado por el responsable de la relación (fuera del repositorio) | — |
| ∥ | **D-INT-1** | Decisión sobre la [propuesta](PRICESMART-D-INT-1-PROPUESTA-CIFRADO-LOCAL.md); si se aprueba, la implementa **CIERRE-06** (adaptador `LAB` revisado, después de CIERRE-02) | — | Decisión registrada con sus 5 respuestas | — |
| ∥ | **Canal de aviso de alertas** | Decisión operativa: a quién y por qué medio llegan las alertas del sandbox | — | Decisión registrada | — |
| ∥ | **Infraestructura** | VM gratuita (`PRIMERA-INSTALACION.md`), dominio y TLS | Aprobación | Según el procedimiento del PR #709 | V1–V10 |

Los marcados **1** son independientes entre sí. **CIERRE-03, 04 y 05** pueden ir en paralelo una vez mergeado CIERRE-02, siempre que no toquen los mismos archivos (03 mueve archivos; conviene mergearlo primero o rebasar 04/05 sobre él).

**Fuera del plan (requieren respuesta externa):** el adaptador D02, la carga del diccionario D06, la ratificación de D08/D09/D12, la integración KMS y las notificaciones salientes si D12 las exige.

### 6.2 Condiciones para declarar «lista para homologación»
1. #705–#708 mergeados y CI de PriceSmart en verde **sobre `main`**.
2. CIERRE-02 a 05 mergeados; L1–L4 con evidencia.
3. D02 y D06 **confirmados por escrito** por PriceSmart; adaptador del verificador y diccionario cargados y revisados.
4. D08, D09 y D12 ratificados (o aceptados como provisionales **por escrito** para la homologación).
5. Cifrado resuelto (KMS revisado o D-INT-1 aprobado).
6. Sandbox instalado en una VM real con `PRIMERA-INSTALACION.md` (GO de V1–V10), con DNS, TLS y allowlist.
7. Aprobación humana de exposición (`evaluateSandboxExposure`) y del cambio de `PRICESMART_RUNTIME_MODE`.

Hasta cumplir 3–7, la integración queda en **«cierre interno completo, pendiente de PriceSmart e infraestructura»**, con runtime `DISABLED` e interruptor OFF.

---

## 7. Restricciones respetadas en esta auditoría
- Sin cambios de código ni del instalador del PR #709.
- No se tocaron CB2, Milenium, Canecas ni Programación.
- Sin SQL, merge, despliegue, activación ni recursos contratados.
- No se creó ningún worktree nuevo: se reutilizó el del PR #709, ya mergeado, sin duplicar dependencias.
- No se inventaron respuestas ni contratos de PriceSmart: todo lo «provisional» o «propuesto» se cita como tal desde el repositorio.

---

## 8. Registro de revisiones
**Revisión 2 (2026-12-01)**, tras la revisión independiente del informe y de los PR #705–#708:
- **H8 corregido.** El monitoreo del PR #709 ya tenía 7 indicadores y 4 alertas de negocio. Se separan indicadores existentes, alertas existentes y controles realmente faltantes, y se baja la gravedad a *baja*. No se duplica el monitoreo.
- **H6 precisado.** #707 omite legítimamente la prueba POSIX en Windows y corrige el separador, pero no el *timeout*. El resultado esperado en Windows es 1182 OK + 1 omitida, no 1183/1183.
- **D06-7.** Se corrige la afirmación de que D12 era el único requisito externo que podía añadir desarrollo: D06-7 (modificación de órdenes) también puede.
- **Nuevo H13.** El reconocimiento se audita fuera de la transacción.
- **Nuevos documentos** (solo diseño, sin implementar): [PRICESMART-CIERRE-02-DISENO.md](PRICESMART-CIERRE-02-DISENO.md) y [PRICESMART-D-INT-1-PROPUESTA-CIFRADO-LOCAL.md](PRICESMART-D-INT-1-PROPUESTA-CIFRADO-LOCAL.md).

**Revisión 3 (2026-12-01)**, durante CIERRE-02 (PR #715):
- **Nuevo H14**, asignado a **CIERRE-04**. Ver la tabla de hallazgos y §6.1.
- **CIERRE-02 y el host real.** La compuerta de #715 exige para las escrituras un **indicador positivo** de restauración publicado por root. El instalador del PR #709 aún no lo publica, así que en el host real las escrituras quedan bloqueadas (fallo cerrado) y solo funciona la lectura. **CIERRE-02 no se declara funcionalmente completo en el host real** hasta autorizar e implementar la propuesta `PRICESMART-CIERRE-02-INDICADOR-RESTAURACION.md` (en el PR #715).

