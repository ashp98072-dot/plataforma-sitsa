# MIL-ACEL-20-02 — Registro versionado de decisiones de negocio (Contabilidad)

Versión 1 · 2026-12-16 · Fuente: primeras respuestas del cuestionario de homologación.
**Estas respuestas son evidencia preliminar de negocio. NO constituyen aprobación general de A+B1, que permanece NO APROBADO.**

Estados usados: RECIBIDA (respuesta de Contabilidad) · INTERPRETACIÓN (lectura técnica, no vinculante) · ACLARACIÓN PENDIENTE · APROBACIÓN FORMAL (no existe aún para ningún punto) · EVIDENCIA (prueba técnica enlazada).

| # | Respuesta recibida | Interpretación técnica | Aclaración pendiente | Aprobación formal | Evidencia |
|---|---|---|---|---|---|
| D-01 | Todos los reportes de Milenium se consultan diariamente. | Ningún reporte se descarta del alcance de homologación. | Frecuencia por reporte y por rol. | No | Matriz de reportes (sin exclusiones) |
| D-02 | Todos los reportes son utilizables; no hay autorización para excluir ninguno. | Se mantienen todos en la matriz como requeridos. | Confirmación formal por reporte. | No | Matriz |
| D-03 | Cortes contables cada fin de mes. | Períodos mensuales calendario como configuración inicial editable. | Excepciones, cortes intermedios, reapertura. | No | Cierre/estados (MIL-ACEL-04/06) |
| D-04 | Solo el contador prepara, revisa, autoriza, emite, anula, reabre y concilia. | Un único rol operativo. **Las protecciones de segregación de funciones NO se eliminan.** | ¿Puede el mismo contador preparar y autorizar la misma operación? | No | Recorrido A: la segregación solicitar≠autorizar sigue rechazando |
| D-05 | Catálogo con cinco grupos: 1 Activo, 2 Pasivo, 3 Capital, 4 Ingresos, 5 Gastos. | Clasificación 1–5 como configuración inicial verificable y editable. No se infieren códigos detallados. | Catálogo por empresa, códigos, niveles, imputabilidad, centros de costo. | No | Pendiente (P3) |
| D-06 | Las pólizas de diario siguen un correlativo. | Se usa numeración configurable por entidad. | Reinicio y alcance del correlativo; reutilización de numeraciones anuladas. | No | `numeraciones` (MIL-ACEL-19) |
| D-07 | En ingresos/gastos bancarios se conserva el documento o referencia del estado de cuenta. | La referencia bancaria original se guarda aparte y NO sustituye al correlativo de la póliza. | Formato exacto de la referencia. | No | Recorrido A: referencia `TRF-RE-A` conciliada con la línea del extracto |

## Pendientes de Contabilidad (siguen bloqueando promoción/contabilización)
Catálogo detallado por empresa · códigos de cuenta · niveles e imputabilidad · centros de costo · reinicio y alcance de correlativos · reutilización de numeraciones anuladas · mismo contador prepara y autoriza · fecha exacta de migración · duración de operación paralela · políticas de IVA, descuentos y diferencias de recepción.

## Reglas de uso
- Un requisito no pasa a aprobado por recibir una respuesta general.
- Cada cambio de estado se registra como nueva versión de este documento con fecha, fuente y SHA.
