# B09 P2 — Reejecución de los 24 parciales no P0

Método: los criterios (sin alterar, de `MIL-ACEL-01-02-MATRIZ-COBERTURA.csv`) y su evidencia están en `B08-EVIDENCIA-24-PARCIALES.md`. En B09 se **volvieron a ejecutar** las pruebas que los respaldan: (1) localmente, `recorridos-consolidados.db.test.ts` completo con reportero detallado en MariaDB 10.11 desechable: **122 pasan, 3 omitidas, 0 fallan** (las 3 omitidas son los volúmenes grandes R08, E01/R05 y R08x, que se ejecutan a escala en CI); (2) en CI sobre `fd3ddc14` (run amplia y paquete; ver el informe final). Esto es evidencia **técnica**: ninguna fila pasa a «aprobada por el negocio».

## A. Con prueba técnica propia (11)

| ID | Prueba reejecutada | Resultado |
|---|---|---|
| B14 | «B14 (MIL-CONSOL-10B D): ajustes contables con tipo, motivo, respaldo, autorización independiente, período abierto y contra-asiento; nunca mueven cuent» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| C06 | «C06 (MIL-CONSOL-12 P1-A): devoluciones de compra — detalle que cuadra, disponible por línea, parcial/total sin excederse, idempotencia, acreditación ú» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| D24 | «D24 (MIL-CONSOL-13 P2-C): envío controlado de documentos con bandeja de salida y proveedor SIMULADO — destinatario explícito, vista previa, idempotenc» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| E04 | «E04 (MIL-CONSOL-07 A): control de crédito integrado en la base consolidada — permitir, bloquear, cobro que libera, emisiones concurrentes, revocación,» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| E11 | «E11/H13 (MIL-CONSOL-06 C): cheques recibidos y posfechados — registro, custodia, vencimiento, consignación independiente, acreditación con evidencia, » (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| G14 | «G14 (MIL-CONSOL-11 D): proyección de flujo de efectivo — vencimientos, parciales, cobros realizados, reversión, programación sin duplicar, sin vencimi» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| I03 | «I03 (MIL-CONSOL-10B E): documentos de respaldo de Tesorería — identidad por hash, autor/fecha, tamaño y tipo por firma, descarga con integridad, histo» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| O05 | «O05 (MIL-CONSOL-13 P1-A): constancias INTERNAS de retención — solo desde retenciones registradas por Cuentas por pagar, sin recalcular ni generar asie» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| N05 | «N05 (MIL-CONSOL-12 P1-B): estados entre entidades — individual lado a lado, agregación informativa solo con compatibilidad, consolidación con eliminac» (`recorridos-consolidados.db.test.ts`) | ✓ pasa |
| D20 | `desde-reporte.db.test.ts` (5 pruebas, MariaDB 11.8.9) en el job `facturacion-fiscal-mariadb` de la amplia + f8 I4–I9 (Playwright) | ✓ pasa (CI) |
| A03 | `monedas-empresa.db.test.ts` (5) + `monedas.db.test.ts` (8): **cerrada en B09** — catálogo por empresa con vigencia (ver informe final) | ✓ pasa (local y CI) |

Resultado: los 11 con criterio técnico acreditado de nuevo; **A03 deja de ser brecha funcional**. Sin diferencias funcionales abiertas independientes de decisiones en este grupo. N05 conserva su observación (el criterio dice «aprobadas»: la aprobación es decisión, no código).

## B. Mecanismo existente; el criterio requiere declaración, decisión, muestra o cálculo aprobado (13)
| ID | Mecanismo reejecutado | Qué falta (no técnico) |
|---|---|---|
| B05, E08, E13 | Criterio declarativo: no hay prueba técnica propia que reejecutar (ver `B08-EVIDENCIA-24-PARCIALES.md`) | Declaración de uso firmada |
| J01, J05 | `J01/J04/J05 (MIL-CONSOL-15B D)` ✓ | Declaración de uso firmada |
| C02 | Criterio declarativo: sin prueba propia | Decisión y, si aplica, orden de compra |
| D04 | Criterio declarativo: sin prueba propia | Decisión de uso |
| J04 | `J01/J04/J05 (MIL-CONSOL-15B D)` ✓ | Procesos definidos |
| K01 / K02 / M01 | `operaciones.db.test` + navegador (grupo `operaciones`) ✓ en CI | Usar o archivar (K01); cálculo aprobado (K02); decisión de uso (M01) |
| H13 | `H13 (MIL-CONSOL-07 D): cheques posfechados EMITIDOS …` ✓ | Política aprobada |
| G11 | Criterio de muestras: sin prueba propia | Muestras anonimizadas por banco |

Estos 13 **no se pueden cerrar con código**: sin la declaración o el dato, cualquier cierre inventaría política.

## Conclusión
De los 24, **11 técnicamente acreditados** (A03 incluido, ya sin brecha) y **13 dependen de una declaración o dato de negocio**. No quedan diferencias funcionales programables independientes de decisiones en estos 24.
