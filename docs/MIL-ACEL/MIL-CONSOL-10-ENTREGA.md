# MIL-CONSOL-10 — Entrega (alcance modificado por decisión de Walter Villagrán)

Fecha: 2026-12-21. Rama: `claude/milenium-consolidacion-lab`. A+B1 permanece **NO APROBADO**.

## Alcance
Por decisión de Walter Villagrán se postergan la extracción DBF, la importación/migración de información histórica, los saldos iniciales, los ensayos de corte, el ensayo de restauración R09, el archivo XML histórico (O08/S07) y el paquete de homologación (P0-G). Los desarrollos de migración existentes se conservan intactos. Esta etapa se dedica al cierre funcional de NOVALVION.

## Commits
| SHA | Contenido |
|---|---|
| `2d7264e4` | Pruebas consolidadas E05/E10/E14 y E11 financiero (laboratorio) |
| `73f31697` | Matriz regenerada con evidencia de CONSOL-10 y este documento (docs)
| (siguiente) | Escenario de carga sintética R08 configurable | |

## Pruebas ejecutadas
- Suite consolidada MariaDB (`recorridos-consolidados.db.test.ts`): **38/38** localmente (39 con R08 activado).
- `npx tsc --noEmit --incremental false`: limpio.
- CI de `2d7264e4`: MIL-ACEL CxC ✔ (50843885046) e integración amplia ✔ (50843885003, 8/8 jobs).

## Recorridos completados (con escritores reales, laboratorio sintético)
- **E05/E10/E14**: cobro parcial, multifactura (parcial + total), un ingreso de Tesorería y un asiento Dr Bancos / Cr Clientes por cobro; rechazos sin efectos (sobreaplicación, factura pagada, factura duplicada, monto cero, otra entidad); idempotencia (misma clave y huella = repetido; misma clave con contenido distinto rechazada); anulación concurrente (3 intentos, 1 efectiva), segunda anulación rechazada, contra-asiento y restauración exacta de cartera, Bancos, Clientes, ingresos y cobros.
- **E11 financiero**: cheque → custodia → consignación → confirmación independiente → acreditación → cobro aplicado (Bancos +, Clientes −, cartera 0) → conciliación bancaria → anulación rechazada con conciliación activa → deshacer → anulación con B1 revocado rechazada → anulación autorizada, cartera restaurada, cheque nuevamente aplicable (historial `VINCULAR_COBRO`/`LIBERAR_COBRO`); rechazos por no acreditado, monto distinto, otro cliente, fecha anterior a la consignación, cuenta ausente, otra entidad y cheque USD (`MONEDA_NO_SOPORTADA`, USD no habilitado).
- **E06**: ya acreditado por los recorridos consolidados E3 y B-anticipos (anticipo → ingreso → aplicación parcial → disponible → devolución autorizada del saldo disponible, sin revertir un ingreso legítimo → conciliación → Mayor–Auxiliar CONCILIADO → reversión).
- **E09**: estado de cuenta conciliado contra el Mayor de Clientes en los recorridos consolidados. Formato oficial de Contabilidad pendiente.

## Conciliación financiera
Cada recorrido verifica `auxiliar de cartera = Mayor 1201` y Bancos = ingresos registrados; las diferencias al final de cada prueba son cero y las bases (`d0`) se restauran tras las reversiones (los eventos contables permanecen: original + reverso).

## Matriz actualizada
- Universo 195 (una fila no aplicable, clase 9). Clases 1–4: **145/195 = 74,4 %** (E06 pasa de clase 5 a 3). MIL-CONSOL-09 queda correctamente en 144/195 = 73,8 % (no 144/196).
- Implementación completa 28/195; integración efectiva 24/195; homologación 0 %; aprobación 0 %; preparación productiva 0 %. Criterios de clasificación sin cambios.
- Titularidad técnica: las 38 filas de desarrollo asignadas a Codex pasan a Claude; Contabilidad, Administración/Negocio y TI conservan sus responsabilidades de negocio.
- Referencia de corte corregida (`corte_actual_MIL-CONSOL-10`).
- E05, E09, E10, E14: descripciones obsoletas reemplazadas por la evidencia; permanecen en clase 2/3 por el formato oficial, la regla contable aprobada y la homologación pendientes.

## Pruebas TMS (24 fallas)
Comparación en el mismo entorno y comando (`npx vitest run src/app/api/empresas`): en `4b38d513` (previo a CONSOL-09) → 24 fallas / 1709 pasan; en HEAD → 24 fallas / 1716 pasan. **Preexistentes e independientes de la consolidación** (5 archivos en `tms/gastos/catalogos` y `tms/planes/*`; entre ellas `expected 400 to be 200` y `Cannot read properties of undefined (reading 'sql')`). Se mantienen identificadas, sin excepciones nuevas.

## R08 — escenario de carga sintética
Prueba apagada por defecto, al final de la suite consolidada: `R08_FACTURAS=<n> [R08_COBROS_PCT=60] [R08_MAX_MS=0] CONS_E2E=SI … npx vitest run src/lib/contabilidad/consolidacion/recorridos-consolidados.db.test.ts`. Crea n facturas y cobros con los escritores reales y mide cartera, antigüedad, estado de cuenta y Mayor (Clientes/Bancos) (línea `R08_RESULTADO`); `R08_MAX_MS>0` fija un umbral opcional. Corrida de humo local (120 facturas, 72 cobros, MariaDB 10.11): carga 2,6 s, cobros 1,1 s, consultas 5–16 ms. **No es el volumen de Milenium (desconocido); no acredita R08.**

## Bloqueos empresariales / externos
- Reglas contables definitivas (D-01…D-07, notas de crédito/débito, IVA, redondeo y diferencia cambiaria): pendiente de Contabilidad; las de laboratorio son sintéticas.
- Formato oficial del estado de cuenta; facturación real en moneda extranjera (D15).
- Homologación contra Milenium y aprobación: pospuestas por decisión de alcance.

## Próximas tareas
1. Funcionalidades pendientes de Facturación, CxP, Tesorería y Contabilidad (reportes, exportaciones, pantallas y controles administrativos) ejecutables sin dependencia empresarial.
2. Estabilización de `navegador-consolidado` (evidencia HTTP, preparación de rutas) sin reintentos indiscriminados.
3. Escenario sintético de carga configurable para R08 (cartera, Mayor, estados, conciliación), sin inventar el volumen de Milenium.
