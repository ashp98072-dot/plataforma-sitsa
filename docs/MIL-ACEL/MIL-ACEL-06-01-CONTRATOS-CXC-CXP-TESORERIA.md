# MIL-ACEL-06-01 — Contratos estables para CxC, CxP y Tesorería (Codex conserva CxC y CxP)

Complementa MIL-ACEL-04-02 (firmas y tipos de evento). Todo en **laboratorio**; las reglas definitivas las aprueba Contabilidad.

## 1. Propiedad de archivos (sin cambios)
| Dueño | Archivos |
|---|---|
| Codex (CxC/CxP) | `src/lib/contabilidad/cxc/**`, `cxp/**`, rutas/UI de CxC y CxP |
| Claude (motor, estados, cierre, saldos, Tesorería) | `motor.ts`, `evento-snapshot.ts`, `estados/**`, `cierre-contable.ts`, `saldos-iniciales.ts`, `src/lib/tesoreria/**` |
| Facturación y autorización fiscal | transferencia AUTORIZADA por el usuario; **no iniciada hasta que Codex publique y confirme** (rama `codex/mil-fiscal-fact-cierre-01` @ `c1dcde94`) |
| Codex (hasta nuevo aviso) | `asientos.ts`, `periodos*.ts`, `calendario.ts`, `cuentas-rol.ts`, `reportes/**` |

## 2. Contrato común de escritura económica
1. Un escritor abre SU transacción y llama, en este orden: `bloquearAmbito` → (autorización fiscal B1 con `autorizarFiscalB1Tx`, SIEMPRE después de `bloquearAmbito`) → `contabilizarTx(conn, empresaId, usuario, ambito, evento)`.
2. Clave de idempotencia: `(tipo, origen.tipo, origen.id)`. Reintento con el mismo contenido económico → `reutilizado:true`; contenido distinto → `EVENTO_DISTINTO`.
3. Un hecho económico = UN evento. La emisión y la certificación de una factura NO generan dos asientos.
4. Reverso: `reversarEventoTx` (contra-asiento exacto, uno por evento). Nunca editar ni borrar el asiento original.
5. Errores que el escritor debe tratar como rechazo definitivo (no reintentar): `REGLA_INEXISTENTE`, `ROL_SIN_CUENTA`, `MONEDA_NO_SOPORTADA`, `SIN_AUTORIZACION_FISCAL`, `EVENTO_DISTINTO`, `PERIODO_NO_ABIERTO`, y el rechazo de datos «Ejercicio cerrado» (guarda de cierre anual, sección 4).

## 3. Contratos por recorrido (tipos propuestos; importes en texto con 2 decimales)
| Recorrido | Escribe | Evento / origen | Conceptos | Debe / Haber (regla a aprobar) | Reverso |
|---|---|---|---|---|---|
| Factura emitida | Facturación | `FACT_EMITIDA` / `FACTURA` id | SUBTOTAL, IVA, TOTAL | CLIENTES / VENTAS_* + IVA_POR_PAGAR | anulación → reverso |
| Obligación CxP | Codex | `CXP_OBLIGACION` / `CXP_FACTURA` id | SUBTOTAL, IVA, TOTAL | gasto o inventario / PROVEEDORES | anulación → reverso |
| Cobro CxC | Codex | `CXC_COBRO` / `CXC_COBRO` id | MONTO (+ retención) | BANCOS (o TRANSITO) / CLIENTES | reverso de cobro |
| Pago a proveedor | **solo Tesorería** | `TES_DESEMBOLSO_EMITIDO` y `_LIQUIDADO` | MONTO | PROVEEDORES / TRANSITO; TRANSITO / BANCOS | ya implementado |
| Anticipos | Codex | `ANTICIPO_CLIENTE` / `ANTICIPO_PROVEEDOR` | MONTO | según rol ANTICIPOS | reverso |
| Nota de crédito | Facturación (ventas) / Codex (compras) | `NOTA_CREDITO` / `NOTA_CREDITO` id | SUBTOTAL, IVA, TOTAL | inverso de la factura | n/a (es el reverso fiscal) |

Regla de oro: **CxP no registra pagos**; solicita un desembolso a Tesorería (`crearDesembolso` → autorización → emisión → liquidación) y consume su resultado. **CxC registra el cobro** y Tesorería solo concilia el depósito.

## 4. Interacción con cierre y períodos (verificada en MIL-ACEL-06 §5)
- Con cierre ANUAL vigente, la base rechaza cualquier asiento Registrado dentro del ejercicio (guarda `lab-2026-12-cierre-guarda-*.sql`), aunque el período siga abierto. Los escritores deben tratar ese error como «ejercicio cerrado»; el usuario debe pedir la reapertura (reabrir período + revertir cierre).
- Con el control de períodos activo, `comprobarPeriodoAsiento` sigue siendo la validación primaria (Codex). Orden de bloqueos: ámbito (empresa→entidad) → autorización fiscal → control de período → cuentas → asiento/evento.
- Los asientos de cierre `CI-…` y de reverso `RV-CI-…` los genera únicamente `cierre-contable.ts`.

## 5. Pendiente de decisión (Contabilidad)
Cuentas y reglas definitivas de cada recorrido; política de fecha de reverso; tratamiento de retenciones; si la certificación separa asiento (se recomienda NO).

## Actualización (entrega MIL-ACEL-06)
- Facturación y autorización fiscal son ahora responsabilidad de Claude (traspaso aceptado); Codex conserva CxC y CxP.
- Adaptador de contabilización de facturas: `src/lib/facturacion/contabilizacion.ts` (`contabilizarFacturaTx`, `reversarFacturaTx`); solo laboratorio. CxC debe consumir el evento `FACTURA_EMITIDA`/asiento `FE-<facturaId>` sin recontabilizar; el cobro (pago) lo contabiliza CxC/Tesorería, no Facturación.
- Observación abierta: anular una factura certificada hoy no exige anulación FEL previa.
