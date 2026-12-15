# MIL-ACEL-11-02 — Decisiones de negocio para Contabilidad (2026-12-15)

Ninguna se asume ni se aprueba en nombre de Contabilidad. Hasta que respondan, el sistema **bloquea** el caso o usa reglas SINTÉTICAS de laboratorio.

| # | Pregunta concreta | Alternativas | Consecuencia contable | Mientras tanto |
|---|---|---|---|---|
| 1 | Si la factura del proveedor difiere del total recibido (IVA, descuento), ¿qué se hace? | A) Rechazar y exigir ajuste de recepción; B) Reconocer la diferencia como gasto/ajuste de compra; C) Reconocer IVA crédito fiscal aparte | A) gasto = recepción, sin diferencias; B) gasto cambia en la fecha de factura; C) requiere cuenta de IVA y libro de compras | Bloqueado: `DIFERENCIA_RECEPCION_FACTURA` |
| 2 | ¿Una factura puede cubrir varias líneas de compra o una línea varias facturas? | A) 1 a 1; B) N líneas a 1 factura; C) 1 línea a N facturas (parcial) | B y C exigen prorrateo y estado «recibido no facturado» por saldo | Bloqueado: solo 1 a 1 |
| 3 | Si se reversa una recepción ya facturada, ¿qué evento corrige? | A) Prohibir hasta anular la obligación; B) Reversar ambos en cascada | A) orden fijo de reversos; B) un solo acto con dos contra-asientos | Bloqueado (A) |
| 4 | Anticipo a proveedor: ¿cuenta de anticipos por proveedor o global? | A) Global; B) Por proveedor | B permite auxiliar directo; A depende del subsidiario CxP | Rol sintético único |
| 5 | Devolución de anticipo: ¿se reconoce al ingresar al banco o al solicitarse? | A) Al ingreso bancario; B) Al solicitarse (cuenta por cobrar al proveedor) | B crea un activo transitorio y exige conciliación | A (efectivo) |
| 6 | Nota de crédito de proveedor: ¿reduce obligación o genera saldo a favor? | A) Reduce la factura vinculada; B) Saldo a favor aplicable | B requiere compensaciones | Solo A |
| 7 | Retenciones ISR/IVA a proveedores: ¿cuándo se reconocen y a quién se constituye pasivo? | A) Al registrar la factura; B) Al pagar | Cambia el período del pasivo fiscal | Sin reconocimiento automático |
| 8 | Moneda original: ¿qué tasa y fuente oficial, y con qué cadencia? | A) Tasa del día de la factura; B) Del pago; C) Mensual | Define diferencia cambiaria por obligación | Solo GTQ; sin conversiones automáticas |
| 9 | Fondos/viáticos: ¿entidad cuando la fuente no la trae? | A) Entidad del usuario; B) Campo obligatorio nuevo | B cambia el flujo operativo | Confirmación explícita |
| 10 | Depreciación: método, mes de baja, venta y revaluación | A) Línea recta con inicio en mes de adquisición; B) Mes siguiente; C) Otro | Cambia el gasto mensual y el saldo | Reglas «aprobadas para laboratorio» |
| 11 | Canecas: costeo y facturación de ventas | A) Capa FIFO; B) Promedio; C) FEL por venta | Define costo de ventas y IVA débito | Venta bloqueada |
| 12 | Combustibles: ¿consumo o factura? Redondeo de 6 a 2 decimales | A) Por consumo; B) Por factura; redondeo comercial o truncado | Define el mes del gasto y diferencias de centavos | Sin adaptador |
| 13 | Nota de crédito de proveedor sobre una obligación nacida de una recepción: ¿contra qué cuenta se acredita el valor devuelto? | A) Contra la cuenta de recepciones por facturar; B) Contra gastos; C) Contra inventario/costo según el tipo de recepción | Cada alternativa mueve el costo en períodos y cuentas distintas | Bloqueada (`NC_CONTRAPARTIDA_SIN_POLITICA`); solo se acepta sobre obligaciones directas (sin recepción) con Dr Proveedores / Cr Gastos SINTÉTICO |

### Notas de implementación del laboratorio (MIL-ACEL-11)
- #6: solo la alternativa A (reduce la factura vinculada). Una nota que excede el saldo se rechaza (`NC_EXCEDE_SALDO`); el saldo a favor y la compensación entre documentos quedan bloqueados.
- #7: las reglas `CXP_OBLIGACION_RET` / `CXP_OBLIGACION_DIRECTA_RET` existen como SINTÉTICAS, deshabilitadas por defecto; con retención, el pago de Tesorería se limita al neto. Facturas con retención no admiten nota de crédito (`NC_FACTURA_CON_RETENCION`).
- #8: USD se registra y aplica en su moneda (anticipos), pero no se contabiliza, paga ni acredita (`MONEDA_NO_SOPORTADA`); no se inventan tasas ni conversiones.
- Limitación conocida: los lectores de anticipos con `MIL07_CXP_ANTICIPOS_LAB=si` dependen de `exigirLab` (laboratorio fijo en Windows) y no corren en CI; las notas de crédito no dependen de esa marca.

Cada respuesta debe registrarse con fecha y responsable antes de convertirse en regla APROBADA.
