# MIL-CONSOL-13 — Cierre de controles financieros y ampliación funcional

Rama: `claude/milenium-consolidacion-lab`. **Último SHA funcional verificado en CI: `3f4c3ff1`** (workflows «MIL integración amplia» —12 trabajos— y «MIL-ACEL CxC» en verde). El commit documental posterior solo cambia `docs/MIL-ACEL/**`.
**A+B1 sigue NO APROBADO.** No hubo merge a main, despliegue, migración de información, extracción DBF, importación de saldos, ensayos de corte, bases ni credenciales productivas, FEL real, correo real, cambios a PriceSmart, RRHH ni SKAS. D-01…D-07 siguen siendo políticas preliminares NO formales. No se inventó ninguna tasa, política financiera ni fiscal: todo lo nuevo usa valores **sintéticos** y reglas conservadoras de laboratorio, sin aprobación de negocio.

Distinción usada (CLAUDE.md §10): IMPLEMENTADO = existe código; VERIFICADO TÉCNICAMENTE = pruebas MariaDB + CI; PROBADO = además recorrido de navegador en CI. Ninguna fila está «APROBADA PARA PRODUCCIÓN».

## 1. CI por grupo (SHA 3f4c3ff1)

| Trabajo | Aserciones | Resultado |
|---|---|---|
| navegador-consolidado (contab) | 45 | verde |
| navegador-consolidado (tesoreria) | 86 | verde |
| navegador-consolidado (facturacion) | 40 | verde |
| navegador-consolidado (cxp) — incluye F06 | 55 | verde |
| navegador-consolidado (consol11) — A10/D13, O05, D24, D04, C02 | 222 | verde |
| tesoreria-navegador (script de laboratorio) | 35 | verde |
| facturacion-f7-navegador, cxp-mariadb, tesoreria-mariadb, facturacion-fiscal-mariadb, instalacion-consolidada, suite-completa | — | verde |

Suite MariaDB consolidada local (esquema consolidado completo, 1 archivo): **60 pruebas pasan, 1 omitida** (R08, se activa con variables de entorno). `npx tsc --noEmit --incremental false`: exit 0. Vitest de `facturacion`, `contabilidad/cxp` y `contabilidad/operaciones`: 996 pruebas pasan.

### Fallos encontrados en CI durante el cierre (no se ocultaron con reintentos)

| Hallazgo | Causa | Corrección |
|---|---|---|
| F06 (cxp) y varias secciones | el elemento vacío `role="alert"` del anunciador de rutas de Next coincidía de inmediato | el localizador exige texto no vacío; además `esperarResultado` exige que una alerta sobreviva 1,5 s antes de darla por resultado |
| tesoreria-navegador | la pestaña nueva «Envío de documentos» hacía ambiguo `name: 'Documentos'` | `exact: true` |
| F06 / A10 por pantalla | el usuario 92 de la base sintética es de SOLO LECTURA en el módulo (`puede_editar=0`): «Solo lectura.» | se le concede edición del módulo únicamente mientras dura cada sección (base desechable de CI) y se restituye siempre; B1 no se toca |
| A10 | la base compartida trae reglas fiscales de las pruebas MariaDB | el recorrido revoca (operación real, con motivo) las vigentes de compras y ya no fija números de versión |
| A10 / O05 (HTTP) | los parámetros `id` y `estado` no estaban admitidos en las rutas GET de operaciones | admitidos (el resto sigue rechazado con 400) |
| D24/D04 | asumían tablas vacías | comparan contra la línea base |
| **D24 (defecto real de pantalla)** | tras un intento fallido la bandeja no se actualizaba y seguía ofreciendo el reintento agotado | el panel refresca la lista antes de mostrar la alerta |

## 2. Funcionalidad completada

