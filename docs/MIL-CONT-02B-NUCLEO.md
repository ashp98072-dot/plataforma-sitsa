# MIL-CONT-02B — preparación Compras / CxP

Base `40dad7ec675d984bff4432f2e23f7ac57890c897`. Entrega aislada para auditoría. Sin vinculación persistente, cambios contables automáticos ni migración de aplicación.

## Contrato y límites

`registrarFacturaTx` ejecuta validación, bloqueo, cálculo, comprobación de identidad, inserción y auditoría usando la conexión del llamador: no inicia, confirma, revierte ni libera la transacción. El llamador debe revertir ante cualquier error. La función requiere IVA explícito, incluido cero explícito. El wrapper manual preserva la compatibilidad anterior: valida antes de abrir conexión y transforma IVA omitido a cero; el comportamiento histórico manual sigue siendo un riesgo de captura, no debe usarse como base para automatización. La lectura posterior sigue ocurriendo después de commit; fallo de lectura no implica rollback de una factura ya confirmada.

La ruta GET `/api/empresas/[slug]/contabilidad/cxp/origen-compra/[requerimiento]/[linea]?entidad=…` exige `cxp_facturas:ver` y `compras_requerimientos:ver`, misma empresa y sesión, y una entidad activa coincidente con la entidad requirente. Esta igualdad es una restricción conservadora de lectura, **no afirma** que la entidad requirente sea el libro fiscal; si la entidad fiscal debe ser distinta, esta API no cubre ese caso. La política actual no implementa autorización individual usuario-entidad. Devuelve solo identidad de origen, versión, estado, proveedor, serie/número y total de referencia; base, IVA, fecha de documento y vencimiento son `null`. No consulta ni devuelve configuraciones fiscales, pagos, cuentas bancarias ni duplicados, no agrega escrituras ni llamadas a registro.

## Duplicados y exposición

Hallazgo **alto, existente y pendiente**: `registrarFacturaTx` conserva la consulta previa por empresa/proveedor/serie/número sin filtro de entidad, coherente con `uq_cxpf_documento` global por empresa. `errorDuplicado` incluye ID, fecha y estado de anulación del documento encontrado aun si pertenece a otra entidad de la misma empresa. La ruta manual puede revelar estos datos a alguien que no deba ver esa entidad. La carrera del índice produce un mensaje genérico; por tanto, las respuestas difieren. No se alteró el mensaje ni el índice para preservar íntegramente el contrato manual en esta fase. Antes de integrar, acordar visibilidad con Seguridad/Contabilidad y probar respuesta genérica tanto en detección previa como en carrera sin relajar UNIQUE; no ofrecer datos de coincidencia al lector nuevo. Evaluación estática; no se afirma explotación con roles reales.

## Cardinalidad y decisiones

Compras impide repetir la identidad completa de factura en distintas líneas cuando está instalado `uq_compras_factura_proveedor`; admite líneas sin número. CxP reserva identidad documental por empresa/proveedor en todos los estados, incluso anulada. Estas restricciones no representan asignaciones parciales ni prueban correspondencia uno a uno.

| Modelo | Ventaja | Límite o decisión necesaria |
| --- | --- | --- |
| Origen único opcional en CxP | Simple si una factura siempre corresponde a una línea completa | No representa factura consolidada de varias líneas ni facturas parciales de una línea; no debe aprobarse por defecto. |
| Tabla de asignaciones N:M | Permite múltiples facturas y líneas con trazabilidad | Requiere justificar nueva tabla, importes exactos por asignación, reglas de unidades, saldos, unicidad, bloqueo, reversión y conciliación. |
| Agrupador documental | Separa identidad fiscal de distribución operativa | Requiere definir procedencia, fechas y correspondencia con los modelos existentes; no crear agrupador sin decisión. |

Contabilidad debe decidir hito habilitante y recepción, cardinalidad consolidada/parcial, interpretación de fecha/importe/moneda, entidad fiscal, rol autorizado, IVA faltante, conciliación de facturas ya existentes, correcciones posteriores y política de exposición de duplicados. Ninguna decisión se presupone aprobada.

## Verificación

- Vitest sin BD: 150 pruebas aprobadas en 5 archivos (lector, HTTP CxP, cálculos y regresiones MIL-CXP-07/08). Sus guards están simulados; no acreditan autorización con sesiones reales.
- MariaDB **11.8.9**, binario SHA-256 `de2c4350e36bcdff6a18b614a21701a8a827509f44f51274411bb52a2849f9e5`: 27 pruebas aprobadas en `cxp-m3a.db.test.ts`, incluyendo registro manual, commit/rollback y auditoría del núcleo, IVA explícito, lectura scoped de una compra sintética y ejecución de las ocho consultas diagnósticas. Datos y tablas padres sintéticos; se aplicó la migración M-3A únicamente en una base temporal aleatoria y se eliminó por el propio test. Instancia propia en loopback, datadir temporal verificado, apagada al finalizar. Reproducir en Windows con `node scripts/ci/mil-cont02b/run-windows.mjs --run-isolated`, si el puerto 3407 está libre y el binario verificado existe; no reutiliza procesos existentes ni carga `.env`.
- ESLint dirigido: aprobado. TypeScript global no pasó por dependencia local ausente `fake-indexeddb` en pruebas de borradores preexistentes; no se presenta como verificación satisfactoria. El diagnóstico de CHECK/índices se ensayó en esquema sintético, no valida objetos reales, privilegios, CHECK faltantes, tamaño ni seguridad de migraciones productivas.

