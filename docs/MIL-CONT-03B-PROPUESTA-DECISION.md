# MIL-CONT-03B — propuesta para decisión funcional y técnica

Estado: **diseño sujeto a aprobación**, no autorización de implementación, migración, registro, merge o despliegue. Base de diseño: #713 `5e000ffff7761a96579354528e0d4620b7fdf630`; main observado `55142a017e18ae558639d163fe3718e667a9afde`. La preparación de #713 sigue bloqueada con `AUTORIZACION_ENTIDAD_PENDIENTE` y el PR permanece Draft. Los controles descritos como futuros no existen por el hecho de estar en este documento.

## Alcance y calidad de la evidencia

La [matriz de Milenium](MIL-CXP-06/02-MATRIZ-MILENIUM.md) identifica proveedores `cc02`, obligaciones `cc06/cc08/cc09` y menús de pagos, pero no demuestra la unión de compra y factura, recepción, parcialidad de facturación, consolidación ni correcciones. Los pagos parciales documentados no prueban facturación parcial. La [auditoría](AUDITORIA-MILENIUM-CONTABILIDAD-FACTURACION.md) identifica módulos de requisiciones y CxP; no se dispone del código fuente del ejecutable. Las decisiones recomendadas son propuestas para NOVALVION, no afirmaciones de equivalencia con Milenium. La evidencia requerida incluye diccionario y relaciones del origen, ejemplos anonimizados de recepción, parciales, consolidación, diferencias y correcciones, y aprobación del custodio y Contabilidad.

El [contrato preliminar](MIL-CONT-03B-CONTRATO-PRELIMINAR.md), [núcleo 02B](MIL-CONT-02B-NUCLEO.md) y [preparación 03A](MIL-CONT-03A-PREPARACION-COMPRA.md) son la base técnica; cuando una descripción histórica contradice una corrección posterior, rige la corrección y debe verificarse en el código del SHA indicado.

## 1. Autorización individual de entidad fiscal

**Alternativas.** A) Conservar solo permisos por empresa y módulo; B) exigir asignación individual para el nuevo flujo; C) cambiar todos los accesos contables a asignaciones individuales. **Recomendación:** B, con autorización explícita para la entidad fiscal activa, adicional a empresa y permisos de Compras/CxP, y decisión separada sobre quien puede registrar. Admin tampoco obtiene excepción implícita: cualquier excepción de emergencia debe aprobarse expresamente, limitarse y auditarse. La entidad requirente y la fiscal pueden diferir solo cuando exista una regla aprobada de correspondencia; seleccionarlas no autoriza ni determina su equivalencia.

**Impacto:** quienes carezcan de asignación válida no podrán usar el flujo nuevo; los accesos actuales a otros módulos siguen regidos por la política vigente. Revocación o desactivación debe impedir nuevas confirmaciones, incluso después de previsualizar. **Milenium:** roles por libro y reglas de autorización no verificados; no se afirma paridad.

## 2. Reutilización de `cont_entidad_usuarios`

**Alternativas.** A) Reutilizar filas existentes directamente; B) reutilizar la tabla únicamente tras inventario, validación y ratificación explícita; C) diseñar una fuente de autorizaciones nueva. **Recomendación condicional:** B si Seguridad y Contabilidad aprueban semántica, procedencia y gobernanza; de lo contrario C mediante decisión y diseño separados. Nunca interpretar automáticamente las filas legadas como autorizaciones vigentes. El esquema histórico tiene clave `(empresa_id, entidad_id, usuario_id)`, FK compuesta a entidad, `activo` y `puede_editar`; la [política vigente](CONTABILIDAD-ACCESO-UNIFICADO.md) dispone expresamente que esta tabla no concede ni restringe acceso contable. Una ratificación debe poder distinguirse de una fila antigua con evidencia verificable; si el esquema existente no permite acreditar esa distinción, no habilitar B sin una solución aprobada.

**Impacto:** diagnóstico agregado, revisión de titulares y proceso de concesión/revocación auditado; no se infieren ni crean asignaciones en masa. `puede_editar` no se considera permiso de registro hasta decisión explícita. **Milenium:** no hay evidencia de equivalencia con esta tabla ni de asignaciones actuales.

## 3. Usuarios y permisos existentes

**Alternativas.** A) Exigir asignación a toda Contabilidad inmediatamente; B) introducir una condición adicional únicamente en el flujo nuevo tras transición; C) mantener bloqueo hasta contar con política transversal. **Recomendación:** C hasta acordar con el responsable de #555; después B con piloto por empresa, lista de acceso revisada, comunicación, soporte y reversión de habilitación del flujo. Mantener `requireTenant`, las guardas de CxP y Compras y sus excepciones actuales fuera del nuevo control; el nuevo registro requeriría acciones de escritura aprobadas, no solo lectura. El diagnóstico agregado existente no cubre acceso global ni demuestra permisos efectivos; no usarlo como lista de concesiones.

