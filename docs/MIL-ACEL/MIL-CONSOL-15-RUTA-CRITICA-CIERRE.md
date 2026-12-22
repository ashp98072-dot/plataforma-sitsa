# MIL-CONSOL-15 — Ruta crítica de cierre (clasificación de requisitos de la matriz)

Fecha: 2026-12-22. Laboratorio sintético. **Nada está APROBADO PARA PRODUCCIÓN; A+B1 permanece NO APROBADO.** Los indicadores históricos de la matriz no se reclasificaron en esta entrega (cobertura 162/195 = 83.1 %, implementación completa 28 = 14.4 %, integración efectiva 24 = 12.3 %, de MIL-CONSOL-14).

| Clase | Contenido | Qué lo desbloquea |
|---|---|---|
| 1. Técnicamente terminado (laboratorio) | Requisitos con API, pantalla, MariaDB y Playwright acreditados en CI (ver entregas 13 y 14), más las políticas de autorización A14/A15/R03 de esta entrega (CI verde en `5dd24c99`). | Solo homologación y aprobación empresarial. |
| 2. Pendiente de programación | P0-D (integración financiera de J01/J04/J05 con fondos/viáticos de TMS y Tesorería), recorrido Playwright de Reportes Semanales→Contabilidad (E2E en pantalla), reversos/anulación de reporte ya facturado, A09 (inventario de roles por escritor), H12 (administración de formatos de cheque), UI de planificación de D04, huecos K01/K02/M01. | Programación. Para P0-D y A09 falta además el contrato contable (ver clase 3). |
| 3. Solo decisión de negocio | Cuentas y política contable de caja chica/anticipos/diferencias de arqueo; tratamiento fiscal definitivo de notas; ratificación de las políticas de autorización (montos y niveles); cuentas definitivas por rol (A09). | Decisión de la administración/contabilidad. |
| 4. Dependen de terceros | INFILE/FEL real, bancos reales, formatos de cheque válidos por banco, Milenium real (homologación). | Terceros/accesos reales (prohibidos en este alcance). |
| 5. Migración pospuesta | Históricos, saldos reales, cortes, DBF. | Fase de migración (no iniciada). |
| 6. SKAS / RRHH | Módulos no iniciados. | Otro proyecto. |
| 7. Secundarios a confirmar por Walter | Requisitos de menor prioridad sin criterio escrito. | Confirmación de Walter. |

## Impedimentos de clase 2 y 3 aún removibles por programación (sin reclasificar)
- **P0-D**: sin un contrato contable sintético seguro para fondos/anticipos no se publicó ningún asiento automático. Programable ya: vincular el fondo de caja chica a una solicitud de fondos de TMS **solo como referencia** y conciliar subauxiliar vs. saldo de Tesorería; los asientos dependen de clase 3.
- **P0-E**: el recorrido viaje→reporte→factura→cobro→conciliación→Mayor ya está acreditado en MariaDB (prueba consolidada); falta acreditarlo en Playwright y cubrir anulación/reverso tras facturar.
- **A09/H12/D04/K/M**: programables en laboratorio con reglas sintéticas explícitas; no se iniciaron en esta entrega.
- **Políticas de autorización**: ya pueden configurarse en laboratorio; su ratificación es clase 3.

## Recorridos funcionalmente completos en laboratorio pendientes de homologación
Los de las entregas 13–14 (E04, E08, E11 financiero, E13, F06, C02, D05, G14, notas fiscales E07, caja chica, partidas recurrentes, facturación recurrente controlada) y las políticas A14/A15/R03. El E11 y E07 completos desde pantalla y P0-C quedan **PROBADOS en navegador de laboratorio** (CI `5dd24c99` verde).

> Actualización MIL-CONSOL-15B: la clasificación individual de los 195 requisitos aplicables está en `MIL-CONSOL-15B-RUTA-CRITICA-INDIVIDUAL.md` (y `.csv`).
