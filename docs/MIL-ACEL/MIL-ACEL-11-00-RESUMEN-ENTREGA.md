# MIL-ACEL-11 — Resumen de entrega: consolidación de CxP (2026-12-15)

Rama `claude/milenium-integracion-principal`. **A+B1 NO APROBADO.** Sin merge a main, despliegues ni migraciones reales. CxC permanece con Codex y no se modificó.

## Estado por nivel (no equivalentes)
| Componente | Implementado | Verificado técnicamente | Probado (navegador, MariaDB de laboratorio) | Aprobado negocio |
|---|---|---|---|---|
| Escritor real CXP_OBLIGACION (directa/recepción, variante retención SINTÉTICA) | Sí | tsc, MariaDB 10.11 local y 11.8.9 en CI | Recorrido Playwright | No |
| Nota de crédito (reduce la factura vinculada) | Sí | `nc-retencion.db.test.ts` (9) | Recorrido Playwright | No (#6, #13) |
| Pago vía desembolso de Tesorería + reversos en cascada | Sí | `pagos-tesoreria.db.test.ts` (6) | Recorrido Playwright | No |
| Anticipos / devolución / compensación anticipo↔factura | Sí (Codex, aceptado) | pruebas de Codex en CI | Parcial: dependen de `exigirLab` (Windows) | No |
| Estado de cuenta y antigüedad con notas de crédito | Sí | lectores con columna `credito` | — | No |
| Pantalla «Cuentas por pagar» | Sí | lint + tsc | Recorrido Playwright (103 verificaciones) | No |

## Bloqueado por decisión de negocio (sin asumir políticas)
IVA/descuentos/facturación parcial distintos de la recepción; retenciones (#7); saldo a favor y compensación entre documentos (#6B); multimoneda (#8, solo GTQ contabilizable, USD se registra); contrapartida de la nota sobre recepciones (#13). Ver `MIL-ACEL-11-02-DECISIONES-DE-NEGOCIO.md`.

## Facturación ⇄ condiciones de CxC
Contrato de Codex (`a942fc32`) revisado; propuesta de conexión transaccional y preguntas abiertas en `MIL-ACEL-11-03-FACTURACION-CONDICIONES-CXC.md`. **No implementado**: falta una función idempotente de CxC (solicitud a Codex).

## No cubierto aún
Programación de pagos, exportaciones/impresión específicas de CxP, y el recorrido integrado único de anticipo + devolución + obligación con Tesorería real (la devolución/ingreso/reversión está cubierta por las pruebas de Codex). Estados de cuenta con anticipos requieren el laboratorio Windows (`exigirLab`).

## Matriz
Filas C07 y C12 actualizadas (clase 3, laboratorio con reglas SINTÉTICAS). No cambia la preparación productiva (0 %).