| Bloque | Resultado | Prueba |
|---|---|---|
| **P0-A F06** solicitud → revisión (otra persona) → autorización de una tercera persona ligada al hash (`F06_PAGO_AUTORIZAR`, un solo uso) → programación → ejecución por Tesorería con clave determinista (sin doble ejecución) → conciliación → Mayor. Sin movimientos bancarios ni asientos antes de la ejecución. Cancelación/revocación con motivo. | API + pantalla (acciones según estado) | MariaDB; Playwright (cxp) |
| **P0-B A14/A15/R03** segregación por contenido; el cliente no puede indicar al autorizador (400); autorizaciones de un solo uso; un cambio posterior del contenido invalida la aprobación; **B1 o membresía revocadas entre la apertura de la pantalla y la operación** se rechazan (4xx, nunca 5xx) en B14, A10, F06, C02, O05, D24 y D04. No se concedió ningún permiso extra a usuarios de negocio. | API + pantalla | MariaDB «P0-B»; Playwright (cxp, consol11) |
| **P0-C A10/D13** reglas fiscales versionadas por entidad (tasa y redondeo SINTÉTICOS, cuenta por rol), vigencias sin solape, autorización independiente ligada al contenido (`A10_REGLA_AUTORIZAR`), anulación/revocación con motivo, historial insert-only por trigger, prevalidación, exigencia por tipo. Compras (IVA) y ventas (IVA, solo HALF_UP) **se bloquean** si falta la regla obligatoria y conservan la versión aplicada (`cont_regla_fiscal_aplicacion_lab`). No se habilita ningún impuesto ni retención reales. | API + pantalla | MariaDB; Playwright (consol11) |
| **P1-A O05** constancias INTERNAS de retención de ISR solo desde retenciones ya registradas (factura CxP REGISTRADA con ISR); leyenda «documento sintético sin validez fiscal»; sin recálculo, sin segunda retención, sin asiento; número `CRL-<entidad>-<seq>`, duplicado controlado, anulación con B1 de aprobación y motivo, conciliación contra lo retenido, descarga real. | API + pantalla + descarga | MariaDB; Playwright |
| **P1-B D11/D12** revisadas contra su criterio original (reconsulta idempotente sin doble certificación; serie por emisor): ya se cumplían en laboratorio con Playwright acreditado (`bcc5d10e`). Se **corrige su clasificación** 5 → 3 (código + pruebas existen; certificador SIMULADO). No equivale a homologación con INFILE. | — | evidencia previa |
| **P2-A C02** órdenes de compra: requerimiento autorizado opcional → OC → autorización de otra persona ligada al contenido (`C02_OC_AUTORIZAR`; modificar la OC la invalida) → recepción parcial/total inmutable e idempotente (nunca por encima de lo pedido) → vínculo con la factura CxP ya registrada hasta el valor recibido. La OC no crea gasto, obligación, asiento ni compromiso contable. | API + pantalla | MariaDB; Playwright |
| **P2-B D04** facturación recurrente como ciclo periódico por cliente (periodicidad, vigencia, IVA explícito, vista previa, pausa/reanudación/cancelación, historial). Genera, a petición, un BORRADOR con el escritor existente de facturas (viajes cerrados pendientes del período); un período genera como máximo un borrador; nunca emite, certifica, contabiliza ni cobra; no hay planificador automático. | API + pantalla | MariaDB; Playwright |
| **P2-C D24** envío controlado de documentos: bandeja de salida con proveedor SIMULADO (no se envía correo real), destinatario explícito, vista previa con adjunto y huella, idempotencia por clave+huella, intentos registrados, reintento manual acotado a 3, nunca reenvía lo ENVIADO, cancelación con motivo. | API + pantalla | MariaDB; Playwright |
| **R08** escenario de carga configurable ampliado (cartera, antigüedad, estados de cuenta, CxP, Mayor de clientes/proveedores/bancos, balance, resultados, flujo de efectivo, extracto y conciliación bancaria). | informe | ver §4 |

## 3. Pruebas financieras (MariaDB, esquema consolidado)

Cada bloque se prueba contra el esquema consolidado real: exactitud monetaria con `Decimal` (centavos), idempotencia, concurrencia donde aplica (locks por documento → empresa → entidad → B1 → regla), aislamiento por empresa/entidad, triggers de inmutabilidad (no se borra el historial, las recepciones ni las constancias), y comprobación de que **no se generan** asientos, pagos ni cobros por OC, D04, D24 ni O05. Nuevas pruebas de la suite: F06, A10/D13, A14/A15/R03 (P0-B), O05, D24, D04 y C02.

Archivos SQL nuevos (solo laboratorio, idempotentes, listados en `ci/integracion/esquema-consolidado.json`): `mil-reglas-fiscales-lab.sql`, `mil-constancias-retencion-lab.sql`, `mil-envio-documentos-lab.sql`, `mil-facturacion-recurrente-lab.sql`, `mil-ordenes-compra-lab.sql` y ampliaciones de `mil-cxp-programacion-pagos-lab.sql` y `mil-autorizaciones-contenido-lab.sql`. Ningún DDL se ejecutó contra una base real.

## 4. R08 — rendimiento (sin cambios de consultas)

