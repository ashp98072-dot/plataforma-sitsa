# MIL-ACEL-CXC-03 — matriz y coordinación de Tesorería

Estado de laboratorio; A+B1 **NO APROBADO**. La comparación se hizo contra Tesorería `01e2de600bb9a19d46e94f6e87fed5eb4600968e` y CxC `11271f1e761b28f2192ccdecf57b79dc0dbe5666`. No supone una integración aprobada ni cambios en bases reales.

| Función | Estado | Límite |
|---|---|---|
| Condiciones y vencimiento en emisión | Implementación CxC y CI MariaDB previos | Falta integración y prueba con escritor real de Facturación. |
| Reporte de vencimientos | Consulta y exportación Excel de laboratorio | Saldos actuales; no acredita saldo histórico. |
| Estado de cuenta | Consulta, filtro por fechas, Excel, impresión y prueba Playwright de laboratorio | Faltan devoluciones, notas y conciliación integral; no acredita disponible real ni saldos iniciales o finales históricos. |
| Cobros y aplicaciones | Funcionalidad previa de CxC | Falta conectar y probar ingreso de Tesorería con el escritor real. |
| Anticipos | Registro, aplicación y reversión sintéticos previos | Falta ingreso bancario integrado, devolución y disponible que la incluya. |
| Conciliación bancaria | Contrato de Tesorería disponible | Falta incorporación coordinada y prueba con CxC real. |
| Notas de crédito | Pendiente | No se han aprobado políticas fiscales ni comerciales. |
| Playwright de estado de cuenta | Acreditado en CI 49843348441 | No cubre integración real con Tesorería. |

## Coordinación solicitada a Tesorería

1. La rama de Tesorería contiene el escritor genérico y cambios en `contabilizacion.ts`, conciliación, rutas y scripts T6/T7. Debe acordarse el conjunto exacto de dependencias antes de incorporarlas selectivamente; no se sustituirán archivos propios sin comparación.
2. `registrarIngresoTx` conserva la referencia bancaria, pero su huella en el SHA indicado no la incluye y recorta referencias superiores a 120 caracteres. Solicitud: confirmar si un reintento con referencia distinta debe rechazarse y si el límite debe validarse antes de invocar el puerto. La conciliación usa monto, moneda y referencia; no se debe fingir que el cambio de referencia quedó aplicado.
3. Una devolución de anticipo al cliente es una **salida**. Solicitud: contrato de desembolso de cliente, trazabilidad, reversión y tratamiento de conciliación. No representa una reversión automática del ingreso original.
4. La integración de CxC debe compartir transacción, comprobar B1 y mantener el orden empresa → entidad → autorización → documentos CxC → cuenta bancaria → ingreso → motor. Hay que verificar los bloqueos y claves foráneas de ambos lados con MariaDB real y asegurar rollback integral. Los asientos del ingreso los crea Tesorería; CxC no crea otro para el mismo hecho.

Las pruebas de contrato aisladas de Tesorería no sustituyen carreras, revocación, conciliación ni rollback del escritor real de CxC conectado a Tesorería.

## Recorridos de CI

`navegador-estado` ejecuta únicamente el estado de cuenta: consulta por período, reversión visible, exportación Excel e impresión en base MariaDB desechable. `navegador-regresion-cxc` ejecuta el recorrido histórico y valida sus 19 comprobaciones y capturas: cobros parciales/múltiples, permisos, idempotencia, anulación, diario, balance y mayor bancario, además de la regresión de CxP ya existente. Cada job tiene una base y un servidor independientes. `mariadb-condiciones` ejecuta las pruebas reales de condiciones, emisión y estado; `filtros-anticipos` cubre pruebas de rutas con dobles. `ingresos-tesoreria-mariadb` prueba por separado los escritores de Tesorería incorporados; no prueba aún su integración con CxC.

## Dependencias y continuidad

El contrato de devolución está en `MIL-ACEL-CXC-04-CONTRATO-DEVOLUCION-ANTICIPO.md`; CxC debe implementar y probar la reserva compartida con aplicaciones y Tesorería debe implementar el desembolso, antes de acreditar el disponible. El ingreso genérico de `80d88849b2d98541b33402d2fb8cd10d5fdfec88` y conciliación se incorporan selectivamente para laboratorio; los escritores reales de cobros y anticipos todavía no están conectados. Anticipos y aplicaciones existentes toman entidad antes de empresa y requieren coordinación de sus bloqueos antes de invocar el puerto. Saldo inicial/final histórico y notas de crédito requieren fuentes persistentes y contratos propios; no se reconstruyen ni se imputan retroactivamente. Se puede continuar con pruebas y adaptación del contrato de vencimiento y con diseño de notas de crédito sin habilitar documentos fiscales reales.

### Avance posterior: reserva sintética

`sql/mil-cxc-devolucion-reserva-lab.sql` y `src/lib/contabilidad/cxc/devolucion-reserva-lab.ts` preparan una reserva y cancelación internas para laboratorio, con historial y sin ruta operativa ni desembolso. Aplicar anticipos requiere ahora la tabla de reservas y descuenta las activas bajo el bloqueo del anticipo; si falta el esquema falla cerrado. El script solo debe ejecutarse en bases desechables. La reserva aún no valida ni prepara un desembolso de Tesorería y no acredita salida bancaria; las transiciones de emisión y liquidación siguen pendientes. La conciliación, cuenta bancaria y sincronización con el puerto real requieren pruebas conjuntas. El estado de cuenta descuenta las reservas registradas y las muestra, pero su disponible continúa provisional mientras falte sincronizar los desembolsos. El protocolo de anticipos toma empresa y entidad antes de la autorización, seguido de anticipo y factura.

