# MIL-ACEL-08 §6 — Contrato de infraestructura multimoneda (laboratorio)

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en base desechable (`src/lib/contabilidad/monedas/`, `sql/lab-2026-12-monedas-*.sql`). Sin migración real, sin tasas reales, sin integración con CxC/CxP. **No aprobado para producción.**

## Qué existe
- **Catálogo** `cont_monedas` por empresa + entidad fiscal (decimales 0–4, activa). **Configuración** `cont_moneda_config`: moneda *funcional* (rige el registro contable) y *operativa* (trabajo cotidiano); pueden coincidir.
- **Tipos de cambio** `cont_tipos_cambio`: por par dirigido y fecha, **inmutables** (una corrección es una *versión* nueva; se usa la última), con `tipo_fuente` (MANUAL | OFICIAL | SINTETICO | IMPORTADO) y `fuente` **obligatoria**. Tasa positiva, hasta 10 decimales. **No se invierte un par automáticamente.**
- **Política de fecha explícita:** `EXACTA` (sin tasa de esa fecha → error `TASA_NO_ENCONTRADA`) o `ANTERIOR` con `maxDias` obligatorio (0–31). No hay tolerancia implícita.
- **Conversión trazable** `cont_conversiones`: monto original, equivalente, `tipo_cambio_id` (con versión y fuente), modo de redondeo (HALF_UP | HALF_EVEN | DOWN) y referencia opcional (`referencia_tipo`/`referencia_id`). Aritmética con BigInt, un único redondeo; si se declara un equivalente, debe coincidir exactamente (`REDONDEO_NO_COINCIDE`).
- **Diferencia cambiaria** (`calcularDiferenciaCambio`): solo con una **regla explícita y activa** por entidad (cuentas de ganancia/pérdida). Calcula, **no contabiliza**. Activo: alza de tasa = ganancia; Pasivo: alza = pérdida.

## Qué NO hace (a propósito)
- **No convierte obligaciones en USD a GTQ por su cuenta.** Toda conversión la solicita el llamador con fecha/política.
- No modifica `cont_asientos`, `cont_cxc` ni `cont_cxp` ni los escritores de Codex.
- No obtiene tasas de ninguna fuente externa; las pruebas usan solo tasas sintéticas.

## Contrato para la integración futura de CxC / CxP (propiedad de Codex)
1. Una obligación en moneda original guarda `monto_original`, `moneda`, y el `cont_conversiones.id` (o `tipo_cambio_id`) usado al reconocerla; el equivalente funcional se **lee** de la conversión, no se recalcula.
2. Al liquidar, se llama a `registrarConversion` con la fecha de liquidación y a `calcularDiferenciaCambio(monto, origen, fechaDocumento, fechaLiquidacion, naturaleza)`; la partida de diferencia usa las cuentas de la regla. Mismo orden de bloqueos global (empresa → entidad → autorización fiscal → monedas → tipos de cambio) y **misma transacción** que el pago/cobro y el asiento.
3. Sin regla activa o sin tasa, la liquidación en moneda extranjera **se rechaza**; nunca se asume 1:1 ni se omite la diferencia.

## Decisiones de negocio pendientes (no asumidas)
Moneda funcional de cada entidad; fuente oficial de tasas y su cadencia; modo de redondeo definitivo; tratamiento contable de la diferencia no realizada (revaluación al cierre); cuentas definitivas de ganancia/pérdida.
