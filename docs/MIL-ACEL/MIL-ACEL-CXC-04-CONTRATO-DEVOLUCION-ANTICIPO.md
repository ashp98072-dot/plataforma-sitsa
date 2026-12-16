# CxC → Tesorería: devolución de anticipo de cliente

Contrato propuesto para laboratorio, pendiente de implementación conjunta y decisión contable. A+B1 **NO APROBADO**. No autoriza migraciones reales, desembolsos productivos ni la reversión del ingreso original.

## Identidad y fuente

CxC es propietaria de `fact_anticipo_devolucion_lab`: `id` persistente identifica el origen `CXC_DEVOLUCION_ANTICIPO`; no usar el id del anticipo como origen porque un anticipo puede tener varias devoluciones. La fila debe conservar empresa, entidad, cliente, `anticipo_id`, fecha, monto decimal exacto positivo, moneda, cuenta bancaria y referencia normalizada, clave de solicitud, huella, actor, estado, timestamps, motivo y las referencias de Tesorería. Toda relación y consulta se valida por empresa y entidad; el cliente y moneda deben coincidir con el anticipo.

Se conserva `disponible_previo` como evidencia de la reserva en esa transacción, no como saldo histórico independiente. Clave única `(empresa, entidad, clave)` y huella de todos los datos económicos, incluida referencia, identifican un reintento. Mismos datos devuelven la misma devolución; datos distintos causan conflicto. La referencia supera 120 caracteres → rechazo, nunca truncamiento. El estado inicial no debe fabricar un movimiento bancario.

## Estados y reserva

`RESERVADA` inmoviliza el monto; `CANCELADA` libera una reserva no emitida; `EMITIDA` representa el desembolso emitido; `LIQUIDADA` representa la salida bancaria acreditada; `REVERTIDA` representa la reversión válida de una emisión no liquidada. Las transiciones válidas son RESERVADA→CANCELADA, RESERVADA→EMITIDA, EMITIDA→LIQUIDADA y EMITIDA→REVERTIDA. Cada transición requiere identidad idempotente, autorización correspondiente, actor, fecha y motivo donde aplique; se conserva un historial inmutable. Sin contrato confirmado no se habilita la transición ni se infiere una liquidación.

Disponible operativo = anticipo − aplicaciones vigentes − reservas activas − devoluciones emitidas o liquidadas, sin doble contar una misma devolución al cambiar de estado. CANCELADA y REVERTIDA no consumen disponible. Bajo bloqueo del anticipo, calcular el disponible de fuentes persistentes y crear la reserva en la misma transacción; rechazar excesos y serializar contra aplicaciones, otras reservas y sus reversiones. Todos esos escritores deben compartir el protocolo antes de afirmar que la reserva protege el saldo. La disponibilidad del reporte actual sigue siendo provisional hasta que se integre y pruebe el conjunto completo.

## Puerto transaccional propuesto

CxC y Tesorería comparten la conexión y transacción `READ COMMITTED`; ninguno confirma ni abre otra transacción en el puerto compartido. Orden acordado: empresa → entidad → B1 → anticipo → devolución/reserva → cuenta bancaria → desembolso → motor → auditoría. Las operaciones deben revalidar estado, moneda, importe y autorización bajo bloqueo. Falta acordar el orden concreto con todos los escritores de aplicaciones y con Tesorería antes de implementarlo; los conflictos SQL se propagan, sin reintentos indiscriminados.

Tesorería es propietaria de preparar, autorizar, emitir, conciliar y reversar el desembolso y de sus asientos. La identidad externa es `(empresa, entidad, CXC_DEVOLUCION_ANTICIPO, devolucion_id)`. CxC registra referencias devueltas por el puerto y actualiza su estado en la misma transacción; no escribe bancos ni duplica asientos. Una devolución es una salida independiente y **no revierte el ingreso legítimo**. Se propone `TES_DESEMBOLSO_DEVOLUCION_CLIENTE`; las cuentas y reglas sintéticas de MIL-ACEL-15-03 son propuestas, no política aprobada. La transición a LIQUIDADA requiere evidencia explícita de Tesorería, no la mera emisión.

## Aceptación conjunta

En MariaDB 11.8.9 con escritores reales: dos reservas concurrentes no pueden superar el disponible; aplicación contra reserva se serializa; reintentos iguales no duplican devolución, desembolso, eventos ni asientos y los diferentes conflictos; autorización revocada, cuenta o moneda ajena y falla del motor hacen rollback integral; cancelar reserva y revertir emisión restauran disponibilidad una sola vez; una liquidación bloquea reversión incompatible; no cambia el ingreso original; conciliación bancaria y Mayor–auxiliar cuadran con reglas sintéticas. Playwright debe comprobar persistencia, estados y comprobante. Cobertura y evidencia deben identificar el SHA exacto de ambos puertos.

Responsables: CxC define y valida reserva, historial y disponibilidad; Tesorería implementa el puerto de desembolso y su contabilización; Contabilidad decide reglas y cuentas. Hasta integrar y probar los escritores no se declara disponible acreditado ni devolución operativa.
