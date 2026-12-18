# MIL-CONSOL-05 — Entrega

Base: `a6b4fa15`. Rama: `claude/milenium-consolidacion-lab`. Fecha: 2026-12-18. **A+B1 sigue NO APROBADO.** Sin merge a main, sin despliegue, sin migraciones reales, sin FEL real. No se afirma equivalencia ni homologación con Milenium.

## Estado de CI (navegador consolidado, bloque C)
| Corrida | SHA | Resultado |
|---|---|---|
| 50315542301 | `c839fe92` | 8/8 verde |
| 50317344678 | `02ff2eda` | ROJO: carrera de compilación de `next dev` («Manifest file is empty» en `estados/trazabilidad`); sin fallo de negocio |
| 50319239395 | `48ebea1a` | ROJO: refresco completo de `next dev` abortó una recarga; sin fallo de negocio |
| 50321090535 | `e5a5e31f` | 8/8 verde |
| 50322982034 | `f437a5a4` (solo documentación sobre el mismo código) | 8/8 verde (segunda corrida verde consecutiva con 50321090535) |

MIL-ACEL CxC verde en `c839fe92` (50315542339). Las corridas 50321090535 y 50322982034 son consecutivas e independientes (ejecuciones distintas, servidor `next dev` nuevo, base nueva).
Las corridas previas fallaron por causas distintas, todas corregidas sin relajar aserciones: aislamiento de lotes (aserción ahora compara contra los lotes reales de B), tabla `cont_asiento_operacion_lab` ausente del manifiesto, carrera de compilación de `next dev` («Manifest file is empty») en rutas de tránsitos (calentamiento), defecto real de pantalla (la recarga borraba el aviso «Reversión registrada»), y carreras del arnés (esperar el asiento consultado y el estado final de la pantalla). Una única recarga registrada (AVISO) cubre la carga del selector de migración en `next dev`; no envuelve aserciones de negocio.

**Requisito C acreditado: dos corridas verdes consecutivas e independientes del job `navegador-consolidado` (50321090535 y 50322982034).** Salvedad honesta: `next dev` sigue siendo inestable por naturaleza (dos corridas rojas intermedias por carreras de compilación); la mitigación es de arnés y no elimina la causa. Código final de pruebas: `e5a5e31f`.

## Bloques
- **A (CxC)**: incorporados selectivamente Codex `f669222d` (CXC-12) y `cd68df63` (CXC-13) en `43a27995` y `10b554f8`. Prueba consolidada CXC-U: factura pendiente Q550 + documento migrado Q700 vencido = cartera unificada Q1,250 (API, Excel, filtros origen/vencimiento, cartera vs Mayor, coexistencia con pagos de proveedores). Se conservan guardas de laboratorio, escritores reales, protección de cuentas de control, puerto CxP y fail-closed. **Límite de crédito: contrato no operativo (ningún escritor lo usa). Notas: sin asiento definitivo.** No se reclasifican como completos. CXC-14 (`12370201`) NO se incorporó (instrucción del usuario); queda para la siguiente integración.
- **Hallazgo de colaciones**: tablas base `utf8mb4_general_ci` vs tablas de laboratorio `uca1400_ai_ci` causaban «Illegal mix of collations» en lectores de CxC de Codex. Se añadió `COLLATE` explícito en 5 puntos (`antiguedad-cxc.ts`, `cuentas-por-cobrar.ts` ×2, `cxc.ts`, `anticipos-saldo-lab.ts`, `cobros.ts`) — Codex debe adoptarlos.
- **B (compilación)**: helpers extraídos a `src/lib/tms/cotizaciones-lineas-ui.ts` y `programacion-importar-ui.ts`; comportamiento intacto; `next build --webpack` completo exitoso; 36/36 pruebas de página.
- **C**: el servidor compilado `next start` no sirve para el laboratorio (NODE_ENV queda fijo en producción y la guarda rechaza); CI permanece en `next dev --webpack` con espera de hidratación (`networkidle`) y calentamiento de rutas.
- **D (B15/B20 navegador real)**: asiento manual por el escritor real, traza en pantalla, motivo corto rechazado, período cerrado 2026-11 rechazado, reversión real desde la pantalla, espejo neutraliza cuentas, doble reversión 409 `YA_REVERTIDO`, traza del espejo, traza de asiento automático con escritor propietario, reversión directa de automático rechazada, aislamiento de empresa, verificación en Diario/Mayor/Balance. Sin fixtures sustituyendo escritores. Nuevo SQL `cont-lab-asiento-operacion-laboratorio.sql` en el manifiesto consolidado.
- **E**: H12 (formatos de cheque por banco, laboratorio): `formatos-cheque.ts`, SQL `tes-h12-formatos-cheque-laboratorio.sql`, `generarChequePdfConFormato`, `imprimirCheque` usa el formato aprobado o cae al sintético con leyenda. Muestra del banco obligatoria, aprobación por otra persona (CHECK en BD), uno vigente por cuenta, huella verificada al imprimir, aislamiento por entidad. **Sin API ni pantalla; el diseño de cada banco sigue pendiente de muestras y aprobación de Contabilidad.** Prueba en `tesoreria-t2t3.db.test.ts`; 169/169 pruebas de Tesorería con MariaDB.
- **Políticas NO inventadas**: H13 (posfechados), I04 (numeración/anulación de voucher), A14, O01/O03, G02, notas con asiento, límite de crédito operativo — siguen pendientes de Contabilidad.
- **F (demostración integral, datos sintéticos y escritores reales)**: cubierta por pruebas consolidadas con MariaDB y navegador: Programación→viaje→Reporte Semanal→facturación→CxC→cobro→conciliación→Mayor (P2); Compras→CxP→autorización→pago→banco/cheque→conciliación→Mayor (E1, H11); Cartera migrada→cobros→anticipos→aplicaciones→devoluciones→reportes (E3, E4, F1, CXC-U, B-anticipos); estados financieros con huella (E6, VAL-REP). Consolidada local: 25/25.

## Matriz (G)
Corte actual clases 1–4: **135/195 = 69,2 %** (previo MIL-CONSOL-04: 133/195 = 68,2 %; serie histórica intacta). Cambios con evidencia: **F11** y **G05** pasan a clase 3. Sin cambio de clase: H12 (sigue 5), E07, B15/B20 (ya 3). Dimensiones separadas (avance histórico, implementación técnica, integración consolidada, navegador consolidado, homologación = NO, aprobación empresarial = NO, preparación productiva = NO) en `MIL-CONSOL-02-INDICADORES-P7.csv`.

## Verificaciones
tsc limpio; eslint de archivos tocados limpio; suite consolidada 25/25 (local, MariaDB 10.11); Tesorería 169/169; CxC+Facturación 601 pasadas/315 omitidas; `next build --webpack` exitoso. **Pendiente**: homologación, aprobación de Contabilidad, aprobación de producción.

## Bloqueos y siguiente integración
Políticas de Contabilidad (arriba). Siguiente integración (coordinar con Codex para evitar escritores duplicados): CXC-14 y revisión de contratos propietarios de compensaciones CxC/CxP, custodia/consignación/rechazo de cheques recibidos y diferencias cambiarias de liquidación.
