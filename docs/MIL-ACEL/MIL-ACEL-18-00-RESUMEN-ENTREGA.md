# MIL-ACEL-18 — Resumen de entrega (parcial, 2026-12-16)

Rama `claude/milenium-integracion-principal`. SHA inicial `95e41419` (CI 6/6). Datos sintéticos; sin conexiones reales, sin credenciales productivas, sin merge a main. **A+B1 sigue NO APROBADO.**

## Entregado (estado: IMPLEMENTADO + VERIFICADO TÉCNICAMENTE en laboratorio; no APROBADO PARA PRODUCCIÓN)
| Bloque | SHA | Contenido | Verificación |
|---|---|---|---|
| A Migración operativa | `ac27bb12` | API neutral (13 rutas), pantalla de 4 pestañas, promoción controlada de períodos, clientes y cuentas bancarias por escritores propietarios, conciliación auxiliares↔apertura; nunca contabiliza | tsc, ESLint, 7+5 pruebas nuevas, CI 6/6 |
| D Tesorería | `11bfd40a` | Recorrido Playwright de la pestaña «Libro y comprobantes» (61 pruebas, 25 capturas) | CI 6/6 |
| E Notas crédito/débito | `d48ab1e6` | Documento neutral con estados, idempotencia, anulación, recuperación de respuestas perdidas, XML/PDF sintéticos, bitácora, bandeja de efectos para CxC; contrato `MIL-ACEL-18-01` | 8 pruebas MariaDB, añadidas al job `facturacion-fiscal-mariadb` |
| B Agrupadoras | `71b34a5a` | Disparador de laboratorio: cuenta agrupadora sin movimientos para cualquier escritor | `motor-neutro.db.test.ts` 10/10 |
| H Matriz | este commit | Reconciliación: criterio histórico clases 1–4 = **126/195 = 64.6 %** (124 al inicio de la sesión, +2: B02, D08); 120 era un error de cálculo (clases 1–3). Bloque `_A18` | generador y relación P0 regenerados |

## Contrato para Codex (publicado temprano)
`MIL-ACEL-18-01-CONTRATO-NOTAS-CREDITO-DEBITO.md`: Facturación controla el documento y publica efectos en `fact_notas_efectos_lab`; Codex aplica en cartera y confirma con `confirmarEfectoCxc`. Sin escritores paralelos. `NEUTRO-CXC-ABIERTOS-1` sigue como contrato propuesto (MIL-ACEL-17-01); no se tocó su rama.

## NO completado en esta entrega (pendientes reales)
- Recorrido de navegador de la pantalla de migración y los 5 recorridos empresariales con dos entidades (G).
- B: importación masiva de partidas por pantalla, numeraciones configurables, contrato de sucursales/establecimientos.
- C: comparativos por períodos y ER por centro en pantalla; prueba de concordancia ER general vs. por centro.
- E: sin adaptador INFILE (sin documentación ni sandbox); contabilización del efecto fiscal de la nota pendiente de política; API/pantalla de notas no creadas.
- Promoción de proveedores, cheques pendientes y CxP abiertos: bloqueada por decisiones (régimen/retención, contrato de apertura de Tesorería, política IVA/ISR).
- Decisiones de negocio abiertas: IVA de la nota, tope de ND, notas sobre facturas anuladas, multimoneda, formatos reales de Milenium.
