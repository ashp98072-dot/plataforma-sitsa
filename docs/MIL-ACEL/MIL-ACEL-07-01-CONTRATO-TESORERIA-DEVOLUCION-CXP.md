# MIL-ACEL-07 §4 — Respuesta de Tesorería al contrato MIL-CONT-07A (devolución de anticipo CxP)

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio** (MariaDB desechable). NO conectado al escritor de Codex (`anticipos-lab.ts` no se modificó). NO aprobado para producción; A+B1 sigue NO APROBADO.

## Protocolo elegido
Opción A del contrato: la operación **recibe la conexión de la transacción del escritor de CxP** (no abre ni confirma transacciones, sin llamadas externas). Devolución + ingreso + evento + asiento se confirman o deshacen juntos.

- `registrarIngresoDevolucionTx(conn, {empresaId, entidadId}, actor, {origenTipo:'CXP_DEVOLUCION_ANTICIPO', origenId, cuentaBancariaId, fecha, moneda, monto, referencia})`
- `reversarIngresoDevolucionTx(conn, ambito, actor, {origenTipo, origenId, motivo, fecha?})`
- Código: `src/lib/tesoreria/ingresos-devolucion.ts`; SQL de laboratorio `src/lib/tesoreria/sql/tes-t5-ingresos-laboratorio.sql` (tabla `tes_ingresos_lab`, solo bases desechables).

## Garantías
| Requisito del contrato | Cómo se cumple |
|---|---|
| Identificar el ingreso por `(empresaId, entidadId, origenTipo, origenId)` | `UNIQUE (empresa_id, entidad_id, origen_tipo, origen_id)`; origen = id de `cxp_anticipo_devolucion_lab` |
| Idempotencia | Reintento devuelve el mismo ingreso (`reutilizado:true`); mismo origen con contenido distinto → 409 `INGRESO_DISTINTO`; el motor reconoce el evento ya contabilizado (un asiento) |
| Aislamiento por entidad | Cuenta bancaria validada por `(empresa, entidad, id)`; otra entidad → 404 `CUENTA_NO_DISPONIBLE` |
| Moneda original sin conversión | La moneda debe coincidir con la de la cuenta (409 `MONEDA_DISTINTA`); USD no se convierte y el libro GTQ lo rechaza (todo se deshace) |
| Conciliación | Campo `conciliacion` PENDIENTE/CONCILIADO; un ingreso conciliado no se revierte (`INGRESO_CONCILIADO`). Parser real de extractos sigue pendiente |
| Vínculo al evento contable único | `evento_id`; evento `TES_INGRESO_DEVOLUCION_CXP` (Dr BANCOS / Cr PROVEEDORES, regla sintética) |
| Anulación | Un solo contra-asiento vinculado del motor; ingreso `REVERTIDO`; no se puede volver a registrar. CxP debe restaurar el saldo **solo después** de recibir el resultado del reverso en la misma transacción |
| Rollback integral, período cerrado, revocación | Probados: sin regla, período cerrado, actor sin autorización fiscal → sin ingreso, evento, asiento ni bitácora |

## Orden global de bloqueos propuesto
empresa → entidad → usuario/permisos/autorización fiscal → anticipo → devolución → cuenta bancaria → ingreso → motor (regla, período, cuentas, evento/asiento) → bitácora.

Puntos que el escritor de CxP debe respetar al conectarse (hoy `transaccion()` toma `cont_entidades FOR UPDATE` sin tomar antes `empresas`):
1. Tomar `empresas` antes que la entidad (usar `bloquearAmbito`) o el motor invertirá el orden empresa/entidad.
2. Llamar a Tesorería al final, después de bloquear anticipo y devolución.
3. Propagar el error de Tesorería para que revierta la devolución completa.

## Pendiente (no inventado)
- Reglas y cuentas definitivas (hoy sintéticas) — decisión de Contabilidad.
- Conexión efectiva en `anticipos-lab.ts` (escritor de Codex): requiere cambio de su lado.
- Contabilización de devoluciones en USD requiere decisión sobre moneda/tipo de cambio.

## MIL-ACEL-08 §4 — Guía de integración para el escritor de CxP (Codex)
Pruebas ejecutables del contrato: `src/lib/tesoreria/ingresos-devolucion.db.test.ts` (bloque «integración con un escritor de devoluciones»), con un escritor SINTÉTICO que replica la forma esperada. El escritor real conserva su responsabilidad y **no fue modificado**.

Devolución (dentro de SU transacción):
1. `bloquearAmbito(conn, empresa, {entidadId, usuarioId, admin:false}, true)` — empresa → entidad **antes** de usuario/permisos/autorización fiscal (hoy `transaccion()` toma solo `cont_entidades`; debe tomar `empresas` antes).
2. Permisos CxP, autorización fiscal, **anticipo FOR UPDATE**, devolución.
3. `registrarIngresoDevolucionTx(conn, {empresaId, entidadId}, {id: actor}, {origenTipo:'CXP_DEVOLUCION_ANTICIPO', origenId: <id de cxp_anticipo_devolucion_lab>, cuentaBancariaId, fecha, moneda, monto:'NNN.NN', referencia})`.
4. Descontar la disponibilidad **solo si `reutilizado === false`** y después de que la llamada regresó sin error. Cualquier excepción ⇒ rollback de TODO.

Reversión:
1. Mismos bloqueos; leer devolución y anticipo FOR UPDATE.
2. `reversarIngresoDevolucionTx(conn, ambito, actor, {origenTipo, origenId, motivo})`.
3. Restaurar disponibilidad y marcar la devolución revertida **solo si `reutilizado === false`** y sin excepción. Si el ingreso está conciliado, el período cerrado o falta la regla, la llamada lanza y la disponibilidad NO se restaura.

Códigos relevantes: `INGRESO_DISTINTO` (409), `INGRESO_REVERTIDO` (409), `INGRESO_CONCILIADO` (409), `CUENTA_NO_DISPONIBLE` (404), `MONEDA_DISTINTA` (409), `CONTAB_*` (409). Pruebas: un solo evento/asiento con 5 reintentos concurrentes, sin deadlock con devolver/devolver y devolver/revertir.
