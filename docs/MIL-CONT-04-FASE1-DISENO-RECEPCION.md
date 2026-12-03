# MIL-CONT-04 — diseño detallado de fase 1: recepción y conformidad

**Estado: propuesta documental para auditoría.** La fase se limita a registrar hechos de recepción de bienes y conformidad de servicios en el flujo de Compras. No autoriza implementación, migraciones, permisos, merge, despliegue ni SQL productivo. El [contrato MIL-CONT-04](MIL-CONT-04-CONTRATO-FUNCIONAL-TECNICO.md) y su trazabilidad H-01–H-05 conservan las decisiones y límites; prevalece la decisión comunicada frente a propuestas que aún requieren aprobación.

GitHub informa #712 integrado con head auditado `7bfe5246ff0606a983368a4f010d3266445be459` y merge a main `9d61de3afce835a662ee41207ec26fa75fa1df84`; el despliegue de ese commit aún no se ha confirmado en esta revisión. #713 permanece Draft en `5e000ffff7761a96579354528e0d4620b7fdf630`: su reconciliación y CI dependen de ese despliegue confirmado. Un merge o un CI aprobado no demuestran despliegue.

## Decisiones incorporadas y límites de la fase

Compras, Bodega, Operaciones y Contabilidad comunicaron que no hay receptor fijo; el nombre del responsable de recibir/verificar puede capturarse manualmente. El sistema debe guardar por operación usuario autenticado y fecha/hora del servidor; el nombre declarado no acredita identidad autenticada ni firma. Admitir recepción parcial/total, rechazos, observaciones y conformidad de servicios por período, porcentaje o avance, conservando historia. Los adjuntos son posibles, sin requisito universal de constancia física. La misma persona responsable de correcciones y reversiones también autoriza diferencias, mediante facultades configurables sin nombres fijos.

La fase 1 **no registra ni asocia facturas, no administra anticipos, no aprueba pagos, no libera fondos y no modifica inventarios**. El registro manual CxP sigue su procedimiento vigente y no exige universalmente recepción. No se afirma que una compra autorizada esté recibida ni que un servicio confirmado sea facturable. Capturar un porcentaje como dato declarado puede diseñarse sin calcular porcentaje disponible: escala, base, redondeo y límites siguen pendientes y no se habilita facturación basada en él.

## Flujo propuesto dentro de Compras

```mermaid
flowchart LR
 A[Detalle de requerimiento autorizado] --> B[Elegir línea y clase de hecho]
 B --> C[Nombre declarado y observaciones]
 C --> D[Bien: aceptación o rechazo]
 C --> E[Servicio: conformidad o rechazo]
 D --> F[Revisar y confirmar]
 E --> F
 F --> G[Evento y auditoría en transacción]
 G --> H[Historial por línea]
 H --> I[Corrección o reverso autorizado]
```

