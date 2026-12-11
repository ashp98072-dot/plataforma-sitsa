# CxC — cobro sintético 57: investigación pendiente

El solicitante informó de un cobro sintético con ID 57 dejado por un ensayo anterior. Ese dato no identifica por sí solo una base ni una empresa. Se buscó la referencia en `docs/MIL-CONT-07A`, `scripts/ci/mil-cont06`, los artefactos locales del worktree y las evidencias y logs TMS del laboratorio, sin encontrar una asociación verificable de base, empresa, entidad y movimiento. No se ha consultado ni modificado ese registro; no se atribuye el ID 57 de ninguna base reconstruida al registro original.

El test `escenario sintético de reemplazo, no registro 57` en `src/lib/facturacion/cobros.db.test.ts` crea facturas nuevas y un cobro múltiple USD en una base desechable, prueba rechazo de sobreaplicación, concurrencia y anulación con bitácora. Es una reproducción de un escenario de cobro y reversión, no acredita las características desconocidas del registro original ni resuelve su tratamiento. La suite crea su propio esquema con identificador aleatorio y verifica MariaDB 11.8.9.

Pendiente: identificar mediante evidencia de origen la instancia, base y ámbito del ensayo original; verificar en solo lectura el cobro, sus aplicaciones, confirmaciones y auditoría; y solo entonces evaluar una anulación mediante el servicio existente, si procede, conservando la trazabilidad. Nunca ejecutar una modificación por el ID aislado.
