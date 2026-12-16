# Puerto provisional de cartera abierta CxC

Laboratorio sintético; A+B1 **NO APROBADO**. El puerto no crea facturas fiscales ni asientos y no acredita que el origen histórico sea correcto. El saldo es el importe proporcionado por la migración, sujeto a conciliación y aprobación de negocio.

`src/lib/contabilidad/cxc/abiertos-neutros-lab.ts` exporta `promoverCxcAbiertoTx(c, empresa, ambito, usuario, entrada)` y `reversarCxcAbiertoTx(c, empresa, ambito, usuario, id, motivo)`. El llamador abre, confirma o deshace la transacción; ambas funciones exigen la guarda de laboratorio y autorización B1 de aprobación. La conexión debe pertenecer a la misma base y transacción del motor de migración.

La entrada de promoción es `{clienteCodigo, documento, fecha, vencimiento, saldo, moneda:'GTQ', identidadMigracion}`. Fechas reales `AAAA-MM-DD`, vencimiento no anterior a emisión, saldo decimal positivo con máximo dos decimales. Debe existir exactamente un cliente activo de la empresa con ese código y una fila `CLIENTE` previamente promovida en `cont_mig_preparados_lab` para la entidad. La identidad es obligatoria y estable por fila de origen. Un reintento idéntico devuelve el id; contenido distinto con la misma identidad o documento rechaza. La reversión conserva la fila y el motivo, y no vuelve a promover una fila revertida.

La tabla `sql/mil-cxc-abiertos-neutros-lab.sql` es aditiva y solo se instala en bases desechables. La cartera abierta almacenada todavía no está incorporada a los listados ni admite cobros, compensaciones o conciliación con una apertura contable; no debe presentarse como cartera operativa completa. El motor neutral de Claude todavía no llama a este puerto y se requiere acordar el mapeo de la identidad de migración antes de conectarlo.
