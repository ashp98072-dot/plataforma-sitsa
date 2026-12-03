# MIL-CONT-04 — decisiones para piloto y auditoría de permisos

Documento de preparación; no autoriza permisos, rutas, migraciones ni uso operativo. La rama es sintética y debe auditarse antes de habilitarla.

## Permisos existentes: evidencia y propuesta

[`requireComprasRequerimientos`](../src/lib/compras/acceso.ts#L30) combina tenant, acceso de empresa, módulo TMS y matriz de Compras. [`requireComprasAutorizar`](../src/lib/compras/acceso.ts#L51) tiene excepción explícita para Admin. [`permisosEfectivos`](../src/lib/permisos.ts#L59) produce defaults para Admin, puede adaptar permisos heredados y se deduplica con `cache` de React. La lectura persistida usa `usuario_modulo` global por usuario (`empresa_id IS NULL`), no prueba una concesión individual de recepción por empresa; ante ciertos errores vuelve a lectura legacy o vacío. [`tienePermiso`](../src/lib/permisos-shared.ts#L908) puede inferir lectura desde otras acciones en matrices antiguas. [`guardarPermisosUsuario`](../src/lib/permisos.ts#L111) borra y reinserta la matriz global en una transacción. El acceso a la empresa se resuelve aparte en tenant. Ninguna de estas comprobaciones por sí sola garantiza serialización con una revocación concurrente.

Propuesta mínima aún sin aprobación: conservar autenticación y tenant existentes y exigir, adicionalmente, concesión explícita y específica de recepción para cada actor y empresa, también para Admin, sin fallback de rol ni lectura inferida. La elección entre adaptar el almacenamiento existente o agregar una tabla/versionado dedicado requiere aprobación y examen de índices, nullability y unicidad reales. No inferir permiso de las filas legadas o del nombre declarado. La revisión previa fuera de transacción no basta: confirmación y reintento deben bloquear y releer la misma entidad de autorización estable que modifican concesión y revocación. Como el guardado actual elimina/reinserta filas, bloquear únicamente una fila que puede no existir no serializa todas las transiciones bajo READ-COMMITTED. Se necesita un lock estable compartido por todos los caminos de escritura, o una versión de autorización bloqueada y actualizada por todos ellos, con orden documentado junto con empresa/usuario/requerimiento. Sin integrar el escritor existente de permisos en ese protocolo, fallar cerrado y mantener la funcionalidad bloqueada. Pruebas necesarias: concesión ausente, denegada, Admin sin concesión, revocación compitiendo con confirmación y reintento, usuario/empresa inactivos, filas duplicadas, caída de lectura y aislamiento entre empresas. No se ha implementado ni concedido este mecanismo.

## Decisiones mínimas para recepción básica

1. Identificar y verificar con Bodega la fuente operativa, cobertura de entradas y clave de enlace; decidir explícitamente cómo evitar doble captura. No se puede concluir únicamente desde el repositorio.
2. Ratificar quién puede registrar o rechazar por empresa y cómo se revoca, incluido Admin; definir separación o bloqueo de autoaprobación, y procedimiento de soporte para errores sin habilitar correcciones aún.
3. Ratificar si el piloto acepta registros con cantidad y unidad declaradas aunque no exista base contractual estructurada, mostrando total indeterminado; alcance de servicios por período o avance y rechazo con motivo; establecer tratamiento de documentos opcionales sin suponer que constituyen firma.
4. Aprobar esquema, control de acceso al historial, retención, preflight y postcheck, respaldo/recuperación y condiciones del piloto con datos y usuarios autorizados. Verificar compatibilidad con el esquema real y probar revocación y concurrencia. Ninguna de estas decisiones se presume aprobada aquí.

Pueden tratarse después del piloto de hechos independiente: asociación y facturación automática, anticipos, facturas ya pagadas, cálculos porcentuales y límites financieros, conciliación de diferencias y asignación de saldo a facturas. Cualquier uso que dependa de saldo contractual, correcciones, reversiones o entidad fiscal permanece bloqueado hasta definir sus reglas.

## Bodega: hallazgos y límites

La búsqueda estática de `bodega`, inventario, entradas y recepción muestra [compras/recepciones de Canecas](../src/lib/canecas/compra-ingreso.ts#L14), acopladas a su propia compra, ubicación, movimientos y costos; el [inventario de RRHH](../src/lib/rrhh/inventario.ts#L23) tiene movimientos de artículos y [Flota](../src/lib/flota/inventario-equipo.ts#L168) controla equipo y asignaciones. No se identificó en lo examinado una relación estructurada que convierta esas fuentes en recepción general de una línea de Compras. Las [líneas de Compras](../sql/schema.sql#L1940) no aportan cantidad y unidad contractual verificables.

Esto no demuestra ausencia de registros externos, configuración distinta o procedimientos manuales. La información comunicada indica que Bodega anota cantidades, pero se desconoce su sistema, historial y cobertura. Antes de habilitar captura: preguntar a Bodega dónde registra cada entrada, quién custodia el historial, cómo identifica proveedor/requerimiento/línea, correcciones y duplicados; contrastar ejemplos autorizados sin copiar datos reales al laboratorio. Hasta entonces no duplicar el proceso.

## Evidencia visual

El recorrido de ejemplo de `scripts/ci/mil-cont04/visual.tsx` es una simulación en memoria: permite llenar datos sintéticos y ver un resumen de bienes y servicios sin petición ni persistencia. El componente preparado del producto conserva el registro deshabilitado. Las capturas no son evidencia de recepción real, autorización ni funcionalidad desplegada.

## Cierre de laboratorio y condiciones para futura integración

El propietario comunicó la auditoría independiente del SHA `3b6cad5159a8f240b302e867e5132897d76127a8`: **apto de laboratorio para preparar el piloto**, con 204 pruebas, TypeScript global, validación visual y reconciliación con main verificados. [CI y evidencias](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/47131228050) corresponden a ese SHA; el presente cambio es exclusivamente documental y no sustituye sus resultados.

La implementación de recepción permanece congelada hasta que el propietario comunique las decisiones operativas. Para una futura integración definitiva quedan registradas estas observaciones, que todavía no se declaran implementadas ni aprobadas:

1. Capturar una copia inmutable del ámbito y la entrada validada antes de cualquier operación asíncrona, y emplear esa misma copia para autorización, huella y persistencia.
2. Validar íntegramente el DDL candidato y su secuencia antes de ejecutar la primera sentencia; rechazar entradas o estructuras incompatibles sin iniciar una instalación parcial.
3. Completar y probar los controles de instalación, metadatos, privilegios y concurrencia, incluyendo visibilidad insuficiente, estados parciales y estructuras incompatibles.
4. Implementar autorización efectiva y revocación concurrente únicamente bajo reglas ratificadas, sin concesiones automáticas ni excepciones implícitas para Admin.

Estas condiciones no autorizan habilitación, migración ni ejecución productiva. Conservan también las decisiones de piloto y los límites de Bodega descritos arriba.
