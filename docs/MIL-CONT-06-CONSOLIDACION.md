# MIL-CONT-06 — consolidación parcial y medición

## Estado funcional consolidado de laboratorio

Esta matriz describe la evidencia sintética actual; no acredita equivalencia con Milenium ni preparación productiva. Las valoraciones históricas de abajo se conservan como referencia de su fecha.

| Capacidad | Estado | Evidencia y límites |
| --- | --- | --- |
| Partidas, Diario, Mayor y comprobación | Parcial | Registro y recuperación por sesión en el laboratorio; falta homologación y reversión contable integral. |
| Balance general y resultados | Parcial | Estados provisionales con clasificación persistente y control de cuadre; políticas definitivas y homologación pendientes. |
| Períodos | Parcial | Apertura, cierre y reapertura con dos usuarios ensayados mediante `scripts/ci/mil-cont06/periodos-navegador-local.mjs`; no acredita cierre definitivo. |
| Saldos iniciales e importación histórica | Parcial | Apertura de un libro vacío e importación de partidas sintéticas con vista previa, controles de período, detección de duplicados y pruebas de rollback; falta conciliación con el origen y política de corte. |
| Vistas previas y recuperación de importación | Implementado en laboratorio | Vista persistida por actor, sesión, empresa, entidad, tipo y documento; confirmación recuperable y pruebas locales de concurrencia. Falta ejecución integrada de estas pruebas en CI y homologación con Milenium. |
| Anticipos y notas de crédito CxC y CxP | Parcial | Anticipos sintéticos CxC y CxP: registro, aplicación y reversión con autorización individual, moneda explícita y saldo separado del efectivo. CxP ensayado localmente con pagos concurrentes, rollback posterior a escritura y recorrido visual; reportes de cartera CxP y CI de anticipos pendientes. Antigüedad CxC, Facturación, reportes de viajes y notas de crédito pendientes. No genera pólizas ni acredita equivalencia. |
| Cartera histórica a una fecha de corte | Pendiente | Las antigüedades existentes utilizan saldos actuales; no reconstruyen el saldo histórico ni incluyen anticipos y notas. |

| Bancos y conciliación | Parcial | Persistencia y reversión exclusivamente sintéticas, con pruebas locales de aislamiento y concurrencia; sin conexión bancaria ni conciliación definitiva. |

Seguimiento de anticipos: ANT-08 parcial: la antigüedad CxC muestra anticipos vigentes separados de cobros, pero sigue usando saldos actuales y no reconstruye el corte histórico. ANT-09 pendiente: Facturación y reportes de viajes. ANT-10 ensayado localmente: fallo inyectado después de insertar aplicación y auditoría CxC, con rollback de ambas. ANT-11 pendiente: permisos SQL heredados. ANT-12 parcial: carreras ensayadas, faltan actores y casos adicionales. ANT-13 pendiente: pruebas de anticipos aún no integradas en CI. ANT-14 a ANT-19 pendientes: cartera CxP, integridad referencial, referencias y collation, recuperación ligada a sesión y verificaciones de permisos; no se atribuye un código individual a cada hallazgo sin su correspondencia auditada.

MIL-CONT-07A.3, avance parcial: la antigüedad CxC fija REPEATABLE READ para leer filas y totales en una instantánea. En MariaDB 11.8.9 sintética se ejecutaron las pruebas locales de anticipos CxC y CxP, incluido el rollback posterior a escritura y las carreras ya existentes; no demuestran concurrencia entre actores independientes. Las regresiones puras seleccionadas pasaron (48 pruebas). La prueba Playwright CxP no llegó al recorrido: el servidor local devolvió 500 al compilar por la resolución de Next a través de la unión de node_modules entre unidades. No se acredita evidencia visual nueva. Facturación, viajes, cartera CxP, permisos efectivos, aislamiento adicional y CI siguen pendientes de implementación o verificación específica.

