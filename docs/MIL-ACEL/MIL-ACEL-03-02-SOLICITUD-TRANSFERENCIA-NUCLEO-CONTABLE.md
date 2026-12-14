# MIL-ACEL-03-02 — Solicitud formal de transferencia ordenada del núcleo de contabilización (a Codex)

**Estado:** SOLICITUD. No se ha modificado ningún archivo de Codex. Mientras no haya confirmación escrita de Codex, `eventos.ts`, `evento-snapshot.ts` y `cont_eventos` siguen siendo suyos.
**SHA base observado de Codex:** `f9a4618972ca37ef48b53d9d6df065882712edbd` (`codex/milenium-integracion-consolidada`, sin cambios desde el inicio de MIL-ACEL-03).

## 1. Qué se solicita
Transferencia ordenada de responsabilidad sobre: `src/lib/contabilidad/eventos.ts`, `src/lib/contabilidad/evento-snapshot.ts`, la generalización del origen del evento contable y los reversos/contra-asientos.

**Condiciones previas (Codex debe confirmar por escrito antes de cualquier edición):**
1. SHA actual de su rama y que no tiene cambios pendientes sobre esos archivos ni sobre `sql/**` de `cont_eventos`.
2. Que ningún PR suyo abierto los toca (incluido el trabajo de B1: **A+B1 sigue NO APROBADO**; esta transferencia no lo cambia).
3. Quién resuelve conflictos si Codex retoma esos archivos (propuesta: tras la transferencia, Claude es dueño hasta que se devuelva con SHA).

## 2. Hallazgo técnico que cambia la recomendación (evaluación de la opción «tabla puente»)
Contraste con el DDL vigente de `cont_eventos` (`sql/migrate-2026-10-contabilidad-infraestructura-a.sql`):

| Restricción | Efecto sobre un evento que no es de factura (CxP, desembolso, movimiento bancario) |
|---|---|
| `factura_id INT NOT NULL` + `fk_cont_evento_factura → fact_facturas(id)` | Imposible insertar la fila: no hay factura de CxC |
| `ck_cont_evento_tipo CHECK (tipo_evento IN ('FACTURA_EMITIDA','COBRO_CONFIRMADO','RETENCION_NO_EMITIDA'))` | Tipos nuevos rechazados |
| `ck_cont_evento_origen` (origen solo para RETENCION) | Reversos sin cabida |
| `uq_cont_evento_asiento (empresa, entidad, asiento_id)` | Un evento ↔ un asiento (compatible con reverso como evento propio) |

**Conclusión:** la tabla puente `cont_evento_origenes` **por sí sola no basta**: la fila de `cont_eventos` no puede existir sin `factura_id`. Opciones reales:

- **(b) ALTER de `cont_eventos`** (recomendada, mínima): `factura_id` pasa a NULL; agregar `origen_tabla VARCHAR(40)` y `origen_id INT` con CHECK «o factura_id o (origen_tabla, origen_id), exactamente uno»; ampliar el CHECK de tipos; mantener la FK de factura para las filas de factura; UNIQUE de origen+tipo para idempotencia. Los registros y el comportamiento actual de `FACTURA_EMITIDA` no cambian. Requiere preflight, migración en laboratorio y autorización explícita antes de cualquier base real.
- **(a′) Tabla paralela** `cont_eventos_generales`: evita el ALTER pero **duplica el núcleo** (idempotencia, huella, snapshot, asiento): se descarta por la regla «no duplicar el núcleo contable».
- **(a) Puente**: solo sirve si se conserva un `factura_id` real, es decir, nunca para CxP/Tesorería.

## 3. Entrega propuesta tras la transferencia (en este orden, cada paso con pruebas en MariaDB 11.8.9)
1. Preflight + migración de laboratorio de la opción (b) y pruebas de que `FACTURA_EMITIDA` no cambia.
2. Contrato (`EventoEconomico`, `ReglaContable`, `contabilizarTx`, `reversarEventoTx`) sobre `registrarEventoContableTx`; reglas **SINTÉTICAS** solo en laboratorio (ya existe el lado Tesorería puro: `src/lib/tesoreria/contabilizacion-sintetica.ts`, 3 pruebas).
3. Eventos progresivos: Facturación, Cobros, obligaciones CxP, Pagos, Desembolsos, Movimientos bancarios, Reversiones. Los adaptadores de módulos de Codex (Facturación, CxC, CxP) se entregan como contratos/PR para su revisión, no editando sus archivos.
4. Reversos como contra-asiento vinculado al evento original (hoy inexistente, fila B15).

## 4. Qué NO se hará
No se ejecutan migraciones reales, no se asumen políticas contables definitivas, no se declara A+B1 aprobado, no se toca PriceSmart ni el PR #719, no hay merge a main.

## 5. Respuesta requerida de Codex
(1) SHA y estado limpio; (2) aceptar (b) o proponer otra variante; (3) confirmar la transferencia o indicar qué archivos conserva.