**Impacto:** cero pérdida inesperada en operaciones vigentes; el nuevo flujo permanece bloqueado para quien no esté explícitamente habilitado. **Milenium:** falta matriz homologada por usuario y libro. No se propone modificar permisos ni usuarios en esta fase.

## 4. Compra autorizada y compra recibida

**Alternativas.** A) Permitir facturación al autorizar; B) exigir recepción verificable; C) permitir excepción documentada antes de recepción. **Recomendación:** B como regla inicial; C solo tras aprobación separada de responsables y controles de devengo, bienes y servicios. `Autorizada` no demuestra entrega, recepción, conformidad ni facturabilidad. No utilizar número de factura, fecha o estado del requerimiento como prueba de recepción. Si no existe una fuente confiable de recepción y aceptación, mantener bloqueado el registro derivado.

**Impacto:** recepción operativa debe registrar identidad, cantidades o importe aceptado, unidad, fecha, responsable y reversos con versión; para servicios se necesita acta o evidencia equivalente aprobada. No se diseña aquí su implementación. **Milenium:** menús de requisiciones y obligaciones acreditados; regla de recepción no acreditada.

## 5. Facturación parcial y consolidada

**Alternativas.** A) Una línea por factura y una factura por línea; B) múltiples líneas por factura, sin parciales; C) asignaciones N:M con saldos. **Recomendación:** C como modelo objetivo, condicionado a ejemplos reales y decisiones sobre unidades, servicios y moneda; si faltan decisiones, mantener el registro bloqueado, no inferir A. Una asignación identifica factura, origen y versión, cantidad/unidad cuando aplique, base, impuesto y total, con precisión decimal aprobada. Una factura consolidada se limita inicialmente a la misma empresa, entidad fiscal y proveedor fiscal; excepciones exigen decisión separada.

**Impacto:** conciliar cada línea con acumulados vigentes bajo concurrencia; definir si saldo se mide por cantidad, importe o ambos, tolerancias, redondeo y conversiones antes de escribir. Los importes asignados deben sumar la factura y no exceder lo recibido/facturable según reglas aprobadas. **Milenium:** pagos parciales observados no acreditan facturación parcial; no se conoce la cardinalidad de origen.

## 6. Diferencias compra–factura

**Alternativas.** A) Exigir igualdad exacta; B) tolerancia automática; C) diferencia explícita con revisión. **Recomendación:** C sin tolerancia automática inicial: mostrar ambos importes y moneda por separado; no registrar hasta aprobación explícita y segregada con motivo, responsable, versión y regla vigente. Comparar solo conceptos y monedas homologados; importe bruto, base, IVA y retención no son intercambiables. IVA debe capturarse explícitamente, incluido cero. Descuentos, flete, impuestos, tipo de cambio y distribución requieren política de Contabilidad; cero diferencia tampoco prueba recepción.

**Impacto:** se añade una cola de revisión y posibilidad de rechazo; sin una política aprobada no se registra. **Milenium:** importes y campos citados, distribución y signos sin homologar; no inventar una tolerancia heredada.

## 7. Vinculación transaccional Compras–CxP

**Alternativas.** A) Crear factura y después vínculo; B) una transacción local atómica; C) transacciones entre servicios con compensación. **Recomendación:** B si todas las tablas y auditoría participantes comparten la misma base y conexión transaccional InnoDB; si no, detener el diseño y aprobar otro contrato, no simular atomicidad. Propuesta futura, no esquema aprobado: identidad de solicitud e idempotencia; cabecera `cxp_facturas` existente; asignaciones N:M con empresa, entidad, origen y montos, y trazabilidad inmutable de sus cambios. Una tabla de vínculo hipotética requiere diseño, migración, preflight y autorización posteriores: no existe por aprobar este documento.

**Secuencia futura:** autenticar y comprobar acceso a empresa y permisos de acción; validar asignación individual y entidad fiscal; normalizar solicitud y reservar idempotencia; en una conexión iniciar transacción y bloquear en orden determinista autorización, entidades, orígenes/recepciones y asignaciones relevantes; releer autorización, permisos y versiones vigentes bajo una estrategia de concurrencia y revocación acordada; validar recepción, proveedor, saldos y diferencias; invocar `registrarFacturaTx`, insertar asignaciones y auditoría; confirmar una sola vez. Cualquier error previo a commit revierte factura, vínculos y auditoría. Definir bloqueo o versionado también para revocaciones concurrentes: una lectura sin coordinación no garantiza orden frente a una revocación. Sin llamadas externas dentro de la transacción.

