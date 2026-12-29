# NOVALVION — Bloque 07: aceleración del cierre de Milenium

Rama `claude/novalvion-b07-cierre-milenium`, basada en el candidato B06 `d608ef27` (congelado, no modificado). Datos SINTÉTICOS; sin datos reales, credenciales, FEL real ni migración real. A+B1 permanece **NO APROBADO**.

## 1. Hallazgo de la revisión de las matrices (195 aplicables)
Estado generado por `docs/novalvion/herramientas/matriz_b07.py` → `B07-MATRIZ-ESTADO-REQUISITOS.csv` (criterios originales sin alterar):

| Estado B07 | Requisitos |
|---|---|
| Completo y verificado | 24 |
| Integrado (laboratorio/CI, con recorrido consolidado) | 60 |
| Parcial (sin recorrido consolidado propio en el inventario CONSOL-19) | 44 |
| Pendiente de homologación (datos/evidencia con la administración) | 13 |
| Bloqueado: decisión empresarial | 26 |
| Bloqueado: migración no autorizada (datos/DBF/XML históricos) | 14 |
| Bloqueado: dependencia externa (INFILE, SAT) | 8 |
| Bloqueado: fuera del alcance activo (RRHH/SKAS) | 6 |
| No aplica | 1 |

Los **18 «sin cobertura»** (`MIL-ACEL-HOSTINGER-01-18-SIN-COBERTURA.csv`) son todos no programables hoy: D07/D09/O03 dependen de INFILE/SAT; O08/S01/S03/S06/S07/S09 de datos históricos de Milenium (migración no autorizada); P02/P04/P06/Q05 de RRHH/SKAS (fuera de alcance); P01/P03/P05/R08/R11 requieren evidencia/homologación. **No quedan requisitos de programación sin decisión, dato o tercero** en esa lista; el trabajo técnico restante está en los 44 «parciales», que son de evidencia de recorrido (no de funcionalidad faltante) y se cierran con homologación humana.

## 2. P0 — verificación de desembolsos a proveedor sin obligación vinculada
- B06 ya rechaza (409 `DESEMBOLSO_SIN_CLASIFICACION_CONTABLE`) el evento genérico para beneficiarios no-PROVEEDOR (probado 15/15 en MariaDB local con el caso real OTRO).
- B07 añade en `pagos-tesoreria.db.test.ts` la regresión: un desembolso a PROVEEDOR **sin factura/obligación** reduce el Mayor de Proveedores (clasificación acreditada), **no** mueve el auxiliar ni crea pagos/aplicaciones por omisión (queda como partida conciliatoria explícita del reporte «Pagos pendientes de aplicación»), y un beneficiario OTRO se rechaza sin efectos. *Estado: IMPLEMENTADO; el arnés de Tesorería no corre localmente (falta la tabla de políticas: problema de entorno conocido), CI es el juez.*

## 3. P1 — migración (ver `B07-GUIA-MIGRACION-MILENIUM.md`)
Las herramientas (10 formatos neutros, previsualización, rechazos, duplicados, conciliación, idempotencia, reversión, promoción controlada, respaldo/restauración) ya existen; en B07 se **revalidaron** 17/17 pruebas locales (MariaDB 10.11). Guía definitiva redactada; nada ejecutado. `PROVEEDOR`, `CHEQUE_PENDIENTE` y `DOC_CXP` siguen no promovibles por decisiones de Contabilidad.

## 4. P2 — pruebas integrales y rendimiento
- Programación (B06 grupo `operaciones`), incorporación a Reportes Semanales, generación de borrador, idempotencia/duplicados (I5, I28, I29) y recorrido financiero Facturación→CxC→Tesorería→Contabilidad (I4–I29, F3–F6) ya están cubiertos por el f8 y la matriz amplia; B07 no los duplica.
- Nuevo `rendimiento-financiero.db.test.ts`: cartera CxP con 20 000 facturas (local: 412 ms) y **20 usuarios concurrentes** leyendo la misma cartera (local: 5.4 s en total, resultados idénticos); seguimiento concurrente de dos empresas sin cruce. Workflow `b07-simulacion-rendimiento.yml` (MariaDB 11.8.9) ejecuta además la simulación de enero 2027 sobre el SHA B07.
- Pendiente: medición de facturas/cobros/pagos emitidos concurrentemente a escala (escritores), por requerir arnés con FEL/Tesorería completos.

## 5. P3 — qué impide hoy reemplazar Milenium
1. **Decisiones de Contabilidad** (26 + transversales): `B07-DECISIONES-CONTABILIDAD-CONSOLIDADAS.md`. Bloquean sobre todo IVA/redondeo (A10/D13), segregación/permisos (A14/R03), facturación consolidada (D03), formato de estado de cuenta (E09).
2. **FEL real (INFILE) y archivo de la SAT**: documentación y sandbox externos.
3. **Migración de datos reales**: DBF/saldos/histórico/XML no autorizados.
4. **Homologación humana en Windows/servidor** (en curso por Walter y Dirección).
5. **A+B1 NO APROBADO**.
Todo lo técnicamente posible sin esos insumos está implementado; no se inventó ninguna política.
