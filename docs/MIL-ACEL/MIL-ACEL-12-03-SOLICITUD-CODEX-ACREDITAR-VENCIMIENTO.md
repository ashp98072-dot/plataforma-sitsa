# MIL-ACEL-12-03 — Solicitud a Codex: función transaccional idempotente para acreditar vencimientos (2026-12-16)

Propietarios: CxC = Codex · Facturación = Claude. Esta solicitud **no modifica CxC**; describe lo que Facturación necesita para conectarse. Facturación no se conectará hasta que la función exista y se pruebe. Los demás bloques de CxP no dependen de esto.

## Función solicitada (nombre sugerido: `acreditarVencimientoEnEmisionTx`)
Debe ejecutarse **dentro de la transacción de emisión de Facturación** (misma conexión, sin abrir otra).

| Aspecto | Requisito |
|---|---|
| Entrada | `(c: PoolConnection, ambito: {empresaId, entidadId, usuarioId}, { facturaId, clienteId, fechaEmision })` |
| Precondiciones que **cumple Facturación** | Factura ya bloqueada `FOR UPDATE`, estado Emitida, B1 de gestión validada y ámbito (empresa → entidad) ya bloqueado |
| Condición | Lee la **última versión vigente** de `cxc_condicion_lab` del cliente dentro de la misma transacción y registra su id (snapshot) |
| Sin condición | No acredita nada y devuelve `{ acreditado: false, motivo: "SIN_CONDICION" }`. **Nunca** un plazo predeterminado |
| Fecha | CONTADO → fecha de emisión; CRÉDITO n días → emisión + n. Debe ser ≥ emisión |
| Procedencia | `EMISION_FACTURA` + id de la versión de condición + usuario |
| Idempotencia | A lo más **una acreditación vigente por factura**. Reintento con los mismos datos devuelve `{ acreditado: true, reutilizado: true, vencimientoId }`; con datos distintos, error `VENCIMIENTO_YA_ACREDITADO` |
| Rectificación | Función separada, explícita, con B1 de gestión y motivo; conserva el historial (no sobrescribe) |
| Histórico | Prohibido tocar facturas emitidas antes de la conexión (sin migración retroactiva) |
| Orden de bloqueos | documento → empresa → entidad → B1 → condición → vencimiento (el orden global); no tomar bloqueos fuera de él |
| Aislamiento | Todo por `(empresa_id, entidad_id)`; el cliente se valida contra la empresa |
| Errores | Códigos estables (`SIN_CONDICION`, `VENCIMIENTO_YA_ACREDITADO`, `CLIENTE_NO_DISPONIBLE`, `FECHA_INVALIDA`) |

## Pruebas que Facturación exigirá una vez disponible
1. Emisión con condición vigente acredita exactamente una vez; 8 emisiones concurrentes del mismo documento → una acreditación.
2. Cambio de condición durante la emisión: gana el orden de bloqueos; la factura conserva la versión vigente **al emitir**.
3. B1 revocada a mitad: la emisión y la acreditación se deshacen juntas (rollback integral).
4. Sin condición: la factura se emite sin vencimiento y queda visible como «sin vencimiento».
5. Facturas históricas: no cambian (comparación antes/después).
6. Aislamiento: cliente de otra empresa/entidad rechazado.

## Decisión de negocio asociada (no se asume)
¿Qué ocurre al emitir sin condición registrada: bloquear la emisión o emitir sin vencimiento? Hasta que Contabilidad responda, el diseño es «emitir sin vencimiento y avisar».
