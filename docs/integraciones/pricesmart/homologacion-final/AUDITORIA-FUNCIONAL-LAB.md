# PriceSmart — auditoría funcional del laboratorio local (hallazgos PS-H01…H08)

Estado: **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE** donde se indica en el informe de entrega; no está **APROBADO PARA PRODUCCIÓN**. Todo ocurre con datos ficticios; el runtime sigue DISABLED y el interruptor OFF.
No modifica el contrato externo pendiente de PriceSmart (D02, D06, D07, D08, D09, D12, D13).

## Causa raíz y corrección

| Hallazgo | Causa raíz | Corrección |
|---|---|---|
| PS-H01 | `core.autocrlf=true` (Git en Windows) convertía `engine-manifest.json`, que se verifica **byte a byte** (SHA-256 `0ed5810b…49ab`). `git status` no lo detecta porque Git normaliza al comparar. | `.gitattributes`: `engine-manifest.json -text` y LF fijo para `scripts/ci/pricesmart-*`, `docs/integraciones/pricesmart` e `infra/pricesmart-sandbox`. El instalador clona con `core.autocrlf=false`, fija la configuración **local** del clon, verifica el hash real y, si difiere, restaura el archivo desde Git sin conversión y vuelve a verificar. El hash esperado no se tocó. |
| PS-H02 | **Defecto real de navegación**: el menú lateral no tenía ninguna entrada hacia «Solicitudes de clientes» (solo por URL). No era un tema de permisos ni de empresa. | Entrada «Solicitudes de clientes» con la misma audiencia que la lectura de la bandeja en el servidor (`requireTenantProgramacionOTms`: permiso de Programación **o** TMS, módulo TMS, nunca el Piloto). No concede permisos. |
| PS-H03/H04 | «Vehículo solicitado por el cliente» es el **tipo/categoría** de vehículo (catálogo `tms_cotizacion_costeo_perfiles` por empresa), no el vehículo físico. La semilla del laboratorio no creaba ningún perfil. | Semilla ficticia de 3 tipos por empresa. La interfaz avisa cuando el catálogo está vacío. PriceSmart **no** envía placa ni piloto: Mónaco los asigna en Programación. |
| PS-H05 | No es una incoherencia: `processingStatus` se **deriva del estado de recepción del pedido** (`RECEIVED→PENDING`, `CANCELLED→CANCELLED`, cualquier otro→`PAUSED`); no describe el avance en el TMS. | Documentado abajo; sin cambios de contrato. |
| PS-H06 | El detalle de la solicitud no consultaba el origen PriceSmart. | Aviso `aviso-cancelacion-pendiente` y botón «Programar viaje» bloqueado mientras la cancelación no esté resuelta. |
| PS-H07 | Ninguna guarda de servidor: solo la interfaz podía (no) ofrecer el botón. | Guarda **dentro de la transacción** de `programarSolicitud`: bloquea la fila del vínculo (`FOR UPDATE`, la misma que bloquea el registro de la cancelación) y responde 409 si hay cancelación pedida sin resolver. Carrera cancelación/programación serializada. |
| PS-H08 | La bandeja calculaba «pendiente» como `no resuelta Y la solicitud no está RECHAZADA/CANCELADA`: al rechazar, la alerta desaparecía («Sin alertas») aunque no había resolución registrada, y el GET seguía diciendo `resolution: PENDING`. | «Pendiente» = pedida y sin resolución, **sin importar el estado de la solicitud**. Rechazar una solicitud con cancelación pendiente registra la resolución `EXECUTED` (operador de la sesión, fecha, motivo, auditoría; idempotente). Si ese registro fallara, la cancelación sigue visible y se resuelve a mano. |

## Semántica de los campos del GET de estado (propuesta de laboratorio, `labProposal: true`)

