# MIL-ACEL-13-04 — Conciliación bancaria de ingresos (2026-12-16)

**Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio con extracto SINTÉTICO. No probado con extractos reales, no aprobado por Contabilidad, no apto para producción.** A+B1 NO APROBADO.

## Qué hace
Un **ingreso** de Tesorería (hoy: la devolución de un anticipo) nace PENDIENTE de conciliar. Al importar un extracto (SINTETICO-CSV-1: `fecha,descripcion,referencia,monto`, crédito = monto positivo):
- **Automática** (`REGLA_INGRESO_MONTO_REFERENCIA`): concilia un crédito con un ingreso solo si coinciden **monto exacto, referencia (sin distinguir mayúsculas ni espacios) y moneda de la cuenta**, y la coincidencia es **inequívoca** (un solo ingreso para esa línea y una sola línea para ese ingreso). Lo ambiguo o sin referencia queda pendiente.
- **Manual**: la hace quien tiene `tes_conciliacion/editar` en la entidad; admite una referencia distinta, pero monto, cuenta y moneda deben coincidir; motivo opcional.
- **Desconciliación**: exige motivo; la conciliación queda en el historial como deshecha; línea e ingreso vuelven a pendiente.
- **Guarda**: un ingreso CONCILIADO no se puede revertir (`INGRESO_CONCILIADO`); hay que desconciliar primero. Revertir un ingreso ya revertido es idempotente; conciliar un ingreso revertido se rechaza.
- **Sin duplicados**: la conciliación no crea eventos ni asientos (el ingreso ya se contabilizó al registrarse); cada acción deja un evento de auditoría del ingreso.

## Ejemplo numérico
Extracto de la cuenta con saldo inicial 1,000.00:
| # | Referencia | Monto | Resultado esperado |
|---|---|---|---|
| 1 | DEV-11 | +250.00 | automática con el ingreso DEV-11 (250.00) |
| 2 | DEV-12 | +250.00 | automática con el ingreso DEV-12 (mismo monto, otra referencia: no se confunden) |
| 3 | ` DEV-13 ` | +100.50 | automática con `dev-13` (referencia normalizada) |
| 4 | (vacía) | +80.00 | sin coincidencia automática → manual con el ingreso de 80.00 |
| 5 | AMB | +60.00 | **ambigua** (dos ingresos de 60.00 con referencia AMB) → manual |
| 6 | DEV-99 | +300.00 | sin ingreso → queda pendiente |
| 7 | CB-1 | −40.00 | débito: no participa en ingresos |

Resumen resultante tras la automática: conciliado en créditos 600.50; pendientes: 4 líneas (créditos 440.00, débitos 40.00).

## Integración con la devolución de anticipos CxP
`anticipos-recorrido.db.test.ts` ya no marca el estado a mano: importa el extracto, concilia el crédito de la devolución (500.00, referencia `DEV-QA-1`), comprueba que no se crearon eventos ni asientos, que la reversión de la devolución se rechaza, desconcilia y entonces la reversión procede y la disponibilidad se restaura.

## Orden de bloqueos
empresa → entidad → cuenta bancaria → línea → ingreso → eventos. El registro del ingreso por devolución ahora toma la cuenta bancaria **antes** que el ingreso (antes lo hacía después, contra su propio contrato); sin ese ajuste el registro concurrente con la conciliación automática podía interbloquearse.

## Pruebas (MariaDB; en CI sobre 11.8.9)
`conciliacion-ingresos.db.test.ts` (13): coincidencia inequívoca/ambigua/ninguna, idempotencia y 4 ejecuciones concurrentes, manual con todos sus rechazos, guarda de reversión real, desconciliación con historial, ingreso revertido, atomicidad (falla simulada en la bitácora: nada queda), concurrencia (6 manuales sobre la misma línea → 1; conciliar contra revertir → resultado consistente; registrar ingresos mientras se concilia → sin deadlock), aislamiento por entidad y empresa. Más 5 comprobaciones en el recorrido de navegador de Tesorería.

## Pendiente de decisión de negocio (no inventado)
Tolerancia de diferencias y quién la autoriza; qué referencia identifica un depósito; comisiones/intereses; formato real de cada banco (parser por banco cuando haya muestras); cierre mensual y partidas en tránsito de depósitos; conciliación de ingresos de origen distinto a la devolución de anticipos (hoy es el único origen soportado).
