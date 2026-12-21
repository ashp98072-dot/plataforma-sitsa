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

---

## MIL-CONSOL-10B — Aceleración y cierre de funcionalidades financieras (2026-12-21)

Rama `claude/milenium-consolidacion-lab`. Suite consolidada local (MariaDB 10.11 de laboratorio): **47 pasaron, 1 omitida (R08 configurable)**; Tesorería DB 170/170; `tsc` limpio; instalador 87 archivos. Estado: IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio; **no PROBADO por el negocio ni APROBADO PARA PRODUCCIÓN. A+B1 sigue NO APROBADO.**

### Bloques
| Bloque | Requisitos | Resultado |
|---|---|---|
| A | D05, G09, D16, D17 | `registrarCobro` es el único escritor del ingreso y del asiento (Dr Bancos / Cr Clientes); la confirmación bancaria es evidencia y no duplica ingreso ni asiento; bloquea la anulación del cobro. Crédito con vencimiento acreditado en emisión. Idempotencia, concurrencia, B1 revocado, rollback y aislamiento probados (MariaDB). Playwright: solo vía el recorrido genérico, sin sección propia. |
| B | C05, C12, F07, F10, F11 | Compra contado/crédito con autorizaciones de Tesorería; NC Q200 sobre Q1,000 → Q800; rechazos, reversión, concurrencia, idempotencia; Mayor de Proveedores = auxiliar. **Nota de débito: sin escritor** (decisión de negocio). |
| C | D11, D12, D20 | D11 ya estaba implementada (FEL-3b) y probada con MOCK; D12 `resumenNumeracionFiscal` (solo lectura) + prueba; D20 acreditada con la evidencia F7 existente. Todo con certificador simulado. |
| D | A09, A15, B14 | A09 y B14 con código, API y pruebas (sin pantalla); A15 acreditada con evidencia existente (huella, segregación en Tesorería, A09, B14). |
| E | G01, H08, I03 | G01 (desactivación bloqueada con desembolsos/tránsitos abiertos; permisos 403 y aislamiento en navegador), H08 de extremo a extremo, I03 adjuntos (hash, firma de tipo, 2 MiB, historial insert-only; API sin pantalla). |
| F | B11, B12, B15, B20, N01, N02, N07 | Prueba F: Diario = Balance, reapertura conserva estados, sin cierres parciales, aislamiento; se apoya en E6 y en `cierre-periodos.db.test.ts` / `cierre-operaciones-reales.db.test.ts` ya existentes. |

### Commits publicados (rama propia)
`8d62bc0a` calentamiento de rutas API + evidencia 5xx; `ae6ab2fc` I03; `73d2feda` aserción de aislamiento del navegador; `060d444b` D12; `8c17e770` prueba F; más el commit de matriz de esta entrega.

### GitHub Actions (`navegador-consolidado`)
Causa raíz confirmada con evidencia: Next dev responde «Manifest file is empty» en la PRIMERA compilación de rutas API disparadas durante una acción de UI. Mitigación: calentamiento determinista de las 155 rutas (sin reintentos indiscriminados ni aserciones debilitadas) y registro de 5xx. El único fallo posterior (188219e5) fue una aserción propia (aislamiento: 200 con lista vacía), corregida. Los 24 fallos TMS ya se compararon contra `4b38d513`: preexistentes. La estabilidad se confirma con el resultado de CI de `8c17e770`/`060d444b` (ver `gh run list`); no se declara estable hasta verlo.

### Matriz
F07 pasa de clase 6 a 3 (NC de proveedor con escritor real y prueba). A09, B14, G01, H08, I03, D05, D16, D17, G09, C05, C12, F10, F11, A15, D12 y B11 reciben evidencia **sin cambio de clase**. D11, D12 y D20 permanecen en clase 5 (solo laboratorio/simulado). Cobertura **146/195 = 74,9 %** (antes 145/195 = 74,4 %); sin porcentaje meta; homologación, aprobación y producción siguen en 0 %.

### Bloqueos de negocio (documentados, sin detener otros trabajos)
1. Nota de débito de proveedor: ¿aumenta la factura o crea obligación nueva?, IVA, retención.
2. Nota de crédito por recepción y política de IVA/retención de compras.
3. Lista definitiva de tipos de ajuste contable (B14) y de roles de control (A09): hoy sintéticas.
4. Política de correlativos fiscales (huecos) y certificador real (D12/D11/D20).
5. Pantallas para A09, B14 e I03 (solo API hoy).

### Pendiente técnico
Pantallas A09/B14/I03; sección de navegador para contado/crédito e I03; ejecución programada de `reconciliarPendientes`; R08 sigue configurable y **sin acreditar rendimiento**.
