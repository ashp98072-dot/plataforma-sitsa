# MIL-ACEL-14-02 — Contrato de ingresos de clientes en Tesorería (laboratorio)

Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio (MariaDB desechable). No probado con CxC real, no aprobado por Contabilidad, no apto para producción. A+B1 sigue NO APROBADO.

## Qué existe
- Escritor genérico `registrarIngresoTx` / `reversarIngresoTx` (`src/lib/tesoreria/ingresos.ts`). El de devolución de proveedor es ahora un caso del mismo escritor (`ingresos-devolucion.ts`, sin cambio de contrato).
- Catálogo de orígenes `ORIGENES_INGRESO` (`ingresos-origenes.ts`), cada uno con su evento y su regla SINTÉTICA:

| Origen | Evento | Asiento sintético |
|---|---|---|
| `CXP_DEVOLUCION_ANTICIPO` | `TES_INGRESO_DEVOLUCION_CXP` | Dr Bancos / Cr Proveedores |
| `CXC_COBRO` | `TES_INGRESO_COBRO_CXC` | Dr Bancos / Cr Clientes |
| `CXC_ANTICIPO_CLIENTE` | `TES_INGRESO_ANTICIPO_CXC` | Dr Bancos / Cr Anticipos |

- `sql/…/tes-t7-ingresos-clientes-laboratorio.sql` amplía `ck_tesing_origen`. Sin ese script el esquema rechaza los orígenes de cliente (probado), de modo que fuera del laboratorio están deshabilitados.

## Contrato para CxC (Codex)
1. **Identidad de origen**: `(empresa, entidad, origenTipo, origenId)`; `origenId` es el id del cobro o anticipo de CxC. Repetir con el mismo contenido devuelve el mismo ingreso (`reutilizado`); con contenido distinto, `INGRESO_DISTINTO`. El mismo `origenId` en orígenes distintos son ingresos distintos.
2. **Conexión**: CxC pasa su conexión y transacción; el escritor no abre ni confirma transacciones. Orden de bloqueos: empresa → entidad → B1 → … → cuenta bancaria → ingreso → motor → auditoría. CxC debe tomar empresa antes que entidad.
3. **Referencia bancaria**: `referencia` (≤120) es la que usa la conciliación automática (monto + referencia + moneda). Dos ingresos con mismo monto y referencia quedan AMBIGUOS y se conciliarán solo a mano.
4. **Conciliación / desconciliación**: se reutiliza la de MIL-ACEL-13 (`conciliacion-ingresos.ts`); no crea eventos ni asientos. Un ingreso conciliado no se revierte (`INGRESO_CONCILIADO`): primero se deshace la conciliación.
5. **Reversión**: un contra-asiento vinculado; idempotente; un ingreso revertido no se puede volver a registrar.
6. **Aplicaciones**: aplicar un cobro o anticipo a facturas es auxiliar de CxC. Tesorería NO conoce facturas ni aplicaciones y no las duplica; el ingreso solo certifica el dinero recibido.
7. **Trazabilidad contable**: `tes_ingresos_lab.evento_id` → `cont_eventos` (tipo y origen) → asiento; la bitácora de Tesorería registra REGISTRAR, CONCILIAR y REVERTIR.

## Pruebas (`ingresos-clientes.db.test.ts`, 9 casos)
Orígenes rechazados antes de T7; sin regla se deshace todo; asientos de cobro y anticipo; idempotencia con 8 y 6 reintentos concurrentes; contenido distinto; moneda, monto, cuenta de otra entidad y otra empresa; conciliación real, bloqueo de reversa conciliada, reversa con contra-asiento e idempotencia; balance cuadrado y bitácora; B1 revocada sin efectos.

## Pendiente (decisiones ajenas)
Cuentas y reglas definitivas (Contabilidad), que CxC invoque el escritor desde su cobro confirmado, y moneda USD en el libro.
