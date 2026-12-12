# REP-SEM-08-01 — Adaptación de Reportes Semanales al protocolo fiscal común (Milenium)

Referencia (solo lectura): `docs/MIL-CONT-07A/COORDINACION-REPORTES-CHECKPOINT.md` de Milenium en `71ade2ac5eeaa4138f5401d1937bfac7901eabc3`. Ese documento está marcado «desarrollo incompleto; A+B1 NO APROBADO». Este documento **no** implementa otro proveedor fiscal ni duplica `autorizarFiscalB1Tx`, `autorizarViajeFiscalTx` ni `asignarEntidadFiscalViajeTx`: prepara a Reportes para consumirlos con contratos y pruebas **sintéticas**, y conserva la denegación por defecto (`NO_INTEGRADO`).

## 1. Protocolo y hallazgo
Orden común acordado en el punto de control: (1) permiso y autorización fiscal vivos en la misma transacción; (2) bloquear **todos los viajes** (`tms_planes_viaje … FOR UPDATE`) en orden ascendente de id; (3) bloquear cabeceras (reporte/factura) en orden determinista; (4) líneas y vínculos, releyendo bajo bloqueo; candidatos leídos sin bloqueo se **revalidan** tras bloquear (si cambian: rollback y reintento acotado); (5) mantener el bloqueo hasta escribir y confirmar. Nunca cabecera antes que viaje.

Hallazgo confirmado: F3/F4 (ya acreditados) bloquean la **cabecera primero** (`cargarParaModificar`, `FOR UPDATE`) y los viajes después, solo en modo compartido (`LOCK IN SHARE MODE`). Mezclado con un llamador viaje→cabecera, puede producir deadlock (InnoDB elige víctima; `transaccion` reintenta ×2 en 1213/1020) o, peor, una lectura fiscal sobre un viaje no serializado.

## 2. Qué ya hace F6 (implementado)
`aprobacion.ts › adquirirEnOrdenComun` (usado por **enviar, devolver, aprobar, anular y autorizar ajustes**): lee candidatos sin bloqueo → permisos y `autorizadoTx` (transaccional) → bloquea los viajes del reporte `FOR UPDATE` ordenados por id → bloquea la cabecera → revalida entidad, estado y conjunto de viajes (si cambian, `ReintentoProtocolo`: rollback y hasta 2 reintentos; luego `CONFLICTO_CONCURRENCIA`). La atribución fiscal se lee (puerto `atribucionViajesTx`) **después** de tener los viajes bloqueados. Es el único punto a reemplazar por el helper definitivo de Codex.

Pruebas sintéticas (MariaDB, proveedor `rep_lab_fiscal_*`): ORDEN (la cabecera sigue libre mientras la operación espera un viaje, `NOWAIT`), RECLASIFICACIÓN concurrente (viaje→atribución de Codex: la aprobación espera y ve `ENTIDAD_INCOMPATIBLE`), SIN DEADLOCK con llamador viaje→cabecera, CRUCE con retirar viajes (F3) sin 500 ni estados a medias, ANULAR serializado con un bloqueo externo del viaje. Mutaciones Q40/Q41 detectan quitar el bloqueo de viajes o su orden.

## 3. Operaciones que requieren adaptación (pendientes; no se modificó código acreditado sin autorización)
| Operación | Archivo | Orden actual | Adaptación necesaria |
|---|---|---|---|
| Crear borrador | `borradores.ts › crearBorrador` | plantilla → (reemplazo: cabecera original `FOR UPDATE`) → viajes `SHARE` → inserta cabecera y líneas | bloquear viajes `FOR UPDATE` ordenados **antes** de cualquier cabecera (incl. la del original en un reemplazo); validar atribución/entidad por el helper común antes de insertar líneas |
| Incorporar viajes | `incorporarViajes` | cabecera `FOR UPDATE` → viajes `SHARE` | los ids vienen del cliente: bloquear viajes `FOR UPDATE` ascendente y después la cabecera; validar entidad fiscal del viaje = entidad del reporte (hoy no se valida) |
| Retirar viajes | `retirarLineas` | cabecera → líneas | candidatos de líneas sin bloqueo → viajes → cabecera → revalidar |
| Editar período | `editarPeriodo` | cabecera → viajes (revalidación) | idem; los viajes del período se descubren: leer candidatos, bloquear, revalidar el conjunto |
| Calcular / corregir importes | `economia.ts` | cabecera → líneas | los ajustes de monto, cortesías, moneda y km/tamaño no cambian la atribución, pero deben ejecutarse bajo el mismo orden para no cruzarse con una reclasificación; bloquear viajes de la línea primero |
| Exportar | `exportacion.ts` | lectura `LOCK IN SHARE MODE` de cabecera | solo lectura; sin cambio salvo exigir estado/huella íntegros |
| Reemplazo tras anulación | `aprobacion.ts › crearReemplazo` | cabecera original → `crearBorrador` | hereda lo de «Crear borrador» |
| **F7** facturar desde aprobado | (no implementada) | — | nacerá con el protocolo: autorización → viajes `FOR UPDATE` → reporte → factura/vínculos → revalidar hash y atribución; vínculos reporte↔factura (`rep_linea_facturas`/`rep_reporte_facturas`) y `fact_factura_viajes.UNIQUE(plan_id)` como defensa final |

