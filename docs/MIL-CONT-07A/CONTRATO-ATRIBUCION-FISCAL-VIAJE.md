# Atribución fiscal del viaje: contrato en construcción

Estado: propuesta parcial para laboratorio; no habilita Reportes Semanales, facturación ni producción. La integración F6/F7 requiere completar y auditar la coordinación transaccional indicada abajo.

`tms_planes_viaje.empresa_id` identifica la empresa operadora; `entidad_fiscal_id` identifica la entidad que factura y puede ser NULL. NULL significa pendiente de clasificación, nunca una entidad inferida. El vínculo explícito vigente en `tms_cliente_entidad_fiscal` relaciona empresa, cliente TMS y entidad. No se propone selección automática a partir de ese vínculo: todavía no acredita por sí mismo la elegibilidad por servicio.

La propuesta `sql/migrate-2026-12-tms-atribucion-fiscal.sql` es aditiva, no rellena viajes históricos y crea un historial con entidad anterior, nueva, motivo, usuario y fecha. Es necesario definir la administración autorizada y auditable del vínculo cliente–entidad antes de habilitarlo para usuarios.

## API de servidor propuesta

`src/lib/tms/atribucion-fiscal-viaje.ts` expone `autorizarViajeFiscalTx(conn, { empresaId, usuarioId, planId, accion })`, donde `accion` es `consulta`, `gestion` o `aprobacion`. Requiere una transacción iniciada: usa el proveedor fiscal central, comprueba el vínculo vigente y entidad activa, bloquea el viaje y devuelve `{ entidadId, clienteId }`; deniega si falta cualquiera de las condiciones. `empresaId` y `usuarioId` proceden de la sesión. Esta función no confirma por sí sola la elegibilidad comercial, el estado operativo ni la ausencia de factura o reporte.

`asignarEntidadFiscalViajeTx(conn, { empresaId, usuarioId, planId, entidadId, motivo })` verifica gestión sobre las entidades anterior y nueva, vínculo cliente–entidad, y ausencia de vínculos de facturación o de reportes vigentes antes de actualizar y agregar el historial. El llamador abre la transacción y confirma o revierte toda la operación. Una tabla de vinculación ausente produce error y no habilita la clasificación. El borrador de Reportes Semanales revisado usa `rep_reporte_lineas`, pero la integración no está incorporada en esta rama.

## Trabajo pendiente para F6/F7 y Facturación

Los consumidores deben tomar el bloqueo del viaje en la misma transacción y en el mismo orden que la asignación antes de verificar o crear vínculos de reportes y facturas. Hasta demostrar ese protocolo con pruebas concurrentes, la comprobación de `rep_reporte_lineas` no garantiza que una inserción simultánea de Reportes quede serializada. También faltan el manejo explícito de instalaciones sin Reportes Semanales, la administración del vínculo, la selección en Programación, las rutas HTTP y la validación de los caminos directos e indirectos de Facturación. Por ello, este documento no constituye todavía el contrato definitivo solicitado.
