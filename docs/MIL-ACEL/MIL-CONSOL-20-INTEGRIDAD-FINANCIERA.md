# MIL-CONSOL-20 — Integridad financiera (P0-A, P0-B, P0-C)

Estado: **IMPLEMENTADO y VERIFICADO TÉCNICAMENTE en laboratorio sintético**. No PROBADO por el negocio. No APROBADO PARA PRODUCCIÓN. A+B1 sigue NO APROBADO.
Base: funcional `166c5d85`, documental `e0a13bf0`. Código de esta entrega: `e009bddf`, `84c6f3dd`, `9b04230a`, `bdcca34b`, `1dc99fa3`, `b7955a4c` (rama `claude/milenium-consolidacion-lab`).

## 1. P0-A — Facturas emitidas sin certificación en la cartera

### Hallazgo
Una factura puede quedar **Emitida sin certificación FEL**. El motor contable solo contabiliza (`contabilizarAlEmitirTx`) si la factura está Emitida **y** certificada; sin certificación queda `NO_APLICA` (sin asiento). La cartera (CxC), los cobros, anticipos y notas leían `fact_facturas` y la trataban como obligación vigente. Resultado: cartera > Mayor de Clientes sin que nada lo explicara.

Hallazgo adicional: el servicio FEL solo certifica facturas en **Borrador** (`FACTURA_NO_BORRADOR`). Una factura ya Emitida sin certificar **no puede certificarse después**: sus únicas salidas son anular o re-facturar. Es una decisión pendiente (ver DECISIONES, D-1).

### Clasificación única (una sola fuente)
`src/lib/contabilidad/cxc/estado-contable-factura-lab.ts` (`SQL_CLASE_CONTABLE`, `clasificarFacturasLote`):

| Clase | Significado | ¿Cuenta como cartera contabilizada? |
|---|---|---|
| CONTABILIZADA | Emitida, certificada, con evento `FACTURA_EMITIDA` vigente | Sí |
| PENDIENTE_CERTIFICACION | Emitida sin certificación | No (exposición comercial, aparte) |
| CERTIFICACION_RECHAZADA | Emitida con certificación rechazada | No |
| CERTIFICADA_SIN_ASIENTO | Certificada pero sin evento (p. ej. motor sin marca de laboratorio al emitir) | No; regularizable |
| REVERTIDA_VIGENTE | Evento revertido pero la factura sigue viva | No |
| ANULADA_REVERTIDA / ANULADA_SIN_ASIENTO / ANULADA_SIN_REVERSO | Anuladas, según su efecto contable | No (ANULADA_SIN_REVERSO es defecto a reportar) |
| MONEDA_EXTRANJERA | Evento propio `FACTURA_EXTRANJERA_LAB` | Gobernada por su propio escritor/guarda |

### Controles añadidos
1. **Conciliación** `conciliacionCarteraContable` (`conciliacion-cartera-contable-lab.ts`), reporte `reportes-lab/cartera-contable` (JSON y CSV): cartera contabilizada vs Mayor de Clientes; diferencia explicada (notas sin asiento, pagos legados sin asiento); **exposición comercial pendiente** como dimensión separada; `residuoNoExplicado` (debe ser 0.00); `liquidadoSobreNoContabilizadas`. Estados: CONCILIADO / DIFERENCIA_EXPLICADA / RESIDUO_NO_EXPLICADO / SIN_CUENTA_CLIENTES.
2. **Guarda de elegibilidad** `validarFacturaLiquidable`, aplicada en `registrarCobro`, `registrarPago`, aplicación de anticipos y efectos de notas. Rechaza `FACTURA_NO_CONTABILIZADA` sin escribir nada. **Opt-in** (`MIL_CXC_EXIGIR_CONTABILIZADA_LAB=si`, solo laboratorio): por defecto apagada porque las facturas migradas/heredadas no tienen evento y se bloquearían (ver D-5).
3. **Regularización explícita**, nunca automática: `regularizarContabilizacionFactura` + `POST /api/empresas/[slug]/facturacion/facturas/[id]/contabilizar` (permiso `emitir`, B1 dentro de la transacción). Idempotente (repetir devuelve `reutilizado:true`), concurrente (5 llamadas → un asiento), reintenta la transacción completa ante 1213/1205/1020.
4. **Vista de laboratorio** de documentos CxC (`cxc.ts`) muestra `claseContable`. Los archivos M-2a de cartera **no** se tocaron (su prueba de contrato prohíbe importar contab/FEL).

### Qué NO se hizo (por diseño)
No se borran documentos pendientes; no se crean asientos artificiales; no se define política de reconocimiento; no se regularizan pendientes automáticamente.

