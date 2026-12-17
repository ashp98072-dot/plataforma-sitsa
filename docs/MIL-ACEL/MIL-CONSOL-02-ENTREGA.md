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
