# MIL-CONSOL-02 — Entrega parcial (corte 2026-12-17)

Rama `claude/milenium-consolidacion-lab`. A+B1 sigue **NO APROBADO**. D-01…D-07 siguen como respuestas preliminares, no aprobaciones formales.

## Hecho (con evidencia en CI, MariaDB 11.8.9)
| Bloque | Estado | Evidencia |
|---|---|---|
| P5 instalación | IMPLEMENTADO y VERIFICADO TÉCNICAMENTE | `94d461da`: comentario inválido de schema.sql corregido + 3 pruebas estáticas; 13 SQL no repetibles documentados (`MIL-CONSOL-02-SQL-NO-REPETIBLES.md`); instalador de 67 SQL con FKs sin neutralizaciones |
| P2 recorrido real | VERIFICADO TÉCNICAMENTE | `0a79c9d4`: Programación (ruta POST real) → viaje → Reportes Semanales → factura → certificación simulada → emisión → cobro → conciliación → Mayor; sin fixture de plan; negativos, aislamiento y duplicados |
| P4 contrato de notas | IMPLEMENTADO (sin política definitiva) | `70570913`: contrato configurable + diferencia auxiliar-vs-Mayor de solo lectura (sin ajustes automáticos) |
| P3 navegador | PROBADO en CI, alcance parcial | `4d57c33f`…`2b709c31`, job `navegador-consolidado` (27 verificaciones, 14 capturas): guarda de laboratorio REAL del perfil de CI, Next real, 11 pantallas, cobro/idempotencia/sobreaplicación/anulación/anticipo por HTTP real, auditoría de lotes con CSV y aislamiento. Montos: 1201 2076→1976 (anticipo aplicado 100), 2205 −1550→−1525, 4101 sin cambio |
| P7 indicadores | IMPLEMENTADO | `herramientas/indicadores_p7.py` → `MIL-CONSOL-02-INDICADORES-P7.csv` (serie histórica intacta) |

## Conteos P7 (196 filas de la matriz; P0 = 111)
- Implementación técnica completa en laboratorio: SI 79, PARCIAL 43, BLOQUEADA 4, NO 69, N/A 1 (P0: SI 52, PARCIAL 32, BLOQUEADA 3, NO 24).
- Integración sobre esquema consolidado: SI 3 (E07, E10, F11), el resto SIN EVIDENCIA por fila.
- Recorrido de navegador acreditado: SI 2 (E10, G04).
- Homologación contra Milenium: 0 (no hay archivos reales comparados). Aprobación empresarial: 0 (15 dependen de decisión contable). Preparación productiva: 0.
- Regla: solo se marca SI con evidencia explícita; la integración por fila está subestimada a propósito (los recorridos E1–E6/F1/P2 cubren más filas, pero falta el mapeo fila→prueba).

## NO completado en este corte
- **P1**: sin cierre masivo de P0; no se reclasificó la serie histórica (64.6 % sin cambio).
- **P3**: la cobertura de navegador no recorre aún compras, devoluciones, cartera migrada, notas ni cierre contable por UI; son escrituras HTTP y pantallas, no formularios completos.
- **P6**: reportes Milenium (Diario, Mayor, Balance, Estados, Auxiliares, Antigüedad, Bancos, Cheques, etc.) no ampliados; ninguno se excluye, siguen pendientes. No se declara equivalencia con Milenium.
- Limitación: los artefactos de CI (capturas, JSON) no son descargables desde este entorno; quedan en el job `navegador-consolidado`.

---
# Continuación (2026-12-17, cierre masivo P0 y reportes) — SHA a532b663, CI 50075297122 + 50075297322 en verde

## Hecho
- **Bloque C / B02:** `reportes/balance-jerarquico.ts` (+ API `reportes/balance-jerarquico`, CSV, impresión) sobre la jerarquía persistente `cont_cuentas_jerarquia_lab`: padre/hijo, nivel, imputabilidad, subtotales en agrupadoras, totales solo de hojas; un movimiento en agrupadora se lista y marca INCONSISTENTE (no se oculta). Pantalla nueva `/e/[slug]/contabilidad/reportes-financieros`. Prueba B02 (13 tests consolidados) y navegador consolidado.
- **Bloque B:** `reportes/anticipos-clientes.ts` (anticipo → aplicaciones vigentes → factura; concilia con el Mayor 2205: diferencia 0.00 en prueba y en CI). Vista «Cartera vs Mayor» (reutiliza `diferencia-cartera-mayor.ts`): en CI auxiliar 2126.00, Mayor 1976.00, diferencia 150.00 = efecto de notas sin asiento 150.00, residuo 0.00 (se muestra, no se ajusta). Filtros de fecha/cliente, CSV, impresión, aislamiento por empresa/entidad y B1.
- **Navegador consolidado:** 36 verificaciones, 17 capturas (antes 27/14). Descargas con calentamiento previo y reintento del mismo enlace ante un fallo transitorio de `next dev` (registrado en el log).
- **Bloque D:** mapeo requisito → archivo → prueba → CI en `MIL-CONSOL-02-INDICADORES-P7.csv` (columnas Archivos/Prueba/CI). G04 corregido: NO tiene recorrido de navegador (el flujo no existe, clase 6). El indicador de navegador distingue `CONSOLIDADO` (consolidado-navegador.mjs) de `MODULO` (jobs por módulo).

## Relación exacta (serie histórica de clases intacta: 64.6 %)
- Implementación técnica completa en laboratorio: 79 → **85** (P0: 52 → 58). Nuevas: G01, G05, H05, H08 (Tesorería), E07, F11 (la matriz estaba desactualizada; evidencia en código, pruebas y CI). H01–H04, H06, H07 ya contaban como completas.
- Integración sobre esquema consolidado: 3 → **9** (E07, E10, F11, G01, G05, G10, H01 solo alta, H03 solo solicitud/autorización de transferencia, B02).
- Navegador acreditado: CONSOLIDADO 2 (E10, B02); MODULO 11 (G01, G05, G10, H01–H08).
- Bloqueados por Contabilidad (sin cambio): 15 filas clase 8 (p. ej. H13, I04); notas contables, política de caducidad de cheques y formatos bancarios oficiales no se inventan.
- Aprobación empresarial 0, homologación Milenium 0, preparación productiva 0; A+B1 NO APROBADO.

## No completado
- G04 (depósitos/traslados en tránsito), G06–G08, G13, H11 (vínculo con obligaciones), H12 (formatos de impresión por banco: no se inventan formatos oficiales) quedan sin desarrollar.
- Reportes Diario/Mayor/Balance de comprobación/Estados/Libro de bancos/Cheques pendientes/Comprobantes ya existían con filtros y exportación; no se re-validaron ni se declara equivalencia con Milenium. Faltan: reporte de compras y ventas unificado por UI consolidada, auxiliar de proveedor contra Mayor en la nueva pantalla, y la visualización padre/hijo dentro de la pantalla del catálogo de cuentas.
- Bloque E: el navegador consolidado visita CxP y Estados pero no ejecuta aún el recorrido de compras ni de cierre contable sobre el esquema consolidado (existen en jobs por módulo).
