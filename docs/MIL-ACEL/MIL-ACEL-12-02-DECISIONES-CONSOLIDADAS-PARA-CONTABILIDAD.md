# MIL-ACEL-12-02 — Decisiones pendientes, consolidadas para Contabilidad (2026-12-16)

**Qué es este documento.** Reúne las 15 preguntas de negocio abiertas (las 12 de MIL-ACEL-11-02, más la #13 de contrapartida de notas de crédito, la #14 de autorización de pagos programados y la #15 de contabilización del anticipo). Ninguna se ha respondido ni se asume: mientras no haya respuesta registrada (fecha y responsable), el sistema **bloquea** el caso o usa reglas **SINTÉTICAS** que solo existen en el laboratorio. El detalle de alternativas y consecuencias de las 12 originales está en `MIL-ACEL-11-02-DECISIONES-DE-NEGOCIO.md`.

## A. Imprescindibles para homologar Compras y Cuentas por Pagar
Sin estas respuestas no se puede aprobar el flujo compra → recepción → obligación → pago.

| # | Pregunta (en palabras de Contabilidad) | Hoy en el sistema | Si no se responde |
|---|---|---|---|
| 1 | Si la factura del proveedor no coincide con lo recibido (IVA, descuentos), ¿se rechaza, se ajusta el gasto o se registra aparte? | Bloqueada la diferencia | No se contabilizan facturas con diferencias |
| 2 | ¿Una factura puede cubrir varias recepciones, o una recepción varias facturas (entrega parcial)? | Solo 1 a 1 | Facturación parcial queda fuera |
| 3 | Si se reversa una recepción ya facturada, ¿se prohíbe hasta anular la obligación o se reversan ambas a la vez? | Se prohíbe | Reversos manuales en orden fijo |
| 4 y 15 | Anticipo a proveedor: ¿tiene cuenta propia (global o por proveedor) y asiento al registrarse (Anticipos / Bancos) y al aplicarse (Proveedores / Anticipos)? | El anticipo y su aplicación **no generan asiento**; el Mayor y el auxiliar difieren por ese monto y la conciliación lo muestra como partida explicada | El Mayor de Proveedores no refleja anticipos aplicados |
| 5 | La devolución de un anticipo, ¿se reconoce al ingresar al banco o al solicitarla? | Al ingresar al banco (Tesorería) | Se mantiene el reconocimiento por ingreso |
| 6 | Nota de crédito: ¿reduce la factura vinculada o puede quedar saldo a favor del proveedor? | Solo reduce la factura; no se puede acreditar más que el saldo | No hay saldo a favor ni compensaciones |
| 7 | Retenciones ISR/IVA al proveedor: ¿cuándo se reconocen (al registrar o al pagar) y contra qué cuenta? | Reglas sintéticas deshabilitadas; con retención se paga solo el neto y no se admite nota de crédito | Facturas con retención no se contabilizan |
| 8 | Moneda extranjera: ¿qué tasa, de qué fuente y con qué frecuencia? | Solo quetzales se contabilizan y pagan; USD se registra sin convertir | Nada en USD llega al Mayor |
| 13 | Nota de crédito sobre una compra recibida: ¿se acredita recepciones por facturar, gasto o inventario? | Bloqueada | Solo notas sobre gastos directos |

## B. Necesarias antes de producción, pero no frenan la homologación del flujo
| # | Pregunta | Hoy | Nota |
|---|---|---|---|
| 14 | Programación de pagos: ¿puede autorizar quien la preparó? | No: el autorizador debe ser distinto | Política conservadora de laboratorio |
| — | Facturación ⇄ CxC: ¿qué pasa al emitir sin condición de pago registrada, y quién cambia una fecha acreditada? | Sin vencimientos predeterminados | Ver `MIL-ACEL-11-03-FACTURACION-CONDICIONES-CXC.md` |
| — | Conciliación bancaria: ¿se tolera una diferencia pequeña entre el extracto y el sistema (cuánto y quién la autoriza)? ¿Qué referencia identifica un depósito? ¿Cómo se registran comisiones e intereses del banco? | Monto exacto; la referencia debe coincidir en la conciliación automática y la manual puede aceptar otra referencia; sin tolerancia ni comisiones | Formato de extracto SINTÉTICO; hay que recibir muestras reales por banco (ver `MIL-ACEL-13-04-CONCILIACION-DE-INGRESOS.md`) |

## C. Pueden quedar para fases posteriores (no afectan CxP)
| # | Tema | Hoy |
|---|---|---|
| 9 | Fondos y viáticos: entidad cuando la fuente no la trae | Confirmación explícita del operador |
| 10 | Depreciación: método, mes de baja, venta y revaluación | Reglas aprobadas solo en laboratorio |
| 11 | Canecas: costeo y facturación de ventas | Venta bloqueada |
| 12 | Combustibles: consumo o factura; redondeo de 6 a 2 decimales | Sin adaptador |

## Cómo responder
Una línea por número: «#N → alternativa elegida · fecha · responsable». Con la respuesta registrada se convierte la regla sintética en regla APROBADA y se habilita el caso; esto lo decide Contabilidad, no el equipo técnico.


## Anexo (MIL-ACEL-13): ejemplos numéricos para responder la pregunta #15

Escenario único: una factura del proveedor por Q1,000.00; se entrega un anticipo de Q500.00; se aplican Q300.00 a la factura; se devuelven Q200.00 al banco. Los saldos esperados son: **factura pendiente Q700.00 y anticipo disponible Q0.00**.

| Alternativa (ninguna aprobada) | Registro del anticipo | Aplicación | Devolución | Mayor de Proveedores | ¿Concilia con el auxiliar? |
|---|---|---|---|---|---|
| A0. Sin asiento (hoy) | — | — | Bancos / Proveedores | Q1,200.00 | **No**: sobra Q500.00 (anticipo sin asiento) |
| A1. Saldo deudor dentro de Proveedores | Proveedores / Bancos | — | Bancos / Proveedores | Q700.00 | Sí (contra facturas − anticipos) |
| A2. Cuenta propia «Anticipos a proveedores» | Anticipos / Bancos | Proveedores / Anticipos | Bancos / Anticipos | Proveedores Q700.00 y Anticipos Q0.00 | Sí, cada cuenta con su auxiliar (requiere crear el rol contable en el motor) |

Qué debe decidir Contabilidad: (1) A1 o A2 o seguir sin asiento; (2) si el pago del anticipo ya sale por un desembolso de Tesorería, el registro del anticipo **no** debe volver a contabilizarlo; (3) en A2, la devolución dejaría de acreditar Proveedores. Detalle, reversiones y resultados de laboratorio en `MIL-ACEL-13-02-ANTICIPOS-ALTERNATIVAS-DE-CONTABILIZACION.md`.
