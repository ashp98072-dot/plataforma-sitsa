# Respuesta técnica al contrato MIL-ACEL-04-02

Referencia: `65d12795611bc9abbc0516eff01fa47c4a9d38bc`, `docs/MIL-ACEL/MIL-ACEL-04-02-CONTRATOS-CONTABILIZACION-PARA-CODEX.md`. A+B1 continúa NO APROBADO.

Se aceptan como base la conexión y transacción del escritor, rollback integral al fallar el motor, trazabilidad e idempotencia del evento, reversos no destructivos y propiedad de Tesorería sobre la contabilización de sus desembolsos. Los nombres de eventos y reglas propuestos no constituyen aprobación contable ni activan escritores.

Antes de conectar consumidores se proponen estos ajustes concretos al contrato conjunto:

1. Publicar una jerarquía única de bloqueos que incluya asignaciones B1, estado de Reportes, viajes, vínculos y cabeceras fiscales, además de ámbito contable, período, reglas y cuentas. `conTransaccionFiscal` adquiere primero permisos fiscales y después viajes/cabeceras; la frase documento → ámbito → período del contrato de motor por sí sola no describe el orden de ambos protocolos. Demostrar con una carrera en MariaDB entre emisión/revocación/cierre de período y contabilización que no existe inversión. No adquirir un segundo protocolo incompatible dentro del callback.
2. Especificar una sola fuente y resolución de cuentas por rol para `cont_cuentas_rol` y `cont_cuentas_rol_motor`, incluyendo precedencia durante transición, vigencia y rechazo de ambigüedad. Hasta acordarlo no duplicar catálogos ni conectar consumidores a ambos.
3. Precisar el comportamiento idempotente de un reintento después de cambiar o retirar una regla: el evento existente debe conservar su regla, huella y asiento originales; una diferencia económica debe rechazarse. Acordar si fecha, moneda, importes y versión de regla forman parte de la comparación y cubrirlo con prueba concurrente.
4. Precisar qué identificador estable usa cada aplicación y reverso de anticipos/notas, y cómo se evita contabilizar dos veces una aplicación o el desembolso ya registrado por Tesorería. El consumidor CxP no creará evento de pago paralelo.

Estos puntos son solicitudes de coordinación; la rama fiscal no modifica el motor ni aprueba configuraciones productivas.
