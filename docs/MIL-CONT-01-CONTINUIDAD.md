# MIL-CONT-01 — inventario de continuidad

Fecha de corte: 2026-11-30, Guatemala. Base examinada: `main` **40dad7ec675d984bff4432f2e23f7ac57890c897**. Este documento es una evaluación de repositorio, no un certificado de despliegue, paridad o estado de la base productiva. La clasificación «parcial» indica que existe al menos una pieza comprobable, no que el proceso completo esté operativo. No se consultó producción.

## Matriz funcional y evidencia en main

| Área | Estado | Evidencia y límites |
| --- | --- | --- |
| Contabilidad, catálogo y partidas | Parcial | `src/lib/contabilidad/{cuentas-rol,asientos,captura,consulta-partida}.ts`; `docs/CONTABILIDAD-C3A-CAPTURA.md`. Existen captura, cuentas y registros; falta demostrar equivalencia de catálogo, saldos y reglas con origen. |
| Diario, mayor y estados financieros | Parcial | `src/lib/contabilidad/reportes/reportes.ts` implementa diario, mayor y balance de comprobación; `docs/CONTABILIDAD-REPORTES-M4.md`. Un balance de comprobación no demuestra estados financieros completos ni equivalencia de formatos. |
| Períodos y cierre | Parcial | `periodos.ts`, `cierre-diagnostico.ts`, `regularizacion*.ts`, `precontable.ts` y `docs/contabilidad/C3C-13-validacion-precontable.md`. C3C-13 reúne evidencias y simulación; no constituye cierre definitivo ni contabilización automática. SQL C3C1/C3C2/C3C13 versionado; estado real desconocido. |
| Cuentas por cobrar | Parcial | `src/lib/facturacion/{cobros,cuentas-por-cobrar,antiguedad-cxc}.ts`, `src/lib/contabilidad/cxc/cxc.ts`; #553. Antigüedad desde emisión y saldo actual no son mora ni saldo histórico. Cobros multifacura dependen de SQL `migrate-2026-10-cxc-cobros-multifactura.sql`. |
| Cuentas por pagar | Parcial | `src/lib/contabilidad/cxp/{facturas,pagos,antiguedad,estado-cuenta,integridad}.ts`; #554, #556, #564, #566. Reportes actuales; notas de crédito, anticipos, histórico y conciliación no se declaran completos. SQL M-3A/M-3B1 existe; aplicación real desconocida. |
| Facturación | Parcial | `src/lib/facturacion/{facturas,lineas-factura,entrada-fact4,poliza-venta}.ts`, `docs/FACTURACION-VIAJES-FASE1.md`; integración existente con viajes. Facturación administrativa no demuestra certificación fiscal; #581 no está fusionado. |
| FEL / Infile | Parcial, solo dominio MOCK | `src/lib/fel/{servicio,mapper,provider}.ts`, `providers/mock.ts`, #451 y `docs/FEL-INFILE-DATOS-FALTANTES.md`. Existe modelo/idempotencia mock y SQL propuesto; no hay proveedor Infile real demostrado. Contrato, sandbox y credenciales faltan confirmar. |
| Bancos y conciliación | Parcial | `src/lib/contabilidad/{bancos,bancos-mayor}.ts`, `docs/MIL-BAN-01-CATALOGO-BANCARIO.md`, `docs/MIL-BAN-03-MOVIMIENTOS-MAYOR.md`; #572/#574. El Mayor de cuenta vinculada no acredita movimiento bancario real, conciliación o disponibilidad. |
| Compras y proveedores | Parcial | `src/lib/compras/{proveedores,factura-compra,requerimiento-api}.ts`, CxP fiscal en `src/lib/contabilidad/cxp/proveedor-fiscal.ts`. Existencia de ambos dominios no prueba traspaso íntegro compras–CxP ni elimina necesidad de conciliación. |
| Solicitudes de fondos, gastos, viáticos y combustible | Parcial por inventariar flujos | Existen fuentes operativas en `src/lib/compras`, `src/lib/tms` y rutas de combustible; falta trazar evento, aprobación, comprobante, asignación e impacto contable por cada proceso. No crear segundo registro de origen. |
| TMS y automatización contable | Parcial | `src/lib/facturacion/entrada-fact4.ts`, `src/lib/contabilidad/{eventos,factura-emitida,evento-snapshot}.ts`, `docs/CONTABILIDAD-PR-C-FACTURAS-DISCOVERY.md`. Confirmar, por tipo de evento, cuál genera asiento efectivo y su idempotencia; no extrapolar a compras, liquidaciones ni combustible. |
| Seguridad / multiempresa | Parcial | Guards y ámbito en `src/lib/contabilidad/{ambito,entidades}.ts` y `src/lib/contabilidad/cxp/http.ts`. Política por empresa/módulo no equivale a autorización individual por entidad; #555 y documentos bancarios advierten ese límite. Ensayar roles reales y revocación antes de operación. |

