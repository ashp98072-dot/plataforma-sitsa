# Dossier consolidado de decisiones de negocio pendientes (post-UAT-03)

Para Walter / Contabilidad / Administración. Fuente: `MIL-CONSOL-20-DECISIONES-PARA-RATIFICACION.md` (D-1…D-8, con ejemplos numéricos) y `MIL-CONSOL-20-DECISIONES-MATRIZ.csv` (26 temas), más lo que apareció en el cierre post-UAT-03 (N-1…N-5). **Ninguna decisión se ha tomado por el negocio**: mientras no se resuelvan, el sistema se comporta como indica la columna «Hoy». Montos y ejemplos son sintéticos.

Responsables: **CONT** = Contabilidad (Walter), **ADM** = Administración/gerencia, **TI** = TI/Hostinger, **DT** = dirección técnica (ChatGPT/Codex), **CL** = Claude (implementa lo decidido).

## A. Decisiones con alternativas ya redactadas (detalle y ejemplos en el documento fuente)
| ID | Tema | Hoy | Alternativas | Consecuencia principal | Responsable |
|---|---|---|---|---|---|
| D-1 | Factura emitida sin certificar | Queda «pendiente de certificación»; no cambia el Mayor | A certificar después · B emisión y certificación en un paso · C anular y re-facturar | A exige plazo y responsable; B detiene facturación si cae el certificador; C consume números | CONT + ADM |
| D-2 | Cuándo nace la CxC | Al certificar | A al certificar · B al emitir | B contabiliza documentos que podrían no certificarse (requiere reverso) | CONT |
| D-3 | Pagos simples anteriores sin asiento | Diferencia explicada visible | A generar partida · B migrar al cobro integrado · C mantener diferencia | A exige fecha contable/período; C nunca cuadra para esos documentos | CONT |
| D-4 | Notas de crédito/débito sin asiento | Configurable «exigir asiento» | A exigir siempre · B permitir solo cartera | B hace crecer la diferencia con el Mayor | CONT |
| D-5 | Facturas migradas / saldo inicial | Guarda apagada | A tratarlas como contabilizadas por asiento de apertura y encender guarda · B guarda apagada | A exige asiento de apertura por saldo | CONT |
| D-6 | Versión fiscal retroactiva | Se rechaza | A nunca · B solo sin documentos · C con excepción autorizada | C exige definir quién autoriza y cómo se reversan partidas | CONT + ADM |
| D-7 | Guardas de Compras (R12) | 2 pruebas rojas por diseño | A ratificar excepción exacta · B no ratificar | Ver §C y `uat-03/PROPUESTA-DESVIACIONES-HISTORIAL-COMPRAS.md` | DT + CONT |
| D-8 | A+B1 (O09) | **NO APROBADO** | Aprobación expresa de la administración | Sin ella no hay producción | ADM |

## B. Temas de la matriz que requieren una decisión empresarial indispensable (sin alternativas aún redactadas)
A02 qué es un establecimiento y su numeración · A08 numeraciones (reinicio anual, reutilizar anulados, formato legal) · A10 tasas/redondeo reales e ISR proveedor · A14 política única de segregación · B12 contenido y aprobador del expediente de cierre · B19/E12 método, cuentas y momento de diferencias cambiarias · C05 compras al contado (cuenta/medio, autorización, obligación) · C10 agente retenedor de IVA · C11 quién autoriza Compras→CxP por entidad · D03 modelo de facturación consolidada · D13 IVA/redondeo oficiales · D14 retenciones sobre ventas · D15 tipo de cambio autorizado · E09 formato oficial del estado de cuenta · J02/J03/J06 fondos, viáticos y lista de gastos · O04 no deducibles · Q02/Q03/Q04/Q06 TMS/combustibles/canecas/reciclaje · R03 permisos por entidad fiscal (#555). **Responsable: CONT salvo indicación.** Para cada uno, CL redacta alternativas con ejemplo numérico en cuanto CONT confirme su turno (no se inventan políticas).

## C. Nuevas en el cierre post-UAT-03
| ID | Decisión | Hoy | Alternativas | Consecuencia | Responsable |
|---|---|---|---|---|---|
| N-1 | Política de autorización por umbral para órdenes de compra y devoluciones de anticipo (¿cuántas firmas, desde qué monto, quién?) | Las órdenes exigen **una** segunda persona ligada al contenido; las políticas por importe (`C02_OC_AUTORIZAR`) existen pero no hay ninguna ratificada. La devolución de anticipo exige que quien autoriza no sea quien prepara | A ratificar umbrales por entidad/moneda · B una firma siempre · C firmas adicionales por rol | A/C requieren umbrales y roles reales; no se inventan | CONT + ADM |
| N-2 | Moneda de la orden de compra | El modelo no tiene moneda: la bandeja muestra «SIN_MONEDA» (no se supone GTQ) | A agregar moneda a la OC (cambio de esquema, requiere migración autorizada) · B declarar OC solo en la moneda de la entidad | A es migración; B limita multimoneda | CONT + DT |
| N-3 | Operaciones con autorización por contenido que **no guardan** el documento pendiente (ajustes B14, desembolsos de fondos, cierre/reapertura, reversos) | La autorización se emite sobre un contenido que el ejecutor reenvía; no puede mostrarse una bandeja fiel sin guardar un borrador | A introducir «borrador pendiente» persistente por operación (cambio de modelo y de flujo) · B mantener el flujo actual | A mejora la bandeja pero cambia el proceso de cada operación | CONT + DT |
| N-4 | Compras: `historial-completo-compras` (25 filas / 11 commits: SQL de solo lectura 12, migraciones 6, código de otros módulos 7) | Rojo **por diseño**; sin excepciones | Ratificar por categoría con evidencia, o mover archivos (decisión de DT) | Ver propuesta en `uat-03/` | DT + CONT |
| N-5 | Plazo de retención histórica de Milenium (M-05) y manejo de datos reales para el Ensayo 2 | Sin plazo; sin datos reales | Plazo confirmado por asesor fiscal; acuerdo de manejo de datos | Bloquea ensayo con datos reales y retiro de Milenium | ADM + CONT |

## D. Lo que NO se decide aquí
No se aprueba A+B1, no se ratifica ninguna política, no se hace corte real, no se usa FEL real. El agente solo implementa y verifica técnicamente.
