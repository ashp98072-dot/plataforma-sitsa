# Fuente fiscal individual: propuesta y alcance del laboratorio

ANT-39 y ANT-40 siguen abiertos. El laboratorio no es una fuente operativa de autorizaciones.

## Componentes existentes

`cont_fiscal_autorizacion_lab` identifica una asignación por empresa, entidad y usuario; guarda vigencia, actor y fecha de actualización. Su clave y la clave foránea de entidad delimitan el ámbito. `cont_fiscal_autoridad_lab` identifica quién puede administrar asignaciones por empresa. `asignarFiscalLab` valida autoridad explícita, modifica la asignación y registra antes, después, actor y motivo en auditoría dentro de la misma transacción. `fiscal-lab` permite asignar y revocar en el laboratorio. La lectura mantiene un bloqueo hasta finalizar la transacción; no concede privilegio por ser administrador. Desde este cambio también requiere usuario activo, pertenencia a la empresa y entidad activa.

El contrato `autorizacionFiscalPreparada` deniega si no recibe evidencia vigente, ratificada y del ámbito exacto. No está conectado a una fuente operativa. Las tablas anteriores tienen nombres y controles de laboratorio, y no deben usarse como registro operativo por simple cambio de nombre o bandera.

## Propuesta operativa

Crear una migración versionada revisable para registros independientes de autoridad administrativa y autorización individual, con claves y referencias por empresa, entidad y usuario, vigencia, actor y marca temporal. Conservar eventos inmutables de concesión y revocación con motivo y actor, escritos en la misma transacción que el estado. Reutilizar la interfaz administrativa y el contrato de lectura, pero proporcionar un adaptador operativo explícito y mantener cerrado por defecto si la fuente o el ámbito no pueden verificarse. Cada lectura protegida debe mantener el bloqueo de autorización durante su consulta; la revocación debe serializarse con ella. No habilitar rutas que no puedan identificar inequívocamente la entidad de cada dato, ni agregar montos de entidades no autorizadas.

Antes de activar la fuente se requiere definir la autoridad inicial y su procedimiento de alta y sustitución, incluidos los controles contra autoasignación y la recuperación ante ausencia de autoridades. Recomendación: designación explícita por empresa, registrada y auditada, sin privilegio automático de administrador; aprobación de Contabilidad y Seguridad para el procedimiento. También hay que resolver el vínculo verificable entre cada viaje heredado y su entidad fiscal. Sin ese vínculo no es seguro aplicar la autorización a las seis lecturas contenidas.

## Validación pendiente

Se requieren pruebas reales de concesión y revocación concurrentes, usuarios administradores, baja y desvinculación, dos empresas y entidades, fallos de auditoría, ausencia de tabla, y protección de JSON, filtros, agregaciones, PDF y Excel. Las contenciones permanecen hasta acreditar cada sustitución y sus consumidores. Este diseño no autoriza migraciones ni cambios de permisos productivos.