Continuación 07A.3: el listado y detalle de Facturación muestran por factura el anticipo vigente separado de lo cobrado, y lo descuentan del saldo actual en la misma moneda. No se actualizó el resumen agregado de Facturación ni el reporte de viajes. Se ensayó una carrera CxC entre aplicación y cobro con dos actores, además del rechazo de anulación con aplicación activa en CxC y CxP. El esquema local mínimo necesitó las columnas opcionales documentadas en `sql/mil-cont07a3-facturas-columnas-prueba.sql`; no es una migración productiva. Sigue pendiente una demostración visual del árbol modificado y una prueba equivalente de actores distintos en CxP.

| Hallazgo | Estado y límite |
| --- | --- |
| ANT-08 | Parcial: antigüedad CxC actual; saldo histórico pendiente. |
| ANT-09 | Parcial: listado y detalle de Facturación; resumen y viajes pendientes. |
| ANT-10 | Ensayado en CxC: fallo posterior a aplicación y auditoría con rollback de ambas. |
| ANT-11 | Pendiente: revisar y reducir permisos SQL efectivos heredados y probar denegaciones. |
| ANT-12 | Parcial: carrera CxC con dos actores; ampliar a CxP, aislamiento y otros casos. |
| ANT-13 | Pendiente: ejecutar pruebas específicas de anticipos en CI con MariaDB 11.8.9. |
| ANT-14 | Pendiente: cartera CxP; definir presentación por moneda sin mezclar GTQ y USD. |
| ANT-15 a ANT-19 | Pendientes: integridad por proveedor, referencias y collation, recuperación ligada a sesión y permisos. La correspondencia individual de estos identificadores no está acreditada y no se inventa. |

MIL-CONT-07A.3B: el resumen de facturas emitidas presenta totales actuales por moneda, con cobros y anticipos separados. El valor global de viajes pendientes se retiró porque no distinguía monedas; el contador permanece. Las vistas de viajes y cartera CxP todavía no descuentan anticipos de forma consistente y no deben tomarse como conciliadas con este resumen. ANT-20: el panel de Facturación dice «Factura liquidada». ANT-21: su aviso de anulación menciona pagos, cobros y anticipos; falta revisar las demás pantallas. ANT-22 pendiente: la prueba del detalle completo no pudo ejecutarse porque el esquema sintético existente no contiene `fact_factura_viajes`. ANT-23 pendiente: faltan carreras entre anulación y aplicación en ambas carteras. Se conserva el bloqueo de Playwright por la unión de dependencias entre unidades.

MIL-CONT-07A.3B.2, avance parcial: en el listado y detalle CxC la moneda desconocida se presenta como «SIN MONEDA», igual que en el resumen (ANT-25 parcial: falta prueba real del detalle). El contador de facturas emitidas se deriva de los mismos grupos por moneda que los importes del resumen (ANT-26: misma consulta para esos datos; el contador de viajes es independiente). MariaDB sintética verificó el caso CxP de Q1,200, Q200 pagados y Q500 aplicados en listado y detalle, y el saldo Q1,000 tras reversión. Cartera, antigüedad, exportaciones y moneda CxP aún requieren integración, por lo que este caso no acredita consistencia integral. ANT-24 pendiente de unificar filtros de todos los lectores y transacciones; ANT-27 pendiente: tres errores existentes de React en `facturacion-client.tsx`. ANT-09, ANT-22, ANT-23 y los hallazgos de seguridad permanecen abiertos. No se han ejecutado las pruebas visuales bloqueadas.

MIL-CONT-07A.3B.3, ANT-14 parcial: cartera y antigüedad consultan una moneda a la vez, muestran pagos y anticipos vigentes separados y exportan el mismo saldo actual. En MariaDB sintética se verificó el caso Q1,200 − Q200 − Q500 = Q500 y Q1,000 tras reversión, en listado, detalle, cartera, antigüedad y exportaciones; también GTQ, USD y documentos sin moneda, subtotales y aislamiento de empresa y entidad. La moneda acreditada usada por estos informes procede de la tabla exclusiva del laboratorio; fuera de él se informa como desconocida. El pago ordinario no registra moneda ni tipo de cambio propios, y el listado y detalle de facturas todavía no muestran la moneda acreditada. Falta resolver y auditar esos límites antes de cerrar ANT-14 y acreditar la consistencia monetaria integral. Los demás hallazgos permanecen abiertos según sus registros anteriores.

