# MIL-CONSOL-19 — Cierre técnico de Milenium y estabilización

Rama `claude/milenium-consolidacion-lab` · base publicada `3af7a061` · SHA funcional `166c5d85` · Todo en laboratorio con datos 100 % sintéticos. **Nada está APROBADO PARA PRODUCCIÓN. A+B1 permanece NO APROBADO.** No hubo merge a main, despliegue, migración real (incluida R04), extracción DBF, importación histórica, FEL/INFILE real, cambios a PriceSmart, RRHH/SKAS ni modificación de guardas de laboratorio.

## 1. Resultado
| Requisito | Estado CONSOL-18 | Estado CONSOL-19 | Evidencia (CI) |
|---|---|---|---|
| D01 Facturación manual completa | Prueba funcional pendiente | **Terminado técnicamente en laboratorio** | Playwright, sección «D01 facturación manual» + preparador MariaDB |
| E01 Cartera y saldos por cliente | Prueba funcional pendiente | **Terminado técnicamente en laboratorio** | `E01/R05` en MariaDB 11.8.9, 5,000 facturas |
| R05 Paginación/filtros con volumen | Prueba funcional pendiente | **Terminado técnicamente en laboratorio** | mismo escenario (Mayor, Diario, Libro de ventas) |
| O07 Vigencias fiscales e historial | Prueba funcional pendiente | **Terminado técnicamente en laboratorio** | Playwright, sección «O07 vigencias fiscales» |
| R12 Fallas heredadas | Programación pendiente (39) | **37 corregidas; 2 requieren ratificación** | suite completa sin BD |

Matriz de 195 requisitos: 128 terminados técnicamente · 26 decisión empresarial · 13 homologación · 14 migración postergada · 8 dependencia externa · 6 fuera del alcance activo (CONSOL-18: 124/4 PF/1 PP/25/13/14/8/6). **La categoría de trabajo técnico directamente ejecutable queda agotada; eso NO es el 100 % de Milenium.** La cobertura histórica (162/195 = 83.1 %) no cambia; no se infla ningún porcentaje.

## 2. P0-A — CI y correcciones documentales
- CI de `3af7a061`: «MIL integración amplia» 13/13 y «MIL-ACEL CxC» en verde (run 51238447777 / 51238447823).
- **Corrección documental:** CONSOL-18 afirmó que `bitacora.db.test.ts` se añadía al workflow `mil-cont05d-cxc.yml`. Es falso: ese workflow es **solo manual** (`workflow_dispatch`), está **obsoleto** (sus suites `cobros.db` y `bitacora.db` FALLAN hoy por deriva del esquema B1; run 51237974256) y el último commit **retiró** `bitacora.db.test.ts`. La evidencia válida de CxC/bitácora es el escenario consolidado y «MIL-ACEL CxC». D01 no se dio por acreditado hasta que corrió su propio recorrido.
- Referencia de R12 corregida: **39** heredadas (no 82).

## 3. P0-B — D01 facturación manual (15 puntos)
Escritores reales de Facturación por HTTP (crear, previsualizar, editar, emitir, anulación fiscal simulada); certificación simulada con el servicio FEL real y proveedor MOCK; sin escritor alternativo ni FEL real.
1 borrador manual · 2 varias líneas · 3 edición de cantidades/precios (2,464.00 → 2,714.00 con línea IVA incluido) · 4 base/IVA/total exactos · 5 validación de cliente/viaje/empresa · 6 condición de pago y vencimiento (crédito 30 días → 2027-01-17) · 7 emisión por el escritor real · 8 certificación simulada · 9 cartera de CxC con saldo exacto · 10 asiento contable exacto (Clientes +1,120.00, Ventas −1,000.00, IVA −120.00, UN asiento) · 11 idempotencia · 12 rechazo de emisión inválida (sin número, número duplicado, factura ya emitida) · 13 revocación de B1 (emisión 4xx y creación 403, sin efectos parciales) · 14 rollback sin efectos parciales · 15 anulación fiscal simulada con UN reverso vinculado (Clientes −784.00), idempotente.
**Hallazgo (decisión empresarial):** una factura emitida **sin certificar** queda Emitida, con vencimiento y en la cartera, pero **no genera partida** (NO_APLICA); el Mayor solo se mueve con la certificación.

