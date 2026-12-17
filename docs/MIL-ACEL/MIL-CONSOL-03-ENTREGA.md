# MIL-CONSOL-03 — Entrega: expansión funcional acelerada de Tesorería y Contabilidad

Fecha: 2026-12-17 · Rama `claude/milenium-consolidacion-lab` · SHA inicial `5c9fb9b1` · SHA de código verificado en CI `291c9e8f`.
Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (vitest consolidado, tsc, eslint y navegador en CI). **No** PROBADO por Contabilidad, **no** homologado con Milenium, **A+B1 sigue NO APROBADO**. Sin merge a main, sin despliegues, sin migraciones reales, sin FEL real, sin datos productivos.

## 1. Lo que se construyó (requisito → escritor → API → pantalla → prueba → CI)

| Req. | Escritor / lectura | API | Pantalla | Prueba (vitest consolidado) | Navegador (CI) |
|---|---|---|---|---|---|
| G04 depósitos y traslados en tránsito (caso Q1,000) | `tesoreria/transitos.ts` + `tes-t11` (lab) | `tesoreria/transitos` | pestaña «Tránsitos» | G04 | sección 5 |
| H11 cheques ↔ obligaciones | `tesoreria/cheques-obligaciones.ts` (solo lectura) | `tesoreria/cheques-obligaciones` | «Cheques y obligaciones» | H11 | sí |
| G07 transferencias entre cuentas propias (A 5,000 / B 2,000, traslado 1,250 → 3,750 / 3,250, total 7,000) | `tesoreria/transferencias.ts` + `tes-t12` | `tesoreria/transferencias/[[...ruta]]` | «Transferencias» | G07 | sección 5b |
| G13 disponibilidad bancaria | `tesoreria/disponibilidad.ts` (solo lectura) | `tesoreria/disponibilidad` | «Disponibilidad» | G13 | sección 5c |
| G06 / G08 movimientos configurables (ingresos/egresos varios, comisiones, intereses, notas, ajustes) | `tesoreria/movimientos.ts` + `tes-t13` | `tesoreria/movimientos/[[...ruta]]` | «Movimientos bancarios» | G06/G08 | sección 5d |
| B08 auxiliares proveedores y bancos vs Mayor | `reportes/auxiliares-mayor.ts` | `reportes-lab/proveedores-mayor`, `bancos-mayor` | «Proveedores vs Mayor», «Bancos vs Mayor» | B08 | sí |
| Reporte unificado de compras y ventas (pendiente de CONSOL-02) | `reportes/compras-ventas.ts` | `reportes-lab/compras-ventas` | «Compras y ventas» | G-CV | sí |
| Jerarquía padre/hijo en el catálogo (pendiente de CONSOL-02) | `estados/jerarquia.ts` | `estados/jerarquia` (GET/PUT/CSV) | pestaña «Jerarquía» del catálogo | G-JER | sí |
| Recorridos consolidados de Compras y de cierre contable | — | — | cxp (facturas, antigüedad) y estados (precierre) | — | sí (al final del script) |
| Validación de Diario, Mayor, Balance, Estados, Libro de bancos, Cheques y Comprobantes | — | existentes | existentes | VAL-REP | — |

Reglas que se respetaron: sin ingreso ni gasto ficticio en traslados propios (solo GTQ); en G06/G08 una operación **sin regla contable configurada se rechaza y no contabiliza**; motivo, evidencia, autorización independiente, idempotencia y reverso vinculado; el extracto nunca se inventa (sin extracto no hay disponibilidad estimada); la cartera no tiene cálculo paralelo (se conserva la diferencia por notas sin asiento); el puerto obligatorio de CxP, los 9 tests fail-closed, los 53 de guardia y los tests financieros de CxC no se tocaron. Los roles contables de las reglas G06/G08 son SINTÉTICOS; la política definitiva es de Contabilidad.

## 2. Verificación (cifras exactas)

