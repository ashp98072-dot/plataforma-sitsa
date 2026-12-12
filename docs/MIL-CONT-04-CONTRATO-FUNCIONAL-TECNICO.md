# MIL-CONT-04 — contrato funcional y diseño técnico de Compras / CxP

**Estado: propuesta documental para auditoría, no autorización de implementación.** Las decisiones atribuidas a las áreas son las comunicadas por el usuario; las reglas concretas identificadas como propuestas requieren aprobación. La palabra «definitivo» identifica el objetivo de cierre, no significa que los puntos abiertos ya estén resueltos. No se han creado tablas, permisos o migraciones ni se ha ejecutado SQL productivo.

Base de código: main `f33ecfb9a00798a2f10bfb73183b942cf7401f59`. Consultados: #712 abierto Draft `7bfe5246ff0606a983368a4f010d3266445be459`, base main; #713 abierto Draft `5e000ffff7761a96579354528e0d4620b7fdf630`, base rama #712. Los contratos [03B](MIL-CONT-03B-AUDITORIA-TECNICA-RECEPCION.md) y [auditoría de recepción](MIL-CONT-03B-AUDITORIA-RECEPCION.md) describen el estado observado. Este documento **reemplaza las recomendaciones anteriores incompatibles**, especialmente cualquier lectura que exija recepción universal para factura manual o proponga que diferencias y correcciones deban asignarse necesariamente a personas distintas.

### Trazabilidad de observaciones de auditoría H-01 a H-05

Las cinco observaciones fueron suministradas por el usuario tras la publicación inicial de este contrato. Se incorporan sin repetir la auditoría anterior:

| Hallazgo | Tratamiento en este contrato | Estado |
| --- | --- | --- |
| H-01 Eventos | Confirmaciones parciales, rechazos, conformidades, correcciones y reversiones se conservan como eventos vinculados, sin sobrescribir evidencia anterior (§3, §7). | Modelo favorable comunicado; controles técnicos y política de conservación son propuesta por auditar. |
| H-02 Factura manual | Conservar registro manual sin exigir recepción universal; asociar facturas existentes sin duplicarlas ni consumir más del saldo disponible. Contemplar anticipos, desembolsos previos y servicios recurrentes (§5–6). | Decisión de negocio comunicada; reglas de casos pagados, fuentes y cálculo siguen pendientes. |
| H-03 Estado de PR | Ambos SHA enumerados arriba contienen el bloqueo 503 en el código auditado; detalle de CI e integración en la tabla siguiente. | Código y CI no demuestran integración ni funcionamiento productivo. |
| H-04 Identidad | Nombre declarado, usuario autenticado, fecha/hora de servidor y evidencia cuando exista son datos distintos (§1, §3). | Decisión comunicada; modalidad presencial y privacidad pendientes. |
| H-05 Correcciones | Misma persona responsable de diferencias/correcciones/reversiones, con facultades configurables, sin nombres fijos; conservar motivo, usuario, fecha, valores anteriores/posteriores y consecuencias sobre facturas y pagos (§4, §7). | Decisión comunicada; suplencias, límites y autoaprobación pendientes. |

