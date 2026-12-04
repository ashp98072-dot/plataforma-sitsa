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

## Limitaciones conocidas del laboratorio (pendientes reales)

- **Asignación de unidad y piloto desde Programación**: en el laboratorio el esquema de «identidad física» de Flota queda **parcial** (sus migraciones no se aplican en MariaDB 11.8.9). Crear/resolver una unidad responde 503 y `PATCH /tms/planes` con piloto respondió 500 en el CI. La prueba `RA.5` está registrada como `todo`; **no se simuló**. Hasta completar el esquema de Flota en el laboratorio, el viaje se programa y pasa a «Cargado», pero no se le asigna unidad ni piloto.
- **«En ruta» y «Descargado»** solo ocurren desde el portal del piloto; el PATCH de planes no los acepta (regla existente).
- **D13 (confirmación de entrega)** sigue pendiente: `confirmsDelivery` es siempre `false`.
- El workflow «E2E dorado — base anterior» (`pricesmart-golden-baseline.yml`) ya fallaba antes de este trabajo: falta copiar `golden-match` a la base. No se tocó.