| Campo | Significado |
|---|---|
| `provisionalStatus` | Estado de **recepción** del pedido en la integración: `RECEIVED`, `CANCELLATION_REQUESTED`, `CANCELLED`. Cambia con los POST de PriceSmart (orden, cancelación). |
| `processingStatus` | Derivado de `provisionalStatus` (ver arriba). `PENDING` con `proposedStatus: IN_REVIEW` es **coherente**: la orden fue recibida y sigue vigente; la revisión ocurre en el TMS. No significa «sin procesar». |
| `proposedStatus` | Proyección **propuesta** del estado del TMS (`RECEIVED`, `IN_REVIEW`, `SCHEDULED`, `LOADED`, `IN_TRANSIT`, `UNLOADED_UNCONFIRMED`, `CLOSED_ADMINISTRATIVE`, `REJECTED`, `CANCELLED`, `REVIEW_REQUIRED`). Ninguno confirma entrega. |
| `confirmsDelivery` | Siempre `false` (D13 pendiente). La evidencia interna de ejecución del TMS (`tms.deliveryEvidence`) es informativa y no se publica como confirmación. |
| `tms.requestState` / `tms.scheduled` | Estado de la solicitud en el TMS y si ya tiene viaje. |
| `cancellation.assessment` | Qué puede hacerse hoy según el TMS (`STAFF_REJECTION_BEFORE_SCHEDULING`, `OPERATIONS_MAY_CANCEL_PLAN`, `BLOCKED_IN_EXECUTION`, `BLOCKED_COMPLETED`, `ALREADY_CANCELLED`, `ALREADY_TERMINAL`, `REVIEW_REQUIRED`). `automatic` es siempre `false`. |
| `cancellation.resolution` | `PENDING` hasta que una **persona** de Operaciones la resuelve: `EXECUTED` (el TMS ya la refleja; también al rechazar la solicitud) o `NOT_EXECUTED` (no procede, con nota). Quién y cuándo se guardan internamente y **no** se exponen a PriceSmart. |

## Actualizar el laboratorio existente sin repetir `npm ci` ni descargar MariaDB

