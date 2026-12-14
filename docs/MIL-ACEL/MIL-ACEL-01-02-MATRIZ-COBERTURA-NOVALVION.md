# MIL-ACEL-01-02 — Matriz de cobertura de NOVALVION frente a Milenium

La matriz completa (195 filas, 23 columnas) está en [CSV](MIL-ACEL-01-02-MATRIZ-COBERTURA.csv) y [XLSX](MIL-ACEL-01-02-MATRIZ-COBERTURA.xlsx), con hoja de resumen. Se genera con `herramientas/generar_matriz.py`, que **falla si una ruta de código citada no existe** en el árbol. Una fila no se marca como completa por tener tabla, API, pantalla, documento o prueba unitaria: la clase 1 exige recorrido probado y trazabilidad (aun así, "verificada" significa técnicamente, no aprobada por Contabilidad).

Código revisado: `codex/milenium-integracion-consolidada` @ `f9a46189` más `claude/milenium-tesoreria` @ `2a73bef1` (diseño) y `claude/reportes-integracion-milenium` @ `09d12df0`. `main` @ `8266dac0`.

## Clasificación (1–10) por módulo

| Módulo | Total | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Esfuerzo abierto (d-p) |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| A Configuración | 15 | 2 | 8 | 0 | 0 | 1 | 0 | 1 | 2 | 0 | 1 | 40 |
| B Contabilidad general | 21 | 6 | 6 | 1 | 0 | 3 | 3 | 0 | 1 | 0 | 1 | 73 |
| C Compras | 14 | 5 | 1 | 0 | 1 | 2 | 3 | 0 | 1 | 0 | 1 | 46 |
| D Facturación y ventas | 24 | 3 | 10 | 1 | 1 | 5 | 2 | 1 | 1 | 0 | 0 | 110 |
| E Cuentas por cobrar | 15 | 1 | 6 | 1 | 0 | 1 | 1 | 2 | 1 | 0 | 2 | 40 |
| F Cuentas por pagar | 12 | 6 | 1 | 0 | 0 | 1 | 3 | 0 | 1 | 0 | 0 | 27 |
| G Bancos y Tesorería | 14 | 0 | 2 | 0 | 0 | 4 | 7 | 0 | 0 | 0 | 1 | 67 |
| H Cheques y chequeras | 13 | 0 | 0 | 0 | 0 | 12 | 0 | 0 | 1 | 0 | 0 | 41 |
| I Vouchers y comprobantes | 4 | 0 | 1 | 0 | 0 | 1 | 1 | 0 | 1 | 0 | 0 | 15 |
| J Caja y gastos | 6 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 1 | 0 | 3 | 24 |
| K Activos fijos | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 22 |
| L Inventarios y costos | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 15 |
| M Presupuestos y control | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 15 |
| N Estados financieros y reportes | 9 | 1 | 0 | 0 | 0 | 0 | 5 | 0 | 2 | 0 | 1 | 45 |
| O Obligaciones fiscales | 9 | 0 | 1 | 0 | 1 | 0 | 1 | 5 | 0 | 0 | 1 | 45 |
| P Planillas e integración SKAS | 6 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 1 | 0 | 3 | 25 |
| Q Integración con módulos NOVALVION | 6 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 5 | 0 | 0 | 22 |
| R Transversales | 12 | 0 | 7 | 0 | 0 | 0 | 2 | 0 | 1 | 0 | 2 | 43 |
| S Migración de Milenium | 9 | 0 | 0 | 0 | 0 | 0 | 8 | 1 | 0 | 0 | 0 | 44 |
| **Total** | 195 | 24 | 43 | 5 | 4 | 32 | 36 | 10 | 19 | 1 | 21 | 759 |

Leyenda: 1 implementada y verificada · 2 parcial · 3 implementada no integrada · 4 implementada bloqueada · 5 diseñada sin implementar · 6 no desarrollada · 7 omitida en planes · 8 pendiente de decisión de negocio · 9 no aplicable · 10 no verificable por falta de evidencia.

## Medición de avance (con denominador explícito)

Denominador: **194 funcionalidades aplicables** (195 menos 1 no aplicable). Cada funcionalidad cuenta igual, sin ponderar; el avance en esfuerzo se muestra aparte porque una funcionalidad grande pesa más.

| Métrica | Valor | Cómo se calcula |
|---|--:|---|
| Cobertura identificada | 195 funcionalidades | Filas de la matriz; **puede crecer** al recibir la lista de opciones de menú de Milenium |
| Implementadas y verificadas (clase 1) | 24 (12 %) | Código con pruebas, incluido CI sobre MariaDB 11.8.9 donde aplica |
| Parciales, no integradas o bloqueadas (2–4) | 52 (27 %) | Existe código, falta cierre, integración o desbloqueo |
| Solo diseñadas (5) | 32 (16 %) | Documento, SQL borrador o laboratorio, sin operación |
| No desarrolladas u omitidas (6–7) | 46 (24 %) | Sin código; 10 de ellas nunca estuvieron en un plan |
| Pendientes de decisión de negocio (8) | 19 (10 %) | Requieren a Contabilidad o Administración |
| No verificables por falta de evidencia (10) | 21 (11 %) | Falta saber si Milenium lo usa |
| Listas para validación de negocio | 0 | Ninguna funcionalidad tiene aceptación formal de Contabilidad |
| Esfuerzo abierto estimado | 759 días-persona (P0 424, P1 194, P2 119, P3 22) | Suma de estimaciones por fila; incertidumbre ±50 %, sin ajustar por paralelismo |

Para la preparación de producción el avance es **cero** aprobado: no hay validación de negocio, ensayo de migración ni piloto con FEL real. El avance de desarrollo (12 % verificado, 39 % con algún código) no debe leerse como avance hacia producción.

## Lo que la matriz muestra

- **Fortalezas (clase 1):** partidas manuales, Diario, Mayor, balance de comprobación, calendario, CxP (facturas, pagos, antigüedad, estado de cuenta, integridad), retención ISR, duplicados, Reportes Semanales, bitácoras y aislamiento por entidad.
- **El centro del problema:** de las 111 funcionalidades P0, solo 17 están verificadas; 26 son diseño, 18 no existen y 5 nunca se habían planificado.
- **Hueco mayor:** Bancos/Tesorería y Cheques (27 filas, ninguna verificada), Fiscal (libros de IVA, ASISTE LIBROS) y Migración (8 de 9 sin desarrollar).
- **Dependencias externas** (marcadas con responsable Contabilidad o TI): decisiones, muestras de cheques y extractos, formato de SKAS, credenciales de INFILE.

## Método de estimación de esfuerzo

Días-persona de trabajo experto asistido, incluyendo pruebas y documentación, sin tiempos de espera por terceros. Es una estimación a partir del tamaño de componentes comparables ya construidos (p. ej., CxP M3A/M3B1) y no un compromiso. Se espera ±50 %. No incluye UAT ni capacitación más allá de la fila R11.

## Cómo se evidenció Milenium

Fuentes únicas: `docs/AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md` (análisis estático de una copia, sin código fuente ni acceso a la aplicación), `MILENIUM-M1B-CALIBRACION-PROCESOS.md`, `MIL-CONT-05-INVENTARIO-PLAN-SUSTITUCION.md` y los demás documentos de homologación. Las filas con evidencia "Solicitado en MIL-ACEL-01" o clase 10 **no tienen evidencia directa de uso** y se pidieron a Contabilidad en [08](MIL-ACEL-01-08-INFORMACION-REQUERIDA-CONTABILIDAD.md).
