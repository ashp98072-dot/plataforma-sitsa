# MIL-ACEL-15 — Resumen de entrega

Rama `claude/milenium-integracion-principal`. Laboratorio únicamente: sin migraciones reales, credenciales productivas, FEL real, merge a main ni cambios a ramas/escritores de Codex, PriceSmart o SKAS. A+B1 sigue NO APROBADO.

## Objetivo 1 — regresión FEL-2A (resuelta)
Causa: la nueva prueba `src/lib/facturacion/emision-vencimiento.db.test.ts` importa `@/lib/fel` (MockFelProvider) para certificar antes de emitir. No es una violación productiva: es el mismo patrón ya permitido para `recorrido-contable-factura.db.test.ts`. Se amplió la lista de excepciones de `dominio.test.ts` a ese **archivo exacto y solo de prueba**; la garantía (ningún módulo productivo importa FEL) sigue intacta y probada (29/29). No se agregó nada al baseline de fallas conocidas.

## Objetivo 2 — Facturación ↔ CxC
`emitirFactura` llama a `acreditarVencimientoEnEmisionTx` con la misma conexión y transacción (READ COMMITTED, conexión fiscal restringida), después de que la factura queda Emitida y antes de contabilizar; solo en entidades con motor de laboratorio, y sin las tablas de laboratorio de CxC no hay nada que acreditar. Orden: empresa → entidad → B1 → viajes → factura → cliente → condición → vencimiento. 12 pruebas con el escritor real (`emision-vencimiento.db.test.ts`): una acreditación y 8 emisiones concurrentes, contado/crédito, sin condición, condición cambiada y rectificación, B1 revocada, rollback conjunto con contabilización fallida, idempotencia y conflicto tipificado, aislamiento, carreras emisión⇄manual y emisión⇄cambio de condición con contador de interbloqueos InnoDB sin variación, facturas históricas intactas y archivos de CxC idénticos al SHA de Codex `11271f1e`. El job de CxC de Codex se añadió al CI amplio.
Hallazgo para Codex (documentado, no corregido): el puerto traduce a código tipificado solo algunos errores; fecha o cliente distintos de la factura salen como `AccesoContable` 409 sin `codigo`.

## Objetivo 3 — contratos para Codex
Publicados en MIL-ACEL-15-03 (y 15-02, inventario exacto): `registrarIngresoTx`, `reversarIngresoTx`, referencia bancaria dentro de la huella idempotente, límite de 120 caracteres sin truncar, rechazo de reintentos incompatibles, orden de bloqueos, efectos contables sintéticos y pruebas. SHA de incorporación `80d88849`. El **desembolso por devolución de anticipo de cliente** está solo como contrato (no implementado): depende de que CxC publique su origen y de la decisión contable.

## Objetivo 4 — funcionalidades independientes
- Cheques/chequeras: reporte de pendientes de entrega y de cobro (corte, antigüedad, vencidos, CSV, pantalla), control de correlativos que cuadra y delata huecos manipulados.
- Vouchers: comprobante de egreso con voucher, cheque/transferencia, firmas, historial, trazabilidad al motor y PDF sintético; enlace en pantalla.
- Controles: conciliación del auxiliar de tránsito contra el Mayor de TRANSITO_BANCARIO (los emitidos sin evento contable se informan aparte).
- ESLint: corregidos los dos errores restantes de `tesoreria-pagos.tsx`; `src/lib/tesoreria` y `src/components/contabilidad` sin errores.
- No avanzados en esta entrega: recorrido ampliado Compras–CxP–Tesorería–Mayor, cierres y reaperturas autorizadas, reimpresión controlada del comprobante, libro de bancos (G03, depende de la semántica TIPOTR).

## Objetivo 5 — preparación empresarial
Matriz regenerada sin cambiar criterios: 116/195 implementadas (antes 113), completas 28, integradas 24, preparación productiva 0 %. Relación de los 111 P0 en MIL-ACEL-15-05 (CSV y MD, reproducible con `herramientas/relacion_p0.py`): 17 terminados e integrados, 59 parciales, 20 pendientes de desarrollo, 8 dependen de Contabilidad, 5 de terceros, 2 candidatos a postergación. Decisiones con ejemplos numéricos: MIL-ACEL-15-04.
