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

---

## Addendum CIERRE-08 — Candidato técnico a homologación (2026-12-24)

Rama `claude/milenium-consolidacion-lab`. SHA funcional: ver último commit `MIL-ACEL-CIERRE-08` (454a621d P0-A/B/C; be0dee0d P1-A/B). Cobertura de matriz sin cambios de criterio: 177/195 = 90,8 %.

### Terminado técnicamente (IMPLEMENTADO + VERIFICADO TÉCNICAMENTE en arnés MariaDB y CI)
- **P0-A** Cierre acreditable atómico: incidentes, autorizaciones, expediente y registro del cierre en una sola transacción bajo el orden de bloqueos existente (`exigirGestionTx` → ámbito → control → períodos). Diferencia persistida cierre ordinario/acreditable (`cont_cierres.evidencia`, sin DDL); un ordinario nunca se devuelve como acreditable. El cierre NO cambia el estado del período (lo hace `operarPeriodo`). Pruebas: concurrencia, rollback, revocación, idempotencia, período incorrecto, autorización consumida solo si procede, reapertura.
- **P0-B** Conciliaciones con cinco estados (Conciliado / No aplicable con evidencia / Configuración incompleta / Diferencia explicada / Incidente) en seis áreas, con lectores canónicos; solo Configuración incompleta e Incidente bloquean. Residuo no explicado Q0 absoluto, sin tolerancias.
- **P0-C** Políticas sin omisión por parámetro (`aplicarPoliticaAut` ignorado); solo perfil de laboratorio restringido explícito (`MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS`).
- **P1-A** Recorrido compra→obligación→pago→conciliación→Mayor con residuo bancario Q0 y sin eventos de Tesorería duplicados; fondo Q1,000/Q850/Q150→Q0 y reintegro por desembolso de Tesorería; cierre→estados→reapertura (P0-A/P0-D).
- **P1-B (parcial)** `PAGO_CONTABILIZADO` ahora exige asiento existente en el mismo ámbito, estado Registrado y debe total igual al monto del desembolso vigente.

### Parcialmente implementado
- Recorrido semanal→factura→vencimiento→cobro y canecas FIFO: cubiertos por sus arneses por tramos; no hay recorrido único de extremo a extremo (entidad nueva con limitaciones de configuración).
- Recorridos Playwright específicos de P1-B (reintegro por desembolso, conciliación/desconciliación de devoluciones, evidencia de gastos operativos, banner de factura certificada sin asiento, exportaciones CSV de fondos/retenciones/gastos, pagos CxP en reportes): la lógica está probada en arnés; los recorridos de navegador **no se han añadido** y Playwright solo corre en CI.
- Exposición de la opción «acreditable» en la interfaz de estados (HTTP ya la acepta).

### Pendientes que requieren decisión de negocio
- Método de costeo de canecas (FIFO) y lector de valoración; niveles definitivos de políticas de autorización; ratificación de las 24 desviaciones históricas de Compras (job `historial-completo-compras` rojo por diseño, sin excepciones).
- D15: autorización expresa de Walter para USD (FACT-2 / FEL-2A no se modifican).

### Dependencias externas / migraciones pospuestas / fuera de alcance
- FEL real, migraciones sobre bases reales, extracción DBF e importación histórica, merge a main y despliegue: pospuestos. PriceSmart, RRHH y SKAS: fuera de alcance. A+B1: NO APROBADO.

### Condiciones para iniciar homologación
1. CI del SHA funcional en verde salvo `historial-completo-compras` (rojo por diseño).
2. Decisiones de negocio anteriores registradas o aceptadas explícitamente como pendientes.
3. Recorridos Playwright de P1-B completados o aceptados como pendientes.
4. Auditoría independiente (ChatGPT) y aprobación final; esto NO es APROBADO PARA PRODUCCIÓN.
