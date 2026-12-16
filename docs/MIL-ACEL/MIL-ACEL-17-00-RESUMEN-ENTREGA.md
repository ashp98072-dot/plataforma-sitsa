# MIL-ACEL-17 — Resumen de entrega (cierre funcional, migración técnica y preparación de homologación)

Fecha: 2026-12-16 · Rama `claude/milenium-integracion-principal` · SHA de inicio `9b15b8e1` · Laboratorio: **A+B1 sigue NO APROBADO**. Sin credenciales productivas, sin datos reales, sin migraciones reales, sin fusión a `main`, sin despliegue.

## Commits y CI
| Bloque | SHA | CI (run) |
|---|---|---|
| A — migración técnica neutral | `091dcbcc` | success (49859492845) |
| B — estados, centros, comparativos, pagos pendientes | `f45fc1a2` | success (49861527328) |
| C — libro de bancos, cheques anulados, comprobante de ingreso | `76e66a30` | ver informe final |
| D + matriz + este resumen | ver informe final | ver informe final |

## Estado por nivel (CLAUDE.md §10)
Todo lo de abajo es **IMPLEMENTADO** y **VERIFICADO TÉCNICAMENTE** (tsc, pruebas contra MariaDB desechable, CI). Nada está **PROBADO** por usuarios de negocio ni **APROBADO PARA PRODUCCIÓN**.

## Bloque A — Migración técnica funcional
- Nueve formatos NEUTROS y SINTÉTICOS (`NEUTRO-*-1`): cuentas, centros, períodos, clientes, proveedores, saldos bancarios, saldos contables, cheques pendientes y CxP abiertos. Plantillas CSV/Excel.
- Adaptadores de archivo separados del motor de validación/importación. CSV y Excel con los mismos datos producen la misma huella.
- Vista previa, columnas obligatorias, normalización, duplicados, referencias cruzadas, rechazos con informe CSV, idempotencia, transacción única, conciliación contra el destino, reversión controlada (bloqueada por dependientes, partidas no Borrador o promovidas) y manifiesto con huella de contenido.
- Escrituras reales solo donde el destino no exige política: cuentas (+ jerarquía en tabla de laboratorio), centros y saldos contables iniciales como partida en **Borrador**. Clientes, proveedores, períodos, bancos, cheques y CxP quedan **PREPARADOS** (`cont_mig_preparados_lab`) para que sus dueños los promuevan.
- Ensayo integral con dos entidades, segundo ensayo repetible (misma huella, lotes nuevos), destino cambiado → `LOTE_DESACTUALIZADO` sin escribir, 5 importaciones concurrentes → una sola escritura.
- CxC: **no se creó escritor**. Contrato propuesto `NEUTRO-CXC-ABIERTOS-1` para Codex en `MIL-ACEL-17-01-MIGRACION-NEUTRAL-Y-CONTRATO-CXC.md`.

## Bloque B — Estados financieros
- Comparativo por períodos **acreditados** (solo estado guardado VIGENTE; los demás se listan sin cifras y con motivo), variaciones y Excel. No se infieren saldos históricos.
- ER por centro de costo conciliado con el ER general y exportable a Excel.
- Diferencia Q633.25 Mayor vs auxiliar CxP: presentada aparte como **pagos emitidos pendientes de aplicación** y como partida conciliatoria explícita. El Mayor no se ajustó y no se adoptó política contable.
- Balance general, balance de comprobación, Diario, Mayor y auxiliares: ya existían y se mantienen; la trazabilidad a operación original se verifica en `recorrido-compras-tesoreria.db.test.ts`.

## Bloque C — Tesorería
- Libro de bancos NEUTRAL sobre movimientos acreditados; TIPOTR configurable, versionado y sin equivalencia inventada («SIN CLASIFICAR» por omisión); saldo inicial solo declarado y marcado no acreditado; CSV/Excel.
- Cheques anulados y números inutilizados con motivo, usuario y documento (CSV/Excel). Control de correlativos y cheques pendientes ya existían.
- Comprobante de ingreso de laboratorio (PDF sintético) y reimpresión controlada: motivo ≥ 5, secuencia, usuario, huella del original, registro inmutable, **sin movimiento financiero nuevo**.
- Pantalla «Libro y comprobantes» con reimpresión de egresos e ingresos e historial. Rutas protegidas con filas de permiso existentes.

## Bloque D — Contabilidad y administración (texto del encargo truncado en «Sucursales y establecimientos, cuando exista contrato»)
| Requisito | Estado |
|---|---|
| Jerarquía de cuentas, imputables vs agrupadoras | Implementado en laboratorio (`NEUTRO-CUENTAS-1`, tabla `cont_cuentas_jerarquia_lab`); `cont_cuentas` no se alteró |
| Importación masiva de cuentas | Implementado (biblioteca + pruebas) |
| Importación controlada de partidas y validación de cuadre | Implementado (`SINT-PARTIDAS-1` y saldos contables; descuadre y período cerrado se rechazan) |
| Centros de costo | Implementado (importación + reporte por centro) |
| Sucursales y establecimientos | **No implementado**: no existe contrato (clase 8) |

## Matriz (`_A17`)
Clases 1/2/3/4 = 24/42/54/4. Con el criterio histórico (clases 1–4) son **124/195 = 63,6 %** (inicio de MIL-ACEL-17: 117/195 = 60,0 %; +7 filas). La primera versión de este resumen citó por error 120/195, que sumaba solo las clases 1–3; se corrige en MIL-ACEL-18 (`mil_acel_18_reconciliacion` en `resumen-matriz.json`). Reclasificadas, cada una con evidencia, SHA y limitación: B21, S08, S02, B16, G02, S05 (→3), S04 (→2), G03, N07, I02, H05 (→3), N04 (→3), A02 (→8); con texto actualizado: N02, N06, H09. Sin cambios de criterio.

## Dependencias de negocio
Formatos reales de Milenium; clasificación TIPOTR aprobada; política contable de pagos emitidos pendientes de aplicación; formato/numeración de recibos de ingreso y egreso; contrato de sucursales/establecimientos; aprobación de Contabilidad para contabilizar saldos iniciales; promoción de clientes, proveedores, períodos, bancos, cheques y CxP por sus dueños.

## Pendientes reales / limitaciones
- El motor de migración neutral no tiene API ni pantalla (biblioteca + pruebas).
- No se re-ejecutó el recorrido Playwright localmente; corre en CI (`tesoreria-navegador`). La pestaña nueva no tiene recorrido de navegador propio.
- CxC abiertos y reembolso de anticipos de cliente: sin pruebas conjuntas con los escritores reales de Codex.
- Ensayos con archivos reales y datos reales: no realizados (prohibido por restricciones).
