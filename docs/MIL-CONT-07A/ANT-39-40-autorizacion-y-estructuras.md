# ANT-39 y ANT-40 — registro de auditoría, 07A.3B.20

**Estado: abiertos.** Este registro reconstruye y amplía los hallazgos a partir de los criterios proporcionados por el solicitante. Proceden de auditorías independientes de ChatGPT sobre los avances, especialmente los SHA `6361217`, `63d9c74` y `b18a2ef`. No se ha localizado un registro original consolidado. Las observaciones siguientes son inspección estática de `7002f5cafe588769c46035a982c013cfd63e1cf3`, no certificación de seguridad.

## ANT-39 — autorización fiscal integral en rutas heredadas

El permiso de Operaciones, Programación, TMS o Reportes no acredita autorización individual para todas las entidades fiscales. El riesgo incluye exposición directa y deducción mediante filtros, conteos, totales, búsqueda, paginación y exportaciones.

| Superficie / archivo | Observación y contención existente | Pendiente |
| --- | --- | --- |
| `tms/reportes/viajes/route.ts` | En laboratorio rechaza parámetros `estadoCobro` y `estadoFacturacion`; proyecta campos operativos y KPI. Fuera de laboratorio devuelve el resultado heredado. | Auditar filtros restantes, consultas, conteos y paginación; probar aislamiento real. |
| `tms/reportes/viajes/export/route.ts` | En laboratorio rechaza filtros financieros y vistas distintas de diario; diario utiliza columnas operativas. | Examinar Excel y PDF y todos los filtros; probar denegaciones e inferencias. |
| `tms/reportes/viajes/finanzas/route.ts`, `src/lib/tms/finanzas-viajes.ts`, `src/lib/facturacion/anticipos-lab.ts` | Ruta exclusiva de laboratorio; toma empresa y actor de la sesión y verifica permiso CxC y autorización fiscal en transacción. El identificador de entidad recibido se valida contra esa autorización. | Acreditar por API real empresa, entidad, revocación, detalle, totales y ambos formatos con MariaDB; verificar concurrencia. |
| `tms/planes/route.ts` | GET heredado bloqueado en laboratorio. | Auditar las demás operaciones, expedientes, facturas vinculadas y programación; no retirar la contención. |
| `tms/planes/[id]/reporte-pdf`, `resumen-liquidacion`, `cargos` y `liquidacion` | Sus lecturas devuelven 403 en laboratorio antes de consultar el viaje: el expediente imprime factura, saldo y tarifa; las otras lecturas incluyen importes o snapshots. | La contención no acredita autorización por entidad; comprobar las demás rutas y mutaciones. |
| `tms/planes/candidatos-cierre/route.ts`, `cerrar-masivo-periodo/route.ts` | En laboratorio rechazan los dos filtros de estado financiero identificados. | Revisar inferencias por otros filtros, contadores y caminos de cierre. |
| `tms/planes/cargos-resumen` y `cargos-cerrados-pendientes` | El primero consulta cantidad, importe y moneda de cargos por viaje; el segundo expone tarifa comercial, totales y estado de liquidación. Ambos comprueban permiso operativo, no autorización fiscal individual. Se bloquean sus GET en laboratorio antes de consultar. | Acreditar autorización individual y revocación antes de habilitarlos; revisar consumidores y demás rutas. |
| Otros endpoints heredados de facturación, cobro, reportes y cierre | Inventario incompleto. | Identificar llamadas y consumidores, comprobar ámbito y bloquear las rutas inseguras dentro del alcance de laboratorio. |

### Matriz de autorización y aceptación

En cada superficie aplicable, probar con datos sintéticos distinguibles para dos empresas y al menos dos entidades, incluyendo actor autorizado en una entidad y no en la otra, actor sin permiso general, actor sin autorización fiscal, actor de otra empresa y autorización revocada. El identificador enviado por el cliente nunca es prueba de autorización. Una respuesta denegada no debe revelar existencia, importes ni estados mediante datos, errores distinguibles, búsquedas, filtros, conteos, totales, paginación o exportaciones. Repetir las comprobaciones en JSON, Excel, PDF y llamadas directas a la API. Probar con MariaDB real y verificar revocación; registrar qué partes de autenticación se simulan. Mantener las contenciones hasta demostrar seguridad.

## ANT-40 — exposición por estructuras anidadas

Un campo superior permitido puede contener objetos completos con datos financieros, fiscales o personales. La aceptación exige listas explícitas por cada estructura y respuesta; no propagar filas completas ni propiedades indiscriminadamente. Preservar los datos operativos necesarios. Revisar viajes, clientes, pilotos, auxiliares, evidencias, liquidaciones, facturas, cobros, anticipos, tarifas, cargos, metadatos y objetos auxiliares, incluidos JSON, Excel y PDF.

| Superficie / archivo | Observación y evidencia existente | Pendiente |
| --- | --- | --- |
| `tms/reportes/viajes/route.ts` | En laboratorio proyecta valores escalares y selecciona explícitamente campos de paradas y liquidación; auxiliares se restringen a cadenas. | Completar revisión semántica de cada campo permitido y de todas las estructuras y consumidores. La restricción actual no acredita otras rutas ni el modo fuera de laboratorio. |
| `tms/reportes/viajes/route.test.ts` | Dobles inyectan propiedades sensibles en plan, KPI, paradas, liquidación, piloto y auxiliares; comprueban su ausencia. | Ejecutar y ampliar pruebas a las estructuras y formatos restantes, con datos reales sintéticos cuando corresponda. |
| Exportaciones financieras y operativas | Las rutas seleccionan filas o columnas, pero no se ha completado una auditoría integral. | Inyectar marcadores sensibles y verificar el contenido real de Excel y PDF, además de la información operativa legítima. |

## Evidencia y pendientes de entrega

La evidencia y las limitaciones previas están en `continuidad-funcional-07a3b19.md`, `continuidad-funcional-07a3b20.md`, `demo-financiera-tms15.md` y `demo-financiera-tms19.md`. Los ensayos unitarios existentes usan dobles y no sustituyen actores y MariaDB reales. Los intentos de Vitest de esta sesión no produjeron salida y se interrumpieron: no se atribuye éxito a esas ejecuciones.

Faltan el inventario completo de rutas, las correcciones justificadas, la matriz ejecutada con actores y entidades, las pruebas de inyección en todas las estructuras y formatos, evidencia visual y resultados CI del SHA final. Conservar DEMO-TMS15 y DEMO-TMS19. No cerrar ninguno de los dos hallazgos hasta cumplir sus criterios.

En Windows, si `node_modules` es una unión a un directorio fuera del espacio
de trabajo, el cargador predeterminado de Vite puede fallar con `EPERM` al
crear `node_modules/.vite-temp`. Sin cambiar permisos, ejecutar por ejemplo
`node node_modules/vitest/vitest.mjs run --configLoader runner --reporter verbose --maxWorkers 1 src/lib/db-candado.test.ts`.
El cargador `runner` es experimental según la ayuda de Vitest; si no está
disponible, usar dependencias físicas autorizadas o CI, sin modificar permisos
globales. El acceso a MariaDB y a los archivos del laboratorio puede requerir
autorización separada.
