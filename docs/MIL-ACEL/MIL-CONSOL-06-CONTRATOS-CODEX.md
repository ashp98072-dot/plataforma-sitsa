# MIL-CONSOL-06 — Contratos propietarios publicados para Codex

Rama `claude/milenium-consolidacion-lab`. Laboratorio: ningún contrato se aplica a bases reales. Cada escritor tiene un único dueño; **CxC no debe crear escritores paralelos**: consume estas funciones dentro de SU transacción.
Estado de todos: **IMPLEMENTADO + VERIFICADO TÉCNICAMENTE en laboratorio** (pruebas DB contra el esquema consolidado). **NO** PROBADO con la cartera de CxC (aún no la consume) ni APROBADO PARA PRODUCCIÓN. Las políticas contables definitivas son de Contabilidad.

Orden global de bloqueos (obligatorio para el llamador): documentos de cartera CxC → documentos CxP/cheque → empresa → entidad (`bloquearAmbito`) → B1 → reglas/roles → período → cuentas.

## 1. E08 — Compensación CxC/CxP (dueño: CxP)
Archivo: `src/lib/contabilidad/cxp/compensaciones.ts`; SQL `sql/mil-cxp-compensacion-lab.sql`.
- `aplicarCompensacionCxpTx(c, {empresaId, ambito, actor}, {proveedorId, clienteId, clienteNit, referenciaCxc, fecha, aplicaciones[{facturaId, monto}], autorizadoPor, clave})`
- `reversarCompensacionCxpTx(c, ctx, {compensacionId, fecha, motivo, autorizadoPor})`
- Garantías: identidad por NIT (CF/vacío/distinto → `CONTRAPARTE_NO_VERIFICADA`); saldo (`SOBREAPLICACION`); autorizador independiente con permiso CxP y B1 (CHECK en base); idempotencia clave+huella (`CLAVE_REUTILIZADA`); sin regla `COMPENSACION_CXC_CXP` → `COMPENSACION_SIN_POLITICA` sin escribir nada; asiento por el motor (Proveedores Debe / Clientes Haber); sin banco, pagos ni desembolsos; rollback conjunto; reversión una sola vez; el auxiliar CxP (`anticiposAplicadosLab`) y el Mayor bajan el mismo importe.
- Lo que sigue siendo de Codex: validar el saldo y el NIT del cliente bajo su bloqueo, reducir el saldo del documento CxC y registrar la referencia (`referenciaCxc`).

## 2. E11/H13 — Cheques recibidos y posfechados (dueño: Tesorería)
Archivo: `src/lib/tesoreria/cheques-recibidos.ts`; SQL `src/lib/tesoreria/sql/tes-e11-cheques-recibidos-laboratorio.sql`; API `/contabilidad/tesoreria/cheques-recibidos`; pantalla «Cheques recibidos».
- Ciclo: REGISTRADO → EN_CUSTODIA → POR_CONSIGNAR → CONSIGNADO (confirma otra persona) → ACREDITADO (evidencia; otra persona distinta de quien solicitó); RECHAZADO (motivo+evidencia); CANCELADO antes de consignar. Posfechado no se consigna antes de su fecha; vigencia configurable por entidad (sin configurar no se inventa plazo).
- Contrato para CxC (en su conexión): `chequeRecibidoParaCobroTx` (`aplicable` solo con ACREDITADO y sin vínculo), `vincularChequeRecibidoACobroTx(c, a, actor, id, cobroRef)` (único; mismo `cobroRef` idempotente; otro → `CHEQUE_YA_APLICADO`), `liberarChequeRecibidoDeCobroTx`.
- NO hace: asientos, libro de bancos, disponibilidad bancaria, cancelación de cartera. Separado de `tes_cheques` (emitidos).

## 3. E12 — Diferencias cambiarias de liquidación (dueño: motor contable)
Archivo: `src/lib/contabilidad/diferencia-cambiaria.ts` (reutiliza `monedas.ts`: `calcularDiferenciaCambioTx` extraído sin cambiar el comportamiento de `calcularDiferenciaCambio`); SQL `sql/mil-cont-diferencia-cambiaria-lab.sql` (roles sintéticos `GANANCIA_CAMBIARIA`/`PERDIDA_CAMBIARIA`, autorización de tasas, tabla de trazabilidad).
- `autorizarTipoCambio(empresaId, ambito, tipoCambioId)` — autorizador ≠ quien registró la tasa (CHECK en base) con B1 de aprobación.
- `liquidarDiferenciaCambiariaTx(c, {empresaId, ambito, actor}, {sentido CXC|CXP, origenTipo, origenId, moneda, monto, fechaDocumento, fechaLiquidacion, clave})` → `{sinDiferencia, id, diferencia, resultado, eventoId, asientoId, repetido}`.
- `reversarDiferenciaCambiariaTx(c, ctx, {id, fecha, motivo})`.
- Requiere: moneda funcional configurada, regla activa `cont_dif_cambio_reglas` (`REGLA_NO_DEFINIDA`), ambas tasas EXACTAS y autorizadas (`TASA_NO_ENCONTRADA`, `TASA_NO_AUTORIZADA`), roles del resultado cambiario coherentes con la regla (`POLITICA_INCONSISTENTE`) y reglas del motor `REGLAS_DIFERENCIA_SUGERIDAS` (`DIFERENCIA_SIN_POLITICA`). Sin cualquiera de ellas no se escribe nada.
- Trazabilidad: sentido, documento, moneda, monto, fechas, ids de ambas tasas, diferencia, evento/asiento; idempotencia por clave; rollback conjunto; reversión una sola vez.
- Codex conecta el llamado desde los documentos de cartera (momento de liquidación) y decide qué documento origina cada liquidación.

## 4. H12 — Formatos de cheque (Tesorería, sin consumidor externo)
`src/lib/tesoreria/formatos-cheque.ts`: muestras SINTÉTICAS identificadas (CHECK `es_sintetico=1`), aprobación independiente, versiones, retiro, huella verificable y uso en `imprimirCheque`. No representa diseño bancario real.
