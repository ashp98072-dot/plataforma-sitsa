# MIL-CONSOL-19 — Versión candidata de laboratorio para iniciar la homologación de negocio

**Esto NO es una aprobación.** Es el punto de partida técnico estable para que Contabilidad y la administración empiecen a homologar. Nada está APROBADO PARA PRODUCCIÓN; A+B1 permanece NO APROBADO; no se declara aceptación de negocio.

## 1. Identificación
- Rama: `claude/milenium-consolidacion-lab` · **SHA funcional `166c5d85`** (los commits posteriores solo tocan documentación).
- Entorno: laboratorio con datos 100 % sintéticos; guarda de laboratorio real; sin FEL/INFILE real; sin migraciones ni importación histórica.

## 2. Funcionalidad acreditada técnicamente en laboratorio
128 de 195 requisitos (detalle en `MIL-CONSOL-19-RUTA-CRITICA.csv` e `-INVENTARIO-EVIDENCIA.csv`). Estado de evidencia: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (compilación, lint, Vitest, MariaDB 11.8.9, Playwright en CI) y PROBADO con datos sintéticos; **ninguno APROBADO PARA PRODUCCIÓN**.

Recorridos de negocio completos (con escritores reales y Mayor conciliado):
1. Facturación manual: borrador → edición → emisión → certificación simulada → cartera → asiento → anulación fiscal simulada con reverso (D01).
2. Facturación desde Reportes Semanales hasta cobro y póliza (REP-SEM integrado, D02/D05/E05).
3. Cartera y cobros: parciales, totales, multifactura, reversos, anticipos, notas, compensaciones; volumen sintético de 5,000 facturas (E01/R05).
4. Compras → recepción → obligación de CxP → pago, notas de crédito, anticipos, compensaciones (C03/C07/C08/F07).
5. Programación y ejecución de pagos con autorización independiente (F05).
6. Cheques, chequeras, conciliación bancaria y de ingresos, tránsito, transferencias entre cuentas (G04–G13, H06/H07).
7. Libro Diario, Libro Mayor, balance, estados financieros, flujo de efectivo, libro de ventas/compras.
8. Cierre y reapertura contable (B11) y configuración fiscal versionada (O07).

## 3. Resultados de CI
Workflows «MIL integración amplia» (13 jobs) y «MIL-ACEL CxC» sobre el SHA funcional: **«MIL integración amplia» 13/13 jobs en verde (run 51349282484) y «MIL-ACEL CxC» en verde (run 51349282485)**, incluida la suite completa sin BD (con la lista de fallas conocidas reducida a 2 filas), la sección D01 y la sección O07 del navegador y el escenario E01 de 5,000 facturas. Escenario de volumen E01 en MariaDB 11.8.9: 5,000 facturas, 72 pruebas verdes, consulta más lenta 165 ms. Referencia previa: `3af7a061` 13/13 y CxC en verde.

## 4. Fallas conocidas que permanecen
`ci/integracion/fallas-conocidas.tsv`: **2 filas** — `src/lib/compras/contratos.test.ts` y `src/lib/compras/requerimiento-ui.test.ts` (guardas contra el commit base `aebfdc1e`; requieren ratificar la nueva base). Workflow manual `mil-cont05d-cxc.yml`: obsoleto, sus suites `cobros.db`/`bitacora.db` fallan por deriva de esquema; no forma parte de la evidencia.

## 5. Decisiones empresariales indispensables antes de homologar
Ver `MIL-CONSOL-19-PENDIENTES-REALES.md` §1 (26). Las que condicionan la prueba con Contabilidad: IVA/redondeo (A10, D13), ISR/retenciones (C10, D14), segregación y permisos (A14, R03), aprobación de A+B1 (O09), numeraciones (A08), formato del estado de cuenta (E09), facturación consolidada (D03), política de emisión sin certificar y de retro-fechado de versiones fiscales.

## 6. Dependencias externas
INFILE/FEL real y sandbox (D06, D07, D09, D10, D22), formato ASISTE LIBROS (O03), PR #708 de Codex (R01), versión de MariaDB y privilegio TRIGGER del hosting (R10).

## 7. Funcionalidad excluida
RRHH/SKAS (P02, P04, P06, Q05), UAT con usuarios reales (R11), evento de planilla (B04). Migraciones y datos históricos (14 requisitos S/B/G/F/O): extracción DBF, importación, saldos iniciales, XML históricos. PriceSmart no se toca.

## 8. Riesgos
- Las reglas contables, de IVA y de crédito son **sintéticas**: sirven para probar mecanismos, no son política aprobada.
- Una factura emitida sin certificar no asienta (cartera ≠ Mayor hasta certificar).
- El volumen de Milenium es desconocido: E01/R05 no homologa R08 y usa una sola entidad emisora.
- El Mayor limita 5,000 líneas por cuenta y rango (consultar por período).
- Las pruebas de navegador dependen de `next dev` y de runners compartidos (los tiempos de CI varían).
- Dos guardas de Compras en rojo conocido hasta ratificar su base.

## 9. Condiciones para iniciar la homologación formal
1. Contabilidad y la administración reciben `MIL-CONSOL-19-PENDIENTES-REALES.md` y deciden o delegan cada decisión indispensable (o acuerdan seguir con valores sintéticos rotulados).
2. Se aprueba (o no) A+B1 por la administración.
3. Se fija el volumen real de Milenium para R08 y se levanta evidencia con datos neutros (sin migrar).
4. Se acuerda el calendario de la demostración guiada (`MIL-CONSOL-19-GUIA-DEMO-CONTABILIDAD.md`), con datos sintéticos.
5. Se ratifica la nueva base de las 2 guardas de Compras.
La homologación formal NO se inicia con este documento.