MIL-CONT-07A.3B.4: el listado y el detalle de facturas consultan la misma moneda acreditada de laboratorio que cartera y antigüedad, con aislamiento por empresa y entidad; sin acreditación se informa SIN_MONEDA. El recorrido sintético verifica GTQ, USD y ausencia de moneda, aplicaciones, reversión y ambos Excel. Este cierre funcional se limita al laboratorio: los saldos son actuales y la fecha de corte no reconstruye saldos históricos.

**Limitación monetaria de pagos ordinarios para producción:** `cxp_facturas` no registra moneda documental; `cxp_factura_moneda_lab` es una acreditación exclusiva del laboratorio. `cxp_pagos.monto_total` y `cxp_pago_aplicaciones.monto` registran importes, pero no identifican la moneda del desembolso ni un tipo de cambio. Por ello no se puede demostrar que los importes aplicados correspondan a la moneda del documento ni determinar diferencias cambiarias; agruparlos por la moneda documental no acredita la moneda del efectivo. Antes de habilitar un modelo monetario completo se necesita identificar y acreditar por separado moneda e importe del documento, moneda e importe desembolsado, importe aplicado en moneda documental, tipo de cambio y su fuente y fecha, reglas aprobadas de precisión y redondeo, y tratamiento aprobado de diferencias cambiarias. También se requieren validaciones, auditoría y una estrategia de conciliación de históricos sustentada en evidencia. No se establece aquí una conversión ni una política contable o fiscal definitiva, y no se modifican registros históricos.

MIL-CONT-07A.3B.5: ANT-28 pendiente: utilizar una instantánea consistente para factura, pagos y anticipos en listado y detalle CxP. ANT-29 pendiente: completar el modelo monetario de pagos ordinarios y proteger las aplicaciones entre monedas incompatibles. ANT-30 pendiente: mostrar anticipos aplicados en el formulario de pagos CxP. Estos hallazgos no se resuelven en esta entrega y se conservan los registros ANT-08 a ANT-27.

Avance parcial 07A.3B.5: el resumen de Facturación vuelve a mostrar el importe de viajes elegibles por moneda de tarifa acreditada, con categoría separada para moneda desconocida. El criterio existente de elegibilidad solo admite GTQ o moneda no informada, por lo que este indicador no representa todos los viajes USD. La prueba local del detalle usa tablas temporales basadas en las definiciones FACT-1 y FACT-2; prueba una factura con dos viajes y sus saldos antes y después de revertir el anticipo, además de detalles USD y sin moneda. ANT-22 queda parcialmente verificado: falta incluir antigüedad, CxC y reportes de viajes en el mismo recorrido multiviaje. ANT-09 continúa abierto: los reportes TMS todavía no descuentan anticipos ni separan sus agregados por moneda; no deben utilizarse para conciliar estos saldos.

Avance parcial 07A.3B.6: se añadió un lector financiero por planes que verifica el laboratorio antes de leer anticipos, limita la empresa y permite filtrar por entidad, deduplica por factura y agrupa monedas sin distribuir pagos o anticipos entre viajes. La prueba local reutiliza una transacción externa para comprobar listado, detalle, resumen, CxC, antigüedad y este lector con dos viajes, antes y después de la reversión; esa sustitución del control transaccional no prueba concurrencia ni la instantánea propia de antigüedad. El lector aún no está conectado al reporte TMS, sus filtros, KPI, interfaz ni exportaciones, por lo que ANT-09 y ANT-22 permanecen abiertos. La elegibilidad USD se rechaza deliberadamente en FACT-2, porque el tratamiento contable de IVA, tipo de cambio y documento en moneda extranjera sigue sin definirse; no se modificó esa regla. La autorización fiscal individual no se ejercita en la prueba de lecturas con inserciones directas.

