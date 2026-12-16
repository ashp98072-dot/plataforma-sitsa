# MIL-ACEL-15-04 — Decisiones pendientes para Contabilidad, con ejemplos numéricos

Complementa MIL-ACEL-12-02. Todas las cifras son inventadas y sintéticas; ninguna alternativa está aprobada ni vigente.

## 1. Anticipo a proveedor (#4 y #15)
Se paga un anticipo de Q500 a un proveedor que luego factura Q1,000. Se aplican Q300 al documento y se devuelven Q200.
| Alternativa | Mayor de Proveedores al final | Cuenta de anticipos | Qué se decide |
|---|---|---|---|
| A0 — sin asiento al registrar ni aplicar | Q1,200 (el pago de Q500 no aparece; hay Q500 de diferencia con el auxiliar) | no existe | solo la devolución se contabiliza; hoy es el comportamiento |
| A1 — el anticipo reduce Proveedores | Q700 | no existe | Proveedores concilia con lo que se debe |
| A2 — cuenta propia de Anticipos (activo) | Q700 | Q0 | se ve cuánto anticipo hay vivo; exige cuenta y asiento al aplicar |
Demostrado con motor y escritores reales en laboratorio (A2 solo con el rol de laboratorio). **Pregunta:** ¿A0, A1 o A2, y con qué cuenta?

## 2. Facturas sin condición de pago
Cliente sin condición registrada; se emite la factura de Q1,120 el 10-dic.
- Hoy (laboratorio): se emite igual y queda «sin vencimiento»; si el 15-dic se registra «crédito 30 días», esa factura **no** cambia.
- Alternativa: bloquear la emisión hasta que exista condición.
**Pregunta:** ¿se permite emitir sin condición? ¿qué plazo, si alguno, se presume?

## 3. Cheques y transferencias en tránsito
Cheque de Q1,000 emitido el 10-dic; el banco lo refleja el 20-dic.
| Fecha | Asiento sintético | Proveedores | Tránsito bancario | Bancos |
|---|---|---|---|---|
| 10-dic emisión | Dr Proveedores / Cr Tránsito | −1,000 | +1,000 | 0 |
| 20-dic conciliación | Dr Tránsito / Cr Bancos | −1,000 | 0 | −1,000 |
El reporte «conciliación del auxiliar de tránsito» compara el Mayor de Tránsito con los emitidos sin liquidar (Q1,000 el día 15). **Pregunta:** ¿se aprueba el Tránsito bancario como cuenta de paso y qué cuenta es?

## 4. Cobros y anticipos de clientes (ingresos de Tesorería)
Un cliente deposita Q250 el 10-dic.
- Cobro de factura: Dr Bancos 250 / Cr Clientes 250.
- Anticipo del cliente: Dr Bancos 250 / Cr Anticipos 250 (pasivo; al aplicarlo a una factura se mueve de Anticipos a Clientes).
**Pregunta:** cuentas definitivas de Clientes y Anticipos de clientes, y si el anticipo es pasivo.

## 5. Devolución de un anticipo a un cliente
El cliente pidió que se le devuelvan Q100 de su anticipo de Q250: Dr Anticipos 100 / Cr Tránsito 100 al emitir; Dr Tránsito 100 / Cr Bancos 100 al liquidar. Anticipo disponible: Q150. **Pregunta:** ¿se reconoce al emitir el cheque o al salir del banco (como en #5)?

## 6. Numeración de vouchers (D-04)
Hoy el voucher es `EGR-000001`, consecutivo por entidad y asignado al autorizar; un voucher anulado no se reutiliza (el hueco queda explicado por el historial). **Pregunta:** ¿consecutivo por entidad, por cuenta bancaria o por año? ¿el prefijo `EGR` es el definitivo? ¿una anulación debe conservar el número?

## 7. Depósitos en tránsito
Ingreso registrado el 28-dic por Q500 que el banco refleja el 2-ene: el 30-dic aparece como «depósito en tránsito» (Q500) en el resumen de conciliación y se concilia solo cuando entra la línea del extracto. **Pregunta:** ¿cuántos días de diferencia son aceptables antes de investigar?

## Casos numéricos añadidos en MIL-ACEL-16 (laboratorio, datos sintéticos)

1. **Devolución de anticipo de cliente (Q100).** Emisión: Dr ANTICIPOS 100 / Cr TRANSITO_BANCARIO 100. Liquidación por conciliación: Dr TRANSITO_BANCARIO 100 / Cr BANCOS 100. El ingreso original queda intacto. Decisión pendiente: ¿la devolución liquidada puede revertirse (hoy se exige desconciliar y anular el desembolso emitido)?
2. **Desembolsos emitidos y no aplicados (Q633.25 en la corrida de prueba).** El Mayor de PROVEEDORES difiere del auxiliar de CxP exactamente por los desembolsos EMITIDO/LIQUIDADO a proveedor aún sin aplicar a facturas. Decisión pendiente: ¿se presentan como anticipo a proveedor o como pago por aplicar?
3. **Facturación parcial por línea (333.33 / 666.67 sobre 1,000).** La factura parcial de UNA línea sigue bloqueada (`DIFERENCIA_RECEPCION_FACTURA`); lo pendiente de facturar se muestra por líneas. Decisión pendiente: política de factura parcial de una línea, IVA y descuentos.
4. **Reimpresión del comprobante.** Reimprimir no crea egreso, evento, asiento ni voucher; deja usuario, fecha, motivo y secuencia. Decisión pendiente: ¿quién puede reimprimir y cuántas veces sin aprobación adicional?
