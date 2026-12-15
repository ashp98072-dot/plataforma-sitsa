# Condiciones CxC: integración pendiente con Facturación

Estado: avance de laboratorio; A+B1 NO APROBADO. `cxc_condicion_lab` conserva versiones de condiciones por empresa, entidad y cliente con procedencia. `cxc_vencimiento_lab` conserva fechas acreditadas por factura; ninguna modificación de condiciones recalcula documentos existentes. El último registro por id representa la versión más reciente; ausencia significa sin información acreditada. No se modifican Facturación ni sus escritores.

Para nuevas facturas se requiere acordar con Facturación un contrato transaccional de captura de condición y fecha de vencimiento, con identidad de factura, empresa, entidad, cliente, fecha de emisión, versión y procedencia de condición, auditoría, idempotencia y reglas de rectificación. Debe respetar el orden global de bloqueos y autorización fiscal. Ningún plazo se presupone y no debe hacerse backfill histórico implícito. La emisión y cualquier certificación FEL siguen siendo propiedad de Facturación.

La administración independiente no constituye todavía el reporte de vencidos ni el estado de cuenta consolidado. Requiere pruebas MariaDB 11.8.9 y Playwright, además de revisión de idempotencia de escrituras y reglas de corrección de evidencia. No aplicar `sql/mil-cxc-condiciones-lab.sql` en bases reales.
