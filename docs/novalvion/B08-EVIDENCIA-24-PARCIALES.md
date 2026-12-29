# B08 — Contraste de los 24 parciales no P0 (primera pasada)

Mismos niveles que `B08-EVIDENCIA-P0-REQUISITOS.md`. Método: criterio original ↔ prueba consolidada con aserciones propias (nombre de la prueba localizado en `recorridos-consolidados.db.test.ts`) ↔ navegador. **Sin cambio de clasificación.** Esta pasada **no** re-ejecuta aserción por aserción; identifica dónde el criterio es técnico (y ya tiene prueba consolidada propia) y dónde es una decisión.

## A. Criterio técnico con prueba consolidada propia localizada (11)
| ID | Prueba |
|---|---|
| B14 | recorridos «ajustes contables» (tipo, motivo, reverso) + navegador |
| C06 | recorridos «devolución de compra» (ajuste de CxP) + navegador |
| D24 | «D24 (MIL-CONSOL-13 P2-C): envío controlado… proveedor SIMULADO, idempotencia» |
| E04 | «E04 (MIL-CONSOL-07 A): control de crédito… permitir, bloquear, cobro que libera, emisiones concurrentes» |
| E11 | recorridos + navegador (posfechado, duplicado 409) |
| G14 | «G14 (MIL-CONSOL-11 D): proyección de flujo… sin duplicar» |
| I03 | «I03 (MIL-CONSOL-10B E): documentos de respaldo… hash, firma, descarga, historial» |
| O05 | «O05 (MIL-CONSOL-13 P1-A): constancias INTERNAS de retención» |
| N05 | recorridos «estados entre entidades» (eliminaciones: criterio dice «aprobadas» → decisión) |
| D20 | `desde-reporte.db.test` (MariaDB real) + f8 I4–I9 (Playwright, IVA configurado) |
| A03 | `monedas.db.test.ts` (catálogo por **entidad**, decimales 0–4, activa/inactiva, historial `cont_moneda_historial`). **Brecha funcional real:** el criterio pide «por empresa con vigencia (fechas)»; hoy hay indicador `activa` e historial, **sin vigencia desde/hasta** y el catálogo es por entidad. Cerrarla exige un cambio de esquema (ALTER) que requiere autorización explícita; no se ejecuta |

Propuesta: **T** (técnico acreditado) para B14, C06, D20, D24, E04, E11, G14, I03, O05; **T+D** para N05; A03 = **B** (brecha real; requiere autorización de cambio de esquema y, si se desea, decidir si la vigencia es por empresa o por entidad).

## B. Criterio = decisión, declaración de uso, política, muestras o cálculo aprobado (13)
B05 (declaración de uso), C02 (decisión y, si aplica, OC), D04 (decisión de uso), E08 (declaración de uso), E13 (declaración de uso), J01 (declaración de uso), J04 (procesos definidos), J05 (declaración de uso), K01 (usar o archivar), K02 (cálculo aprobado), M01 (decisión de uso), H13 (política aprobada), G11 (muestras anonimizadas por banco).
El mecanismo de laboratorio existe y tiene recorrido (K01/K02/M01: `operaciones.db.test` + navegador; los demás en `recorridos-consolidados`), pero el criterio **no es verificable técnicamente** sin la decisión o el dato; no se cambia su clasificación. Se piden en `B08-DECISIONES-EJECUTIVO-CONTABILIDAD.md` (AD-4 / declaraciones de uso) y `B08-SOLICITUDES-EXTERNAS.md` (muestras de extractos por banco: M3).

## Hallazgo
Salvo A03 (vigencia de monedas no modelada) no se encontró funcionalidad programable faltante en estos 24. La mitad restante depende de declaraciones de uso que ninguna persona ha firmado.