Avance parcial 07A.3B.7: ANT-31 sigue abierto para API, KPI y exportaciones. El lector exige en laboratorio actor y entidad, permiso CxC y autorización fiscal vigente dentro de su transacción; se ensayan denegaciones por empresa, entidad y revocación con una fixture transaccional. ANT-32 sigue abierto para interfaz y exportaciones: los totales calculados corresponden a facturas completas vinculadas a los viajes filtrados, y una factura compartida puede aparecer en distintos conjuntos, cuyos subtotales no son necesariamente aditivos. ANT-33 sigue abierto para la integración de filtros completos y rendimiento: el lector procesa lotes de 500, deduplica facturas entre lotes y rechaza más de 20000 planes sin truncar. No se acredita concurrencia ni autorización de las rutas TMS; ANT-09 y ANT-22 permanecen abiertos hasta integrar y probar todo el recorrido real.

Las vistas previas de importación sintética caducan 30 minutos después de crearse y no pueden confirmarse después de su vencimiento. Los registros caducados se conservan actualmente sin purga automática. Las confirmaciones se conservan sin vencimiento para permitir la recuperación idempotente; su recuperación exige el mismo actor, sesión, empresa, entidad, tipo y documento, además de permisos vigentes. No existe todavía una política de eliminación de estos registros ni evidencia de revocación de sesiones en tránsito.


Base fijada: `8266dac0c7656b0e60a2fd39d9b251465f2b7bbf`. El árbol reúne los SHA auditados MIL-CONT-04 `34746f1898aa4055fc6fc03c7eab2a37258bc3a4`, 05A `3977879456f7b2fc066444b65cec349f15a39def`, 05B `99af40af04d3e7b5e8fd48ae328d63b60d5ce011`, 05C `1b62ca0c9db7b46ef4cb9ab6cd6cb3699665c8a0` y 05D `70205d31ee365fd2a8d69d2ae493f4a620563c68`. MIL-CONT-05 está incluido mediante 05A. No hubo conflictos de merge. El propietario comunicó el dictamen independiente de 05D: apto técnico para consolidación en laboratorio, con CI 47160774941 aprobado y las limitaciones documentadas.

El laboratorio de recepción permanece congelado y su DDL es candidato sintético; la conciliación bancaria también es un núcleo sintético sin persistencia productiva. Sus capturas no son una demostración operativa integrada. Los informes por fase y sus CI históricos acreditan únicamente el SHA y el alcance ensayados; los CI de esta rama se deben comprobar por separado. No se modificaron PriceSmart, las ramas auditadas ni sus laboratorios archivados.

## Matriz de avance: evidencia y dependencias

La importancia propuesta es alta (A) o media (M), sin ponderación numérica aprobada. «Código» indica presencia en el árbol, no instalación ni autorización productiva. Los ensayos históricos no acreditan equivalencia con Milenium. La situación del esquema real no se ha comprobado en esta fase.

