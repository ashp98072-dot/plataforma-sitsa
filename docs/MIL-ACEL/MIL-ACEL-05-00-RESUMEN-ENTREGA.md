# MIL-ACEL-05 — Estados financieros, cierre contable y apertura de ejercicios (resumen de entrega)

Alcance: SOLO laboratorio (bases desechables, catálogo y asientos sintéticos). **A+B1 sigue NO APROBADO.** No se declara homologación con Milenium ni se asumen reglas contables definitivas.
Rama: `claude/milenium-integracion-principal`. Commits: `adc954cd` (motor consolidado), `b8666d40` (estados), `f5943676` (cierre y saldos), `f1f73365` (recorrido integral + CI de navegador) y el commit de matriz/documentación posterior.

## 1. Motor consolidado (adc954cd)
- Fuente única de roles: `cont_cuentas_rol` (CHECK ampliado a PROVEEDORES, BANCOS y RESULTADO_EJERCICIO). `cont_cuentas_rol_motor` queda **congelada** por triggers.
- Reglas SINTETICA imposibles fuera de laboratorio: la base decide (tabla vacía `cont_motor_laboratorio`; la marca es solo de laboratorio/CI). Probado con `NODE_ENV=production`, variables de entorno y `{laboratorio:true}`.
- Autorización fiscal B1 vigente DENTRO de la transacción (gestión; aprobación para aprobar reglas, cerrar, reabrir y revertir). Revocación **previa y concurrente** probada en ambos sentidos.
- Idempotencia: el reintento sobrevive a cambios de regla; contenido económico distinto con la misma clave → `EVENTO_DISTINTO`.
- **Orden global de bloqueos**: documento → empresa → entidad → autorización fiscal → reglas/roles → control de período → cuentas/asiento/evento. Hallazgo real: `autorizarFiscalB1Tx` (Codex) bloquea `cont_entidades` antes que `bloquearAmbito` (`empresas`→`cont_entidades`); llamarla antes provocaba deadlock. Todos los escritores de este módulo la llaman DESPUÉS de `bloquearAmbito`. **Para Codex:** respetar ese orden en sus escritores; ampliar `ROLES_CONTABLES` en `cuentas-rol.ts` con los roles nuevos si desea gestionarlos desde su UI.

## 2. Estados financieros (b8666d40)
`src/lib/contabilidad/estados/`: balance general, estado de resultados, cambios en el patrimonio, flujo de efectivo (método directo por contrapartida), comparación entre períodos, auxiliar por cuenta con origen, balance de comprobación/Diario/Mayor reutilizados de `reportes/`. Clasificación y secciones configurables (`cont_estado_clasificacion`). Estados guardados de solo inserción, idempotentes por huella y **verificables** (VIGENTE / DESACTUALIZADO / CONFIGURACION_CAMBIO). Excel (ExcelJS bajo demanda) e impresión. Permiso `contabilidad_balance` (ver) + autorización fiscal de gestión para escribir. Pantalla: `/e/[slug]/contabilidad/estados`.

## 3. Cierre y apertura (f5943676)
`cierre-contable.ts`: precierre (descuadres, borradores, cuentas sin clasificar, resultado configurado, ejercicio anterior abierto; tránsito bancario como advertencia), ajustes `AJ-` con motivo, cierre mensual (constancia) y anual (asiento de cierre → RESULTADO_EJERCICIO), reapertura con contra-asiento, duplicados imposibles por índice único, fallas a mitad de proceso revierten todo.
**Decisión técnica pendiente de Contabilidad:** el libro es acumulativo, por eso la apertura del ejercicio siguiente es un conjunto de saldos **derivado y verificable** (`cont_cierre_saldos`), no un asiento (duplicaría saldos). El cierre del estado del período (`cont_periodos`) lo sigue operando Codex con `operarPeriodo` (no se modificó `periodos*` ni `asientos.ts`).

## 4. Saldos iniciales (f5943676)
`saldos-iniciales.ts`, formato sintético **SINTETICO-SALDOS-1** (no es el de Milenium): vista previa, mapeo por código, validación de entidad/moneda/Debe=Haber, rechazos persistidos, importación idempotente (huella), asiento de apertura a la fecha de corte, conciliación posterior, reverso controlado.

## 5. Verificación (distinguiendo niveles)
| Nivel | Evidencia |
|---|---|
| Compilación | `npx tsc --noEmit` limpio |
| Lint | limpio en los archivos nuevos |
| Pruebas DB (MariaDB 10.11 local) | motor 12 + endurecimiento 8 + estados 6 + cierre 10 + saldos 6 + recorrido 9 (10 pasos) |
| Navegador (Playwright, 10.11 local) | 32 verificaciones, 15 capturas (`artifacts/contabilidad-cierre-navegador`) |
| CI | runs de `adc954cd`, `b8666d40`, `f5943676`: 3 jobs en verde, «Sin fallas nuevas»; el de `f1f73365` añade estados/cierre/saldos/recorrido y el navegador a 11.8.9 (ver entrega) |
| Aprobación de negocio / producción | **ninguna** |

## 6. Pendiente
Reglas definitivas de cierre, clasificación y flujo (Contabilidad); formato real de saldos de Milenium; reportes reales para homologar; escritores de ventas/cobros/compras (Codex); migración real (requiere autorización). Codex: `codex/mil-fiscal-fact-cierre-01` avanzó a `c1dcde94` (sin modificar su rama).
