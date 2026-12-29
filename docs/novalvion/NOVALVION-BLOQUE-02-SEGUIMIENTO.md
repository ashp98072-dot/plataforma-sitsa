# NOVALVION 2027 — Bloque 02: integridad de trazabilidad, seguimiento por cliente y excepciones

Rama `claude/novalvion-operaciones-acel-2027`. Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE** (MariaDB real, unitarias, Playwright en CI). **No** es APROBADO PARA PRODUCCIÓN; A+B1 sigue NO APROBADO. El candidato congelado `791eec50`, main, producción, PriceSmart, RRHH y SKAS no se tocaron. Solo datos sintéticos.

## P0 — Integridad de trazabilidad
| Hallazgo | Corrección |
|---|---|
| El cobro de una factura con varios viajes se mostraba completo en **cada** viaje (se multiplicaba al sumar viajes) | `cobradoFactura` (cobrado de la factura, por moneda, sin repartir) y `cobroAtribuible`: solo hay importe atribuible cuando la factura contiene **un único viaje** (evidencia directa). Con varios viajes: `NO_ATRIBUIBLE_MULTIVIAJE`, sin importes. No se inventó ninguna regla de reparto |
| Un cobro ANULADO o de otra moneda se sumaba sin distinguir | Solo cuentan cobros `VIGENTE` (misma condición que `SQL_COBRADO`); importes **por moneda**, nunca mezclados |
| La duplicidad «mismo viaje en varios reportes» no se veía al consultar un solo reporte | Se cuenta en toda la empresa; de reportes fuera de alcance solo se informa la cantidad, no el identificador |
| Vínculos inconsistentes (factura/cobro de otra entidad) podían mostrarse | Se ocultan y solo se cuentan (`vinculosFueraDeAlcance`); cinco controles nuevos: `FACTURA_ENTIDAD_DISTINTA`, `FACTURA_CON_VIAJE_AJENO`, `MONEDA_FACTURA_DISTINTA`, `COBRO_ENTIDAD_DISTINTA`, `COBRO_MONEDA_DISTINTA` |

Pruebas negativas con MariaDB real (inyección y restauración en laboratorio descartable): cobro en otra moneda, factura en otra moneda, factura y cobro de otra entidad (las FK compuestas lo impiden en condiciones normales; se suspenden un instante en una conexión de laboratorio), viaje ajeno en una factura, viaje duplicado en dos reportes consultando uno solo (se retira la unicidad un instante en el laboratorio y se restaura), aislamiento por entidad y por empresa. La base ya impide por diseño un viaje en dos facturas (`uq_factviaje_plan`) y en dos líneas vigentes (`uq_replin_plan_vigente`).

## P1 — Seguimiento por cliente y período (`Reportes semanales → Seguimiento`)
- Servicio de solo lectura `seguimiento.ts`; API `GET …/reportes-semanales/seguimiento?vista=clientes|servicios|excepciones[&formato=csv]`.
- Por cliente: viajes planificados / ejecutados / pendientes / cancelados; servicios incorporados y por incorporar a reportes; reportes en borrador, en revisión y aprobados; servicios aprobados sin facturar; facturas en borrador, emitidas y pendientes de certificación; por moneda: aprobado, aprobado sin facturar, facturado, cobrado, saldo y antigüedad de saldos. Detalle de servicios por cliente con enlace al reporte, la factura y la trazabilidad de cada viaje.
- Filtros: entidad autorizada, cliente, período, estado (con pendientes / con saldo / sin pendientes), moneda; paginación; CSV (`exportar_reportes`, BOM, CRLF, celdas neutralizadas).
- **Sin fuentes nuevas**: viajes (`tms_planes_viaje`), reportes (`rep_*`), facturas (`fact_facturas`/`fact_factura_viajes`) y cobrado (`SQL_COBRADO`, la misma definición de Facturación y CxC). No se creó ningún registro financiero paralelo.
- Convenciones tomadas de reglas existentes (no inventadas): «ejecutado» = viaje `Cerrado`; antigüedad = tramos de CxC (días desde emisión, no morosidad); «pendiente de certificación» = factura no anulada sin documento FEL `CERTIFICADO`.
- Cohorte: viajes del cliente con fecha de plan en el período; todo lo demás se sigue desde esos viajes.
- **Importes = información económica**: solo se devuelven de entidades donde la persona acredita `ver_tarifas`; sin ese permiso salen los conteos pero no los importes (`montos`: COMPLETOS / PARCIALES / NINGUNO).
- Alcance: empresa, usuario y entidades salen de la sesión; una entidad no autorizada, otra empresa o un viaje sin entidad fiscal no devuelven detalle (los viajes sin entidad solo se cuentan).

## P1 — Excepciones operativas
Vista que lista únicamente: **ejecutados sin reportar**, **reportes pendientes de autorización** (EN_REVISION) y **aprobados sin facturar**. Solo se informan **días transcurridos**; no hay plazos, umbrales ni tarifas inventados.

## Verificación
- tsc `--noEmit` 0 errores; unitarias de reportes y hostinger verdes (HTTP, CSV, validaciones).
- Recorridos consolidados con MariaDB real: 122 passed | 3 skipped (incluye pruebas negativas P0, seguimiento por 4 clientes con cobro total/parcial/revertido, excepciones con factura anulada temporalmente, filtros, validaciones, aislamiento y `ver_tarifas`).
- Playwright (recorrido integrado F8): I39–I45 (API de seguimiento, aislamiento entre empresas, CSV, permiso de exportación, excepciones, pantalla y captura `06-seguimiento.png`). Guion de aceptación: 809 pasos.

## CI sobre el código `d907f444`
- Integración amplia **15/16** (run 52518210750): solo falla `historial-completo-compras` (rojo por diseño). Incluye `rep-sem-integrado-navegador` con I39–I45 y la suite completa. El shard `navegador-consolidado (cierre11)` falló una vez (botón «Contabilizar salida 1», módulo ajeno) y pasó al relanzarlo sin cambios.
- Homologación 52520486436 ✓, CxC 52520491903 ✓, paquete 52520495995 ✓.
- Corridas intermedias (no definitivas): sobre `0a3fee85` I45 falló por una espera instantánea en la prueba de navegador; corregido en `d907f444`.

## Pendientes reales
1. **Regla de reparto de cobros entre los viajes de una factura**: no existe regla aprobada; hasta entonces el cobro por viaje es «no atribuible» en facturas multiviaje.
2. La trazabilidad por viaje (`cobradoFactura`) cuenta solo cobros multifactura; los pagos legados (`fact_pagos`, que sí incluye `SQL_COBRADO`) no se muestran ahí. No se modificó para no ampliar el alcance; el seguimiento por cliente sí usa la definición completa.
3. Prueba humana de las pantallas nuevas y capacidad con volúmenes reales: solo hay verificación automatizada y datos sintéticos.
4. Siguen bloqueadas las decisiones de IVA/redondeo, D-1…D-6, N-1…N-5 y la emisión fiscal real (A+B1 NO APROBADO).
