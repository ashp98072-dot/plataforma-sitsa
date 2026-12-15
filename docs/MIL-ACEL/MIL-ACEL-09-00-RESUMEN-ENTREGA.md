# MIL-ACEL-09 — Cierre de interfaces y consolidación funcional contable

Rama `claude/milenium-integracion-principal`. Base confirmada: `9d6a2a5c` (CI 49405088429). Todo es **laboratorio con datos sintéticos**; **A+B1 sigue NO APROBADO**.

## Commits y CI

| SHA | Contenido | CI (MIL integración amplia) |
|---|---|---|
| `d7fc2360` | §1 centros de costo, §2 multimoneda | 49551570613 — success |
| `37ff98a8` | §3 reportes fiscales, §4 migración | 49555377761 — success |
| `dd182620` | §5 composición con CxC/CxP, B1 con bloqueo de entidad primero | 49557041878 — success |
| `2847fbb5` | §6 activos fijos y presupuestos | 49560023953 — success (5 jobs) |

## Qué se entregó (por bloque)

- **§1 Centros de costo:** API, pantalla (catálogo jerárquico, distribuciones, asignación por línea, reporte), CSV e impresión. Sin tocar Recursos Humanos.
- **§2 Multimoneda:** catálogo, moneda funcional, tipos de cambio por fecha con fuente, conversiones, diferencia cambiaria, historial insert-only, reporte monetario. Decimales exactos; sin tasas inventadas; no convierte obligaciones. Contratos definitivos: `MIL-ACEL-09-02`.
- **§3 Reportes fiscales:** pantallas de libro de ventas/compras, resumen de IVA, retenciones y conciliación documento↔partida, con CSV e impresión. **No** es ASISTE LIBROS ni está homologado.
- **§4 Migración:** recorrido archivo → inventario → mapeo → validación → vista previa → autorización (B1 «aprobación») → importación → conciliación → reversión; totales de control, duplicados, trazabilidad, historial, exportación de rechazos y protección contra reimportación. Sin datos productivos.
- **§5 Integración:** contrato de orden global de bloqueos y pruebas de composición con CxC/CxP (`MIL-ACEL-09-05`). Hallazgo corregido: B1 tomaba usuario antes que entidad, al revés que los escritores; 72/96 operaciones en conflicto del mismo usuario antes, 0/96 después. Deadlocks SQL se informan como 409 `CONFLICTO`, nunca como denegación. No se tocaron ramas de Codex.
- **§6 Activos fijos y presupuestos (mínimo configurable):**
  - Activos: alta, traslado, mejora y baja con historial inmutable; depreciación en línea recta como **regla configurable NO aprobada**, en centavos exactos, sin asientos ni cambio de costo.
  - Presupuestos: líneas por cuenta de ingreso/gasto y mes, estados BORRADOR→VIGENTE→CERRADO, comparativo **informativo** contra partidas registradas (no bloquea operaciones).
  - No se asumió método definitivo de depreciación, revaluación ni presupuestario.

## Verificaciones (distinguidas)

- **Compilación:** `npx tsc --noEmit --incremental false` limpio. **Lint:** 0 errores en archivos nuevos (los 3 errores previos de `tesoreria-*.tsx` no se tocaron).
- **Pruebas MariaDB (local 10.11.14; CI 11.8.9 en `tesoreria-mariadb`):** monedas 12, centros 11, importador 10, activos/presupuestos 6, composición 5, B1 unit 7 + B1 DB 12; comando completo de tesorería-mariadb 23 archivos.
- **Fiscal:** harness 104/104; J/K ×4 locales.
- **Navegador (Playwright):** recorrido de laboratorio 53/53 localmente tras el cambio de B1 (incluye activos y presupuestos); se ejecuta en el job `tesoreria-navegador`.
- **No hecho / pendiente:** prueba funcional con Contabilidad, comparación contra Milenium, MariaDB 11.8.9 local (solo en CI), pruebas con datos reales.
- Fallos previos no relacionados: `cxp/facturas-integridad.dom.test.ts`, `tms/programacion-*`.

## Matriz y cobertura

Matriz regenerada (`generar_matriz.py`, bloque MIL-ACEL-09). Dimensiones separadas en `resumen-matriz.json → mil_acel_09_dimensiones` (universo 195 filas, sin clase 9):

| Dimensión | Filas | % | Criterio |
|---|---|---|---|
| Implementación (laboratorio o producción) | 104 | 53,3 | clase 1–4 |
| Implementación completa | 28 | 14,4 | clase 1 o 4 |
| Verificación técnica | 104 | 53,3 | clase 1–4, con pruebas citadas |
| Integración | 24 | 12,3 | solo clase 1 |
| Homologación contra Milenium | 0 | 0 | requiere comparación firmada |
| Aprobación empresarial | 0 | 0 | requiere aprobación registrada |
| Preparación productiva | 0 | 0 | A+B1 NO APROBADO |

Los porcentajes de implementación/verificación miden código de laboratorio con datos sintéticos; **no** son un porcentaje de preparación productiva.

## Decisiones de negocio abiertas

Política de importes F7; política de anulación certificada; conciliación FEL-3; política de distribución/reasignación de centros de costo; moneda funcional por entidad, fuente de tasas y revaluación; especificación ASISTE LIBROS; formatos reales de Milenium; paso de CxP a B1 (H2 de `MIL-ACEL-09-05`); reglas y cuentas de contabilización de CxP; uso, método de depreciación/revaluación y método presupuestario de activos fijos y presupuestos.

## Restricciones respetadas

Sin merge a `main`, despliegues ni migraciones reales (los SQL son de laboratorio, con rollback); sin tocar ramas de Codex, PriceSmart/PR #719, Recursos Humanos ni SKAS; sin nuevas auditorías generales.
