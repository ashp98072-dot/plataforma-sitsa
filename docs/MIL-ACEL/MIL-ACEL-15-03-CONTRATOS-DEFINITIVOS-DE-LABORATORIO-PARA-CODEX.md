# MIL-ACEL-15-03 — Contratos definitivos de laboratorio para Codex

SHA de incorporación: `80d88849` en `claude/milenium-integracion-principal` (rutas y dependencias: MIL-ACEL-15-02). Solo laboratorio. Codex conserva la propiedad de los escritores de CxC; este contrato no los modifica.

## 1. `registrarIngresoTx(conn, ámbito, actor, entrada)`  — `src/lib/tesoreria/ingresos.ts`
| Campo | Regla |
|---|---|
| `origenTipo` | `CXC_COBRO` \| `CXC_ANTICIPO_CLIENTE` \| `CXP_DEVOLUCION_ANTICIPO`; otro valor → `ORIGEN_NO_SOPORTADO` (400) |
| `origenId` | entero 1…2 147 483 647 (id del cobro/anticipo en CxC) |
| `cuentaBancariaId` | cuenta activa de la MISMA empresa y entidad; moneda = moneda del ingreso (`MONEDA_DISTINTA`, 409) |
| `fecha` | `AAAA-MM-DD` |
| `monto` | `^\d{1,12}\.\d{2}$`, > 0 |
| `moneda` | `GTQ` \| `USD` (solo GTQ se contabiliza) |
| `referencia` | opcional; se normaliza (espacios) y **no se trunca**: > 120 caracteres → `CAMPO_INVALIDO` (400) |

**Huella idempotente** = SHA-256 de `[empresa, entidad, origenTipo, origenId, cuenta, fecha, monto, moneda, referencia]`. Misma clave de origen:
- misma huella → devuelve el mismo ingreso (`reutilizado: true`), sin segundo movimiento, evento ni asiento;
- huella distinta (incluida otra referencia, de o hacia nula) → `INGRESO_DISTINTO` (409);
- ingreso revertido → `INGRESO_REVERTIDO` (409), nunca se re-registra.

Resultado: `{ ingresoId, reutilizado, contabilizacion: { eventoId, asientoId, reutilizado } | null }` (`null` si la política de Tesorería no contabiliza).

## 2. `reversarIngresoTx(conn, ámbito, actor, { origenTipo, origenId, motivo, fecha? })`
Motivo 5–300 caracteres. Sin ingreso → `INGRESO_NO_ENCONTRADO` (404). Ya revertido → `{ reutilizado: true, reverso: null }` (idempotente). **Conciliado → `INGRESO_CONCILIADO` (409)**: primero se deshace la conciliación (`deshacerConciliacionIngreso`). Efecto: un solo contra-asiento vinculado y estado `REVERTIDO`.

## 3. Orden de bloqueos (acordado)
empresa → entidad → autorización B1 (la toma el motor) → documentos del llamador (CxC: cobro/anticipo, cliente) → **cuenta bancaria → ingreso** → motor (regla, período, cuentas, evento/asiento) → bitácora de Tesorería. CxC debe tomar **empresa antes que entidad** (`bloquearAmbito`) y pasar su propia conexión (READ COMMITTED; el escritor no abre ni confirma transacciones y no reintenta).

## 4. Efectos contables sintéticos (reglas las define el laboratorio, estado `SINTETICA`)
`CXC_COBRO`: evento `TES_INGRESO_COBRO_CXC`, Dr BANCOS / Cr CLIENTES. `CXC_ANTICIPO_CLIENTE`: `TES_INGRESO_ANTICIPO_CXC`, Dr BANCOS / Cr ANTICIPOS. Reverso = contra-asiento. La conciliación no crea eventos ni asientos. Las aplicaciones a facturas son del auxiliar de CxC.

## 5. Pruebas de aceptación (`src/lib/tesoreria/ingresos-clientes.db.test.ts`, 10 casos)
Orígenes rechazados antes de T7; sin regla se deshace todo; asientos de cobro y anticipo; 8 y 6 reintentos concurrentes sin duplicados ni interbloqueo; **referencia en la huella (reintento incompatible, normalización, 120 caracteres, nula↔con valor)**; moneda/monto/cuenta ajena/otra empresa; conciliación real y bloqueo de reversa conciliada; reversa idempotente y no re-registro; balance cuadrado y bitácora; B1 revocada sin efectos.

## 6. Desembolso por devolución de un anticipo de cliente — contrato (IMPLEMENTACIÓN PENDIENTE)
Es un egreso; no es un ingreso. Contrato propuesto, sin código en esta entrega:
- Reutiliza el flujo de desembolsos de Tesorería (preparar → autorizar con segregación → emitir) con `beneficiarioTipo = 'OTRO'` y el id del anticipo en el concepto/referencia; **no** crea un escritor paralelo.
- Evento contable propio `TES_DESEMBOLSO_DEVOLUCION_CLIENTE`: Dr ANTICIPOS / Cr TRANSITO_BANCARIO al emitir, y Dr TRANSITO_BANCARIO / Cr BANCOS al liquidarse (misma mecánica que el desembolso a proveedores).
- Identidad `(empresa, entidad, 'CXC_DEVOLUCION_ANTICIPO', origenId)`, misma huella (incluye referencia), mismo orden de bloqueos, reversa solo si no está liquidado.
- Requiere decisión de Contabilidad (cuenta de anticipos de clientes, #15 análogo) y que CxC defina su estado «devuelto». Se implementará cuando CxC publique el origen.
