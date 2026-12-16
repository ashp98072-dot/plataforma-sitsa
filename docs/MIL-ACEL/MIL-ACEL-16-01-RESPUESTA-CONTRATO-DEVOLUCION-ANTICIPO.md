# MIL-ACEL-16-01 — Respuesta de Tesorería al contrato CXC-04 (devolución de anticipo de cliente)

Respuesta a `MIL-ACEL-CXC-04-CONTRATO-DEVOLUCION-ANTICIPO.md` (Codex, SHA `9d6fd39a`). Laboratorio únicamente; reglas y cuentas SINTÉTICAS; A+B1 **NO APROBADO**. Tesorería no escribe tablas de CxC y CxC no escribe tablas de Tesorería.

## 1. Aceptación y ajustes al contrato
Se acepta el contrato tal como está, con estas precisiones de Tesorería:
1. **Identidad**: `(empresa, entidad, CXC_DEVOLUCION_ANTICIPO, devolucion_id)`. Tesorería guarda el vínculo en `tes_desembolso_origen_lab` (UNIQUE por origen y UNIQUE por desembolso); `tes_desembolsos` no se altera.
2. **Huella idempotente de Tesorería**: `[empresa, entidad, origenTipo, origenId, cuentaBancariaId, fecha, monto, moneda, referencia, beneficiarioRef]`. Mismos datos → mismo desembolso (`repetido: true`, cualquiera sea su estado actual); datos distintos → `DESEMBOLSO_ORIGEN_DISTINTO` (409). Referencia normalizada (espacios), nunca truncada; >120 → `CAMPO_INVALIDO` (400). Nombre y concepto son descriptivos y no entran en la huella.
3. **Instrumento**: solo `TRANSFERENCIA` (no se inventa política de cheques para devoluciones). La referencia de CxC es la referencia bancaria de la transferencia; si al emitir se informa otra → `REFERENCIA_DISTINTA` (409).
4. **Segregación**: quien prepara (CxC invoca `preparar…` con su actor) no puede autorizar si la política de la entidad es ESTRICTA (`SEGREGACION_FUNCIONES`, 403); segunda firma según política. Tesorería es dueña de autorizar, emitir, liquidar y anular; CxC solo invoca y lee.
5. **Liquidación**: la hace SOLO la conciliación bancaria de Tesorería. CxC no la ordena: la **lee** con `consultarDesembolsoOrigenTx` (estado `LIQUIDADO` + `conciliacionId` + fecha) como evidencia explícita para pasar EMITIDA→LIQUIDADA.
6. **Reversión**: `anular…` sobre EMITIDO (transferencia) revierte el evento de emisión y el estado pasa a ANULADO; sobre LIQUIDADO se rechaza (`TRANSICION_INVALIDA`; primero deshacer la conciliación). El ingreso original jamás se toca.

## 2. Correspondencia de estados
| CxC (`fact_anticipo_devolucion_lab`) | Tesorería (`tes_desembolsos`) | Quién lo provoca |
|---|---|---|
| (sin fila) → RESERVADA | `preparar…` crea desembolso **SOLICITADO** | CxC invoca el puerto en la misma transacción que crea la reserva |
| RESERVADA (autorizada) | AUTORIZADO | Tesorería (`autorizar…`) |
| RESERVADA → CANCELADA | BORRADOR/SOLICITADO/AUTORIZADO → ANULADO | CxC invoca `anular…` (sin evento contable) |
| RESERVADA → EMITIDA | AUTORIZADO → **EMITIDO** | `emitir…` (Dr ANTICIPOS / Cr TRANSITO_BANCARIO) |
| EMITIDA → LIQUIDADA | EMITIDO → **LIQUIDADO** | conciliación bancaria; CxC lee la evidencia |
| EMITIDA → REVERTIDA | EMITIDO → ANULADO (reverso del evento) | `anular…` |
CxC debe tratar `ANULADO` de un desembolso EMITIDO como REVERTIDA y de uno no emitido como CANCELADA (el puerto devuelve `estadoAnterior`).

## 3. Orden de bloqueos (extiende el acordado)
empresa → entidad → B1 → anticipo → devolución/reserva (CxC) → **cuenta bancaria → desembolso → vínculo de origen** → motor/evento → asiento → bitácora (Tesorería). Los puertos reciben la conexión de CxC (READ COMMITTED), no abren ni confirman transacciones, no reintentan; los conflictos SQL se propagan. Ninguna operación de Tesorería vuelve a bloquear tablas de CxC.

