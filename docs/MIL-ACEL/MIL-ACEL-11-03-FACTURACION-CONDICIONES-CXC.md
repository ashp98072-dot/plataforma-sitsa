# MIL-ACEL-11-03 — Coordinación Facturación ⇄ condiciones de pago de CxC (2026-12-15)

Propietarios: Facturación (Claude) · CxC (Codex). Referencia: `docs/MIL-CXC-CONTRATO-CONDICIONES-LAB.md` (Codex, SHA `a942fc32`). **Estado: contrato revisado; sin implementación en Facturación.** No se modifican servicios de CxC.

## Qué ofrece CxC (revisado)
- `cxc_condicion_lab`: versiones de condición (CONTADO | CRÉDITO n días) por empresa/entidad/cliente, con procedencia y autor; solo laboratorio.
- `cxc_vencimiento_lab`: fecha de vencimiento *acreditada* por factura emitida, con procedencia; exige vencimiento ≥ emisión; no recalcula documentos al cambiar condiciones.
- `acreditarVencimiento` bloquea `fact_facturas` FOR UPDATE (estado Emitida) y toma ámbito + B1 *antes*; **no** es idempotente (cada llamada inserta otra fila).

## Contrato propuesto para la conexión desde Facturación (a validar con Codex)
1. **Momento**: dentro de la misma transacción de `emitirFactura` (`conEscrituraFiscalFactura`), después del bloqueo de la factura y de la autorización fiscal B1; nunca fuera de ella.
2. **Condición vigente al emitir**: se lee la última versión de `cxc_condicion_lab` del cliente *en esa transacción* y su `id` se registra con la factura (snapshot de versión). Sin condición registrada: **no se acredita vencimiento** (no hay plazo predeterminado).
3. **Fecha acreditada**: `fecha_emision + dias` solo si la condición es CRÉDITO; CONTADO acredita la fecha de emisión. Procedencia = «emisión de factura + condición v{id}».
4. **Idempotencia**: una sola acreditación vigente por factura; reintentos devuelven la existente. Requiere que CxC ofrezca una función transaccional idempotente (hoy no existe): **solicitud a Codex**, sin modificarla desde aquí.
5. **Rectificación**: una nueva acreditación solo por acción explícita con procedencia y B1 de gestión; el historial no se borra.
6. **Histórico**: las facturas ya emitidas no se tocan; no hay migración retroactiva.
7. **Orden de bloqueos**: documento → empresa → entidad → B1 → condición/vencimiento (consistente con el orden global).
8. **Aislamiento**: toda lectura/escritura por `(empresa_id, entidad_id)`; cliente validado contra la empresa.

## Preguntas abiertas (decisión de negocio, no asumidas)
| Pregunta | Alternativas | Consecuencia |
|---|---|---|
| ¿Qué ocurre al emitir sin condición registrada? | A) Bloquear la emisión; B) Emitir sin vencimiento acreditado | A frena la facturación; B deja cartera sin vencimiento |
| ¿Quién puede cambiar una fecha acreditada? | A) Gestión fiscal B1; B) Aprobación | Define separación de funciones |

## Pendiente técnico
- Función transaccional idempotente en CxC (propiedad de Codex) para invocarla desde Facturación.
- Pruebas de concurrencia emisión ⇄ cambio de condición y de B1 revocada una vez exista la función.
