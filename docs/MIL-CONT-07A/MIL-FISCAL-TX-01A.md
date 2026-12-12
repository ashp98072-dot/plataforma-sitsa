# MIL-FISCAL-TX-01A: primitiva transaccional experimental

**Desarrollo incompleto; no habilita F6/F7 ni acredita A+B1.** `conTransaccionFiscal` en `src/lib/contabilidad/fiscal-transaccion.ts` es una primitiva cooperativa: su seguridad exige que todos los escritores adopten el protocolo y que el consumidor revalide los datos tras los bloqueos. La versión publicada de Reportes aún no lo hace. No usar como autorización para producción.

## API

`SolicitudTransaccionFiscal` recibe empresa y usuario de la sesión, acción B1, IDs de viajes y cabeceras conocidas (`factura` o `reporte`). Normaliza y ordena viajes; toma autorización B1 dentro de la transacción, bloquea viajes por ID ascendente, vínculos fiscales por cliente y entidad, cabeceras de factura por ID y luego reportes por ID, `fact_factura_viajes` por viaje, `rep_reporte_lineas` por viaje y `rep_linea_facturas` por ID de línea. El callback recibe `ContextoTransaccionFiscal` con una interfaz restringida de la conexión, entidades autorizadas, viajes bloqueados y cabeceras normalizadas. El callback debe consultar y comprobar explícitamente, en esa conexión y antes de escribir, versiones, conjunto completo de vínculos, entidad, cliente y elegibilidad; debe lanzar ante diferencias. Si los IDs se obtienen previamente, son solo candidatos: el callback debe verificar que el conjunto no cambió. Si descubre cabeceras o viajes adicionales, debe cancelar y reiniciar con el conjunto completo; no bloquearlos fuera de orden.

```ts
await conTransaccionFiscal({ empresaId, usuarioId, accion: "gestion", viajes: planIds, cabeceras }, async ctx => {
  await revalidarVersionesRelacionesYElegibilidad(ctx.conexion, ctx.viajes, ctx.cabeceras);
  return escribirCambios(ctx.conexion);
});
```

El ejemplo es esquemático: las funciones de validación y escritura pertenecen al consumidor y no están implementadas por esta API. `permitirSinEntidad` solo permite bloquear un viaje no clasificado; el consumidor debe comprobar la autorización de destino antes de asignar. El helper no libera una conexión prestada: es dueño de la que adquiere y rechaza un contexto fiscal anidado. Usa `READ COMMITTED` y hasta tres intentos para deadlock o timeout solo si el rollback se confirmó; nunca reintenta un commit incierto. El callback no debe realizar efectos externos ni controlar la transacción, porque podría ejecutarse varias veces. `ErrorTransaccionFiscal.codigo` distingue entrada inválida, autorización, conflicto, anidación y commit incierto; los errores SQL no previstos se propagan.

## Límites obligatorios

La primitiva no descubre automáticamente todos los documentos relacionados ni valida por sí misma versiones o coincidencia entre documentos. El consumidor debe comprobar los conjuntos completos y bloquear y verificar vínculos adicionales en orden común después de los bloqueos de esta primitiva; la coordinación de escritores existentes sigue pendiente. La interfaz del callback expone solo `query` y `execute` y rechaza comentarios, múltiples sentencias y operaciones de control; el contexto de consultas compartido usa esa misma interfaz. Esto no es un aislamiento de código JavaScript: un consumidor que importe otro pool o controlador puede abrir otra conexión y evadir el protocolo. Es necesario integrar y revisar cada consumidor. `autorizarFiscalB1Tx` convierte errores de su propia consulta en `NO_INTEGRADO`, por lo que esos errores no se reintentan automáticamente. Si falta una tabla de reportes, la transacción falla cerrada; TX-01B todavía no implementa un estado deshabilitado acreditado. Ninguna ausencia de tabla significa ausencia de vínculos.

Las pruebas dirigidas usan dobles y comprueban orden, ciclo de vida, denegación, errores y reintentos. No sustituyen la prueba de interbloqueos, aislamiento, revocación y esquemas reales con MariaDB 11.8.9 de TX-01D. TX-01C aún debe integrar los consumidores existentes sin mezclar órdenes y probar que los caminos de escritura no evitan este protocolo.

## Primer consumidor de laboratorio

`asignarEntidadFiscalViaje({ empresaId, usuarioId, planId, entidadId, motivo })` es un primer consumidor de `conTransaccionFiscal`. Acredita gestión sobre origen y destino, comprueba el vínculo vigente del cliente, rechaza vínculos activos e históricos de factura y líneas vigentes de Reportes, y escribe atribución e historial en la misma transacción. Los IDs de empresa y usuario deben proceder de la sesión. No sustituye todavía a `asignarEntidadFiscalViajeTx` ni está conectado a rutas; ambas vías coexisten mientras se integra TX-01C. El rechazo frente a una nueva relación concurrente depende de que Reportes y Facturación adopten el mismo bloqueo de viaje.

El ensayo local `src/lib/tms/atribucion-fiscal-real.local.test.ts` se ejecutó en MariaDB `11.8.9-MariaDB` desechable, con `schema.sql`, migraciones de Facturación y SQL real REP-SEM-03-001 y REP-SEM-06-001/002/003, y migraciones fiscales de fuente, permisos, versión y atribución. Cinco pruebas pasaron: asignación e historial, rollback y devolución de conexión, rechazo con línea vigente real de Reportes, revocación antes de operar y revocación que espera una transacción activa. Los fixtures son sintéticos. Esto no acredita todavía la integración conjunta de consumidores ni la carrera de inserción de una línea de Reportes con la reclasificación.
