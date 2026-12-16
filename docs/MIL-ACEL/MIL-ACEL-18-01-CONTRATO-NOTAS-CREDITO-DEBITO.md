# MIL-ACEL-18-01 — Contrato de notas de crédito/débito y compensaciones (Facturación ↔ CxC)

**Estado:** IMPLEMENTADO en laboratorio (SQL `lab-2026-12-notas-fiscales-*.sql`, módulo `src/lib/facturacion/notas-fiscales-lab.ts`). Datos y reglas SINTÉTICOS; no certifica nada real, no hay adaptador INFILE. Las políticas definitivas (IVA de la nota, tope de notas de débito, notas sobre facturas anuladas, multimoneda) son de Contabilidad/Gerencia.

## 1. Reparto de responsabilidades
| Tema | Responsable |
|---|---|
| Documento nota (vínculo con la factura original, montos, estados, idempotencia, anulación, XML/PDF, bitácora) | Claude (Facturación) |
| Cartera: saldo de la factura, aplicación de la NC, cargo de la ND, compensaciones con cobros/anticipos | Codex (CxC) |

Facturación **no escribe** saldos ni cobros. Codex **no escribe** `fact_notas_*`.

## 2. Superficie que Codex consume
- **Bandeja de efectos** `fact_notas_efectos_lab` (empresa_id, entidad_id, nota_id, factura_id, efecto, monto, estado PENDIENTE|APLICADO|CANCELADO, referencia_cxc).
  - `APLICAR_NC_CXC` / `CARGAR_ND_CXC`: se publican **solo** cuando la nota queda CERTIFICADA (una vez por nota; UNIQUE).
  - `REVERTIR_NC_CXC` / `REVERTIR_ND_CXC`: se publican al anular una nota cuyo efecto ya estaba APLICADO. Si el efecto seguía PENDIENTE pasa a CANCELADO (nunca llegó a cartera).
- `efectosPendientes(empresaId, ambito, estado)` lista la bandeja; el escritor de cartera aplica su efecto en SU transacción y confirma con `confirmarEfectoCxc(empresaId, ambito, efectoId, referenciaCxc)`: idempotente por referencia, conflicto si se confirma con otra, rechaza efectos cancelados.
- `saldoAcreditable(empresaId, ambito, facturaId)` = monto de la factura − NC vigentes (no rechazadas/anuladas), más ND certificadas informativas, para conciliar con CxC.

## 2b. Puerto transaccional (MIL-ACEL-19 B) — FIRMAS EXACTAS
Archivo `src/lib/facturacion/notas-fiscales-lab.ts`. Todas reciben la **conexión del escritor de cartera** (no abren, confirman ni deshacen transacciones; no reintentan; propagan los conflictos SQL):
```ts
leerEfectoCxcTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, efectoId: unknown): Promise<EfectoCxc>
confirmarEfectoCxcTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, efectoId: unknown, referenciaCxc: unknown): Promise<{ id: number; estado: string; repetido: boolean }>
consultarEfectoDeNotaTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, notaId: unknown, efecto: EfectoCxc["efecto"]): Promise<EfectoCxc | null>   // solo lectura, por clave natural
// EfectoCxc = { id, notaId, facturaId, tipoNota, efecto, monto, estado: "PENDIENTE"|"APLICADO"|"CANCELADO", referenciaCxc, notaEstado }
```
`confirmarEfectoCxc(empresaId, ambito, efectoId, ref)` queda solo como envoltorio con transacción propia (laboratorio/pruebas); **Codex debe usar las variantes `Tx`**.

**Protocolo de aplicación (una sola transacción de Codex):** `bloquearAmbito`/B1 → bloqueos de cartera (suyos) → `leerEfectoCxcTx` → si `estado === "APLICADO"` (respuesta perdida) NO reaplica en cartera y llama `confirmarEfectoCxcTx` con la misma referencia (devuelve `repetido: true`) → si `PENDIENTE`: escribe la cartera con `monto`/`facturaId`/`efecto` leídos → `confirmarEfectoCxcTx(…, ref)` → commit. Si la cartera falla, todo se deshace y el efecto sigue PENDIENTE.

**Orden de bloqueos (único, también en Facturación):** empresa → entidad → B1 (aprobación) → [cartera: llamador] → **nota → efecto**. Facturación nunca bloquea ni escribe cartera, por lo que no puede formar ciclo con el escritor de Codex. Certificar, reconciliar y anular toman el mismo orden (ámbito → nota → efecto); el cruce anulación↔aplicación fue probado con 6 carreras concurrentes sin bloqueos mutuos.

