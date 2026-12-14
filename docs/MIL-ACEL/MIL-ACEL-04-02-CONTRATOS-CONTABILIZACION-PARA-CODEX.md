# MIL-ACEL-04-02 — Contratos de contabilización para Codex

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio** (MariaDB 10.11 local y 11.8.9 en CI). **No** aprobado para producción. Reglas y cuentas SINTÉTICAS; ninguna política contable definitiva.

## 1. Reglas de uso (obligatorias)
1. **Una sola transacción, del que llama.** `contabilizarTx` y `reversarEventoTx` reciben una `PoolConnection` con la transacción YA abierta por el módulo escritor (factura, cobro, pago…). No hacen BEGIN/COMMIT, no usan SAVEPOINT y no abren otra conexión. Si fallan, lanzan y el escritor hace ROLLBACK de TODO (operación económica + evento + asiento + auditoría).
2. **El módulo dueño conserva su escritor.** El motor solo registra el hecho económico; no modifica facturas, CxC, CxP ni pagos.
3. **Un hecho económico = un evento = un asiento.** La clave es `(empresa, entidad, tipo, origen.tipo, origen.id)`. El reintento devuelve el evento existente (`reutilizado: true`); la misma clave con contenido distinto se rechaza.
4. **Ámbito.** `ambito = { entidadId, usuarioId, admin }` sale de la sesión/servidor, nunca del cliente. El motor valida empresa/entidad con `bloquearAmbito`.
5. **Sin correcciones destructivas.** `cont_eventos` es de solo inserción (triggers). Se corrige con `reversarEventoTx` (contra-asiento vinculado, uno por evento).
6. **No confundir hechos.** Desembolso autorizado, pago informado, entrega del cheque y liquidación bancaria son hechos distintos; solo se contabiliza el que la regla defina. Tesorería contabiliza EMITIDO y LIQUIDADO (ver `src/lib/tesoreria/contabilizacion.ts`); la entrega NO.

## 2. Firmas (src/lib/contabilidad/motor.ts)
```ts
contabilizarTx(conn, empresaId, usuario: string, ambito, ev: {
  tipo: string;                      // ^[A-Z][A-Z0-9_]{2,39}$ y distinto de FACTURA_EMITIDA/COBRO_CONFIRMADO/RETENCION_NO_EMITIDA/REVERSO
  origen: { tipo: string; id: number };   // documento origen, trazabilidad
  fecha: "AAAA-MM-DD"; moneda: "GTQ";     // única moneda de libro hoy
  importes: Record<string, string>;       // concepto -> "12.34"
}, { laboratorio?: boolean }): Promise<{ eventoId; asientoId; reutilizado; reglaId }>

reversarEventoTx(conn, empresaId, usuario, ambito, { eventoId, fecha, motivo }): Promise<{ eventoId; asientoId; reutilizado }>
```
Códigos de error (`MotorContableError.codigo`): `MONEDA_NO_SOPORTADA`, `REGLA_INEXISTENTE`, `IMPORTE_FALTANTE`, `ROL_SIN_CUENTA`, `ROL_DESCONOCIDO`, `PARTIDA_DESCUADRADA`, `MOTIVO_REQUERIDO`, `FECHA_INVALIDA`, `EVENTO_INEXISTENTE`, `REVERSO_INVALIDO`. El período cerrado lanza `ErrorPeriodo` (`PERIODO_NO_ABIERTO`).

## 3. Reglas
`definirReglaTx` crea una versión nueva (max+1), de solo inserción; `cambiarEstadoReglaTx` solo cambia el estado (SINTETICA|PROPUESTA|APROBADA|RETIRADA). En producción solo vale la versión más alta APROBADA; SINTETICA únicamente con `{ laboratorio: true }`. **Hoy no existe ninguna regla APROBADA**: la aprobación es decisión de Contabilidad. Roles: los 8 de `cont_cuentas_rol` más PROVEEDORES y BANCOS (`cont_cuentas_rol_motor`; unificación pendiente de coordinar, ver MIL-ACEL-04-01).

## 4. Tipos de evento propuestos por módulo (propiedad de Codex)
| Recorrido | tipo_evento propuesto | origen.tipo / id | Conceptos de importe | Momento (dentro de su transacción) |
|---|---|---|---|---|
| Factura emitida | `FACT_EMITIDA` (hoy: helper legado `registrarEventoContableTx`, sin cambios) | `FACTURA` / factura_id | SUBTOTAL, IVA, TOTAL | al confirmar la emisión |
| Factura certificada (FEL) | `FACT_CERTIFICADA` (solo si Contabilidad decide separar de la emisión) | `FACTURA` / factura_id | — | al guardar la certificación; NO duplicar el asiento de la emisión |
| Cobro CxC | `CXC_COBRO` | `CXC_COBRO` / id del cobro | MONTO (+ retenciones) | al confirmar el cobro |
| Obligación CxP | `CXP_OBLIGACION` | `CXP_FACTURA` / id | SUBTOTAL, IVA, TOTAL | al registrar la factura del proveedor |
| Pago a proveedor | usa Tesorería: `TES_DESEMBOLSO_EMITIDO`/`TES_DESEMBOLSO_LIQUIDADO` | `TES_DESEMBOLSO` / `TES_CONCILIACION` | MONTO | ya implementado |
| Anticipo | `ANTICIPO_CLIENTE` / `ANTICIPO_PROVEEDOR` | `ANTICIPO` / id | MONTO | al confirmar |
| Nota de crédito | `NOTA_CREDITO` | `NOTA_CREDITO` / id | SUBTOTAL, IVA, TOTAL | al certificarla; referencia la factura en su origen, no en el evento |

Los tipos de la tabla son **propuestas**: Codex puede ajustarlos antes de integrar; ningún escritor de Codex está modificado por este PR. Para cada uno falta definir (con Contabilidad) líneas de regla y cuentas; mientras tanto solo reglas sintéticas.

## 5. Fronteras transaccionales (checklist para cada integración)
- El escritor abre la transacción, toma sus locks propios, escribe la operación económica y luego llama al motor **al final**, con el mismo `conn`.
- Orden de locks: documento/cuenta propios → ámbito contable (el motor) → período; no invertir.
- No capturar y tragar errores del motor: un error de contabilización debe deshacer la operación.
- Anulaciones: llamar `reversarEventoTx` con motivo y fecha; no crear un segundo asiento "manual".
- Prueba mínima por recorrido: éxito, reintento, concurrencia, regla inexistente, período cerrado, rollback total, reverso, aislamiento (ver `tesoreria-motor.db.test.ts` como plantilla).