| Capacidad requerida | Importancia | Código y pruebas disponibles | Integración, migración y trabajo pendiente |
| --- | --- | --- | --- |
| Catálogo, empresa y entidad fiscal | A | `src/lib/contabilidad/`, contratos y pruebas existentes. | Verificar catálogo real, entidades, segregación y autorización individual; migraciones y equivalencia sin acreditar aquí. |
| Partidas manuales y partida doble | A | `asientos.ts`, pruebas de captura y cuadre; 05B. | Validar cuentas y cortes con Contabilidad; no se autoriza contabilización automática. |
| Diario, Mayor y comprobación | A | `reportes/`, pruebas y navegador sintético de 05B. | Pendiente ejecución sobre el árbol consolidado y comparación con muestras aprobadas de Milenium. |
| Balance general y resultados | A | Balance de comprobación presente; 05B no acredita estados financieros definitivos. | Ratificar clasificación, cierre, presentación y homologación; no contar comprobación como balance general. |
| CxP y pagos | A | `cxp/`, 05A y pruebas sintéticas de saldos, ISR, concurrencia y reversos. | Registrar F05A-01 a 03: desconexión real en commit, usuario no Admin y preflight exacto. Pago administrativo no equivale a banco ni póliza. |
| CxC, ventas y cobros | A | Servicios existentes en main; 05D auditado incorporado. | Homologar vencimientos, notas, FEL y fuentes de saldos; validar conjuntamente en el árbol final. No hay conexión FEL. |
| Bancos y conciliación | A | Catálogo y Mayor existentes; 05C ofrece comparación sintética. | La coincidencia no es conciliación; faltan contrato bancario, persistencia, permisos, confirmación y homologación. |
| Compras y recepción | A | Compras existente y laboratorio 04 bloqueado. | Permisos, base contractual y revocación requieren ratificación; sin escritura productiva ni puente automático a CxP. |
| Anticipos y desembolsos | A | Contratos y configuración parciales. | Definir contabilización, aplicación, reverso y conciliación sin facturas ficticias. |
| Períodos, cierres y aperturas | A | `periodos.ts`, diagnósticos y controles existentes. | No se acreditó cierre definitivo, apertura, migraciones aplicadas ni equivalencia. |
| Exportaciones y reportes fiscales | A | Exportaciones de reportes probadas en 05B; otros reportes requieren inventario puntual. | Homologar formatos, fiscales, datos y precisión; no asumir aceptación tributaria. |
| Saldos iniciales e históricos | A | Lecturas y documentación de migraciones. | Definir corte, fuentes, carga, conciliación por empresa y prevención de doble conteo. |
| Seguridad, auditoría y trazabilidad | A | Guardas y auditoría existentes; pruebas sintéticas por módulo. | Validar permisos efectivos y autorización fiscal, revocaciones, segregación, preflight y visibilidad real. |
| Integración contable de SKAS | M | Captura manual de partidas; importador reutilizable no acreditado en revisión anterior. | SKAS permanece independiente; investigar procedimiento y formatos autorizados sin conectarse ni asumir API. |

## Método de medición y límites

Para cada una de las cuatro métricas propuestas, el denominador debe ser la suma de pesos operativos aprobados de todas las capacidades realmente usadas. El numerador debe sumar peso × grado de cumplimiento acreditado por capacidad: desarrollo funcional, integración técnica, preparación productiva y equivalencia con Milenium se evalúan por separado. Un prototipo o documento no acredita funcionalidad productiva; una prueba aislada no acredita integración ni equivalencia. El área no verificable es la suma de los pesos sin evidencia suficiente dividida por el mismo denominador.

El propietario autorizó una medición **provisional de madurez técnica** con 14 grupos de igual peso y escala 0/25/50/75/100. La valoración siguiente aplica esa convención a los grupos completos; el juicio de cada fila puede cambiar con nueva evidencia. No mide equivalencia operativa, preparación productiva ni horas restantes. Los porcentajes de esas tres dimensiones siguen sin poder acreditarse con la información disponible.

| Grupo | Puntos | Justificación de la valoración preliminar |
| --- | ---: | --- |
| Catálogo, empresa y entidad fiscal | 75 | Código y controles existentes; falta validar autorización fiscal individual y estado real. |
| Partidas manuales y partida doble | 75 | Registro y cuadre implementados; faltan pruebas transversales completas y verificación operativa. |
| Diario, Mayor y comprobación | 100 | Funcionalidad principal y exactitud probadas en laboratorio 05B, no homologadas con Milenium. |
| Balance general y resultados | 0 | No se acreditó una implementación financiera completa con clasificación aprobada. |
| CxP y pagos | 75 | Facturas, aplicaciones, reversos y ensayos MariaDB; observaciones F05A-01 a 03 pendientes. |
| CxC, ventas y cobros | 75 | Cobros múltiples y regresiones 05D; faltan reglas, homologación y casos externos. |
| Bancos y conciliación | 50 | Catálogo y Mayor disponibles; conciliación únicamente sintética, sin persistencia productiva. |
| Compras y recepción | 50 | Compras existente; recepción preparada bloqueada, no validada como proceso operativo completo. |
| Anticipos y desembolsos | 25 | Hay preparación contable parcial, sin ciclo de anticipo acreditado. |
| Períodos, cierres y aperturas | 50 | Controles y diagnóstico presentes; cierre y apertura definitivos no acreditados. |
| Exportaciones y reportes fiscales | 50 | Exportaciones contables ensayadas; reportes fiscales y homologación pendientes. |
| Saldos iniciales e históricos | 25 | Diseño y lecturas parciales; carga y conciliación histórica sin acreditar. |
| Seguridad, auditoría y trazabilidad | 50 | Guardas y auditoría existentes; faltan autorización fiscal, revocación y segregación completas. |
| Integración contable de SKAS | 0 | No se conoce el mecanismo de origen ni se acreditó un importador. |

