# MIL-CONSOL-20 — Entrega: cierre de integridad financiera y preparación del candidato

Fecha: 2026-12-23. Rama `claude/milenium-consolidacion-lab`. Base documental `e0a13bf0`, funcional `166c5d85`.
**Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio sintético. No PROBADO por el negocio. No APROBADO PARA PRODUCCIÓN. A+B1 NO APROBADO.** Sin merge, despliegue, migración real, FEL/INFILE real, DBF ni credenciales productivas; PriceSmart, RRHH y SKAS intactos.

## Resultado por bloque
| Bloque | Resultado | Evidencia |
|---|---|---|
| P0-A pendientes de certificación | Clase contable única, reporte `cartera-contable` (cartera contabilizada = Mayor salvo diferencias explicadas; exposición pendiente aparte), guarda opt-in, regularización explícita idempotente | `pendientes-certificacion.db.test.ts` 9/9 (MariaDB 11.8.9), recorrido consolidado, Playwright (contab) |
| P0-B notas sin Mayor | `MIL_CXC_NOTAS_EXIGIR_ASIENTO` falla cerrado; reversión de efecto asentado solo por vía contable; efectos históricos clasificados, sin partidas retroactivas | recorrido consolidado «P0-B (MIL-CONSOL-20)» |
| P0-C versiones retroactivas | Rechazo entero al crear y autorizar si alteraría documentos/períodos cerrados; reintento de transacción completa; sin excepciones inventadas | recorrido consolidado «P0-C», Playwright (consol11, sección O07) |
| P1-A R12 | Causa real doble: (1) checkout superficial en CI («bad object» al comparar con `aebfdc1e`; **ampliar el checkout activa 27 pruebas hoy omitidas de Flota/programación que fallan por otros proyectos, por eso NO se amplió**); (2) 898 commits de otros proyectos con archivos RRHH/portales/sql. Candidato `guarda-alcance-compras.ts` (por commit, base inmutable, 6 pruebas incl. negativas). Las 2 guardas heredadas **no se modificaron**; siguen fallando de forma conocida hasta ratificar (D-7) | `guarda-alcance-compras.test.ts` (7 pruebas; las 2 que necesitan historial se omiten en el CI superficial y corren en clon completo) |
| P1-B `mil-cont05d-cxc.yml` | No es «solo manual»: también corre en pushes a ramas `codex/*`. Cobertura exclusiva (cobros, cxc, antigüedad; bitácora) **recuperada** en MIL-ACEL CxC reparando fixtures (B1, viajes atribuidos, tablas de reportes vacías) **sin debilitar controles**; 3 expectativas actualizadas a la conducta vigente (403/404 y formato `GTQ`) | MIL-ACEL CxC verde (11.8.9) |
| P1-C 26 decisiones | Matriz de inventario `MIL-CONSOL-20-DECISIONES-MATRIZ.csv` (mecanismo / configuración / no programado / alternativa sintética / decisión / evidencia). **No se implementó mecanismo nuevo**: lo independiente de política ya existía (estado de cuenta, cierre, caja chica, catálogo de operaciones) y lo restante requiere decisión | matriz + `DECISIONES-PARA-RATIFICACION.md` |
| P1-D R01 / PR #708 | Abierto, borrador, 17 archivos con migración SQL de login; **dependencia interna** (Codex/Walter), no externa; sin trabajo de laboratorio posible sin su código; no se fusiona | consulta REST de solo lectura |

## Hallazgos para decisión (ver `DECISIONES-PARA-RATIFICACION.md`)
Factura emitida sin certificar no puede certificarse después (D-1); momento de reconocimiento (D-2); pagos legados sin asiento (D-3); notas sin asiento (D-4); saldos migrados y guarda (D-5); excepción retroactiva fiscal (D-6); ratificación de 4 pares commit/archivo de Compras (D-7); A+B1 (D-8).

## Cambios a guardas (transparencia)
- `src/lib/fel/dominio.test.ts`: añadida **una excepción exacta de archivo de prueba** (`pendientes-certificacion.db.test.ts`, MockFelProvider), igual que las 4 existentes; ningún módulo productivo puede importar el servicio FEL.
- Ninguna otra guarda, permiso ni control B1 se debilitó. Las expectativas de `cobros.db`/`bitacora.db` se alinearon a la conducta B1 vigente (rechazo igualmente sin escrituras).

## Hallazgos técnicos de MariaDB 11.8.9
Error 1020 (`innodb_snapshot_isolation`) y un interbloqueo emisión↔autorización no aparecen en 10.11 local. Se añadió reintento de transacción completa (1213/1205/1020) en regularización, creación/autorización de reglas fiscales y emisión de autorizaciones de contenido.

## Verificaciones
- TypeScript (`tsc --noEmit`, solo): limpio. ESLint de archivos tocados: limpio.
- Local (10.11): pendientes 9/9; recorrido consolidado 73 ✓ | 2 omitidas; 4 suites heredadas 13+34+… verdes; guarda de Compras 6/6.
- CI 11.8.9 (run 51384742033, SHA `ab0eec1e`): MIL-ACEL CxC verde (incluye las 4 suites heredadas); instalacion-consolidada, facturacion-fiscal, cxp, tesorería, rep-sem y los 5 navegadores consolidados verdes (Playwright P0-A y P0-C incluidos). `suite-completa` falló solo por fallas nuevas propias, corregidas después: la guarda FEL (excepción exacta de archivo de prueba) y las pruebas de historial de la guarda de Compras (checkout superficial → se omiten allí). El intento de `fetch-depth: 0` se **revirtió** (activaba pruebas ajenas). Confirmación del último commit: ver informe final.
- Pendiente: aprobación del negocio (D-1…D-8); prueba contra datos reales; PROBADO / APROBADO PARA PRODUCCIÓN.

## Riesgos
Ver `MIL-CONSOL-20-CANDIDATO-HOMOLOGACION.md` §Riesgos.