- Vitest consolidado: **22/22** (eran 13 al inicio de CONSOL-03; se añadieron 9: G04, H11, G07, G13, G06/G08, B08, G-CV, G-JER, VAL-REP). Local (MariaDB 10.11, guarda simulada) y en CI (MariaDB 11.8.9, guarda REAL del perfil `ci-desechable`).
- Navegador consolidado en CI: **92 controles, 32 capturas**, Next real, guarda REAL, escrituras HTTP reales. Hubo 1 recarga automática de pestaña por el servidor de desarrollo (aviso registrado).
- CI `MIL integración amplia` (run 50113694440, SHA `291c9e8f`): **8/8 jobs en verde**; `MIL-ACEL CxC` (Codex): verde en todos los SHAs.
- `tsc --noEmit` sin errores; eslint sin errores en los archivos tocados.
- Verificaciones **pendientes**: aprobación contable de políticas, prueba manual por Contabilidad, datos reales de Milenium, `next build` de producción (falla por un error de tipos preexistente en `rrhh/prestaciones/page.tsx`, fuera de alcance: se reporta, no se corrige).

## 3. Indicadores (herramienta `docs/MIL-ACEL/herramientas/indicadores_p7.py`; serie histórica sin cambios)

| Indicador (196 requisitos; P0 = 111) | Antes | Ahora | P0 antes → ahora |
|---|---|---|---|
| Implementación técnica completa en laboratorio | 85 SI | **92 SI** | 58 → **60** |
| Integración técnica sobre esquema consolidado | 9 SI | **16 SI** | 9 → **11** |
| Recorrido de navegador acreditado (consolidado) | 2 | **9** | 2 → **4** (MODULO: 11, sin cambio) |
| Homologación contra Milenium | 0 | 0 | 0 |
| Aprobación empresarial | 0 | 0 | 0 |
| Preparación productiva | 0 | 0 | 0 |

Reclasificados con evidencia: G04, H11, G07, G13, G06, G08, B08. No se reclasificó nada por la evidencia de Operaciones. El CSV generado conserva el nombre `MIL-CONSOL-02-INDICADORES-P7.csv`.

## 4. Impedimentos y dependencias de políticas (no se inventó nada)

- Roles contables y cuentas de G06/G08/G07/G04: sintéticos hasta que Contabilidad apruebe el catálogo y las reglas (D-01…D-07 siguen siendo respuestas **preliminares, no formales**).
- G07 contabiliza por cuenta bancaria con el escritor de asientos existente (el motor tiene una cuenta por rol y no puede distinguir bancos).
- G04: acreditar el rol de origen (p. ej. PROVEEDORES) mueve el Mayor sin auxiliar equivalente; las pruebas lo revierten y queda como decisión de Contabilidad.
- Estados financieros: fail-closed si hay cuentas con movimiento sin clasificar (se verificó que lo nombra).
- Evidencia de Operaciones (Mónaco) registrada como **preliminar**: `MIL-CONSOL-03-EVIDENCIA-PRELIMINAR-MONACO.md`. No se tocó Cotizaciones ni Facturación; siguen sin confirmar vigencia/autorización de cotizaciones, límite vs días de crédito, fecha base del vencimiento, DTE y políticas de devoluciones/notas/movimientos bancarios.

## 5. Estabilidad del navegador en CI (para quien mantenga el script)

El servidor `next dev` del job recarga páginas o devuelve «Manifest file is empty» al compilar rutas nuevas. Se añadió calentamiento secuencial de las rutas nuevas, `abrirTab` con reubicación, repetición de secciones de LECTURA (`enSeccion`, que descarta los controles fallidos del conteo) y espera de datos en Disponibilidad. Los controles no se debilitaron: una aserción que falla de verdad falla las 3 veces.

## 6. Commits (19 sobre `5c9fb9b1`)

Funcionales: `cd804cac` G04 · `9a3c9efb` H11 · `9d9c1d59` G07 · `21f2cddb` G13 · `b56967bb` G06/G08 · `e22c2d41` B08 · `480f98d8` compras y ventas + jerarquía · `dfac3645` Compras/cierre y VAL-REP. Resto: estabilización del navegador y documentos.