## 4. P0-C — E01 + R05 (volumen sintético)
Extiende el escenario R08 (que queda intacto): `E01_FACTURAS=5000` en CI, 12 clientes, escritores reales (borrador → certificación MOCK → emisión), 2,502 cobros (totales, parciales y multifactura; 1 de cada 9 anulado), 4 anticipos con una aplicación reversada, 50 notas de crédito/débito con efecto contable, 4 compensaciones CxC↔CxP con autorización independiente. Un modelo independiente (Decimal) se compara con: saldo exacto por factura y cliente, estado derivado, cartera abierta, antigüedad por tramo al corte, estado de cuenta por cliente, filtros (fecha/estado/cliente/número), paginación estable (páginas de 7 = páginas de 100, sin duplicados), exportes = conjunto consultado, Mayor de Clientes por mes (delta exacto = Σ saldos), Libro Diario (todos los asientos cuadran, sin repetidos), Libro de ventas (documentos y base + IVA = total), aislamiento contra la entidad 11 y la empresa 2.
**Medición en CI (MariaDB 11.8.9 desechable, runner compartido):** carga de 5,000 facturas 211.9 s; 2,502 cobros 74.6 s; consulta más lenta 165 ms (Mayor por mes), cartera por página de 100 ≤ 125 ms, antigüedad ≤ 32 ms, estado de cuenta ≤ 22 ms, Libro Diario ≤ 44 ms. No hubo causa de rendimiento que corregir; no se tocó ningún cálculo financiero. Local (MariaDB 10.11): 2,000 facturas en 91 s; 5,000 en 235 s.
**Límites honestos:** una sola entidad emisora (10); datos sintéticos; **R08 NO se homologa** contra el volumen real de Milenium. El Mayor tiene tope de 5,000 líneas por cuenta y rango (por diseño): el escenario lo consulta por mes.

## 5. P0-D — O07 vigencias fiscales (Playwright + API)
Sobre el estado que deja A10: creación de versión por la pantalla (91), autorización independiente (94, quien emite no consume), activación (92), vigencia inicial y posterior (antes de toda vigencia → 409; hueco → 409), versión acotada, conservación de versiones previas (la versión 1 no se altera), documentos históricos con su regla original y documentos nuevos con la versión que corresponde, rechazo de versión solapada, rechazo por falta de regla obligatoria, revocación con motivo, inmodificabilidad de lo ya registrado (IVA y regla aplicada no cambian al revocar), historial en pantalla, aislamiento por entidad/empresa y rechazo de usuario sin permisos (403). No se inventó ni aprobó ninguna tasa (todas sintéticas).

## 6. P1 — R12 (39 → 2)
Clasificación individual: **A mocks desactualizados: 31** (edición de vehículos con escritor transaccional 10; combustible autorización/estaciones 8; tipo de unidad 2; catálogo de vehículos 1; catálogos TMS de gastos/fondos 9; catálogos de planes 1) · **B fixtures/dependencias obsoletas: 3** (Next 16.4.6 y wrapper de build 2; guarda de exportar-imagen 1) · **C acoplamiento al orden interno: 3** (`programacion-tc`: ahora localiza cada parámetro del UPDATE por el nombre de su columna en el SQL, no por posición desde el final) · **D defectos funcionales reales: 0** · **E contratos que requieren ratificación: 2** (guardas de Compras contra el commit base `aebfdc1e`).
Corregidas en pruebas, sin cambiar comportamiento de escritores ni debilitar guardas, permisos, aislamiento de empresa o propiedad del vehículo (las aserciones de 403/propiedad se conservan). En el catálogo de gastos, la expectativa de solicitantes ahora refleja el contrato vigente documentado en `identidad-administrativa.ts` (Contabilidad y otros roles pueden solicitar). Cinco commits independientes; 37 filas retiradas de `ci/integracion/fallas-conocidas.tsv` solo tras demostrar que pasan (quedan 2).

## 7. Verificaciones
- Compilación: `npx tsc --noEmit` sin errores. ESLint: sin errores en los archivos tocados (2 advertencias preexistentes en el script de navegador).
- Vitest: suite completa sin BD en CI (job suite-completa) y escenario consolidado en MariaDB 11.8.9.
- Playwright (CI): navegador consolidado por grupos. Los 13 jobs de «MIL integración amplia» y «MIL-ACEL CxC» se conservan.
- CI del SHA funcional `166c5d85`: «MIL integración amplia» 13/13 (run 51349282484) y «MIL-ACEL CxC» (run 51349282485) en verde. Historial de CONSOL-19: D01 falló dos veces en CI por supuestos míos sobre el sistema (la emisión sin certificar no asienta; la cartera es paginada) y se corrigió el recorrido, no el sistema.

## 8. Archivos
`docs/MIL-ACEL/MIL-CONSOL-19-{ENTREGA,PENDIENTES-REALES,CANDIDATO-HOMOLOGACION,GUIA-DEMO-CONTABILIDAD}.md`, `MIL-CONSOL-19-RUTA-CRITICA.csv/.md`, `-TAREAS-PENDIENTES.csv`, `-INVENTARIO-EVIDENCIA.csv`, `-PENDIENTES-POR-RECORRIDO.csv`; herramientas `evidencia_19.py` y `ruta_critica_19.py`.
