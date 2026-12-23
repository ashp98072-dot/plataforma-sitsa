# MIL-ACEL-CIERRE-01 — Desarrollo funcional y aceleración de Milenium (ENTREGA)

Base de la asignación `20d314e8`. Rama de trabajo `claude/milenium-consolidacion-lab`. Todo es SINTÉTICO y de LABORATORIO; **A+B1 permanece NO APROBADO** y **nada está APROBADO PARA PRODUCCIÓN**.
Restricciones respetadas: sin merge a main, sin despliegue, sin migraciones reales, sin extracción DBF, sin importación histórica, sin datos empresariales, sin credenciales productivas, sin FEL/INFILE real, sin PriceSmart, sin RRHH/SKAS, sin debilitar guardas ni permisos, sin inventar políticas.

## 1. Inventario de funcionalidades NUEVAS
| Bloque | Qué se construyó | Archivos principales | Evidencia |
|---|---|---|---|
| P0-A integridad financiera | Recuperación controlada de facturas pendientes de certificación con certificador simulado; guardas CxC fail-closed (`ESQUEMA_CONTABLE_INCOMPLETO`); notas con efecto contable obligatorio en perfil estricto | `cxc/estado-contable-factura-lab.ts`, `efectos-notas-lab.ts`, `facturacion/recuperacion-certificacion-lab.ts`, `fel/servicio.ts` | `pendientes-certificacion.db.test` 14/14 (local); arnés |
| P0-B R09 | Respaldo/restauración sobre dos servidores MariaDB independientes: 26 controles (estructura, conteos, hash de contenido, 593 FK, Mayor/partida doble, historial, aislamiento, AUTO_INCREMENT, idempotencia, respaldo truncado/alterado detectado) + continuidad con `registrarAsiento` real | `scripts/ci/integracion/respaldo-restauracion-lab.mjs`, `respaldo-continuidad.db.test.ts` | **CI MariaDB 11.8.9: 26/26**; 329 tablas, 5,039 filas, respaldo 1,356 ms, restauración 2,863 ms, verificación 635 ms |
| P0-C A02 | Establecimientos/sucursales por entidad fiscal (códigos INTERNOS), historial insert-only, asociación a factura congelada tras emisión, B1, panel | `sql/mil-establecimientos-lab.sql`, `facturacion/establecimientos-lab.ts`, `establecimientos-panel.tsx` | arnés (CI verde) |
| P0-D C05 | Compra al contado: configuración propuesta/activada por personas distintas; preparar→autorizar→ejecutar ATÓMICO (desembolso + pago en una transacción); revertir; conciliar | `sql/mil-cxp-compra-contado-lab.sql`, `cxp/compra-contado-lab.ts`, `cxp/pago-tesoreria.ts` (extracción `…Tx`) | arnés: rollback inyectado, 3 ejecuciones concurrentes = 1 efecto |
| P1-A E09 | Presentación configurable del estado de cuenta (columnas, orden, filtros, totales, Excel) sobre la cartera REAL; no altera saldos | `cxc/estado-cuenta-presentacion-lab.ts`, ruta `…/estado-cuenta-lab/presentacion`, panel | unit 6/6 + arnés |
| P1-B N09 | Reportes configurables sobre Diario, Mayor, Balance, CxC y CxP; catálogo cerrado (sin SQL del usuario), filtros/orden/agrupación/totales Decimal, Excel, plantillas por ámbito con historial | `reportes/reportes-configurables-lab.ts`, `sql/mil-reportes-configurables-lab.sql` | unit 3/3 + arnés (cifras iguales a la fuente; aislamiento; plantilla manipulada se revalida) |
| P1-C B12 | Expediente de cierre: lista sintética, diferencias del sistema (precierre + cuadre del Balance), responsables, evidencia, revisión independiente, historial; el cierre/reapertura lo hacen `cerrarMes/cerrarEjercicio/revertirCierre` | `cierre-expediente-lab.ts`, `sql/mil-cierre-expediente-lab.sql` | arnés: bloqueo por borradores, aprobación invalidada ante hallazgo nuevo, 2 cierres concurrentes = 1, reapertura bloqueada por cierre posterior |
| P1-D R08 ampliado | Volumen multiempresa/entidad (3 ámbitos en 2 empresas): Diario paginado, Mayor, Balance y CxP con escritores reales, exactitud monetaria, aislamiento y tiempos | prueba `R08x` + paso de CI | **CI 11.8.9**: 5,000 asientos × 3 ámbitos + 500 facturas CxP; Diario completo ≈1.2 s por ámbito, máx. página 41 ms, Mayor ≤46 ms, Balance 17 ms, estado de cuenta CxP 16 ms. Local: 10,000 × 3 + 2,000 CxP (`R08x-evidencia-local-10000.json`) |
| P1-E Compras/R12 | Job independiente con historial completo, pruebas con repositorio git temporal (cambios repartidos en commits), inventario de pruebas dependientes del historial, paquete de ratificación | `guarda-alcance-compras*.ts`, `inventario-fetch-completo.mjs`, workflow | ver §3 |