**Indicador: 700 / 14 = 50,0%**. La propuesta de 55,4% no incluye puntuaciones por grupo verificables en la evidencia recibida; esta valoración asigna cero a estados financieros definitivos e integración SKAS, y no considera completas conciliación, recepción o cierre. Un grupo con cero no prueba que no exista ningún componente útil. La evidencia específica y sus límites se encuentran en los informes 04 y 05A–05D; el alcance operativo y la paridad con Milenium siguen sin verificarse.

## Secuencia y estimación

1. Ejecutar nuevamente el CI sobre el árbol final con 05D auditado.
2. Revisar resultados de los CI de 04 y 05A–05C en esta rama; después construir pruebas con una misma base sintética y un recorrido compartido entre módulos. Las suites históricas aisladas no demuestran integración transversal.
3. Completar pruebas de CxP pendientes y seguridad, sin depender de recepción; acordar autorización fiscal y homologación de datos.
4. Con Contabilidad y Tesorería definir cierre y apertura, estados financieros, conciliación bancaria, anticipos, excepciones y trazabilidad de cada efecto económico. Evaluar migraciones y recuperación antes de cualquier autorización productiva.
5. Acordar extracción y comparación con Milenium, saldos de apertura, operación paralela y aceptación por empresa; definir la integración contable futura de SKAS sin sustituirlo.

No hay estimación de esfuerzo fiable en horas o fechas: faltan reglas, cantidad de empresas y datos, alcance fiscal, acceso a muestras y criterios de aceptación. Descomponer y estimar tras esas decisiones; los trabajos de pruebas y correcciones independientes pueden iniciarse mientras se obtienen. No se autoriza merge a main, despliegue ni SQL productivo.

Para planificar, dos tareas de alcance acotado pueden presupuestarse provisionalmente: extender el ensayo compartido con cuentas bancarias y lectura de Mayor (0,5–2 días de ingeniería), y preparar un recorrido compartido de factura CxP, pago y reverso con la migración versionada (2–5 días). Son rangos de trabajo efectivo para una persona familiarizada con el repositorio; incluyen prueba y corrección del arnés, no aprobaciones, políticas nuevas, compatibilidad productiva ni tiempos de espera de CI. Recalibrar con resultados reales. No extrapolarlos al esfuerzo total de sustitución.

## Visualización local ligera de evidencia

Sin levantar la aplicación ni conectar bases de datos, descargar el artefacto `mil-cont05d-navegador` del CI de la rama con `gh run download <ID_DEL_CI> -n mil-cont05d-navegador -D <DIRECTORIO_LOCAL>` y abrir sus PNG con un visor. Los artefactos `mil-cont05a-navegador`, `mil-cont05b-navegador`, `mil-cont05c-visual` y `mil-cont04-laboratorio` muestran sus propias pruebas sintéticas; las vistas 04 y 05C son prototipos, no operaciones habilitadas. Esto permite revisión visual offline, no es una sesión interactiva de la aplicación consolidada. Para una sesión local real aún se necesita una base desechable separada y una configuración que garantice ausencia de conexiones a producción; no se ha preparado ni verificado esa sesión.
