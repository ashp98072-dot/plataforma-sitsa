# Continuidad contable — 07A.3B.20

Inventario de código, no certificación productiva ni de equivalencia con Milenium.
La evidencia anterior y los riesgos se conservan en
`continuidad-funcional-07a3b19.md` y `docs/MIL-CONT-06-CONSOLIDACION.md`.

| Flujo | Evidencia existente | Estado y siguiente comprobación |
| --- | --- | --- |
| Anticipos CxC y CxP | `src/lib/facturacion/anticipos-lab.ts`, `src/lib/contabilidad/cxp/anticipos-lab.ts`; demos TMS15 y TMS19 | Parcial, sintético. Completar ANT-39/40 y los controles fiscales y de concurrencia pendientes; conservar movimientos. |
| Notas de crédito | Auditoría de Milenium y requisitos previos de anticipos | No se acredita recorrido completo. Inventariar las rutas existentes, reglas fiscales y reversión antes de desarrollar. |
| Cartera y vencimientos | `src/lib/facturacion/antiguedad-cxc-shared.ts`, `src/lib/contabilidad/cxp/antiguedad.ts` | Lecturas existentes; validar moneda, saldos históricos y conciliación entre vistas. |
| Saldos iniciales | `scripts/ci/mil-cont06/apertura-concurrencia-local.mjs` y servicios de apertura | Existen pruebas sintéticas; acreditar cortes, documentos de respaldo, duplicados y conciliación antes de migrar. |
| Compras contado y crédito | `src/lib/compras/factura-compra.ts`, `src/lib/compras/metodos-pago.ts`, CxP | Componentes existentes; verificar recorridos completos, autorización y efectos contables con casos aprobados. |
| Tarjetas empresariales | `src/lib/compras/metodos-pago.ts` | Inventariar tratamiento de deuda de tarjeta, fechas, moneda, conciliación y asiento; no inferir cobertura de un método de pago. |
| Ventas y CxC | `src/lib/facturacion/repository.ts`, `src/lib/contabilidad/factura-emitida.ts`, `src/lib/facturacion/poliza-venta.ts` | Integración existente parcial; conciliar documentos, cobros y anticipos por moneda y entidad, sin duplicar efectivo. |
| Compras y CxP | `src/lib/compras/recepcion-nucleo-laboratorio.ts`, `src/lib/contabilidad/cxp/facturas.ts` | Núcleo existente; acreditar enlace documental, cuentas, impuestos, pagos y reversión. |
| Pólizas | `src/lib/contabilidad/asientos.ts`, `src/lib/contabilidad/asientos-lab.ts` | Existen servicios y pruebas; verificar generación, revisión, reversión, trazabilidad y reglas autorizadas. |
| Bancos | `src/lib/contabilidad/conciliacion-lab.ts`, `src/lib/contabilidad/conciliacion-sintetica.ts` | Conciliación sintética existente; acreditar importación, ajustes y reversión con fuentes aprobadas. |
| Cierre | `src/lib/contabilidad/periodos.ts`, pruebas de períodos y reportes | Controles existentes; comprobar bloqueo, reapertura, autorizaciones y saldos de corte. |
| Equivalencia | `docs/MILENIUM-INVENTARIO-FUNCIONAL.md` | Preparar matriz de casos por documento, entidad, moneda, permisos, reversión y evidencia aceptada por el propietario. |

Orden propuesto: cerrar seguridad y consistencia de anticipos; acordar reglas
contables y fiscales con sus responsables; ejecutar casos de compras y ventas
hasta cartera y póliza; después cubrir notas de crédito, apertura,
conciliación y cierre, con pruebas de reversión e integración por operación.
No se deben inventar pólizas ni reglas de conversión.

## Conexiones y notificaciones

F1 conserva la política previa de continuar la compra si no se obtiene el
candado: la deduplicación no tiene exclusión mutua garantizada en ese caso.
La prueba de dos conexiones acredita el candado de MariaDB, no el recorrido
concurrente de F1. Cambiar esa política requiere una decisión explícita sobre
el comportamiento operativo y pruebas del flujo.

Los registros históricos `logs-visual/83b49d7ab8ef4571bc02325fb4d5960a.stderr.log`
y `logs-visual/cbaa10b514c34fbabe1c0ffec1fdb5b8.stderr.log` muestran
errores de recordatorios de notificaciones por ausencia de `empleados` y
`rrhh_recordatorios`, respectivamente. Son observaciones de ejecuciones
anteriores; no acreditan por sí solas el estado actual del esquema ni una
causa de saturación. No se instalaron tablas de otros módulos.