1. Con los scripts **actuales**, apagar el laboratorio en marcha (`detener-laboratorio.ps1`) y confirmar que dice «apagado y limpio».
2. Reemplazar los tres archivos de `herramientas\` por los nuevos.
3. Ejecutar `iniciar-laboratorio.ps1`. Reutiliza el clon, `node_modules` (si `package.json`/`package-lock.json` no cambiaron), el motor MariaDB ya copiado y la caché npm; hace `fetch` y `checkout` del SHA nuevo, verifica `engine-manifest.json` y arranca una base **nueva** (la base del laboratorio es efímera; no se conserva nada).

## API-14 — esquema operativo del laboratorio (PS-H09 … PS-H12)

Estado: **IMPLEMENTADO**; **VERIFICADO TÉCNICAMENTE** en CI (MariaDB 11.8.9 desechable); **PROBADO** solo donde se indica; **no** APROBADO PARA PRODUCCIÓN. Sin cambios en el contrato externo; D13 sigue pendiente (`confirmsDelivery` siempre `false`).

| Hallazgo | Causa raíz (verificada contra el repositorio) | Corrección |
|---|---|---|
| PS-H10 / PS-H11 | El laboratorio solo aplicaba `sql/migrate-2026-*.sql`. Las columnas de `tms_viaticos` que producción **ya tiene** (liquidación estructurada, rechazo, snapshot bancario) y la tabla `firmas_electronicas` viven en `sql/propuesta-2026-08-*.sql` (marcados *APLICADA MANUALMENTE*). Faltaban **8** columnas, no 2: `gastos_comprobados`, `reintegro`, `rechazado_por`, `rechazado_en`, `motivo_rechazo`, `pago_banco`, `pago_cuenta_bancaria`, `pago_tipo_cuenta`. | `scripts/ci/pricesmart-demo/esquema-operativo.mjs` aplica esos **mismos archivos** (solo `ALTER TABLE … ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`; se comprueba por código que están marcados como aplicados y que son aditivos) y audita **cada** columna `v.<col>` que lee `viaticos.ts` contra la tabla real. No se inventó SQL ni se quitó ninguna validación. |
| PS-H09 | (1) El divisor de sentencias del laboratorio no entiende `DELIMITER`: de `migrate-2026-11-flota-identidad-fisica.sql` se creaban las 4 tablas pero **ninguno** de los 15 triggers → estado `PARCIAL` → Flota respondía 503 → el catálogo quedaba sin unidades. (2) Los triggers `fifv_identidad`/`fifm_*` leen `flota_vehiculos.tipo_propiedad`, `empresa_propietaria_id`, `propietario_externo`, que crea `scripts/flota-propiedad-02-expand.sql` (prerrequisito de la propia migración) y el laboratorio tampoco tenía: sin ellas, **cada UPDATE** de `flota_vehiculos` fallaba. | Se aplica ese ALTER (único, sin modificar, solo si las columnas faltan) y la migración real con un divisor que respeta `DELIMITER`. Se verifica con el criterio del código (`estadoEsquemaFisico`: 4 tablas InnoDB + las 15 guardas leídas del propio fuente). **Las guardas no se desactivan.** La bandera `FLOTA_PROPIEDAD_EXTERNA` no se toca. Unidades físicas ficticias (3 por empresa, `LAB-A-*` / `LAB-B-*`), activas y sin identidad propuesta, vinculadas a Flota de su empresa. |
| PS-H12 | Ver abajo (investigado, **no modificado**). | — |

### PS-H12 — observaciones (no se cambió ningún comportamiento)

- **Indicador «1 Issue» de Next.js:** no reproducible en el CI (Chrome headless): bandeja, detalle y Programación del plan no registran ningún `console.error/warning` ni `pageerror`. Hipótesis **no probada**: en Windows el indicador contó los errores 500 de viáticos (PS-H10/H11), que ya no ocurren. Si reaparece tras actualizar, pegar el texto del indicador.
- **Hora de salida 08:00:** la integración **no** inventa la hora (`tms_planes_viaje.hora_carga` queda `NULL` cuando la orden de PriceSmart no la trae; comprobado en CI). El `08:00` es el valor inicial del formulario de Programación (`plan-form.tsx`: `plan?.hora_carga?.slice(0,5) ?? "08:00"`) y se aplica también al **editar** un plan sin hora. Riesgo: si el operador guarda sin tocarla, ese 08:00 pasaría a persistirse como si fuera un dato. **Decisión funcional pendiente** (mostrar vacío, o avisar). No se modificó.
- **«Sin coincidencia exacta» de cliente:** el texto lo produce `ClienteSearch` (modo local) cuando el `cliente_id` del plan no está en el catálogo activo cargado. Con el cliente del laboratorio (activo y presente) **no aparece** en el CI. Causa más probable de lo visto en Windows: el catálogo aún cargando o un cliente inactivo; **no confirmado**.

## Limitaciones y observaciones (pendientes reales)

- **Colaterales no probados de extremo a extremo:** la **llegada** del piloto (exige geocerca registrada), el **cierre** administrativo del viaje, y autorizar/entregar/liquidar viáticos no se ejercitaron; solo se verificó que se **leen** sin 500 y que **no** se genera ningún fondo ni desembolso al asignar.
- **«En ruta»** solo ocurre desde el portal del piloto (probado con un piloto ficticio propio); el PATCH de planes no lo acepta (regla existente).
- **Observación de seguridad/aislamiento (no se cambió):** `PATCH /tms/planes` con una `placa` que no existe en la flota de la empresa **crea** una unidad TMS sin vínculo de Flota **en esa misma empresa** (comportamiento existente). No lee ni modifica datos de otra empresa (comprobado), pero no valida contra Flota; se reporta para decidir.
- **Otros módulos:** muchas migraciones con `DELIMITER`/procedimientos (combustibles, contabilidad, canecas…) siguen sin aplicarse en este laboratorio (informativo en el log); no son necesarias para PriceSmart y no se tocaron.
- **D13 (confirmación de entrega)** sigue pendiente: la evidencia interna del portal no se publica como confirmación.
- El workflow «E2E dorado — base anterior» (`pricesmart-golden-baseline.yml`) ya fallaba antes de este trabajo (falta copiar `golden-match` a la base). No se tocó.
