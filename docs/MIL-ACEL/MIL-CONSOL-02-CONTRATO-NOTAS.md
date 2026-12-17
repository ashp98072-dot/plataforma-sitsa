# MIL-CONSOL-02 P4 — Contabilización de notas de crédito/débito: contrato configurable y diferencia auxiliar–Mayor

**Estado:** IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio. **No hay política contable aprobada**: las respuestas preliminares D-01…D-07 no son aprobación formal. Los efectos de notas siguen afectando SOLO la cartera (CxC) y NO generan asiento. A+B1 sigue NO APROBADO.

## Qué se entrega
- `src/lib/contabilidad/notas/contrato-contabilizacion.ts` — contrato PURO (no escribe): catálogo de alternativas por dimensión, política por defecto `SIN_APROBAR`, `puedeContabilizar` (exige estado APROBADA con documento, aprobador y fecha, y una decisión válida en cada dimensión) y `proponerPartida` (propuesta para revisión; `registrable` es siempre `false`). 8 pruebas.
- `src/lib/contabilidad/notas/diferencia-cartera-mayor.ts` — lectura B1 que reporta la diferencia explícita auxiliar de cartera − Mayor de CLIENTES, la descompone en efectos de notas y marca cualquier otro desvío como `RESIDUO_NO_EXPLICADO`. No ajusta nada. Prueba P4 en los recorridos consolidados (residuo 0.00; solo lectura; aislamiento por entidad/empresa; sin B1 no lee).

## Decisiones que Contabilidad debe tomar (una alternativa por dimensión)
| Dimensión | Alternativas |
|---|---|
| Base imponible | El monto incluye IVA (base = monto/(1+tasa)) · El monto es la base (IVA = base×tasa). La tasa viene de la configuración fiscal por entidad (A10/D13 pendientes); nunca se asume. |
| Cuenta de ingreso de una NC | Cuenta de ventas del rol (servicios/bienes) · Devoluciones y descuentos sobre ventas (rol `DEVOLUCIONES_VENTAS`, ya existe en el catálogo de roles; requiere configurarlo por entidad). |
| Clientes y saldo a favor | Rechazar el exceso (comportamiento actual `SALDO_INSUFICIENTE`) · Reconocer el exceso como saldo a favor (rol `ANTICIPOS`). |
| Período contable | Fecha de la nota · Fecha en que se aplica el efecto. |
| Período cerrado | Rechazar hasta reabrir · Asentar en el primer período abierto (documentando el desfase). |
| Documentos históricos / migrados | Misma política · Solo cartera (sin asiento) · Autorización contable por caso. |
| Reversiones | Contra-asiento con la fecha original (exige período abierto) · con la fecha de la reversión. |

Partida que propone el contrato para una NC con base e IVA: Dr ingreso (o devoluciones) por la base · Dr IVA por pagar · Cr Clientes (y, si se decide, Cr Anticipos por el exceso). Para una ND es la inversa. El IVA se obtiene por diferencia para que base + IVA = total exacto.

## Mientras no haya política aprobada
La diferencia entre el auxiliar de cartera y el Mayor 1201 es EXACTAMENTE el efecto neto de las notas activas (verificado en F1 y P4) y se informa con estado `DIFERENCIA_POR_NOTAS_SIN_ASIENTO`. No se hacen ajustes automáticos para ocultarla. Cuando exista una política aprobada, el escritor de asientos de notas deberá implementarse como un cambio separado (con autorización B1, idempotencia, período abierto y reversión) y los estados pasarán a `CONCILIADO`.
