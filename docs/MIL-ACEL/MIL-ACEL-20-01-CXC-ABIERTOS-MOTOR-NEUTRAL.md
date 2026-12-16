# MIL-ACEL-20-01 — CxC abiertos conectados al motor neutral

Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (MariaDB de laboratorio). No PROBADO en CI hasta ver el SHA publicado. A+B1 sigue NO APROBADO.

## Contrato para Codex (propietario de los escritores de CxC)
- Formato `NEUTRO-CXC-ABIERTOS-1` (campos: cliente, documento, fecha, vencimiento obligatorio, saldo, moneda GTQ). Depende de `NEUTRO-CLIENTES-1`.
- Identidad estable de migración: `identidadMigracion = "CXCA:<cliente>|<documento>"` (clave natural, estable entre reimportaciones). Cliente y documento en mayúsculas.
- Dependencia: el cliente debe estar PREPARADO y PROMOVIDO, y existir exactamente un cliente activo en `clientes`.
- La promoción corre en UNA transacción del motor con `escritor(..., "aprobacion")` y llama a `promoverCxcAbiertoTx` por documento; cualquier rechazo revierte todo el lote.
- Reversión: `revertirPromocionCxcAbiertos` (autorizo + motivo 5–300) llama a `reversarCxcAbiertoTx`; un REVERTIDO nunca se repromueve.
- No existe segundo escritor de cartera; el motor solo delega en el puerto de Codex (incorporado sin cambios desde `60b61685`).
- El puerto exige el perfil de laboratorio de CI (`exigirLab`); las pruebas de BD lo simulan igual que `pagos-tesoreria.db.test.ts`.

## Alcance y límites
- Los documentos NO son cartera operativa: no aparecen en listados ni admiten cobros hasta que Codex publique sus recorridos posteriores.
- Sin asientos: las pruebas verifican que `cont_asientos` no cambia. La conciliación de apertura (`cxc`) compara el auxiliar contra el debe−haber de la cuenta de rol CLIENTES de la apertura.
- API: `POST preparados/promover` (clase CXC_ABIERTO) y `POST preparados/revertir-promocion`. Pantalla: aviso y acción de reversión con motivo en la pestaña Preparados.

## Evidencia
`cxc-abiertos-migracion.db.test.ts` (7 pruebas): dos entidades, importación, repetición idempotente, duplicado incompatible con rollback total, cliente inexistente/inactivo, conciliación con apertura, reversión controlada, aislamiento y ausencia de asientos adicionales.