## 2. CI (commit `d0a52a3f`)
- **MIL integración amplia**: 16 de 17 jobs en verde — suite-completa, instalación consolidada (incluye R08x), 5 navegadores consolidados, tesorería/CxP/facturación fiscal MariaDB, navegadores de tesorería/F7/REP-SEM, **respaldo-restauracion-r09**. El único rojo es `historial-completo-compras`, por el hallazgo de §3 (honesto, no oculto).
- **MIL-ACEL CxC** (9 jobs): éxito.
- Incidentes corregidos en el camino: etiqueta duplicada «Cliente (ID)» de E09 rompía el recorrido de Playwright; guarda de arquitectura de reportes exigía ExcelJS con `import()` dinámico; auditoría H29 de conexiones.

## 3. Hallazgo principal de P1-E (decisión de Walter pendiente)
Con el historial git completo, la guarda candidata de Compras no encuentra 4 desviaciones sino **24**: los 4 pares de Codex y **20 adicionales** (propietario del repo, 2026-09-25 a 2026-10-12: SQL de unicidad/idempotencia de Compras, vehículos compartidos, portales de proveedores, un archivo de Programación, una prueba de RRHH). No se añadieron excepciones, no se sustituyó la base `aebfdc1e` por HEAD, no se tocaron las guardas heredadas. Detalle: `…-COMPRAS-DESVIACIONES-HISTORICAS.tsv` y `…-RATIFICACION-COMPRAS.md`.
**Inventario con historial completo** (`…-INVENTARIO-HISTORIAL-COMPLETO.md`): 16,688 pruebas, 5 fallan (37 omitidas, frente a 82 con checkout superficial: 45 pruebas más se ejecutan). Las cinco: `contratos.test.ts` y `requerimiento-ui.test.ts` (conocidas), la guarda «HISTORIAL REAL» (los 24 pares), `app-shell-navegacion-pendiente.test.ts` (Flota: 58 vs 46 entradas de menú) y `programacion-dependencias-livianas.test.ts` (73 vs 72 instrucciones). **La cifra de 27 pruebas de Flota/Programación no se reproduce**: solo 2 fallan; ninguna es una corrección mecánica segura (requieren decisión del dueño de esos módulos), así que no se tocaron.

## 4. Matriz actualizada
`MIL-ACEL-CIERRE-01-MATRIZ.csv` separa por fila: nueva implementación / implementación parcial / integración / prueba funcional / homologación Milenium / aprobación empresarial. La cobertura histórica por el criterio ORIGINAL sigue en **162/195 = 83.1 %**: no se promete 90 % ni 100 % por reclasificación, y ninguna fila gana «homologación» ni «aprobación empresarial».

## 5. Pendientes REALES
- Ratificación de Walter de los pares de Compras (§3); decisión sobre Flota/Programación.
- A02: selección de establecimiento en la pantalla PRODUCTIVA de Facturación (solo existe en el panel de laboratorio); códigos y numeración fiscal oficiales.
- Recuperación de certificación: sin ruta HTTP ni UI porque la guarda FEL-2A prohíbe importar `@/lib/fel` fuera de su carpeta (queda como servicio + orquestador inyectado).
- Sin reconocimiento de saldos de apertura a nivel de factura (viven en `cxc_abiertos_neutros_lab`); no se inventó el evento.
- C05, N09 y B12 sin panel de pantalla (solo API); E09 y A02 sí tienen panel.
- B12: la lista de verificación y las políticas de aprobación son sintéticas; falta la definición oficial de Contabilidad.
- R08: CxP solo en una entidad (las otras no tienen configuración fiscal del proveedor); **Tesorería no se amplió**; el Mayor rechaza >5,000 movimientos por cuenta/rango (guarda existente; se verifica sumando por mes). Umbrales y volumen reales del negocio sin definir: R08 NO homologado.
- R09 no acredita recuperación productiva (es un ensayo sobre bases desechables).
- Niveles: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (CI); PROBADO solo en laboratorio sintético; **nada APROBADO PARA PRODUCCIÓN; A+B1 NO APROBADO**.