## 4. Firmas de los puertos (`src/lib/tesoreria/desembolsos-origen.ts`)
```ts
type AmbitoTes = { empresaId: number; entidadId: number }; type ActorTes = { id: number };
type EntradaDesembolsoOrigen = { origenTipo: "CXC_DEVOLUCION_ANTICIPO"; origenId: number; cuentaBancariaId: number; fecha: string /*AAAA-MM-DD*/;
  monto: string /*\d{1,12}.\d{2}*/; moneda: "GTQ"|"USD"; referencia: string; beneficiarioRef: number /*cliente_id*/; beneficiarioNombre: string; concepto: string };
type EstadoDesembolsoOrigen = { desembolsoId: number; estado: "BORRADOR"|"SOLICITADO"|"AUTORIZADO"|"EMITIDO"|"LIQUIDADO"|"ANULADO"; estadoAnterior: string|null; version: number;
  numeroVoucher: string|null; referenciaPago: string|null; repetido: boolean;
  emision: { eventoId: number; asientoId: number } | null; liquidacion: { conciliacionId: number; fecha: string } | null; reverso: { eventoId: number; asientoId: number } | null };

prepararDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: EntradaDesembolsoOrigen): Promise<EstadoDesembolsoOrigen>      // crea SOLICITADO; idempotente
autorizarDesembolsoOrigenTx(c, a, actor, d: { origenTipo; origenId; version }): Promise<EstadoDesembolsoOrigen>                                // firma; AUTORIZADO al completar firmas
emitirDesembolsoOrigenTx(c, a, actor, d: { origenTipo; origenId; version; referenciaPago?: string }): Promise<EstadoDesembolsoOrigen>          // EMITIDO + evento TES_DESEMBOLSO_DEVOLUCION_CLIENTE
anularDesembolsoOrigenTx(c, a, actor, d: { origenTipo; origenId; version; motivo: string; fechaReverso?: string }): Promise<EstadoDesembolsoOrigen> // cancela o revierte
consultarDesembolsoOrigenTx(c, a, d: { origenTipo; origenId }): Promise<EstadoDesembolsoOrigen | null>                                          // lectura (sin bloqueo de escritura)
```
Errores (`ErrorTes.codigo`): `CAMPO_INVALIDO` 400, `ORIGEN_NO_SOPORTADO` 400, `CUENTA_NO_DISPONIBLE` 404, `CUENTA_INACTIVA` 409, `MONEDA_DISTINTA` 409, `DESEMBOLSO_ORIGEN_DISTINTO` 409, `REFERENCIA_DISTINTA` 409, `SEGREGACION_FUNCIONES` 403, `TRANSICION_INVALIDA` 409, `VERSION_OBSOLETA` 409, `NO_ENCONTRADO` 404, `CONTAB_*` 409 (motor/período), `POLITICA` (sin prefijo de voucher: falla cerrado).

## 5. Dependencias para incorporar (implementado; SHA de incorporación al pie)
`sql/…/tes-t8-desembolsos-origen-laboratorio.sql` (T5→T7 ya instalados), `desembolsos.ts` (variantes `…Tx`), `desembolsos-origenes.ts`, `desembolsos-origen.ts`, `contabilizacion.ts`, `cheques.ts` (reverso sensible al origen), regla sintética `TES_DESEMBOLSO_DEVOLUCION_CLIENTE`: Dr ANTICIPOS / Cr TRANSITO_BANCARIO; liquidación reutiliza `TES_DESEMBOLSO_LIQUIDADO` (Dr TRANSITO_BANCARIO / Cr BANCOS). `ANTICIPOS` es rol contable de cuentas-rol (no de motor), igual que en el ingreso de anticipo.

## 6. Pendiente de Codex
Tabla `fact_anticipo_devolucion_lab`, reserva/disponible, historial inmutable y el protocolo de bloqueo con aplicaciones. Hasta que exista, Tesorería prueba el puerto con un **arnés sintético explícito** (tabla de prueba que no se incorpora); la devolución NO se declara integrada hasta las pruebas conjuntas con los escritores reales.
- SHA de incorporación del puerto: `53dae67e` (puertos implementados; 16 pruebas con arnés sintético en `desembolsos-origen.db.test.ts`).