Escenario sintético: 2.000 facturas, 1.200 cobros, 1.000 facturas CxP, 500 líneas de extracto. Carga de datos 81 s (cobros 34 s, CxP 24 s). Consultas (ms): cartera 58, antigüedad 47, estado de cuenta 87, Mayor de clientes 42, Mayor de bancos 13, cartera CxP 19, pagos pendientes CxP 3, conciliación CxP vs Mayor 314, Mayor de proveedores 13, balance 91, resultados 97, flujo de efectivo 272, conciliación bancaria automática 4, líneas 2. **No hubo consultas lentas que corregir**, por lo que no se tocó ningún filtro, aislamiento ni exactitud. **No representa el volumen real de Milenium** (no se midió ese volumen); la fila R08 conserva su clase.

## 5. Matriz (evidencia verificable, sin reclasificación artificial)

Línea base MIL-CONSOL-12: cobertura 151/195 = 77,4 %; implementación completa 28/195 = 14,4 %; integración efectiva 24/195 = 12,3 %.
**Ahora: cobertura (clases 1–4) 158/195 = 81,0 %; implementación completa 28/195 = 14,4 % (sin cambio); integración efectiva 24/195 = 12,3 % (sin cambio).**

| Cambio de clase | Justificación documentada |
|---|---|
| F06 8 → 3 | flujo completo en laboratorio con prueba MariaDB, pantalla y Playwright; la política de montos/niveles NO está aprobada |
| O05 6 → 3, D24 6 → 3 | laboratorio con pruebas; sin documento fiscal real ni SMTP real |
| D04 7 → 3 | borradores periódicos manuales; sin planificador ni emisión automática; falta medir el uso real |
| C02 10 → 3 | OC en laboratorio; falta confirmar si Milenium emite OC y su volumen |
| D11, D12 5 → 3 | corrección de clasificación contra su criterio original (código + pruebas + Playwright ya acreditado); certificador simulado |

Sin cambio de clase (solo evidencia): A10, D13, A14, A15, R03, R08. Ninguna fila sube a clase 1: ninguna tiene aprobación de negocio. La implementación completa y la integración efectiva no cambian por eso.

### Dependencias genéricas de Codex → hechos concretos
- **B20**: el enlace de escritores ya se resolvió en MIL-CONSOL-04 (trazabilidad asiento→origen).
- **B12**: el cierre lo opera `operarPeriodo` (escritor existente) y ya tiene recorrido E6.
- **E11**: la aplicación de cheques recibidos a cobros **ya usa el escritor real** (`cobros.ts` con `chequeRecibidoId`, vínculo `cxc_cheque_cobro_lab`) y está probada en MariaDB. **Recorrido que falta:** cheque recibido ACREDITADO → cobro aplicado → conciliación → Mayor en navegador (no se agregó para no depender de saldos de otras secciones en la base compartida).
- **B19** (CORREGIDO en MIL-CONSOL-14, ver su entrega): la redacción original afirmaba que el cobro de CxC rechaza la moneda extranjera; es inexacto. El cobro en USD está permitido en laboratorio (E12). Siguen sin soporte USD los anticipos, cheques recibidos, devoluciones, notas y las obligaciones/pagos de proveedores; los bloquea la política cambiaria, no una dependencia técnica de Codex.
La rama `codex/mil-acel-cxc` no se tocó.

## 6. Pendientes

**De negocio (Contabilidad/Administración):** política de montos y niveles de autorización de pagos (F06) y política única de segregación (A14); ratificación de las reglas de IVA/redondeo y de retenciones (A10/D13); política cambiaria (B19); uso real de OC (C02) y de facturación recurrente (D04) en Milenium; D-01…D-07; tratamiento de IVA/importe F7; política de devolución C06.
**Técnicos abiertos:** las notas de crédito/débito (compras y ventas) **no** se enlazaron a las reglas fiscales versionadas; D04 no tiene planificador (el escritor de facturas está atado a viajes, por lo que no hay borradores de solo concepto); recorrido de navegador cheque acreditado → cobro (E11); pestaña de OC sin edición de líneas en pantalla (solo API); el proveedor de correo real y SMTP.
**Externos:** certificador INFILE real y homologación; correo real; formatos bancarios reales; volumen real de Milenium para R08.
**Observación fuera de alcance:** una corrida completa de `npx vitest run` mostró fallas en áreas ajenas (flota, tms, compras, next-config); no se investigaron ni se verificaron contra la línea base. El workflow `suite-completa` de CI, que gobierna la lista de fallas conocidas, está en verde.
