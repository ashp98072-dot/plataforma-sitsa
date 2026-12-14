# MIL-ACEL-08 — Resumen de entrega

Rama: `claude/milenium-integracion-principal`. **A+B1 sigue NO APROBADO.** Todo en laboratorio: sin certificación real, sin migraciones ni despliegues reales, sin credenciales productivas, sin tocar ramas de Codex, PriceSmart ni PR #719, sin merge a main. Los escritores de CxC/CxP son de Codex y no se modificaron.

Leyenda: IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (pruebas en MariaDB 11.8.9 del CI) · PROBADO (recorrido de navegador) · APROBADO PARA PRODUCCIÓN (ningún bloque lo está).

| Bloque | Implementado | Verificado técnicamente | Probado en navegador | Aprobado negocio |
|---|---|---|---|---|
| §1 403 intermitente (J/L) | Sí. Causa raíz en dos capas: (a) un `catch` en B1 convertía deadlock/espera de bloqueo en «NO_INTEGRADO» ⇒ 403 (`20484af2`); (b) el `SELECT…JOIN…FOR UPDATE` de B1 dejaba el orden de bloqueo al optimizador y dos sesiones bloqueaban `cont_entidades` y `cont_fiscal_asignaciones` en sentido opuesto = **deadlock real de InnoDB en 11.8.9**, confirmado con el informe del motor (`43677db1`: orden fijo usuarios → membresía → entidades → asignaciones) | Sí: pruebas unitarias y 5 de BD de B1 (denegación real intacta, espera agotada propagada, ciclo antes existente ya imposible, deadlock ajeno nunca como denegación), 8 repeticiones de J/K en CI, arnés fiscal 99/99; CI verde en `43677db1` | — | — |
| §2 CI | Sí: job `facturacion-f7-navegador` (MariaDB 11.8.9) con el recorrido F7 de 21 pasos (emisión y contabilización, solicitud de anulación fiscal simulada, confirmación y reverso, respuesta incierta, duplicados, revocación de permiso); servicio de anulación simulado SOLO en el entorno aislado (`FEL_ANULACION_SIMULADA=LABORATORIO`, nunca en producción); se mantiene el 503 de producción | Sí: CI verde desde `9484f1ac` | Sí (CI y local) | La política de importe F7 y la de anulación certificada siguen pendientes |
| §3 Tesorería UI | Sí: filtro de historial, importes con miles, estados con estilo, foco, impresión (`print:hidden`) reutilizando componentes existentes | tsc; lint sin errores nuevos (3 preexistentes) | Recorrido de Tesorería 38/38 local (35 + 3 nuevas) | — |
| §4 Integración CxP | Contrato + guía para el escritor de Codex; escritor sintético de prueba (14 pruebas: atomicidad devolución/anticipo/ingreso/asiento, sin restituir disponibilidad si falla la contrapartida, sin duplicar eventos, orden global de bloqueos) | Sí | — | El escritor real es de Codex |
| §5 Centros de costo | Sí (`centros-costo/`, `lab-2026-12-centros-costo-*.sql`); RRHH sin modificar | 10 pruebas MariaDB (jerarquía/ciclos/niveles, distribuciones = 100 %, reparto exacto, reporte conciliado, reverso, período cerrado, 403, concurrencia) | No (sin UI) | Política de distribución y de reasignación en períodos cerrados |
| §6 Monedas y tipos de cambio | Sí (`monedas/`); sin conversión automática; tasas sintéticas | 7 pruebas MariaDB + 4 unitarias de aritmética BigInt; contrato CxC/CxP en `MIL-ACEL-08-02` | No | Moneda funcional, fuente de tasas, redondeo, revaluación |
| §7 Reportes fiscales | Sí (`reportes-fiscales.ts` + ruta): ventas por entidad, compras, IVA, retenciones, conciliación documento↔partida, CSV sin inyección de fórmulas; autorización B1 en todos; documentos sin entidad contados aparte | 7 pruebas MariaDB + 5 de ruta | No (sin UI) | **No se declara homologado ASISTE LIBROS**; falta especificación oficial |
| §8 Preparación de migración | Sí (`migracion/`): inventario, mapeo, previsualización, duplicados, rechazos, importación idempotente, conciliación, reversión controlada | 9 pruebas MariaDB | No | Formatos reales de Milenium y autorización para ejecutar con datos reales |

## Decisiones de negocio abiertas (no asumidas)
Política de importe de F7 (laboratorio, pendiente de ratificar) · política de anulación certificada (homologación fiscal) · reconciliación FEL-3 · distribución de costos y reasignación en períodos cerrados · moneda funcional, fuente de tasas y tratamiento de la diferencia cambiaria · especificación ASISTE LIBROS · formatos de migración de Milenium.

## Pendientes técnicos declarados
UI/HTTP de centros de costo, monedas y migración · integración real de monedas con CxC/CxP (Codex) · fallas heredadas fuera de alcance: `cxp/facturas-integridad.dom.test.ts` y `tms/programacion-*` (preexistentes, fallan igual sin estos cambios).

## SHA
`20484af2` y `43677db1` §1 · `dd6de6fe`, `9484f1ac` §2 · `3afa9cbd` §4 · `8d35dd55` §5 · `1b4bb702` §6 · `74c4b023` §7 · `2a161654` §8 · `d929d9c2` §3.