La confirmación de compra sigue en su ruta actual y es un acto distinto. El acceso de fase 1 se ubicaría en el detalle existente de requerimiento y línea, reutilizando componentes de presentación, sin crear módulo ni inventario paralelo. Compras usa actualmente los estados Pendiente/Autorizada/Rechazada ([esquema](../src/lib/compras/requerimiento-schema.ts#L5)); la fase no cambia esos estados. Requerir línea de compra autorizada para nuevos eventos es una **propuesta conservadora**, pendiente de ratificar para excepciones y evidencia histórica. No reinterpretar un registro anterior como confirmado de oficio.

## Contrato de interacción propuesto

| Paso | Datos y validación | Pendiente o límite |
| --- | --- | --- |
| Seleccionar | Empresa de sesión, requerimiento y línea existentes; identificar naturaleza bien/servicio en la operación. | Las líneas actuales no tienen tipo, cantidad contractual ni unidad de medida estructurados ([esquema](../src/lib/compras/requerimiento-schema.ts#L25)); decidir fuente y tratamiento de históricos. `unidad_descripcion` se refiere al vehículo, no a unidad de medida. |
| Declarar | Nombre ingresado por el usuario, observaciones y, cuando aplique, cantidad y unidad o descripción de alcance/período/avance. El usuario autenticado y hora del servidor no se aceptan del cliente. | Reglas de longitud, caracteres, correcciones de nombre y fecha efectiva requieren acuerdo. Nombre libre no es firma ni identidad verificada. |
| Rechazar | Motivo obligatorio propuesto, con descripción y, si procede, cantidad o alcance rechazados. Un rechazo no incrementa la aceptación ni mueve inventario. | La práctica de rechazar bienes incorrectos o dañados es habitual, no una prohibición técnica universal ya aprobada. Acordar rechazo parcial y excepciones. |
| Servicio | Admite periodo, porcentaje o avance como modalidad declarada y versionada. | No calcular saldo ni asignar importes por porcentaje hasta ratificar base, interpretación acumulada/incremental, escala, redondeo y límites. Periodicidad, solapes y corrección requieren política. |
| Evidencia | Referencias opcionales a documentos de línea mediante la capacidad de Compras existente; conservar versión y metadatos necesarios para revisión. | La carga existente no acredita conformidad ni integridad inmutable ([código](../src/lib/compras/linea-documentos.ts#L124)); decidir tipo, conservación y políticas específicas antes de reutilizar como prueba. |
| Confirmar | Validar empresa, actor, facultad de fase 1 y versión. Recibir clave idempotente y huella del contenido; servidor registra evento y auditoría con una sola transacción. | Facultades y quién puede confirmar requieren aprobación; no otorgar automáticamente a Admin, Denis o un rol. El nombre declarado no concede acceso. |
| Corregir/revertir | Registrar evento adicional que referencia el anterior, motivo, actor, hora, valores anteriores y posteriores y consecuencias; no sobrescribir evento ni evidencia histórica. | La misma persona responsable de correcciones/reversiones autoriza diferencias, con permisos configurables. Autoaprobación, suplencias y límites siguen pendientes; no habilitar un flujo de corrección condicionado a una regla no aprobada. |

No identificar «total» mediante la suma de importes o número de eventos si no existe una base contractual estructurada aprobada. Si la base es desconocida, mostrar cantidad declarada y estado **pendiente de determinar**, sin bloquear los registros manuales de factura. Rechazo y reversión son eventos distintos y requieren tratamiento trazable.

## Modelo conceptual, no migración

1. **Evento de línea:** identificador, empresa, requerimiento y línea; versión de línea y tipo de hecho; nombre declarado; usuario autenticado; fecha/hora de registro y fecha efectiva si se aprueba; observaciones/motivo; valores por tipo y unidad; id de evento corregido o revertido; clave y huella idempotentes. FK compuesta a `(empresa_id,requerimiento_id,id)` de la línea se evalúa contra esquema real; claves y tipos exactos se aprueban en una fase de DDL.
2. **Evidencia:** vínculo por empresa y evento a adjunto existente o versión de archivo autorizada; no guardar contenido ni credenciales en auditoría. Se requiere definir integridad, retirada, control de acceso y retención antes de afirmar inmutabilidad. Un documento opcional no equivale a un documento verificado.
3. **Auditoría:** identidad autenticada, acción, hora, origen y versión, antes/después y referencia a evento y consecuencias. Usar explícitamente la primitiva [transaccional](../src/lib/auditoria.ts#L5); la variante que silencia fallos no garantiza atomicidad. Protección frente a administradores, respaldos y restauración requiere controles adicionales: append-only desde aplicación no garantiza inmutabilidad absoluta.
4. **Proyección:** estado y acumulados se derivan de eventos vigentes solo cuando exista una base y unidad aprobadas. Si se materializa un saldo, reconciliarlo frente al historial y protegerlo con el mismo protocolo de concurrencia. El cálculo de porcentajes y la asignación a facturas permanecen fuera de la fase.

Se recomienda una secuencia de eventos frente a una única columna editable porque permite parciales y correcciones. Es una **propuesta**: el esquema, FKs, checks, índices, privilegios y su instalación requieren diseño y autorización por separado. La recepción propia de Canecas y los movimientos RRHH/Flota no se modifican ni se usan como fuente automática de Compras general.

## Acceso y responsabilidades

| Operación futura | Condición propuesta | Decisión pendiente |
| --- | --- | --- |
| Ver historial y adjuntos | Usuario autenticado, empresa y lectura de Compras; control del documento y alcance por empresa. | Privacidad y acceso a evidencia. |
| Registrar aceptación o rechazo | Acción configurable específica, actor activo con acceso empresarial; nombre físico declarado por operación. | Quién recibe el permiso, delegación, modalidad presencial y supervisión. |
| Corregir/revertir | Facultad configurable de la persona responsable de correcciones/reversiones y diferencias; actor y motivo guardados. | Autoaprobación, suplencias, segregación, acciones con vínculos ya existentes. No aplicar permiso general por defecto. |
| Autorizar diferencia | Facultad de esa misma responsabilidad funcional; acción distinta y trazable. | Quién la ejerce y límites; no se implementa aprobación de diferencias de factura en fase 1. |
| Facturar o autorizar pago | Fuera de fase 1; flujos existentes no cambian. | Asociación de facturas pagadas, autorización individual por entidad y anticipo requieren ratificación. |

La política actual de entidad contable no verifica asignaciones individuales y `cont_entidad_usuarios` es legada ([política](CONTABILIDAD-ACCESO-UNIFICADO.md#L9)). Su ratificación verificable, revocación y efecto sobre #713 están pendientes; no usar la selección de entidad o una fila histórica como autorización. La fase de recepción no pretende resolver ni cambiar la política de permisos contables.

## Transacción e idempotencia propuestas

El servidor autentica, resuelve empresa y autorización, valida entrada estricta y calcula huella canónica con empresa, línea, modalidad y contenido. En una conexión InnoDB: iniciar transacción; bloquear en orden estable la línea/requerimiento y, si existe, el acumulado y la reserva de clave; releer estado/versión; validar cantidad/base si está aprobada; insertar evento y auditoría; confirmar una vez. Una falla revierte ambas escrituras. Dos operaciones que compiten por el último saldo deben serializarse; READ-COMMITTED no protege sumas sin un bloqueo común y todos los escritores deben seguir el mismo protocolo.

Clave idéntica y misma huella devuelven el resultado anterior; clave idéntica con datos distintos produce conflicto; ante respuesta perdida después de commit, recuperar por clave. Una corrección es una nueva operación idempotente que refiere un evento anterior. No efectuar llamadas externas dentro de la transacción. Los archivos y MariaDB no comparten commit: definir preparación, compensación y reconciliación de huérfanos antes de su implementación, sin prometer atomicidad de filesystem y SQL.

## Criterios de aceptación y pruebas futuras

En MariaDB 11.8.9 desechable y con datos sintéticos, sin omisiones silenciosas:

- Nombre declarado distinto del usuario autenticado; hora del servidor; ausencia de firma implícita; rechazo de actor sin acceso o de otra empresa y pruebas de permiso revocado.
- Recepciones parciales, total solo con base aprobada, rechazo con motivo, observaciones y corrección/reverso sin pérdida de historia; dos sesiones disputan el último saldo y solo una puede consumirlo.
- Conformidad por período o avance; registrar dato porcentual sin inventar cálculo, bloquear la capacidad dependiente mientras no se apruebe su regla; pruebas de duplicación de período y cambio de base según política aprobada.
- Adjuntos opcionales, control de acceso, adjunto retirado, fallo de almacenamiento/auditoría y recuperación sin evento huérfano; la evidencia no se interpreta como firma.
- Reintento con la misma clave, conflicto con huella distinta, respuesta perdida tras commit, reverso repetido y rollback de evento y auditoría en fallos intermedios.
- Regresión de autorización de compra, registro manual CxP y procedimiento de pago; ninguna escritura o cambio de Canecas, ni autorización de entidad inferida. Sin asociación automática de facturas ni aplicación de anticipos.

Las pruebas anteriores son criterios propuestos, no pruebas ejecutadas. Sin política aprobada de autoaprobación, entidad fiscal, porcentaje, anticipos o facturas pagadas, los casos que dependan de ella permanecen bloqueados y no se presentan como funcionalidad lista.

## Dependencias, plan y preguntas abiertas

1. Auditoría independiente de este diseño y decisión de datos mínimos de línea, base contractual, modalidad de servicios y tratamiento de históricos; localizar la fuente real de recepción de Bodega para evitar duplicidad.
2. Seguridad/Compras/Operaciones deciden permisos por acción, identidad presencial, suplencia y autoaprobación; Contabilidad confirma que la misma persona funcional pueda ejercer las facultades con controles configurables. Ningún nombre propio en código.
3. Ingeniería diseña esquema, preflight y postcheck, índices/FKs, backup, recuperación, despliegue compatible y pruebas de concurrencia; se somete a autorización antes de crear o ejecutar una migración.
4. Implementación posterior autorizada de eventos y UI exclusivamente dentro de Compras; CI sintético y auditoría del SHA. Mantener los flujos de factura manual y pago existentes y no modificar Canecas.
5. Asociación CxP, facturas pagadas, anticipos, autorización individual fiscal y cálculo de porcentajes son **fases posteriores** con contratos y aprobaciones propios. No inferir una autorización a partir de esta planificación.

**Preguntas pendientes:** cómo determinar cantidad total si la línea histórica carece de cantidad; si un rechazo mixto puede confirmarse en una operación; fuente y versión de contrato para servicios; semántica y precisión de porcentajes; período y solapamientos; facultades/suplencia/autoaprobación; relación entre evidencia y corrección; asignación de entidad fiscal; y reglas para facturas o pagos existentes. No asumir respuesta por el transcurso del tiempo.

Solicitar auditoría independiente antes de cualquier implementación.
