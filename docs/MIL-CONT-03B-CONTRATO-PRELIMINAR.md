# MIL-CONT-03B: contrato preliminar sujeto a aprobación

## Evidencia y decisiones pendientes

La matriz `MIL-CXP-06/02-MATRIZ-MILENIUM.md` identifica proveedores y registros de obligaciones; no demuestra por sí sola la relación exacta de cada factura con las líneas de compras, ni las reglas de parciales, consolidación, recepción o correcciones. La auditoría de Milenium identifica menús de requisiciones y CxP; no se dispone del código fuente del ejecutable para afirmar equivalencia funcional. Deben aprobarse explícitamente la entidad fiscal, el requisito y evidencia de recepción, el tratamiento de diferencias y la corrección o anulación de registros ya vinculados.

El modelo vigente de NOVALVION no impone asignación individual por entidad: `CONTABILIDAD-ACCESO-UNIFICADO.md` indica que `cont_entidad_usuarios` permanece intacta, y `contabilidad/ambito.ts` valida la selección de entidad sin comprobar tal asignación. La selección de entidad no autoriza acceso. Hasta aprobar e implementar el control correspondiente, los endpoints de preparación permanecen bloqueados, incluso para usuarios con ambos permisos de módulo.

## Propuesta para una fase posterior

Una única operación de servidor, con sesión y empresa obtenidas de las guardas, deberá verificar autorización individual de la entidad fiscal aprobada, permisos vigentes de Compras y CxP y alcance de todos los orígenes. El cliente enviaría la entidad fiscal explícita, datos fiscales completos, referencias de origen y una clave de idempotencia; el servidor releería proveedor, importes, versiones, estados y recepción sin inferir lo desconocido. El contrato definitivo de asignaciones y montos depende de la decisión de cardinalidad.

Dentro de una única transacción y conexión controlada por el llamador: bloquear los orígenes en orden estable, volver a verificar versiones y reglas autorizadas, reservar o verificar la clave idempotente, invocar `registrarFacturaTx`, guardar los vínculos y la auditoría, y confirmar. Ante cualquier fallo, revertir todo. Un reintento idéntico devuelve el resultado previo; reutilizar una clave con otro contenido devuelve conflicto. Los conflictos de unicidad no deben revelar información de otra entidad. No ejecutar efectos externos dentro de la transacción.

La relación uno a uno no representa necesariamente una factura consolidada ni una facturación parcial. Una posible relación muchos a muchos con asignaciones explícitas y restricciones de integridad requiere aprobación del dominio y de su esquema antes de cualquier migración. Se deben definir precisión, monedas, límites acumulados, tratamiento de reversos y correcciones, e identidad de proveedor operativo y fiscal. Nada de esto autoriza contabilización automática, pólizas, pagos o nuevas tablas en esta fase.

Las pruebas futuras deben cubrir concurrencia, idempotencia, rollback por fallo de auditoría o vínculo, aislamiento de empresa y entidad, versiones obsoletas, recepción, facturas parciales/consolidadas, diferencias y reversos, con MariaDB real y datos sintéticos. También deben verificar que no se cree obligación si falla cualquier paso.