Además, la **reclasificación fiscal** de Codex debe rechazar (bajo su bloqueo de viaje) si el viaje tiene línea vigente en un reporte EN_REVISION/APROBADO o vínculo de factura; hoy Reportes solo detecta el cambio a posteriori (huella DIFIERE / `ENTIDAD_INCOMPATIBLE`). Falta o esquema incompleto de tablas fiscales ⇒ desconocido: **falla cerrado**.

## 4. Pruebas de concurrencia cruzada pendientes (cuando exista el helper publicado y validado)
Aprobar ‖ reclasificar (ambos órdenes de llegada); anular ‖ asignar entidad inicial; incorporar ‖ reclasificar; crear borrador ‖ reclasificar; facturar (F7) ‖ anular; revocación de permiso en cada transacción; reintentos por deadlock con 3+ participantes; rollback sin vínculos huérfanos; todo en MariaDB 11.8.9.

## 5. Cambios necesarios para F7
Importes diferenciados (servicio aprobado / base / IVA / total) — ver `REP-SEM-07-01 §5`; adquisición en orden común; solo **borradores** de factura; verificación de huella y atribución dentro de la misma transacción; idempotencia (empresa, clave); no se implementa hasta publicar y validar el helper de Codex y cerrar F6.

## 6. Actualización tras el SHA `907bf7d8` de Codex (helper `conTransaccionFiscal` + primer consumidor)
Autorizado por la coordinación: se adaptaron **todas** las operaciones de escritura de Reportes al orden compartido sin crear otro proveedor ni otro helper (`protocolo-viajes.ts` solo ordena bloqueos de Programación y consulta el puerto `ProveedorFiscalTx`):

| Operación | Ahora |
|---|---|
| Crear (y reemplazo) | viajes `FOR UPDATE` ascendente → (cabecera del original) → elegibilidad **+ atribución fiscal bajo bloqueo**: sin atribución ⇒ `ATRIBUCION_PENDIENTE`, otra entidad ⇒ `ENTIDAD_INCOMPATIBLE` (`VIAJES_NO_ELEGIBLES`, no se crea nada) |
| Incorporar | viajes → cabecera → elegibilidad + atribución (mismas reglas) |
| Retirar | candidatos sin bloqueo → viajes → cabecera |
| Editar período | candidatos → viajes → cabecera → revalidar conjunto (si cambió ⇒ `CONFLICTO_CONCURRENCIA`) |
| Calcular / corregir importes | candidatos → viajes → cabecera → revalidar (reintento ×2) |
| Enviar, devolver, aprobar, anular, autorizar ajustes (F6) | autorización viva → viajes → cabecera → revalidar |

El actor HTTP de escritura lleva `fiscal` = proveedor de producción (**bloqueado**, `NO_INTEGRADO`): hasta la integración real ningún viaje es elegible. Comprobación de empresa/cliente: los viajes se leen con `empresa_id` y `cliente_id` del reporte (otro cliente/empresa ⇒ `NO_ENCONTRADO`).

Pruebas (MariaDB, proveedor sintético): atribución en crear/incorporar (pendiente, incompatible, correcta, proveedor bloqueado), **reclasificación vs incorporar y vs crear** (el viaje bloqueado por la reclasificación hace esperar; al confirmarse se ve la nueva entidad y se rechaza), orden con la cabecera libre (`NOWAIT`) en retirar/período/economía/incorporar/aprobar/anular, cruce con retirar sin 500. Mutaciones Q40, Q43–Q49, Q58 detectadas.

**Pendiente (con Codex)**: reemplazar el cuerpo transaccional de estas operaciones por `conTransaccionFiscal` (hoy cada servicio abre su transacción con el mismo orden de bloqueos); prueba conjunta contra MariaDB 11.8.9 con ambos esquemas reales (ver rama de integración); la carrera inversa (Reportes mantiene el viaje y la reclasificación espera) depende de que la reclasificación use el mismo bloqueo, que ya hace `asignarEntidadFiscalViaje`.