Un reintento de clave y contenido iguales devuelve el resultado previo; misma clave con contenido distinto devuelve conflicto genérico. Tras pérdida de respuesta luego del commit, consultar por clave antes de reintentar. El UNIQUE vigente de empresa/proveedor/serie/número permanece; errores de duplicado previos o por carrera no revelan otra entidad. **Impacto:** bloqueo por conflictos y manejo de versiones obsoletas; pruebas con escrituras concurrentes y fallos de auditoría son requisito de implementación. **Milenium:** no se demuestra transacción equivalente ni idempotencia de este flujo.

## 8. Anulaciones, correcciones y duplicados

**Alternativas.** A) Borrar factura y liberar origen; B) anulación lógica auditada con reversión explícita de asignaciones; C) ajustar datos o vínculos en sitio. **Recomendación:** B, conservando identidad, actor, motivo, tiempos y trazabilidad; no eliminar ni editar silenciosamente historia. Mantener la reserva de identidad documental incluso tras anulación; una corrección o reemisión requiere reglas fiscales y tratamiento de notas de crédito aprobados por separado. Aplicaciones de pago vigentes bloquean la anulación hasta resolverlas conforme al flujo existente; no crear reversos ni pólizas automáticos.

**Impacto:** liberar saldos de origen solo mediante reversión autorizada y consistente, con verificación de recepción y concurrencia; cambios posteriores de compra o revocación generan revisión y no reescriben instantáneas históricas. Resolver manualmente coincidencias de facturas históricas, sin vinculación por parecido. **Milenium:** hay menús y registros de CxP, pero la semántica de anulación, reemisión y notas de crédito no está homologada.

## Decisiones y pruebas previas a cualquier implementación

1. Seguridad/Contabilidad: definición de entidad fiscal, asignación individual, Admin, vigencia y revocación, y compatibilidad con #555; aprobar mecanismo que distinga asignaciones ratificadas de filas legadas.
2. Compras/operaciones: fuente de recepción y conformidad por bienes y servicios; Contabilidad: documento, proveedor, moneda, unidades, parciales, consolidación, diferencias y correcciones. Aprobar ejemplos y resultados esperados antes de construir.
3. Ingeniería: contrato de transacción, restricciones, orden de bloqueo, idempotencia, resolución de identidad y plan de compatibilidad con el UNIQUE actual y el índice de Compras; diseño de migración y rollback separados, sin ejecutarlos ahora.
4. Laboratorio aislado: permisos y revocación entre consulta/confirmación, aislamiento empresa/entidad, recepción ausente, parciales/consolidación, carrera de saldo, fallo de vínculo/auditoría con rollback, duplicados y respuestas tras commit perdido. Probar integridad referencial y conciliación con datos sintéticos; no repetir el E2E 03A aprobado salvo regresión o CI final justificado.

## Orden propuesto para #710, #711, #712 y #713

Observación al preparar el diseño: todos están abiertos y Draft; #710, #711 y #712 tienen base `main`; #713 tiene base la rama de #712. #710 (`333b109c421d8334dee2ce3871f811956a9f08cd`) aporta inventario documental; #711 (`ca66a731a903736d87b8901ef60d4ab1707e87d0`) aporta diseño y diagnóstico de solo lectura; #712 (`e63f5d0f15e43eda314d84c08d457c090a01e018`) prepara núcleo transaccional y lectura; #713 (`5e000ffff7761a96579354528e0d4620b7fdf630`) depende técnicamente de #712. #710 y #711 no son padres Git de #712; el orden entre ellos es documental, no una dependencia técnica demostrada.

1. Una vez exista autorización externa para integrar, actualizar y revisar #710 contra main entonces vigente; ejecutar controles requeridos y decidir su integración.
2. Repetir para #711 sobre ese main; auditar el diagnóstico SQL como solo lectura y no ejecutarlo por el mero merge.
3. Actualizar #712 sobre el main resultante; revisar diff, dependencias, riesgos y esquema aplicable; ejecutar los checks exigidos en su SHA real. Resolver cualquier conflicto sin relajar guardas ni unicidad. Una vez autorizado y aprobado, integrar #712.
4. Después de integrar #712, actualizar la base de #713 a main y reconciliar la historia según el método de merge utilizado. Si se utilizó squash o rebase, comprobar patch-id/diff y no asumir que los SHA originales son ancestros. Revisar que el diff de #713 excluya los cambios ya integrados y conserve el bloqueo de autorización. Ejecutar el CI requerido sobre el nuevo SHA y auditar resultados y artefactos; los CI históricos no certifican automáticamente el nuevo árbol. Solo con autorización separada se consideraría integrar #713.

Cada merge a main puede desencadenar despliegue automático: confirmar configuración vigente, requisitos de instalación y aprobación de operación antes de cada paso. No se ejecuta ninguno aquí. Si cambian main, bases o SHA, repetir la comprobación de dependencias y ajustar esta secuencia. El diseño 03B no requiere desbloquear el registro derivado ni completar decisiones pendientes para revisar los PR documentales.