Pendiente: ensayos de permisos reales, colisiones con entidad distinta, carrera y auditoría fallida en integración futura, transacciones distribuidas con origen editable, laboratorio representativo y QA visual. No se ejecutó SQL en producción.

## Correcciones posteriores al dictamen APTO PARCIAL

La detección previa y la colisión del índice responden ahora el mismo `409 FACTURA_DUPLICADA` genérico, sin ID, fecha, entidad ni estado. No se altera `uq_cxpf_documento`. Se ejercitaron registros simultáneos en dos entidades con una única factura resultante y el mismo error genérico. El texto anterior de esta página describe el hallazgo histórico, no el estado corregido.

`conTransaccionFactura` controla inicio, commit y rollback; rechaza transacciones preexistentes y anidadas. `registrarFacturaTx` exige invocación en ese contexto y consulta `@@in_transaction` antes de escribir; si el llamador terminó la transacción, falla cerrado. Esto exige un motor compatible con `@@in_transaction`: validado con MariaDB 11.8.9, no se ha validado con otras variantes. No protege frente a un callback malicioso que realice otras escrituras o cambie la transacción después de la comprobación; el callback es código de servidor confiable y no debe confirmar, revertir ni ejecutar DDL.

Se revisaron `requireTenant`, `requireTenantCxp`, `requireComprasRequerimientos` y `ambitoDesdeRequest`: acceso a empresa desde sesión y pertenencia; CxP exige la fila de permiso y módulo para roles no Admin, mientras Admin tiene excepción; Compras requiere TMS y acción `compras_requerimientos:ver`. El endpoint exige ambas guardas y compara empresa y usuario de ambas sesiones. Entidad es parámetro único y la consulta exige entidad activa igual a la entidad requirente. No existe aquí un control adicional usuario-entidad; no se presenta la igualdad como autorización por asignación individual. Se ejercitaron las guardas reales con filas de permisos sintéticas en MariaDB, sustituyendo sesión y pertenencia por fixtures, además de pruebas HTTP con fronteras simuladas.

Laboratorio posterior: **32 pruebas MariaDB 11.8.9 aprobadas** en instancia temporal propia; incluyen fallo real de escritura de auditoría, rollback, prueba de dos escritores, conflicto entre entidades, IVA omitido/nulo/cero en el núcleo, lectura posterior al commit con fallo simulado, permisos persistidos, entidad inactiva y lectura sin cambios en contadores de escritura observados. Datos sintéticos y migración M-3A aplicada solo a esquema efímero; el runner verifica hash del binario, disponibilidad de puerto, versión y datadir, detiene su proceso y elimina su directorio temporal propio. Los contadores observados no sustituyen una auditoría de triggers o privilegios reales.

La instalación local se realizó con `npm ci` desde el lockfile. Se añade `.github/workflows/cxp-mariadb-lab.yml` con contenedor MariaDB 11.8.9 y datos sintéticos, independiente de PriceSmart. Su ejecución y resultado de GitHub Actions deben comprobarse en el PR; no se afirman aprobados por la existencia del workflow. No se ha validado aislamiento bajo usuarios reales ni ambientes productivos.

## Bloqueo preventivo de acceso a origen

El endpoint ahora verifica ambas guardas, la misma empresa y sesión, y responde 503 `AUTORIZACION_ENTIDAD_PENDIENTE` antes de consultar el origen, también para Admin. La lectura interna se restringe a estado `Autorizada`; ese estado no acredita recepción. Las descripciones anteriores de la respuesta exitosa del endpoint son históricas. No se crean vínculos, asignaciones ni excepciones basadas en `cont_entidad_usuarios`.

El preflight `sql/preflight-mil-cont02b-esquema-explicito.sql` es un inventario de solo lectura que exige introducir el nombre exacto del esquema y no filtra metadatos mediante `DATABASE()`. Incluye auditoría, motores, columnas, restricciones, índices y triggers. El resultado es de revisión, no certifica visibilidad, privilegios, rollback ni cumplimiento M-3A; cotejar con el preflight contractual correspondiente. Solo se ensaya en MariaDB sintética; no se ha ejecutado en Hostinger ni se autoriza SQL productivo.