## PR solicitados: contenido, migraciones y estado

Estados consultados en GitHub; merge indica incorporación, no instalación. Los identificadores son commits de fusión GitHub; en #581 el SHA listado es el head, no el merge simulado que GitHub calcula.

| PR | Resultado | Contenido real verificado por archivos y documentación |
| --- | --- | --- |
| [#451](https://github.com/ashp98072-dot/plataforma-sitsa/pull/451) | Fusionado `e2add53e71ba1c0a0a1116d09896b41e653dbe06` | Dominio FEL y proveedor mock, `servicio.ts`, pruebas y preflight/migrate/verify FEL-2A. No Infile real; estado SQL productivo desconocido. |
| [#553](https://github.com/ashp98072-dot/plataforma-sitsa/pull/553) | Fusionado `cf1c38fc74ccee842daa4db582604a98d79e12c1` | Consulta/exportación antigüedad CxC, servicios, componente y pruebas; sin SQL propio. |
| [#554](https://github.com/ashp98072-dot/plataforma-sitsa/pull/554) | Fusionado `0d8dafc67c45b459b0f76ea0050023a8dc6e3204` | Consulta/exportación antigüedad CxP y pruebas; depende de CxP existente, sin migración propia. |
| [#556](https://github.com/ashp98072-dot/plataforma-sitsa/pull/556) | Fusionado `424dc6c862355ea054d758dd017d64676cf3ac33` | Estado de cuenta proveedor y helper compartido `lectura-cxp.ts`; sin migración propia. |
| [#564](https://github.com/ashp98072-dot/plataforma-sitsa/pull/564) | Fusionado `3fbbe9cbfafd4309a504ea751bb5390d0e7eda19` | Panel de integridad CxP, HTTP, pruebas y documentación; lectura. |
| [#566](https://github.com/ashp98072-dot/plataforma-sitsa/pull/566) | Fusionado `f035bec9fc5c8ed9d9aceb4efd3ef5bb765f54f1` | Exportación Excel del panel de integridad y pruebas. |
| [#572](https://github.com/ashp98072-dot/plataforma-sitsa/pull/572) | Fusionado `7fb7924797503fe9be1a382ffd8ec66ed0cd1264` | Catálogo bancario de lectura por entidad y evidencia de laboratorio. Reutiliza FACT-4. |
| [#574](https://github.com/ashp98072-dot/plataforma-sitsa/pull/574) | Fusionado `2459598bbee5ce1a7039e34357a16521f4838773` | Consulta de líneas de Mayor de cuenta bancaria, permiso específico y reutilización de motor de reportes. |
| [#577](https://github.com/ashp98072-dot/plataforma-sitsa/pull/577) | Fusionado `b350cac75bb698719fb8b79f8c0082fd8623482b` | Expediente documental MIL-CXP-06, no funcionalidad nueva. Sus hallazgos deben leerse con las correcciones posteriores 07/08. |
| [#581](https://github.com/ashp98072-dot/plataforma-sitsa/pull/581) | Abierto, draft, head `f18d30627fc5b51166264be01f59b0f231b0614c` | Vencimiento congelado, perfiles, permiso, cambios de emisión/CxC, pruebas y `sql/mil-imp04a/{preflight,migrate,postcheck}.sql`. Pendiente auditoría y migración coordinada; no incorporado a main. |

**Discrepancia de evidencia #581:** el cuerpo menciona head `0df6fbd8db0ec06e7df2cd6b7d24c561052dbc3f`, pero GitHub devuelve `f18d30627fc5b51166264be01f59b0f231b0614c`, tres commits por delante. La comparación identifica cambios posteriores en `credito-factura.tsx`, sus pruebas, pruebas MariaDB y `docs/MIL-IMP-04A-PLAN-OPERATIVO.md`. No atribuir automáticamente al head actual los resultados informados para AUD-07; revisar el diff y checks del SHA actual.

## Continuidad y decisiones

El último avance CxP identificado en main es **MIL-CXP-08**, después de MIL-CXP-07: commits `68fa35963` y `24438b070`. El código de ambos reportes activa `lecturaRepetible`; las pruebas de modelo no acreditan concurrencia MVCC real. Los textos que dicen «pendiente de integración» describen el momento de publicación, no el estado actual de main. C3C-13 es el último hito precontable identificado; no se afirma que sea la última fase global de todo el proyecto. #581 es un desarrollo posterior pendiente de revisión, no una fase completada.

**Siguiente fase concreta propuesta, sujeta al dictamen de ChatGPT: MIL-CONT-02, verificación de contratos y trazabilidad de datos existentes, de solo lectura.** Empezar por CxP/compras y factura/viaje: identificar fuente autoritativa, claves empresa/entidad/documento, estados, efectos existentes, idempotencia y pruebas; construir una matriz de enlaces observados y brechas sin hacer cambios de comportamiento ni copiar datos. En paralelo documental, revisar #581 en su head actual. La selección final corresponde a ChatGPT; no implica autorización de implementación sensible.

PR propuestos, independientes cuando sus contratos no se solapen:

1. MIL-CONT-02A: matriz de procedencia compras → proveedor → documento CxP → pago y cruces con contabilidad, con pruebas existentes y preguntas pendientes.
2. MIL-CONT-02B: matriz viaje/programación → liquidación → factura → cobro → evento/asiento, señalando duplicados potenciales y ausencia de vínculos comprobados.
3. MIL-CONT-02C: inventario de fondos, gastos, combustible y viáticos con sus estados y responsables; no asumir imputación ni reglas.
4. MIL-CONT-02D: reproducibilidad aislada de H-02 con motor real, solo tras identificar laboratorio propio y obtener las autorizaciones aplicables; no equivale a habilitación productiva.
5. MIL-CONT-02E: diseño de conciliación y migración histórica, con corte, claves, moneda, rechazos y responsable contable. No importar hasta aprobación separada.
6. Auditoría independiente #581 al SHA vigente, verificando cambios posteriores y coordinación SQL/código; no implementar un vencimiento duplicado.

## Hallazgos y riesgos

| Severidad | Hallazgo / acción propuesta |
| --- | --- |
| Alta | No se ha verificado el esquema real para M-3A/B1, FEL, C3C o CxC. Código fusionado o laboratorio histórico no prueba migración aplicada; exigir preflight/postcheck independiente antes de cualquier operación autorizada. |
| Alta | Sustitución de Milenium e histórico no conciliados; no sumar saldos importados y movimientos existentes. Identificar corte, fuente y diferencias por empresa/libro y documento con Contabilidad. |
| Alta | FEL real no disponible en la evidencia: proveedor mock no certifica. Contratos INFILE, incertidumbre/reintentos y decisiones fiscales requieren confirmación. |
| Alta | #581 cambia emisión y requiere SQL coordinado; head actual difiere del documentado. Auditar exactamente `f18d3062…`, no tratarlo como fusionado ni aplicarlo aquí. |
| Media | Acceso por empresa/módulo no demuestra segregación individual por entidad; validar política y roles efectivos antes de ampliar lectores o escritores. |
| Media | H-01 y H-02 corregidos en main; las pruebas históricas de H-02 no validaron MVCC real. No reabrirlos como código ausente ni afirmar cierre operativo. |
| Media | Los reportes de CxC/CxP son saldos actuales; usar fecha de emisión/documento como edad no determina mora o saldos históricos. |
| Media | PriceSmart tiene trabajo activo #705–#708, TMS #599/#600 y Canecas #650; #581 toca facturación/CxC. Este PR solo agrega documentación, pero cualquier trabajo posterior sobre auth, TMS, facturación o esquemas compartidos exige revisar heads y diffs vigentes. La búsqueda de PR abiertos es una instantánea, no un bloqueo de ramas. |

## Verificación y límites

Se inspeccionaron documentos históricos, nombres y contenido de código central, pruebas, SQL versionado, metadatos y archivos modificados de los diez PR; no se auditó exhaustivamente cada línea ni se verificaron datos productivos. La auditoría histórica advierte que no se dispone del código fuente Milenium; inferencias deben confirmarse con responsables. Las pruebas históricas de los PR son evidencia de sus autores, no ejecuciones de esta revisión.

Ejecución actual sin base de datos: `node ../node_modules/vitest/vitest.mjs run src/lib/contabilidad/cxp/mil-cxp07-h01.test.ts src/lib/contabilidad/cxp/mil-cxp08-instantanea.test.ts src/lib/contabilidad/bancos.test.ts src/lib/fel/dominio.test.ts --no-file-parallelism --reporter=dot` → **4 archivos, 130 pruebas aprobadas**. No se ejecutaron laboratorios SQL ni pruebas de navegador o despliegue. No se modificaron PriceSmart, código funcional, migraciones ni ramas ajenas.
