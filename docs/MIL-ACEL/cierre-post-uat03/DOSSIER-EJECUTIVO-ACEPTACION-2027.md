# Dossier ejecutivo de aceptación — decisiones ordenadas por prioridad y dependencia

**Naturaleza:** documento de decisión. Las «propuestas» son recomendaciones técnicas de Claude (propietario técnico del desarrollo); **ninguna está aprobada**. Solo Walter (ADM) y Contabilidad (CONT) deciden. Esta página NO aprueba A+B1, que sigue **NO APROBADO**. Detalle y ejemplos numéricos: `docs/MIL-ACEL/MIL-CONSOL-20-DECISIONES-PARA-RATIFICACION.md`; temas de matriz: `MIL-CONSOL-20-DECISIONES-MATRIZ.csv`; resumen previo: `DOSSIER-DECISIONES-PENDIENTES.md`.

Leyenda de prioridad: **P0** bloquea operar en 2027 · **P1** necesaria antes de usar el módulo con datos reales · **P2** mejora o puede decidirse después.

## Orden de decisión (la flecha indica dependencia: «X → Y» = decidir X antes que Y)
`D-8 → D-7 → N-1 → D-1 → D-2 → D-5 → D-3 → D-4 → D-6 → N-3 → N-2 → N-5`

| # | Prio | ID | Decisión | Depende de | Propuesta técnica (NO aprobada) | Alternativas | Consecuencia de no decidir |
|---|---|---|---|---|---|---|---|
| 1 | P0 | D-8 | Aprobación expresa de A+B1 (autorización fiscal por contenido) | — | Aprobar tras revisar la evidencia de CI y la guía de aceptación | No aprobar; aprobar con condiciones | Sin ella no hay producción (regla vigente) |
| 2 | P0 | D-7 / N-4 | Guardas históricas de Compras (`historial-completo-compras`, rojo por diseño) | — | Ratificar por categoría con evidencia (SQL de solo lectura / migraciones / código de otros módulos) sin borrar las guardas | No ratificar: el bloqueo se mantiene | El job queda rojo; 38/39 aprobados sigue siendo el máximo |
| 3 | P0 | N-1 | Política de autorización por umbral (OC y devoluciones): firmas, monto, quién | D-8 | Una segunda persona ligada al contenido (hoy) y umbral por monto a definir por CONT | Dos firmas sobre umbral; roles específicos | Se opera con una sola firma ligada al contenido |
| 4 | P0 | D-1 | Factura emitida sin certificar | D-8 | A: certificar después con plazo y responsable | B emitir+certificar en un paso; C anular y re-facturar | Queda «pendiente de certificación» sin plazo |
| 5 | P0 | D-2 | Cuándo nace la CxC | D-1 | A: al certificar (comportamiento actual) | B al emitir (exige reverso si no certifica) | Se mantiene el comportamiento actual |
| 6 | P0 | D-5 | Facturas migradas / saldo inicial | D-2 | A: asiento de apertura por saldo y guarda encendida | B guarda apagada | Cartera migrada no cuadra contra Mayor por diseño |
| 7 | P1 | D-3 | Pagos simples anteriores sin asiento | D-5 | A: generar partida con fecha contable/período definidos | B migrar al cobro integrado; C mantener diferencia | Diferencia explicada permanente |
| 8 | P1 | D-4 | Notas de crédito/débito sin asiento | D-5 | A: exigir asiento siempre | B permitir solo cartera | Diferencia cartera-Mayor crece |
| 9 | P1 | D-6 | Versión fiscal retroactiva | D-1 | A: nunca (hoy) | B solo sin documentos; C excepción autorizada | Se rechaza (conservador) |
| 10 | P1 | N-3 | Operaciones con autorización por contenido que no guardan el documento pendiente | N-1 | Guardar el contenido autorizado antes de ejecutar | Mantener reingreso por el ejecutor | El ejecutor reingresa el contenido (riesgo de divergencia) |
| 11 | P2 | N-2 | Moneda de la orden de compra | N-1 | B: declarar OC solo en GTQ por ahora | A agregar moneda (requiere migración autorizada) | Bandeja muestra «SIN_MONEDA» |
| 12 | P2 | N-5 | Plazo de retención de Milenium y manejo de datos reales para Ensayo 2 | D-5 | Plazo confirmado por asesor fiscal; acuerdo escrito de manejo | — | No se puede ensayar con datos reales |

Además, los 26 temas de la matriz (`MIL-CONSOL-20-DECISIONES-MATRIZ.csv`) mantienen su responsable; ninguno se resuelve aquí.

## Campos de aprobación (a completar por las personas responsables)
| ID | Decisión elegida (A/B/C/otra) | Responsable | Fecha | Firma / evidencia |
|---|---|---|---|---|
| D-8 | | ADM | | |
| D-7/N-4 | | DT + CONT | | |
| N-1 | | ADM + CONT | | |
| D-1 | | CONT | | |
| D-2 | | CONT | | |
| D-5 | | CONT | | |
| D-3 | | CONT | | |
| D-4 | | CONT | | |
| D-6 | | CONT + ADM | | |
| N-3 | | CONT | | |
| N-2 | | ADM | | |
| N-5 | | ADM + asesor fiscal | | |

## Recorrido funcional reducido para empezar a operar en 2027
Marcar cada paso al ejecutarlo en la instalación de homologación (datos sintéticos). Respaldado por la simulación automatizada «enero de 2027» (`recorridos-consolidados.db.test.ts`), que NO sustituye la prueba humana.

1. Entrar con usuario de la entidad y verificar que no se ve otra entidad ni empresa. ☐
2. Ver ejercicio 2027 y período 2027-01 abierto. ☐
3. Cargar catálogo, clientes, proveedores y saldos iniciales (formatos neutros) y revisar rechazos. ☐
4. Emitir una factura (laboratorio, sin FEL real) y verla en cartera. ☐
5. Registrar un cobro y confirmar el asiento y la cartera. ☐
6. Registrar un anticipo, reservar/autorizar (segunda persona)/emitir su devolución. ☐
7. Registrar una factura de proveedor, contabilizar la obligación y programar el pago con autorización. ☐
8. Importar el extracto bancario y conciliar (automático y manual); deshacer una conciliación. ☐
9. Revisar reportes: balance de comprobación, cartera vs Mayor, proveedores vs Mayor, bancos vs Mayor, anticipos (diferencias en 0.00 o explicadas). ☐
10. Consultar el historial (nombres de usuario, no números) de una devolución y una orden de compra. ☐
11. Respaldar y restaurar la instalación (instrucciones de Windows) y verificar. ☐
12. Anotar cualquier hallazgo en la guía de aceptación sin corregir datos a mano. ☐

Fuera de este recorrido: producción real, FEL real, datos reales, PriceSmart, RRHH y SKAS.