### Evidencia
- `src/lib/facturacion/pendientes-certificacion.db.test.ts` (9 pruebas, MariaDB): pendiente→exposición, Mayor sin cambio; cobro sobre pendiente/certificada sin asiento rechazado sin escrituras; cobro sobre contabilizada aceptado; regularización explícita (5 concurrentes→1 asiento, Mayor +1,120.00); certificación duplicada→1 documento; certificación rechazada y reintento; anulación antes/después de certificar; revocación B1 con rollback y éxito posterior; concurrencia cobro vs regularización; aislamiento otra empresa/entidad; cierre con todas las clases; perfil apagado (visible como `liquidadoSobreNoContabilizadas`).
- Recorrido consolidado (`recorridos-consolidados.db.test.ts`): corre completo bajo la guarda activada (73 ✓ | 2 omitidas).
- Playwright (`consolidado-navegador.mjs`, grupo contab): reporte `cartera-contable` (200, clases, estado sin residuo), CSV, aislamiento por empresa, parámetro no admitido 400.

## 2. P0-B — Notas (NC/ND) y Mayor

### Hallazgo
`aplicarEfectoNotaLab` solo contabiliza con `modoLaboratorioSintetico() && MIL_CXC_NOTAS_CONTABLES_LAB==='si'`. Con la bandera apagada, el efecto reducía/aumentaba la cartera **sin asiento**.

### Control
`MIL_CXC_NOTAS_EXIGIR_ASIENTO=si` (laboratorio): con la contabilización apagada, aplicar/cargar un efecto se rechaza `NOTA_SIN_POLITICA` (falla cerrado); la reversión de un efecto ya asentado se rechaza siempre si no hay vía contable (no hay reversión solo-cartera de un efecto contabilizado). `aplicarEfectoNotaLab` devuelve `contabilizado`. Documento + efecto en cartera + evento económico + asiento + trazabilidad siguen en **una sola transacción**. Efectos históricos sin asiento se **clasifican** (listados en `efectosNotaSinAsiento`, importe en la diferencia explicada); no se generan partidas retroactivas. Se conservan las restricciones de notas de débito de proveedor.
Evidencia: prueba "P0-B (MIL-CONSOL-20)" del recorrido consolidado (política apagada/encendida, `EXIGIR_ASIENTO`, idempotencia, reversión, conciliación con el efecto sin asiento).

## 3. P0-C — Versiones fiscales retroactivas

### Hallazgo
Una versión con vigencia abierta podía iniciar con fecha pasada y truncar la anterior, alterando la regla bajo la cual ya existían documentos.

### Control
`evidenciaEfectoRetroactivoTx` / `exigirSinEfectoRetroactivoTx` (`reglas-fiscales-lab.ts`), evaluadas **al crear y al autorizar**, con lecturas bloqueantes: versiones VIGENTES solapadas (FOR UPDATE), aplicaciones congeladas fechadas por el documento (factura/CxP) y períodos CERRADOS. Si la nueva vigencia sustituiría la regla de algún documento ya registrado o tocaría un período cerrado, se rechaza entera con `EFECTO_RETROACTIVO_BLOQUEADO` (409). No usa reloj (determinista). No existe excepción de negocio: **bloqueada hasta definirse** (D-6). Los documentos conservan su versión, tasa, redondeo e importes (aplicaciones inmutables por triggers). Autorización y creación reintentan la transacción completa ante 1213/1205/1020.
Evidencia: prueba "P0-C (MIL-CONSOL-20)" (rechazos retroactivos, período cerrado, versiones v1–v4, autorización concurrente vs emisión con coherencia, revocación sin tocar aplicaciones, aislamiento por entidad); Playwright (sección O07): versión retroactiva abierta desde 2026-12-10 rechazada con documento del 2026-12-15 intacto.

## 4. Hallazgos de MariaDB 11.8.9 vs 10.11 (local)
CI (11.8.9) mostró dos diferencias que 10.11 no reproduce: error **1020** («Record has changed since last read», `innodb_snapshot_isolation`) en regularizaciones concurrentes y un deadlock al crear versiones fiscales. Ambos escritores reintentan ahora la transacción completa (1020/1213/1205). La evidencia válida es la de CI en 11.8.9.

## 5. Banderas de configuración (solo laboratorio, todas apagadas por defecto)
| Bandera | Efecto |
|---|---|
| `MIL_CXC_EXIGIR_CONTABILIZADA_LAB=si` | Cobros/anticipos/notas solo sobre facturas CONTABILIZADA (o moneda extranjera con su propia guarda) |
| `MIL_CXC_NOTAS_EXIGIR_ASIENTO=si` | Efectos de notas fallan cerrado si no pueden asentarse |
| `MIL_CXC_NOTAS_CONTABLES_LAB=si` | (existente) los efectos de notas generan asiento |
