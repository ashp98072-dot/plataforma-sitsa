# MIL-ACEL-10-06 — Contrato Compras → CxP → Tesorería para Codex (2026-12-15)

Estado: **propuesta técnica de laboratorio**. No modifica ramas, escritores ni tablas de Codex. A+B1 sigue **NO APROBADO**.
Nada de lo descrito está aprobado por Contabilidad; las cuentas y los lados de la regla son SINTÉTICOS.

## 1. Qué contabiliza cada etapa (y qué NO)

| Etapa | ¿Hecho económico? | Quién escribe | Tipo de evento / origen |
|---|---|---|---|
| Solicitud de compra | No (administrativa) | nadie | — |
| Compra autorizada | No (reserva; no implica recepción) | nadie | — |
| Recepción de bien aceptado | Sí | **Operaciones (este módulo)** | `OP_COMPRA_RECEPCION` / `COMPRA_LINEA` |
| Recepción de servicio, rechazos | Sin política (bloqueado) | nadie | — |
| Documento del proveedor (factura CxP) | Obligación | **CxP (Codex)** | `CXP_OBLIGACION` / `CXP_FACTURA` |
| Pago / desembolso | Efectivo | **Tesorería** | `TES_DESEMBOLSO_*` |

Regla de no duplicación: el gasto se reconoce **una sola vez**.

* Recepción (este módulo): Debe `GASTOS_OPERATIVOS` / Haber `RECEPCIONES_POR_FACTURAR` por el total de la línea.
* Obligación (Codex), cuando la factura corresponde a una línea ya recibida y contabilizada: Debe `RECEPCIONES_POR_FACTURAR` / Haber `PROVEEDORES`.
* Obligación sin recepción previa (factura manual, fila C04): la regla vigente de Codex (gasto contra proveedores) no cambia.

La prueba `operaciones.db.test.ts › compras` emula la obligación con el mismo motor y verifica que existe **un solo cargo a gasto** en toda la cadena y que `RECEPCIONES_POR_FACTURAR` queda en cero.

## 2. Cómo decide Codex cuál de las dos reglas aplica

Consulta de solo lectura (sin escribir en `cont_op_atribuciones`):

```sql
SELECT evento_id FROM cont_op_atribuciones
WHERE empresa_id = ? AND tipo_evento = 'OP_COMPRA_RECEPCION' AND origen_tipo = 'COMPRA_LINEA' AND origen_id = ?
```

La línea de compra se vincula a la factura por `(proveedor_id, serie_norm, numero_norm)` (misma llave que usa `trazabilidadCompra`). Si hay atribución y el evento no está reversado → regla «contra recepciones por facturar». Si no la hay → regla actual.

Decisiones que quedan para negocio (no se asumen): diferencia entre el total recibido y el total de la factura (IVA, descuentos, pagos parciales); qué hacer si la recepción se reversa después de facturar; si la factura puede cubrir varias líneas.

## 3. Contrato técnico (igual al ya publicado en 06-01 y 09-05)

* Evento: `contabilizarTx(c, empresaId, usuario, ambito, ev, { laboratorio: true })` con `ev.tipo = 'CXP_OBLIGACION'`, `ev.origen = { tipo: 'CXP_FACTURA', id }`, `moneda = 'GTQ'`, importe en el concepto `MONTO`.
* Idempotencia: clave `claveEventoGeneral(tipo, origenTipo, origenId)`; el reintento con contenido distinto responde `EVENTO_DISTINTO`.
* Orden de bloqueos global (MIL-ACEL-09): documento → empresa → entidad → autorización fiscal B1 → atribución → reglas/roles → período → cuentas/asiento/evento → centro de costo. Un escritor que toma la atribución antes del ámbito puede interbloquearse con el reverso de Operaciones (ya corregido de este lado).
* Atribución a entidad: un documento pertenece a **una** entidad; un segundo intento desde otra entidad responde `YA_ATRIBUIDA_OTRA_ENTIDAD` (en Operaciones). CxP ya tiene `entidad_id` en `cxp_facturas`.
* Rol nuevo: `RECEPCIONES_POR_FACTURAR` en `cont_cuentas_rol` (check `ck_cont_rol_valido`, migración de laboratorio `sql/lab-2026-12-operaciones-migrate.sql`). **No** se creó ninguna cuenta ni regla APROBADA.
* La trazabilidad `GET /contabilidad/operaciones/compras/trazabilidad?linea=` (solo lectura) reconoce la obligación cuando existe un evento `CXP_OBLIGACION` con origen `CXP_FACTURA` de la factura vinculada, y el desembolso por `cxp_pago_aplicaciones → tes_desembolsos.cxp_pago_id`.

## 4. Lo que este módulo NO hace

No escribe `CXP_OBLIGACION`, no modifica `cxp_*`, no mueve anticipos de CxP, no reconoce IVA crédito fiscal, no convierte monedas y no toca ramas de Codex. Mientras Codex no publique su escritor, las etapas «Obligación CxP» y «Tesorería» de la trazabilidad se muestran como pendientes.