**Semántica ante la carrera anulación/aplicación:** un efecto de aplicación solo se lee/confirma con la nota CERTIFICADA (`NOTA_NO_VIGENTE` si no); si la anulación ganó, el efecto quedó CANCELADO y la confirmación falla con `EFECTO_CANCELADO` (nada llegó a cartera); si la aplicación ganó, la anulación publica `REVERTIR_*_CXC` PENDIENTE para que Codex lo revierta con el mismo protocolo (un reverso solo se lee con la nota ANULADA: `NOTA_NO_ANULADA`).

**Reintento obligatorio ante interbloqueo del motor:** si MariaDB elige a la transacción del escritor de cartera como víctima (`ER_LOCK_DEADLOCK`/1213) o la rechaza con `ER_CHECKREAD`/1020 «Record has changed since last read» (con `innodb_snapshot_isolation=ON`, valor por defecto desde MariaDB 11.6, ocurre si otra transacción confirmó un cambio en una fila que se intenta bloquear tras la lectura inicial; MariaDB 11.8.9 en CI lo reproduce). Facturación exporta `esErrorReintentable(e)` para detectarlo; sus propias transacciones se reintentan solas hasta 4 veces. En ambos casos, la transacción completa —cartera y confirmación— queda deshecha sin efectos parciales; el llamador debe reintentarla completa. El reintento converge a una sola de las dos salidas anteriores (aplicado + reverso pendiente, o `EFECTO_CANCELADO`). Las pruebas de carrera verifican ese invariante, incluido el reintento.

**Permisos:** lectura/confirmación = B1 **aprobación** de la entidad (sesión del servidor; nunca del cliente). Empresa/entidad ajenas → `EFECTO_NO_ENCONTRADO` o `SIN_AUTORIZACION_FISCAL` sin efectos. **Duplicados:** UNIQUE (empresa, entidad, nota, efecto); confirmar con otra referencia → `CONFLICTO_IDEMPOTENCIA`.

## 3. Reglas de documento (implementadas)
1. La factura original debe estar **Emitida** y con `fel_documentos` FACTURA **CERTIFICADO**; misma empresa y entidad (si no, 404, sin revelar existencia).
2. Moneda solo GTQ (otra → `MONEDA_NO_SOPORTADA`, decisión multimoneda pendiente).
3. NC: monto ≤ saldo acreditable (las NC en BORRADOR/SOLICITADA/INCIERTA/CERTIFICADA reservan saldo). ND: sin tope (decisión de negocio pendiente), solo monto positivo.
4. Idempotencia por `claveIdempotencia`: mismo contenido → misma nota; otro contenido → `CONFLICTO_IDEMPOTENCIA`.
5. Estados: BORRADOR → SOLICITADA → CERTIFICADA | RECHAZADA(terminal) | INCIERTA; INCIERTA/SOLICITADA solo se resuelven **consultando** (nunca reenvío a ciegas); NO_ENCONTRADO confirmado devuelve a BORRADOR con la **misma** referencia del emisor; CERTIFICADA → ANULADA(terminal, con motivo). Anulación incierta mantiene CERTIFICADA + marca hasta consultar.
6. La referencia del emisor se persiste **antes** de llamar al certificador; si el puerto lanza, la nota queda INCIERTA.
7. XML/PDF sintéticos se conservan inmutables con SHA-256; la lectura verifica integridad. Bitácora inmutable por transición. Identidad económica de la nota inmutable por disparador.
8. Permisos: crear = B1 gestión; certificar/anular/reconciliar/confirmar efecto = B1 aprobación; consultas = B1 consulta.

## 4. Puerto del certificador (neutral, sin endpoints inventados)
`certificar(solicitud) / consultar(referencia) / anular({referencia, autorizacion, motivo})` con resultados CERTIFICADO, RECHAZADO, PENDIENTE, INCIERTO, NO_ENCONTRADO (solo consulta), ANULADO (consulta/anulación), ERROR_CONFIG. El adaptador real se implementa cuando INFILE entregue documentación y sandbox (ver MIL-ACEL-02-03).

## 5. Pendiente de decisión de negocio
IVA/base de la nota; tope y causales de ND; nota sobre factura anulada o de otro período; multimoneda; compensación NC contra cobros/anticipos (lado Codex); contabilización del efecto fiscal de la nota (evento económico) — se publicará cuando Contabilidad defina la política.
