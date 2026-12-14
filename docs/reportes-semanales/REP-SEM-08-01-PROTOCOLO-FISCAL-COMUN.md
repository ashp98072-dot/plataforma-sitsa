# REP-SEM-08-01 — Protocolo fiscal común con Milenium: estado vigente (REP-SEM-09)

Este documento **reemplaza** las versiones anteriores (que describían un diseño previo y operaciones «pendientes de adaptar»). Describe lo que el código hace hoy en la rama de integración `claude/reportes-integracion-milenium`.

Referencias exactas (solo lectura; la rama de Codex no se modifica): Milenium `c560c73dbd6a917a83d8577ce4edc329a0adb939` (contratos `MIL-FISCAL-TX-01A.md`, `MIL-FISCAL-ESTADO-BLOQUEO.md`, `MIL-FISCAL-TX-01B-ESTADO.md`); Reportes `1db1b880…` + los cambios de REP-SEM-09 de esta rama. **A+B1 sigue NO APROBADO y la producción sigue denegada** (el proveedor de producción es `proveedorFiscalBloqueado`; el adaptador de Milenium solo existe en laboratorio y no está conectado a `resolverProveedorFiscal`).

## 1. Orden común de bloqueo (único, vigente)
En la misma conexión y transacción: **(1)** autorización fiscal viva (`autorizarFiscalB1Tx`, `FOR UPDATE` de la asignación) → **(2)** estado del módulo Reportes (`bloquearEstadoReportesFiscalTx`, `FOR UPDATE`; solo opera `HABILITADO`; ausente, inválido o esquema incompleto ⇒ falla cerrada) → **(3)** viajes `tms_planes_viaje FOR UPDATE` por id ascendente → **(4)** vínculos cliente-entidad → **(5)** cabeceras (facturas, luego reportes) por id → **(6)** `fact_factura_viajes` → **(7)** `rep_reporte_lineas` por viaje → **(8)** `rep_linea_facturas` → revalidación y escritura → commit/rollback. Los candidatos leídos sin bloqueo se **revalidan** tras bloquear; si cambiaron ⇒ `ReintentoProtocolo` (rollback y hasta 2 reintentos; luego `CONFLICTO_CONCURRENCIA`). Nunca cabecera antes que viaje.

## 2. Cómo lo aplica Reportes
`protocolo-viajes.ts › viaFiscal` es el único punto de enchufe. Si el proveedor ofrece `conTransaccion` (adaptador de laboratorio ⇒ `conTransaccionFiscal` de Codex) la operación corre **dentro de esa transacción** (una conexión, sin anidar, sin abrir otra): los viajes candidatos se leen antes con una conexión propia que se libera, el sondeo del modelo se hace antes (la conexión del helper solo admite SELECT/INSERT/UPDATE/DELETE sin `;` ni comentarios) y el cuerpo revalida bajo bloqueo. Sin esa capacidad (pruebas unitarias/sintéticas) se usa la transacción propia con los mismos pasos y el mismo orden.

| Operación | Acción fiscal | Orden |
|---|---|---|
| Crear (y reemplazo) | gestión | viajes → elegibilidad + **atribución bajo bloqueo** → inserta |
| Incorporar | gestión | viajes → cabecera → elegibilidad + atribución |
| Retirar / editar período | gestión | candidatos → viajes → cabecera → revalidar conjunto |
| Calcular / corregir importes | gestión | candidatos → viajes → cabecera → revalidar |
| Enviar | gestión | autorización → estado → viajes → cabecera → revalidar |
| Devolver, aprobar, anular, autorizar ajustes | aprobación | ídem |
| Exportar | (lectura) | verifica huella e integridad para quitar PRELIMINAR (§4) |
| F7 (no implementada) | — | nacerá con este mismo orden; solo **borradores** de factura |

Atribución bajo bloqueo (`rechazosDeAtribucion`): sin atribución ⇒ `ATRIBUCION_PENDIENTE`; otra entidad ⇒ `ENTIDAD_INCOMPATIBLE`; **sin proveedor fiscal ⇒ `PROVEEDOR_FISCAL_AUSENTE` (rechaza todo)**. `estadoModuloTx` es obligatorio del puerto: sin proveedor, o con el de producción, no se opera.

## 3. Reclasificación (Codex) y Reportes
`asignarEntidadFiscalViaje` rechaza (409) reclasificar un viaje con línea vigente de Reportes o vínculo de factura; una reclasificación en curso retiene el viaje y hace esperar a Reportes, que al continuar ve la entidad nueva y rechaza (`ENTIDAD_INCOMPATIBLE`). Tras **anular**, las líneas se liberan y la reclasificación vuelve a ser posible. Probado en ambos órdenes (§6).

## 4. Aviso PRELIMINAR
Solo desaparece en un reporte **APROBADO cuya huella e integridad se verifican en ese momento** (`aprobacionVerificada`: recalcula contenido, atribución fiscal y configuración y los compara con lo aprobado). Aprobado sin verificar (huella distinta, sin proveedor, error) ⇒ sigue PRELIMINAR en el Excel y en la pantalla, que además indica «no lo uses para facturar».

## 5. Inmutabilidad en la base (triggers `08-002`)
Los triggers de líneas y economía leen el estado del reporte con `LOCK IN SHARE MODE`: una modificación directa concurrente con una aprobación/anulación **espera** y, al confirmarse esta, es rechazada (`REP_INMUTABLE`). Las operaciones de la aplicación ya retienen la cabecera (compatible). **Limitación residual**: el SQL directo toma primero la fila de la línea y luego la cabecera (orden inverso al protocolo; un disparador no puede cambiarlo), de modo que frente a una operación de la aplicación puede haber un interbloqueo que InnoDB resuelve abortando una de las dos (la aplicación reintenta de forma acotada y falla cerrada; nunca queda un estado a medias).

## 6. Pruebas (MariaDB desechable, esquemas reales + helper real de Codex)
`integracion-milenium.db.test.ts` (5) e `integracion-milenium-aprobacion.db.test.ts` (7): flujo enviar→aprobar→anular con huella verificada; reclasificación vs crear/incorporar/aprobar/anular en ambos órdenes; 409 de Codex con línea vigente; revocación de autorización (previa y concurrente); transiciones del estado del módulo (deshabilitado, fila ausente, restablecido; la transición administrativa espera a la operación); rollback a mitad de aprobar (trigger de fallo) sin residuo; integridad económica (total = suma de líneas, huella recalculada); dos aprobaciones simultáneas ⇒ una; modificación directa concurrente rechazada. Además `aprobacion.db.test.ts` (inmutabilidad concurrente con los triggers). Las mutaciones del código de aplicación (226 + las de REP-SEM-09) se ejecutan en CI con MariaDB 11.8.9.

## 7. Pendiente
Ratificación administrativa de la segregación de funciones; proveedor fiscal real y su aprobación (A+B1); IVA configurable por Contabilidad para F7; aplicar `08-001`/`08-002` y las migraciones de Milenium a una base real (autorización explícita); acreditar los escritores de **Facturación** con el helper compartido (Codex).