Estado consultado el 2026-12-02: `main` sigue en `f33ecfb9a00798a2f10bfb73183b942cf7401f59`. [#712](https://github.com/ashp98072-dot/plataforma-sitsa/pull/712) está abierto en Draft, no integrado; el bloqueo 503 se verificó en su [código del SHA](https://github.com/ashp98072-dot/plataforma-sitsa/blob/7bfe5246ff0606a983368a4f010d3266445be459/src/lib/contabilidad/cxp/origen-compra-http.ts) y su [CI CxP](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46746869730), [PriceSmart](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46746870074) y [checks de instaladores](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46746869934) concluyeron aprobados. [#713](https://github.com/ashp98072-dot/plataforma-sitsa/pull/713) sigue abierto en Draft, base rama #712 y no integrado; el bloqueo 503 se verificó en su [código del SHA](https://github.com/ashp98072-dot/plataforma-sitsa/blob/5e000ffff7761a96579354528e0d4620b7fdf630/src/lib/contabilidad/cxp/origen-compra-http.ts) y sus [CI CxP/E2E](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46738631384) y [PriceSmart](https://github.com/ashp98072-dot/plataforma-sitsa/actions/runs/46738631422) fueron aprobados para esa ejecución histórica. La base de #713 cambió después de esa ejecución; su CI histórico **no certifica** el árbol reconciliado con el #712 actual. Ninguna de estas comprobaciones acredita despliegue o uso productivo.

## 1. Decisiones operativas confirmadas

1. No hay receptor o verificador fijo. El operador podrá declarar manualmente el nombre de quien recibe/verifica; el sistema registrará automáticamente usuario autenticado, fecha y hora. El nombre es una declaración, no identidad autenticada ni firma. El sistema no atribuirá la confirmación a una persona nombrada si no es el usuario autenticado.
2. Deben admitirse recepciones parciales y totales, rechazos y observaciones, y conformidades de servicios por período, porcentaje o avance con historial. Se podrán adjuntar documentos; no se exige universalmente constancia física.
3. Se mantiene el registro manual de factura CxP y el procedimiento de autorización de pago y comprobantes. La recepción **no es condición universal del registro manual**. Debe existir asociación posterior de una factura ya registrada con compras y recepciones, sin crear otra factura.
4. La misma persona responsable de correcciones y reversiones también autoriza diferencias. Sus facultades serán configurables, sin nombres codificados. **Esto no establece** que deba ser el mismo usuario creador ni aprueba autoaprobación o ausencia de controles; decisión de segregación y suplencias pendiente.
5. Autorización de compra, liberación de fondos, recepción/conformidad, registro de factura y autorización de pago son actos diferentes. Un acto no certifica que los demás ocurrieron.

## 2. Estados y flujo conceptual

```mermaid
flowchart LR
 A[Compra solicitada] --> B[Autorización de compra]
 B --> C[Recepción o conformidad: parcial, total o rechazo]
 B --> D[Liberación de fondos separada]
 E[Factura manual existente] --> F[Asociación explícita]
 C --> F
 B --> F
 F --> G[Factura y asignaciones conciliadas]
 G --> H[Autorización de pago y comprobantes]
 D -. anticipo posible, sin equivalencia automática .-> H
```

El diagrama no supone secuencia universal: una factura manual o desembolso puede preceder a la recepción. La recepción parcial/total es **proyección** de eventos vigentes respecto a una base aprobada; no cambia automáticamente `Pendiente/Autorizada/Rechazada` de la compra. Un rechazo registra motivo y cantidades o alcance rechazados, no crea disponibilidad recibida. La ausencia de evidencia adjunta no se considera falla universal; políticas particulares de documentación aún deben definirse.

## 3. Modelo de datos conceptual propuesto, sin DDL

| Concepto | Identidad y contenido | Reglas y dependencias |
| --- | --- | --- |
| Línea contractual | Referencia estable `(empresa, requerimiento, línea, versión)`; naturaleza bien/servicio; moneda, base de cantidad e importe, unidad de medida/hito/período cuando aplique. | Los datos actuales no acreditan estas bases. Los históricos sin dato permanecen desconocidos; regularización o vínculo a fuente externa requiere decisión expresa. `unidad_descripcion` de vehículo no es unidad de medida. |
| Evento de recepción/conformidad | ID, empresa y línea/version; `ACEPTAR`, `RECHAZAR`, `REVERTIR` o `CORREGIR`; cantidad/unidad o alcance de servicio, período, porcentaje o avance; nombre declarado; usuario autenticado; fecha efectiva y marca de servidor; observaciones y motivo cuando corresponda; clave/huella. | Historial append-only desde la aplicación, con referencias explícitas entre eventos. Políticas de usuarios con privilegios directos, conservación, backups, detección de alteraciones y auditoría son necesarias; no afirmar inmutabilidad absoluta por diseño. Una corrección registra evento nuevo, nunca reescribe historia. |
| Evidencia | Relación opcional entre evento y adjuntos existentes o referencia versionada, accesible por empresa, con integridad verificable y autoría de carga. | Confirmar cómo conservar versión/hash y acceso; la ruta de Compras existente no demuestra hash cargado ni aceptación del contenido. No convertir un adjunto en firma ni confirmación automáticamente. |
| Factura CxP | Reutilizar identidad y estado del documento manual o del núcleo #712 cuando esté integrado; no duplicar cabecera ni inventar una factura por cada línea. | UNIQUE documental actual por empresa/proveedor/serie/número en todos los estados. El flujo manual conserva su comportamiento; asociación se hace sobre factura existente con autorización propia. |
| Asignación factura–compra–evento | Relación N:M versionada entre una factura y una o varias líneas/eventos/períodos/hitos, con empresa, entidad fiscal, proveedor, moneda, cantidad, base/IVA/importes cuando se apruebe, estado y referencias de reverso. | FKs/índices compuestos y unicidad por operación; identidad y saldos se revalidan bajo bloqueo. No confundir con `cxp_pago_aplicaciones`, que relaciona pago y factura. |
| Diferencia y decisión | Evento con comparación de bases, clases de diferencia, motivo, usuario autenticado, fecha/hora, versión y valores anteriores y posteriores; referencias y consecuencias sobre facturas, asignaciones y pagos. | El mismo responsable funcional tendrá facultades configurables de diferencias, correcciones y reversiones. No hay tolerancia automática aprobada. Una corrección de datos relevantes invalida aprobación anterior y requiere nueva decisión, salvo política posterior aprobada. |
| Anticipo/desembolso | Referencia verificable al acto/fuente de fondos existente o, si se aprueba, registro propio de anticipo con proveedor/empresa/entidad/moneda, monto, comprobante, autorización, estado, saldo y aplicaciones/reversiones. | Origen, contabilización y titularidad aún no decididos. No duplicar desembolso de fondos ni crear factura ficticia; `cxp_pagos` actual exige aplicación a factura, por lo que no prueba soporte para anticipo sin factura. La aplicación a factura futura requiere contrato y conciliación separados. |

La firma digital no es obligatoria por la decisión recibida. Si una operación requiere firma o un adjunto según política futura, deberá definirse expresamente el supuesto, el tipo de evidencia, conservación y revocación. No inferir autorización individual por libro desde `cont_entidad_usuarios`: su reutilización solo es candidata tras ratificación verificable de cada asignación y diseño aceptado.

## 4. Responsabilidades y permisos propuestos

| Acción | Propuesta configurable por empresa/ámbito | Restricciones |
| --- | --- | --- |
| Ver compra y evidencia | Lectura Compras más ámbito empresarial y acceso al documento. | No exponer datos entre empresas; visibilidad fiscal y documental deben acordarse. |
| Registrar recepción, rechazo o servicio | Acción de confirmar recepción/conformidad específica para quien actúa; receptor físico se declara por operación. | Revalidar usuario activo y acceso; no implicar autoridad de compra o pago; no codificar responsables fijos. Modalidad presencial y asignación de permisos pendiente. |
| Asociar o registrar factura derivada | Permisos vigentes de Compras y CxP, facultad de asociación que se apruebe y autorización individual de entidad fiscal vigente. | No convertir selección de entidad en autorización. Factura manual sigue disponible con sus guardas y reglas propias. |
| Autorizar diferencias, corregir y revertir | Perfil/facultades configurables para la misma persona responsable de estos tres actos, conforme a decisión comunicada. | Modelar capacidades separables para revocación y suplencia, con una política que las otorgue a la persona designada; no inventar el nombre. Decidir autoaprobación, límites y sustitución. |
| Liberar fondos, autorizar pago y comprobantes | Guardas y procedimiento existentes, sin sustitución automática. | Confirmar con Tesorería reglas de permisos y contabilización; asociación o recepción no autoriza desembolso. |
| Administrar autorización de entidad | Administración y responsables aprobados posteriormente. | Ratificación explícita auditable, vigencia, revocación y política Admin pendientes; sin concesión automática basada en filas legadas. |

Las facultades anteriores son propuestas, no cambios autorizados a `usuario_modulo` ni a roles existentes. No confundir al usuario autenticado con el nombre declarado del receptor. Datos personales de evidencia requieren política de acceso y retención.

## 5. Reglas de saldo y convivencia de facturas

Para una unidad de control acordada, propuesta inicial: `aceptado_vigente = aceptaciones - reversos válidos`; `disponible = aceptado_vigente - asignaciones vigentes`. Aplicar decimal exacto y locks a cada fuente y al documento. Rechazos no suman. Para bienes se acuerdan cantidad y unidad; para servicios por período/hito o porcentaje se acuerdan base contractual, moneda, solapamientos, redondeo y si porcentaje es incremental o acumulado. Sin base verificable no se calcula automáticamente saldo facturable.

**Factura ya registrada manualmente:** buscar por identidad normalizada dentro del ámbito permitido; mostrar solo datos autorizados; elegir factura existente, línea/eventos y distribución explícita; validar proveedor, empresa, entidad fiscal, estado, versión y saldos; insertar asociaciones y auditoría en una transacción. No volver a llamar creación de factura. Reintento idéntico devuelve asociación previa; clave igual con contenido diferente produce conflicto. Si la factura está pagada, anulada, pertenece a otra entidad, no tiene recepción o presenta diferencia, no suponer rechazo universal ni autorización automática: ver decisión pendiente en §9. Hasta definir política, mantener bloqueada la **asociación** de esos casos, sin impedir el registro manual ni modificar pagos.

**Factura derivada nueva:** si se aprueba habilitarla, usar el núcleo transaccional de #712 después de integrarse, crear factura y asociaciones una vez con guardas y autorización individual; revalidar eventos, versiones, claves y saldos al confirmar. La existencia de una factura manual coincidente produce conflicto genérico y ruta de asociación, no una segunda factura. Un registro manual aislado no consume automáticamente saldo de Compras. Evitar afirmar control global de exceso mientras facturas manuales no asociadas u orígenes externos no se concilien; conservar una cola de revisión y evitar inventar una asociación por coincidencia de nombre o monto.

Para consolidación y facturas parciales, la restricción actual de factura por línea de Compras, si está instalada, puede entrar en conflicto con repetir identidad documental en varias líneas. Comprobar esquema y contratos antes de proponer cambio; no debilitar UNIQUE CxP ni cambiar índices de Compras sin diseño, preflight y aprobación. Liberar asignaciones solo mediante corrección/reverso auditable, no por borrar una fila o cambiar estado de origen.

## 6. Anticipos y desembolsos previos

La liberación o desembolso de fondos puede preceder a recepción y factura; no se deduce que sea un pago de una factura. Inventariar primero si la fuente es fondos/tesorería, anticipo a proveedor u otra operación y su identidad verificable. Mantener fuente única, referencia al comprobante y actor que autorizó; no registrar un segundo desembolso en CxP por haber importado una referencia. La cuenta fiscal de anticipo no implementa por sí sola saldo/aplicación de anticipos, y el flujo CxP actual exige aplicaciones positivas a facturas.

**Contrato candidato** sujeto a Contabilidad/Tesorería: saldo de anticipo `desembolsado válido - aplicaciones vigentes - devoluciones válidas`; aplicación a una factura se limita al saldo del anticipo y al saldo aplicable de factura, con moneda/proveedor/empresa/entidad compatibles, clave idempotente y trazabilidad al comprobante. Una aprobación de fondos no sustituye confirmación bancaria, autorización de pago ni conformidad. No emitir pólizas automáticas ni deducir impuestos sin reglas aprobadas. Identidad de la fuente, contabilización, impuestos, reembolso, retenciones, moneda y coexistencia con `cxp_pagos` siguen pendientes; mientras tanto, solo referencia informativa o conciliación manual según procedimiento vigente, sin registrar aplicaciones automáticas.

## 7. Diferencias, correcciones, reversos y pagos

Comparar compra, recepción y factura solo cuando concepto, unidad, moneda y base sean comparables; registrar valores y versión utilizados. La persona funcional designada autoriza diferencias y también correcciones/reversiones mediante facultades configurables. Conservar motivo, usuario autenticado y fecha/hora del servidor, valores anteriores y posteriores y consecuencias o bloqueos sobre facturas, asignaciones y pagos asociados; un rechazo o ausencia de efecto también debe quedar identificable. Ningún umbral automático está aprobado. Si cambia el origen o monto, invalidar decisión previa y requerir evaluación nueva.

| Situación | Tratamiento de diseño seguro mientras falta política operativa |
| --- | --- |
| Error en recepción sin factura asociada | Evento de corrección o reverso con motivo; recalcular disponibilidad bajo bloqueo; no alterar historia. |
| Recepción asociada a factura sin pagos | No reducir por debajo de lo asignado automáticamente; presentar dependencia y solicitar corrección autorizada de asignación/factura según política. Mantener todo consistente en transacción o detener. |
| Factura con pagos vigentes | No anular, alterar importes, liberar origen ni reversar automáticamente pagos. El flujo existente rechaza anulación con pagos aplicados; Tesorería/Contabilidad deben decidir secuencia permitida, comprobantes y tratamiento de reverso de pago. |
| Diferencia autorizada y datos cambiados | Aprobación anterior obsoleta; bloquear nueva asignación hasta revalidar. Mantener el historial de ambas decisiones. |
| Anticipo o desembolso asociado | No anular ni duplicar automáticamente la operación de origen; congelar aplicación y solicitar conciliación específica. |
| Factura anulada o reemitida | Conservar reserva de identidad de documento vigente y trazabilidad; notas de crédito/reemisión requieren reglas fiscales separadas. |

La operación exacta para corregir una factura ya pagada o modificar una diferencia ya aplicada está **pendiente** de aprobación. No se propone ocultar, eliminar o reescribir eventos históricos; registrar una observación no modifica saldo.

## 8. Transacciones, concurrencia e integridad

Registro de evento: validar sesión, empresa, acción y línea; en una conexión bloquear la línea y sus controles acumulados en orden estable, verificar versión y disponibilidad contractual, reservar clave/huella, registrar evento y auditoría, confirmar una vez. Asociación: bloquear en orden canónico clave, factura, líneas y eventos/contrato; validar entidad fiscal y acciones vigentes, documento existente y saldos; registrar asignaciones, decisión de diferencia cuando aplique y auditoría en la misma transacción. Creación derivada podría invocar `conTransaccionFactura` y `registrarFacturaTx` de #712 dentro de su contrato, sin transacción anidada ni wrapper manual; revisar nuevamente el código integrado. Una falla de auditoría o asignación revierte todo; tras pérdida de respuesta posterior a commit, consultar por clave antes de reintentar.

Autorización, revocación, corrección y pago concurrentes deben participar en el mismo protocolo de bloqueo/versionado o se mantiene una ventana de carrera. READ-COMMITTED por sí solo no garantiza invariantes de suma. Definir orden global entre facturas, pagos, líneas y decisiones para evitar deadlocks; cuando el motor reporte conflicto transitorio, mostrar conflicto o repetir solo una operación idempotente según política probada, sin ocultar fallos. Archivos y base no comparten commit: preparar evidencia y diseñar compensación, retención y reconciliación sin afirmar atomicidad filesystem/SQL.

## 9. Decisiones pendientes y dueños sugeridos

| Pendiente | Responsable sugerido | Implicación si no se decide |
| --- | --- | --- |
| Qué usuarios pueden confirmar por empresa/operación, suplencias, autoaprobación y asignación de facultades compartidas | Compras, Operaciones, Seguridad | No habilitar confirmación/decisión; nombre declarado nunca otorga permisos. |
| Nombre declarado libre, datos mínimos, privacidad y casos sin usuario para receptor físico | Operaciones, Seguridad | No asumir identidad de la persona externa ni firma; definir operador autenticado. |
| Base de cantidad, unidad, períodos/hitos/porcentajes, redondeo, cambios de contrato y rechazo mixto | Compras, Bodega, Contabilidad | Sin saldo facturable automático; evitar derivar datos de texto. |
| Asociación de factura sin recepción, pagada o anulada; correcciones con pagos; límites de diferencias | Contabilidad, Tesorería | Mantener asociación de casos ambiguos bloqueada; factura manual y pagos vigentes siguen su procedimiento. |
| Anticipos: fuente, destino, identidad de comprobante, impuestos, reembolso, moneda y relación con fondos/CxP | Tesorería, Contabilidad | Sin aplicación ni contabilización automática; no duplicar desembolso. |
| Fuente externa de recepción y cobertura histórica de Bodega | Compras, Bodega | No duplicar captura hasta verificar fuente; sin inferir un historial completo. |
| Autorización individual fiscal, ratificación legada, Admin, revocación y compatibilidad #555 | Seguridad, Contabilidad | Mantener bloqueado el flujo derivado sin afectar permisos existentes. |
| Reglas de retención y cuándo evidencia/firmas son obligatorias | Operaciones, Contabilidad, Seguridad | No imponer requisito universal ni atribuir autenticación al nombre manual. |

## 10. Fases y aceptación con MariaDB 11.8.9

1. **Contrato y auditoría:** validar tabla de decisiones, ejemplos anonimizados, política de anticipos y convivencia manual. Aceptación: áreas firman reglas pendientes, auditoría independiente verifica documento; no hay código ni migraciones.
2. **Eventos y evidencia en Compras:** solo si se autoriza, diseñar DDL versionado y permisos; confirmar recepciones/conformidades y rechazos con usuario, nombre declarado y auditoría, sin modificar Canecas. Aceptación: parciales/total, servicio mensual/progreso, rechazo y corrección, doble solicitud, edición concurrente, tenant y fallos de auditoría en MariaDB 11.8.9 desechable; evidencia opcional y condicional probada.
3. **Asociación de facturas existentes:** construir sobre factura manual existente, sin nueva factura; manejar saldos y excepción aprobada. Aceptación: N:M, duplicados, cambio de origen, carreras por último saldo, factura manual independiente y comprobación de cero escrituras duplicadas; las condiciones de factura pagada/anulada requieren decisión antes de habilitar.
4. **Creación derivada y controles de entidad:** después de #712/#713 y ratificación fiscal, si se autoriza; factura/asignación/auditoría en una transacción. Aceptación: aislamiento, revocación entre previsualización y commit, bloqueo sin asignación, rollback ante fallo, reintento tras commit, pruebas DOM y navegador real, reglas de diferencias y no afectación del registro manual.
5. **Anticipos y correcciones complejas:** contrato aprobado de fuente y contabilización, no simular con factura. Aceptación: desembolso previo, conciliación, saldos de anticipo, pagos ya aplicados, reversos bloqueados o autorizados, doble aplicación y transacciones concurrentes.
6. **Preparación de instalación separada:** preflight explícito, backup restaurable, estimación de locks, compatibilidad hacia atrás, migración/postcheck y recuperación ensayados, CI del SHA final. Hostinger puede desplegar tras merge; ningún paso productivo o merge está autorizado por este documento.

Matriz transversal de pruebas: MariaDB real 11.8.9 con datos sintéticos y reportes obligatorios sin skips; dos transacciones independientes compitiendo por último saldo; usuario/empresa/entidad y roles; comprobantes/errores, fallo de auditoría y recuperación de archivos; importes y cantidades límites; períodos superpuestos; rechazo de daño; proveedor y moneda distintos; corrección con pago; auditoría/historial y acceso restringido; regresión de manual CxP, pago y Canecas. No se presentan estas pruebas futuras como ejecutadas.

**Validación de este documento:** lectura estática de repositorio y estados GitHub; se comprobará el diff y enlaces locales antes de publicación. Sin tests funcionales ni SQL. Solicitar auditoría independiente y confirmación de pendientes antes de iniciar implementación.