El puerto de desembolsos de Claude es `53dae67edba1200b0e38f678495b64803cca755f`. El CI consolidado 49851250084 terminó con fallo de TypeScript en `suite-completa`; no se ha incorporado ese puerto ni acreditado una integración conjunta. Los escritores de cobros individuales y múltiples siguen sin conexión al ingreso; el individual reutiliza `registrarPago` de Facturación y debe compartir su transacción para evitar una confirmación parcial. El registro y las aplicaciones de anticipo tampoco generan aún los eventos necesarios para conciliar Mayor y auxiliar. La guarda `exigirLab` real está restringida al laboratorio Windows configurado y las pruebas MariaDB de anticipos sustituyen solo esa guarda; no acreditan el perfil Linux solicitado.

### Actualización MIL-ACEL-CXC-06

Esta actualización sustituye los estados técnicos anteriores: el CI 49869848516 pasó sus siete jobs. En MariaDB 11.8.9, con la guarda Linux auténtica y una cuenta restringida, el escritor de anticipo con cuenta bancaria registra un ingreso `CXC_ANTICIPO_CLIENTE`; la aplicación de un anticipo integrado usa el motor contable con reglas sintéticas del arnés. El caso Q1,000 / Q400 comprobó disponible Q600, factura pendiente Q200, Bancos +Q1,000, Clientes −Q400 y pasivo por anticipos Q600. Una reserva interna de Q200 dejó Q400 disponibles; la reversión de la aplicación conservó el ingreso original. Esto no acredita una devolución bancaria ni una política contable empresarial.

El anticipo integrado aún no tiene recorrido completo de reversión del ingreso, conciliación bancaria propia, pruebas de carrera completas ni pruebas con todos los esquemas oficiales. Las rutas y listados históricos no deben interpretarse como certificación de disponibilidad definitiva. La devolución sigue sin estar conectada al puerto de desembolsos y sin sincronización de liquidación o desconciliación.

El puerto publicado `53dae67edba1200b0e38f678495b64803cca755f`, comparado con `95e414194279cdc4a0e502d54a0ea122de468656`, depende de cambios compartidos de Tesorería y del archivo CxP `src/lib/contabilidad/cxp/pago-tesoreria.ts`, que no existe en esta rama. La incorporación debe preservar la reversión de pagos vinculados de CxP y requiere coordinación sobre esas dependencias; no se ha sustituido el escritor de Tesorería. Continuar mientras tanto con pruebas y recorridos propios de anticipos. El contrato `NEUTRO-CXC-ABIERTOS-1` permanece pendiente después del cierre financiero. A+B1 sigue **NO APROBADO**.

### Coordinación MIL-ACEL-CXC-08

El puerto MIL-ACEL-19 P1 `c99166da6` separa la dependencia de CxP, pero su `reversarPagoVinculadoTx` captura `ER_NO_SUCH_TABLE` y `ER_BAD_FIELD_ERROR` incluso después de leer un `cxp_pago_id` no nulo. Si falta `cxp_pagos` o una columna necesaria, devuelve `null`; `PUERTO_VINCULO_CXP.vigenteTx` captura los mismos errores y devuelve `false`. La anulación podría así confirmar sin revertir un pago cuya identidad ya estaba registrada. Solicitud a Tesorería/CxP: tolerar ausencia de esquema únicamente cuando se haya acreditado que no existe vínculo; si `cxp_pago_id` es no nulo, cualquier tabla, columna o fila ausente debe abortar la transacción. Acreditar ambos casos con MariaDB real y rollback. Hasta entonces no se incorpora el puerto ni se declara integrada la devolución.

El arnés CxC incorpora selectivamente las definiciones oficiales de anticipos y aplicaciones del script `scripts/ci/mil-cont06/migrar-anticipos-cxc-lab.mjs`; sus tablas de facturas y confirmaciones siguen reducidas. El puerto transaccional de notas y la promoción de cartera abierta permanecen pendientes de integración y pruebas conjuntas. A+B1 permanece **NO APROBADO**.

### Actualización MIL-ACEL-CXC-09

El candidato de notas integra selectivamente el módulo y SQL de Facturación de `b6fe3862c680a79714112e12568b9cbd4b6e0f6c`. `aplicarEfectoNotaLab` registra y confirma el efecto en la misma transacción, con B1 de aprobación y reintentos de transacción completa ante `ER_LOCK_DEADLOCK` y `ER_CHECKREAD`. MariaDB acreditó NC Q200 y ND Q150 con sus reversiones, concurrencia, efecto cancelado y revocación B1. Las validaciones de cobros múltiples y aplicaciones de anticipos incluyen los ajustes. **Pendiente:** las consultas y reportes de saldo existentes y el escritor de pago individual heredado aún no incorporan estos efectos; no declarar el recorrido completo ni presentar sus saldos como conciliados hasta integrarlos y probarlos coordinadamente.

El candidato `promoverCxcAbiertoTx` y su reversión están descritos en `MIL-ACEL-CXC-09-PUERTO-ABIERTOS.md`. MariaDB probó idempotencia, duplicado incompatible, reversión, dos entidades y rollback sin generar asiento; todavía no está conectado al motor neutral ni a cobros y consultas operativas. El puerto de desembolsos defectuoso no se incorporó. A+B1 permanece **NO APROBADO**.
