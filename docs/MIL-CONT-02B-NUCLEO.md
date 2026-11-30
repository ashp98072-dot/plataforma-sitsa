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
