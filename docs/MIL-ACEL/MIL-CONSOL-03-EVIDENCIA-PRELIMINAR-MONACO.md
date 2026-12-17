# MIL-CONSOL-03 — Evidencia preliminar de Operaciones (Mónaco) sobre cotizaciones, crédito y facturación

**Naturaleza:** respuestas de Operaciones recibidas el 2026-12-17. Son **EVIDENCIA PRELIMINAR**. **No son aprobación formal**, no sustituyen las políticas definitivas de Contabilidad y **no modifican** los módulos de Cotizaciones ni de Facturación (no se tocó código de esos módulos).

## Lo que Operaciones informó

| # | Tema | Respuesta recibida | Cómo se usa hoy |
|---|---|---|---|
| 1 | Precio del transporte | Se fija mediante **cotizaciones** pactadas entre el cliente y Mónaco. | Solo como contexto; no se infiere ninguna tarifa. |
| 2 | Datos del cliente | El **número de cliente** permite recuperar NIT, razón social, dirección, teléfono y **días de crédito**. | Coincide con el uso actual del maestro de clientes; sin cambios. |
| 3 | Qué se factura | Solo se facturan **viajes realizados**. | Refuerza que la facturación parte de operación cumplida; no se implementa regla nueva. |
| 4 | Condiciones de crédito | Se **pactan entre el cliente y Mónaco**. | Dato del cliente; la cartera (Codex) conserva su cálculo de vencimiento. |
| 5 | Cobros y anticipos | Son **responsabilidad de Contabilidad**. | Consistente con la separación de funciones ya implementada (Tesorería/CxC). |

## Lo que sigue SIN confirmar (no se implementa nada sobre estos puntos)

1. Estructura de la cotización, su vigencia y quién la autoriza.
2. Diferencia entre **límite de crédito** y **días de crédito** (¿ambos aplican? ¿qué pasa al excederlos?).
3. **Fecha base del vencimiento** (emisión de la factura, fecha del viaje, entrega de documentos o recepción del cliente).
4. DTE: tipos, frases, series y establecimientos aplicables.
5. Políticas de devoluciones, notas (crédito/débito) y movimientos bancarios.

## Efecto sobre el desarrollo

- No se creó ni cambió ninguna regla de negocio por estas respuestas.
- El vencimiento de cartera sigue **bloqueado a la decisión 3** (fecha base) y a Contabilidad; las políticas de devoluciones/notas/bancarias siguen siendo preliminares (D-01…D-07 no formales).
- Cuando Contabilidad confirme los puntos pendientes, esta evidencia debe reemplazarse por una decisión formal fechada y firmada, y recién entonces reclasificar los requisitos que dependan de ella.
