# MIL-ACEL-CIERRE-07 — Resumen de entrega (laboratorio)

Estados: IMPLEMENTADO / VERIFICADO TÉCNICAMENTE (tsc, arnés MariaDB 10.11 local, CI MariaDB 11.8.9) — **no** PROBADO por el negocio ni APROBADO PARA PRODUCCIÓN. A+B1 permanece NO APROBADO.

| Bloque | Entrega | Evidencia |
|---|---|---|
| P0-A | `diferencia-cartera-mayor.ts` descuenta compensaciones vigentes con el lector canónico (sin constantes); residuo inexplicado absoluto Q0 restaurado en P1-E | test «P0-A» (Q1,000 / Q200 / saldo Q800, parciales, reversa autorizada, aislamiento, idempotencia) |
| P0-B | `pagos-clasificacion-lab.ts`: PAGO_CONTABILIZADO / PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION / PAGO_VINCULADO_INCONSISTENTE / PAGO_REVERTIDO; un pago sin asiento explica la diferencia pero **no** se considera sano (alerta de integridad) | test «P0-B»; P1-E proveedores residuo "0.00" |
| P0-D | `cierre-acreditable-lab.ts` + opción `cierreAcreditable` (opt-in) en cierre mensual/anual: rechaza incidentes financieros reales; acepta una entidad sintética limpia | test «P0-D» (rechazo con pago sin asiento, aceptación tras reversa, estados con huella, reapertura autorizada, entidad A rechazada) |
| P0-C | Playwright: fondo Q1,000 / Q850 / Q150 desde la pantalla, segregación, un ingreso y un desembolso, saldo cero | `consolidado-navegador.mjs` (CI) |
| P1-A | Políticas por TIPO de operación (cierre/reapertura contable, reversión de notas combinada con importe, revocación A09), sintéticas e independientes | test «P1-A» |
| P1-B | A14 y R03 reclasificadas de clase 8 a 2; 177/195 = 90,8 % | matriz CSV/XLSX/JSON |

Pendiente indispensable: autorización de Walter para D15 (FACT-2/FEL-2A sin tocar); ratificación de negocio de niveles/políticas; recorridos 2 y 4 sobre entidad completamente limpia no son viables en el arnés consolidado; Playwright solo corre en CI; la guarda histórica de Compras sigue roja por diseño.
