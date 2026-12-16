# MIL-ACEL-16 — Resumen de entrega (laboratorio)

Inicio: `1b57ddae`. Todo es de LABORATORIO con datos sintéticos. A+B1 sigue NO APROBADO. Sin merge a main, despliegues, migraciones reales ni FEL real.

## Bloques y commits
| Bloque | Resultado | SHA | CI |
|---|---|---|---|
| Contrato para Codex (CXC-04) | Respuesta de Tesorería: 16-01 | f8dea95e | 6/6 |
| A. Puerto de desembolso por origen (`CXC_DEVOLUCION_ANTICIPO`) | 16 pruebas MariaDB con arnés CxC sintético | 53dae67e | 6/6 |
| B. Compras–CxP–Tesorería–Mayor (B1, B2 por línea, B4, concurrencia, período cerrado) | B3 ya cubierto por `anticipos-recorrido` | ef10aade | falló solo tsc (corregido en 3b55c4df) |
| C. Cierre/reapertura con `operarPeriodo` y operaciones de Tesorería | 6 pruebas | ef10aade | idem |
| E. Reimpresión controlada del comprobante (solo API) | 4 pruebas | 3b55c4df | 6/6 |
| Revisión de reservas de Codex | 16-02 | 46b1de26 | 6/6 |
| D. Estados y conciliación Mayor/auxiliar sobre operaciones reales | prueba D | 790c3869 | ver CI |
| F. Preparación de migración: archivos a solicitar | 16-03 | (este commit) | ver CI |
| G. Regresión Reportes Semanales→factura→vencimiento | 191/191 en local; ya en CI (`facturacion-fiscal-mariadb`) | — | — |
| Matriz | bloque `_A16`: H05, I01, B11 | (este commit) | ver CI |

## Hallazgos reales
- Mayor de PROVEEDORES vs auxiliar CxP difiere por desembolsos emitidos sin aplicar (Q633.25 en la prueba): se identifica, no se oculta.
- Factura parcial de una línea sigue bloqueada por el escritor: no se adoptó política.
- La devolución liquidada exige desconciliar antes de anular; Codex debe añadir LIQUIDADA→EMITIDA en sus reservas (16-02).
- Una base huérfana `cxp_antalt_*` en la MariaDB local bloqueaba las suites REP (guarda de arnés); se eliminó (base desechable propia).

## Matriz
Reclasificados a clase 3 (implementada, no integrada): H05; actualizados I01 y B11 con evidencia, SHA y limitaciones. Criterios sin cambios. Los casos numéricos nuevos están en 15-04.

## Dependencias de negocio
Formatos reales de Milenium, política IVA/descuentos/anticipos/recepciones/multimoneda, reversión de devolución liquidada, TIPOTR, formatos de comprobante/cheque, permisos de reimpresión.

## Pendientes reales
- Integración de devolución con escritores CxC reales (Codex; NO integrada hasta pruebas conjuntas).
- Importador: formatos de clientes, proveedores, saldos bancarios, períodos y centros de costo (ver 16-03).
- Reportes de centros de costo/exportaciones y comparativos por períodos acreditados; UI de reimpresión; reportes de cheques anulados.
- Playwright no se re-ejecutó (sin cambios de UI salvo una ruta API). Línea base de 82 fallas de main no re-verificada.

Estado: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE en laboratorio · NO PROBADO con datos reales · NO APROBADO PARA PRODUCCIÓN.
