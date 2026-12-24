# MIL-ACEL-CIERRE-06 — Cierre financiero y consolidación técnica

Rama `claude/milenium-consolidacion-lab`. Base verificada 733a25bc. Cobertura sin cambio de clases: 175/195 = 89.7 %. A+B1 permanece NO APROBADO. Solo laboratorio sintético; sin FEL/INFILE/SAT reales, sin migraciones reales, sin DBF.

| Bloque | Estado | Evidencia |
|---|---|---|
| P0-A J02/J03 | IMPLEMENTADO + VERIFICADO TÉCNICAMENTE | Devolución del sobrante como ingreso de Tesorería (puerto `ingresos`), conciliación/desconciliación, reverso, reembolso pagado por Tesorería; caso Q1,000/850/150/0 (`recorridos-consolidados.db.test.ts`, P0-A) |
| P0-B C10 | IMPLEMENTADO + VERIFICADO TÉCNICAMENTE | `saldoCanonicoTx` en la conexión compartida; moneda explícita; reverso ligado a fecha+motivo |
| P0-C J06/Q02/Q06 | IMPLEMENTADO + VERIFICADO TÉCNICAMENTE | Evidencia GOP = documento verificable (OC recibida, fondo TMS liquidado, fondo Tesorería); texto solo → pendiente; antiduplicidad GOP↔CxP↔fondos |
| P0-D D15 | SIN CAMBIO DE GUARDAS | Pruebas negativas `usd-guardas-d15.test.ts`; autorización de Walter pendiente |
| P1-A Q04 | VERIFICADO TÉCNICAMENTE | Estructuras reales de canecas en `operaciones.db.test.ts` |
| P1-B A14/R03 | Políticas ampliadas a desembolsos | `TES_DESEMBOLSO_AUTORIZAR/ANULAR`; propuesta de «Implementada parcialmente» NO aplicada (la verifica ChatGPT) |
| P1-C R08 | IMPLEMENTADO | Carga configurable `R08_ESCALA`; no homologa Milenium |
| P1-D Reportes/UX | IMPLEMENTADO | Incidente de integridad en cartera; CSV de retenciones, fondos y GOP desde lectores canónicos |
| P1-E Cierre empresarial | VERIFICADO TÉCNICAMENTE | Prueba de invariantes (partida doble, auxiliares vs Mayor, estados) |

## Hallazgo para revisión (no corregido, fuera de alcance)
En el arnés compartido, el reporte «proveedores vs Mayor» muestra residuo no explicado acumulado tras escenarios que registran pagos de CxP por `registrarPago` (sin asiento en el Mayor). No es un defecto de los escritores nuevos: el control de cierre mide el delta de un recorrido nuevo (cero residuo añadido). Se recomienda que el reporte explique también «pagos CxP sin asiento».

## Pendientes estrictamente indispensables
- Autorización de Walter para el perfil combinado USD (D15).
- Ratificación de negocio de A14/R03 y de las alternativas contables sintéticas.
- Botones de pantalla para el pago del reembolso de fondos (API lista) y cierre/reapertura con política (las políticas actuales son por importe).
