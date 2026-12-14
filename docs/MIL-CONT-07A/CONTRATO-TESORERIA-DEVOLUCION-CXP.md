# Contrato pendiente: devolución de anticipo CxP y Tesorería

Estado: propuesta técnica para Claude. La implementación actual de CxP es únicamente sintética y no contabiliza ni ejecuta transferencias.

Solicitamos una operación transaccional de Tesorería que identifique el ingreso devuelto por el proveedor mediante `(empresaId, entidadId, origenTipo, origenId)`, donde el origen estable sea la devolución CxP. Debe aceptar la conexión de la transacción del escritor o definir un protocolo explícito de reserva/confirmación si Tesorería es dueña de la transacción, con idempotencia, aislamiento por entidad, moneda original sin conversión, conciliación y vínculo al evento contable único. La confirmación debe evitar registrar dos movimientos o asientos al reintentar; la anulación debe usar el reverso de Tesorería y restaurar el saldo únicamente cuando el contramovimiento esté confirmado.

Antes de conectar escritores se requiere acordar el orden de bloqueos entre entidad/autorización, anticipo, devolución, Tesorería, motor y período. También se requieren reglas y cuentas aprobadas para producción; las pruebas deben usar reglas sintéticas y comprobar rollback integral, idempotencia, concurrencia, período cerrado, revocación y una sola contabilización. No habilitar A+B1 ni contabilidad real con este documento.

La reversión implementada en CxP afecta exclusivamente la devolución sintética: requiere permiso de reversión y deja trazabilidad. El esquema desechable debe instalar primero `mil-cxp-anticipo-devolucion-lab.sql` y después `mil-cxp-reversion-devolucion-lab.sql`. Antes de activar un flujo conectado a Tesorería, la restauración del saldo debe quedar condicionada al contramovimiento confirmado por Tesorería; la implementación sintética no acredita ese requisito.
