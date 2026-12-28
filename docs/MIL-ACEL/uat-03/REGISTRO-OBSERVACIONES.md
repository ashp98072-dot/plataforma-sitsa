# MIL-ACEL-UAT-03 — Registro de hallazgos, correcciones y evidencia

Rama: `claude/mil-acel-uat-01`. Punto de partida: `4c9ed144` (UAT-02, homologación 12/12 en verde, run 52363741759).
Estados usados (no equivalentes): IMPLEMENTADO · VERIFICADO TÉCNICAMENTE · PROBADO · APROBADO PARA PRODUCCIÓN.
**A+B1 permanece NO APROBADO.** Ningún resultado sintético es homologación empresarial ni aprobación para producción. El candidato `6b4938c7` y la base original de homologación no se tocan.

## Matriz

| Id | Hallazgo | Corrección | Estado | Evidencia automatizada |
|---|---|---|---|---|
| P0-01 | Anticipos de clientes: Auxiliar 1,650 vs Mayor 1,550 (el informe omitía devoluciones) | `reportes/anticipos-clientes.ts` calcula, por evidencia persistida (devolución → vínculo de origen → desembolso → evento/asiento de emisión → reverso), el saldo contable (anticipado − aplicado − migrado − devuelto emitido − devuelto liquidado) y el disponible operativo (saldo − reservas pendientes). Una reserva no baja el Mayor; una devolución emitida y luego liquidada no se descuenta dos veces; las aplicaciones reversadas después del corte siguen vigentes en ese corte; agrupación por cliente y moneda; alertas si hay devolución emitida/liquidada sin evidencia (no se reconstruye historia). UI y CSV con las nuevas columnas | IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (MariaDB 10.11 local) · CI pendiente de ver | `recorridos-consolidados.db.test.ts` E3 (reserva 600/400, emisión 400/400, liquidada 400/400 sin doble descuento, reversión 600/600, diferencia 0.00 en cada etapa) y B-anticipos |
| P0-02 | Bancos vs Mayor: `EGR-000055` «SIN ASIENTO» aunque existe el evento #491 / asiento #1669 | `tesoreria/libro-bancos.ts` resuelve el asiento de emisión por la relación persistida (`tes_desembolso_origen_lab` → tipo de evento del contrato del origen → `cont_eventos` con origen `TES_DESEMBOLSO`, sin reversos), jamás por importe/fecha. `bancosVsMayor` separa: auxiliar sin asiento, Mayor sin libro, y **asiento reconocido que no mueve Bancos/Tránsito** (antes un fondo-gasto aparecía como «sin asiento» y cuadraba por casualidad); avisa si un mismo movimiento figura a la vez como «sin asiento» y «Mayor sin libro» | IMPLEMENTADO · VERIFICADO TÉCNICAMENTE | E3 (la devolución tiene asiento de emisión = el del informe de anticipos; sin alertas) y P1-E (residuo absoluto Q0 en ambas entidades, el caso de fondos queda visible como categoría propia) |
| P0-03 | Flujo completo de devolución sin automatizar | E3 cubre: anticipo integrado → aplicación parcial → reversión bloqueada por uso → reserva concurrente (1 efectiva) → auto-autorización rechazada → autorización por otro usuario → emisión → conciliación → liquidación → saldos/Mayor/informes/comprobante → reintentos idempotentes → reversión rechazada si conciliada → desconciliación → reversión → aplicación reversada. Playwright UI (`cobro-integrado.db.test.ts`) ya recorre reservar/autorizar (403 por segregación) en la UI | VERIFICADO TÉCNICAMENTE | E3 y Playwright CI |
| P0-04 | Cierre de pendientes UAT-02 | Homologación 12/12 (instalador en MariaDB 11.8.9, F7/F8, ciclo Playwright programación→bandeja→desembolso→Tesorería→pago CxP→Proveedores vs Mayor) en run 52363741759. La integración amplia mantiene en rojo solo `historial-completo-compras` (por diseño) | VERIFICADO TÉCNICAMENTE | CI (ver más abajo) |
| P1-01 | Usabilidad de devoluciones | Buscador de cliente por nombre/razón social/NIT/código (acotado a la empresa; mínimo 2 caracteres), selección guiada, beneficiario tomado del cliente, cuentas bancarias filtradas por la moneda del anticipo, identificador interno relegado a «avanzado». Controles de servidor intactos | IMPLEMENTADO · VERIFICADO TÉCNICAMENTE (tsc, guardas de UI) · PRUEBA DE UI EN CI PENDIENTE | `cobro-integrado.db.test.ts` (ajustado al nuevo orden) |
| P1-02 | Comprobante liquidado sin asiento de liquidación ni transición; beneficiario «OTRO» | `comprobante-egreso.ts`: eventos de emisión **y** liquidación (por la conciliación persistida), asiento de reverso, conciliaciones vigentes/deshechas con usuario, fecha y motivo, transición EMITIDO→LIQUIDADO en el historial, beneficiario clasificado «Cliente — devolución de anticipo». Documentos e historial originales intactos (solo lectura) | IMPLEMENTADO · VERIFICADO TÉCNICAMENTE | E3 (comprobante liquidado y tras desconciliar) |

## Cierre técnico UAT-03 (regresiones de CI y correcciones)

