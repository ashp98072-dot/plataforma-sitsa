# MIL-ACEL-16-02 — Revisión de compatibilidad: reservas de devolución de CxC (SHA `4548dfaa`) ↔ puerto de Tesorería (SHA `53dae67e`)

Solo lectura de la rama de Codex; no se modificó ningún escritor de CxC. Laboratorio; A+B1 **NO APROBADO**.

## Compatible
- Identidad: `fact_anticipo_devolucion_lab.id` → `origenId`; referencia normalizada ≤120 sin truncar en ambos lados; cliente → `beneficiarioRef`; moneda y fecha del anticipo.
- Disponible: CxC resta RESERVADA+EMITIDA+LIQUIDADA y no CANCELADA/REVERTIDA; coincide con el contrato (el monto no cambia al pasar de RESERVADA a EMITIDA ni a LIQUIDADA: no se cuenta dos veces).
- Orden de bloqueos: CxC bloquea empresa → entidad → B1 → anticipo → devolución; Tesorería toma cuenta → desembolso → vínculo → motor después. Sin ciclo.

## Hallazgos que Codex debe resolver (no los toco)
1. **Desconciliación bancaria (importante).** Tesorería puede deshacer la conciliación: el desembolso vuelve de LIQUIDADO a EMITIDO (`consultarDesembolsoOrigenTx` devuelve `estado: EMITIDO`, `liquidacion: null`; probado en `desembolsos-origen.db.test.ts`). El contrato de CxC no tiene LIQUIDADA→EMITIDA: la devolución quedaría LIQUIDADA con un desembolso ya no liquidado. Propuesta: permitir **LIQUIDADA→EMITIDA** con historial y evidencia (`liquidacion` nula), y que EMITIDA→REVERTIDA siga siendo la única vía de reversión.
2. **Reversión tras liquidación.** Tesorería rechaza anular un LIQUIDADO (`TRANSICION_INVALIDA`). CxC no debe ofrecer LIQUIDADA→REVERTIDA; el orden es desconciliar (Tesorería) → sincronizar a EMITIDA → anular → REVERTIDA. Recomendación: CxC **sincroniza leyendo** `consultarDesembolsoOrigenTx` dentro de su transacción antes de cualquier transición posterior a EMITIDA, en vez de confiar en su estado almacenado.
3. **Cancelación.** `cancelarReservaDevolucionLab` solo admite RESERVADA y no llama a Tesorería. Si ya existe desembolso preparado/autorizado, debe invocar `anularDesembolsoOrigenTx` (idempotente) en la misma transacción; si Tesorería ya lo emitió, la cancelación no procede (usar reversión).
4. **Tamaño de identificador.** `fact_anticipo_devolucion_lab.id` es BIGINT; el puerto acepta enteros hasta 2 147 483 647 (`INT`). Fuera de ese rango responde `CAMPO_INVALIDO` sin efectos; en laboratorio no es alcanzable, pero debe constar.
5. **Referencias de Tesorería.** La tabla de CxC aún no guarda `desembolso_id`, voucher ni evento; el puerto los devuelve (`desembolsoId`, `numeroVoucher`, `emision`, `reverso`, `liquidacion`) para que CxC los registre en su historial.
6. **Actores.** La segregación se evalúa en Tesorería con el actor que invoca `preparar…`; CxC debe pasar el mismo usuario que reserva, y otro distinto autoriza.

## Pruebas conjuntas pendientes (con escritores reales de ambos lados)
Reservas concurrentes contra el disponible; aplicación vs reserva; reintentos; rollback integral por falla del motor/B1/período; cancelación; reversión de EMITIDA; bloqueo tras liquidación; desconciliar y revertir; ingreso original intacto; Mayor y auxiliar. Hasta entonces la devolución **no** se declara integrada.
