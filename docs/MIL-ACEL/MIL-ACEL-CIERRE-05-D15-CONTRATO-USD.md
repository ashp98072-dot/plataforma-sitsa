# MIL-ACEL-CIERRE-05 · D15 — Facturación en USD: contrato que requiere autorización

Estado: **BLOQUEADO POR CONTRATO (no se tocó ninguna guarda).** A+B1 permanece NO APROBADO.

## Lo que ya existe y se mantiene (laboratorio)
- Valoración, cobro en USD, diferencia cambiaria y conciliación de cartera: `src/lib/contabilidad/cxc/moneda-extranjera-lab.ts`, `sql/mil-cxc-factura-extranjera-lab.sql`, `diferencia-cambiaria.ts`. La factura de prueba se inserta directamente en `fact_facturas` en el laboratorio; **no** pasa por el escritor real de Facturación.

## Lo que impide el recorrido completo (factura USD emitida por Facturación → certificación simulada → cartera → cobro → FX)
1. `src/lib/facturacion/borrador-calculo.ts`: `MONEDA_SOPORTADA = "GTQ"` y mensaje «Esta fase de Facturación solo admite GTQ…» (`esMonedaSoportada`).
2. `src/lib/facturacion/facturas.ts` (~línea 676): `SQL_MONEDA_GTQ` filtra el flujo a GTQ.
3. Guarda FACT-2 (`sin-fel-fase1.test.ts`) y FEL-2A (`fel/dominio.test.ts`) fijan ese alcance; el propio código indica que el levantamiento es «un solo lugar» **pendiente de definición de negocio**.

## Autorización necesaria (decisión de negocio/arquitectura)
- Levantar `MONEDA_SOPORTADA` y `SQL_MONEDA_GTQ` de forma controlada (p. ej. solo bajo perfil de laboratorio aislado) y ajustar las guardas FACT-2/FEL-2A para ese perfil, sin FEL real.
- Definir la regla de valoración (tipo de cambio, fecha, fuente) — hoy sintética.

Sin esa autorización no se modifica el contrato; el resto de bloques continúa.

## CIERRE-06 P0-D — estado
- FACT-2 / FEL-2A **sin modificar**; USD **no** habilitado en Facturación; la autorización expresa de Walter sigue pendiente.
- Pruebas negativas nuevas: `src/lib/facturacion/usd-guardas-d15.test.ts` (alcance GTQ, aislamiento del laboratorio USD del escritor real, códigos de rechazo del contrato de valoración).
- Contrato de valoración ya cubierto por E12 y `moneda-extranjera-lab.ts` (tasa autorizada por fecha, valor histórico acreditado y conciliado con el Mayor, tasa inmutable tras acreditar). Si Walter autoriza el perfil de laboratorio combinado, el recorrido completo (factura → certificación simulada → cartera → cobro → FX) se desarrolla con los escritores reales sin FEL/INFILE/SAT reales y solo en laboratorio.