| Fallo en CI (`44f970fc`) | Causa | Corrección | Estado |
|---|---|---|---|
| Homologación `consolidado-navegador.mjs:516` (CSV de anticipos) | La verificación dependía de un patrón con número fijo de comas y el CSV tenía nuevas columnas | Lectura estructurada: encabezado, filas = filas del informe, totales AUXILIAR/MAYOR/DIFERENCIA = informe JSON, suma de saldos = auxiliar | Corregido; homologación 12/12 verde |
| `reportes-cheques.db.test.ts` (4 pruebas, `tes_conciliaciones` inexistente) | El comprobante consultaba conciliaciones sin tolerar esquemas que aún no las tienen | La consulta tolera tabla/columna ausente (no oculta otros errores SQL) | Corregido; 11/11 en MariaDB local y en CI |
| `tesoreria-navegador` (timeout) | El libro de bancos (503) consultaba tablas del motor contable que no existen en el esquema de solo Tesorería; descubierto con el diagnóstico que ahora imprime el log del CI | Reintento acotado a ER_NO_SUCH_TABLE/ER_BAD_FIELD_ERROR con la columna propia del desembolso | Corregido |
| `navegador-consolidado (cxp)` | En una ejecución, la lista de desembolsos no pintó el botón «Solicitar» a tiempo (en otra del mismo código pasó): espera diferida de `next dev` | `abrirTesBoton`: reabre Tesorería hasta 3 veces con espera acotada (no solo más tiempo) | Corregido (ver CI final) |
| `historial-completo-compras` | 25 filas / 11 commits históricos (sep–dic 2026; corrige el «24 / 14» de un informe previo) de Compras y afines fuera de la lista ratificada; ninguno es de UAT-01/02/03 | **Sin cambios ni excepciones.** Evidencia en `EVIDENCIA-HISTORIAL-COMPRAS-DESVIACIONES.tsv`; requiere ratificación de negocio/auditoría | **BLOQUEO INDEPENDIENTE abierto** |

### Integridad del informe de anticipos (verificado)
- Corte histórico: `clasificarDevolucion` (puro, 6 pruebas) y el recorrido real E3 (corte antes de emisión, en emisión, tras reversión). Una reversión posterior al corte no altera el corte; la aplicación reversada cuenta como vigente hasta su fecha de reversión.
- Reserva = solo disponible operativo; emitida/liquidada se descuenta una vez; la liquidación se decide por la conciliación vigente a la fecha de corte.
- Moneda ausente → `SIN_MONEDA` (alerta, fuera del auxiliar GTQ); devolución emitida/liquidada sin asiento → `SIN_EVIDENCIA_CONTABLE`, nunca `CONCILIADO`.
- Anticipo original revertido: existe hasta la fecha contable del asiento de reverso de su ingreso (`evento_reverso_id`; si no hay, `revertido_en`); prueba `UAT-03 (anticipo original)`.
- Devoluciones: la clasificación al corte usa el historial de transiciones (`fact_anticipo_devolucion_historial_lab.creado_en`) y las conciliaciones vigentes **y deshechas** (`conciliado_en`/`deshecho_en`). Si una devolución no tiene historial suficiente y el corte es histórico, el informe agrega una alerta «NO es información definitiva» (limitación declarada, no se reconstruye).

### Capturas
`r02-anticipos-clientes-{light,dark}.png` y `r05-bancos-vs-mayor-{light,dark}.png` salen del recorrido `consolidado-navegador` (artefactos `consolidado-navegador-*` de los runs de CI; el entorno del agente no puede descargar artefactos).

## Pendiente / límites declarados
- Autorizaciones por contenido de otras operaciones contables: se mantiene el patrón de bandeja de UAT-02 (programación de pagos); no se extendió a más operaciones en UAT-03.
- Sincronización automática CxC↔Tesorería: **no** se implementó; se mantiene la acción explícita «Sincronizar» (decisión de diseño que evita debilitar controles transaccionales); queda como propuesta.
- IDs de CI del SHA final: ver «CI final».

## CI final (SHA de código definitivo `eb89f808080c3fb05b609e684cd94e56d80261ee`)

| Workflow | Run | Resultado |
|---|---|---|
| MIL-ACEL Hostinger homologación (12 jobs) | 52385164474 | éxito |
| MIL-ACEL Hostinger paquete | 52385178062 | éxito |
| MIL-ACEL CxC | 52385173978 | éxito |
| MIL integración amplia | 52385169244 | 15/16 — único fallo: `historial-completo-compras` (bloqueo independiente conocido) |

Ejecuciones previas relevantes: `cf7f87c3` (homologación 52380466059, amplia 52380470878 con el mismo único fallo, CxC 52380475171, paquete 52380479242); `4c9ed144` UAT-02 (homologación 52363741759).
Los commits posteriores a `eb89f808` son solo de documentación y no alteran el código verificado.

### Bloqueo independiente abierto
`historial-completo-compras`: 25 filas / 11 commits históricos (sep–dic 2026, ninguno de UAT-01/02/03). Guarda intacta, sin excepciones. Propuesta de clasificación en `PROPUESTA-DESVIACIONES-HISTORIAL-COMPRAS.md`; requiere decisión de Walter y de la auditoría. Un rojo conocido no equivale a aprobación.

### Estado
UAT-03: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE (CI, MariaDB 11.8.9 en homologación e instalador). No PROBADO en entorno empresarial ni APROBADO PARA PRODUCCIÓN. A+B1 permanece NO APROBADO.
