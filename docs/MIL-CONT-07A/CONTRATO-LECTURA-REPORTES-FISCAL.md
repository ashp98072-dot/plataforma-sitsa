# Lectura fiscal para Reportes: contrato de coordinación

Estado: **propuesta para integración y pruebas; A+B1 NO APROBADO**. El adaptador existente `src/lib/reportes-semanales/fiscal-milenium-lab.ts` es de laboratorio; `resolverProveedorFiscal` conserva el proveedor cerrado en producción. Este documento no habilita el módulo ni acredita los escritores de Facturación.

## Autorización y transacción

Empresa y usuario proceden de la sesión. La autorización del módulo de Reportes y la autorización fiscal son independientes; ninguna se sustituye por un rol de administrador. En la misma conexión y transacción que protege la operación, `autorizarFiscalB1Tx` exige la acción correspondiente (`consulta`, `gestion` o `aprobacion`) y la entidad concreta. Una denegación o fuente no integrada impide la operación. La transacción mantiene los bloqueos hasta commit o rollback; no se puede guardar el resultado y usarlo después de liberar la conexión.

El orden común de `conTransaccionFiscal` es autorización fiscal, estado de Reportes, viajes por ID ascendente, vínculos cliente–entidad, cabeceras de factura y luego de reporte, y relaciones económicas. Actualmente solo acepta estado `HABILITADO`; ausencia, estado no verificable o deshabilitado fallan cerrados. El callback debe revalidar entidad, cliente, versiones, conjunto completo y elegibilidad después de bloquear. IDs descubiertos antes de la transacción son candidatos, no prueba de que el conjunto siga vigente. El helper requiere al menos un viaje. No anidar transacciones ni ejecutar efectos externos dentro del callback, que puede repetirse tras rollback.

## Contrato de las dos lecturas

* `entidadAcreditadaTx(conn, empresaId, entidadId): Promise<boolean>` comprueba que exista exactamente una entidad de esa empresa con `cont_entidades.activa = 1`, manteniendo la lectura compartida hasta finalizar la transacción. `false` incluye entidad ausente o inactiva. Esta condición no autoriza al usuario ni acredita vínculo con un cliente.
* `atribucionViajesTx(conn, empresaId, planIds): Promise<Map<number, number | null>>` lee `tms_planes_viaje.entidad_fiscal_id` limitado a la empresa. El mapa contiene cada ID solicitado; `null` representa tanto un viaje sin atribución como uno ausente de ese ámbito y no autoriza su uso económico. No inferir entidad a partir de la empresa o cliente. Los viajes deben estar ya bloqueados en orden común y su existencia y conjunto deben revalidarse; esta lectura no toma por sí sola ese bloqueo ni verifica cliente, vínculo vigente, entidad activa, permiso o elegibilidad.

El adaptador de laboratorio propaga errores SQL en estas lecturas; el llamador debe abortar ante error o esquema incompleto, sin interpretarlo como ausencia de relaciones ni permitir escritura. La respuesta externa debe evitar revelar existencia o datos fuera del ámbito autorizado. El permiso fiscal vivo, la entidad activa y la atribución son comprobaciones distintas; deben satisfacerse todas junto con el vínculo vigente cliente–entidad y las reglas propias del proceso.

## Pendiente de acreditación

Los escritores reales de Facturación deben usar el helper y revalidar sus conjuntos bajo bloqueo antes de poder sostener la serialización con reclasificación y Reportes. Faltan pruebas integradas en MariaDB, carreras, rollback, revocación y recorrido funcional sobre esa implementación. Hasta entonces el adaptador no debe conectarse a producción ni presentarse como aprobación de A+B1.
