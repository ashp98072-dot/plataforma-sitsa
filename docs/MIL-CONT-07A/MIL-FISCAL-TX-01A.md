# MIL-FISCAL-TX-01A: primitiva transaccional experimental

**Desarrollo incompleto; no habilita F6/F7 ni acredita A+B1.** `conTransaccionFiscal` en `src/lib/contabilidad/fiscal-transaccion.ts` es una primitiva cooperativa: su seguridad exige que todos los escritores adopten el protocolo y que el consumidor revalide los datos tras los bloqueos. La versión publicada de Reportes aún no lo hace. No usar como autorización para producción.

## API

`SolicitudTransaccionFiscal` recibe empresa y usuario de la sesión, acción B1, IDs de viajes y cabeceras conocidas (`factura` o `reporte`). Normaliza y ordena viajes; toma autorización B1 dentro de la transacción, bloquea viajes por ID ascendente, vínculos fiscales por cliente y entidad, cabeceras de factura por ID y luego reportes por ID, y vínculos existentes por ID de viaje. El callback recibe `ContextoTransaccionFiscal` con la conexión única, entidades autorizadas, viajes bloqueados y cabeceras normalizadas. El callback debe consultar y comprobar explícitamente, en esa conexión y antes de escribir, versiones, conjunto completo de vínculos, entidad, cliente y elegibilidad; debe lanzar ante diferencias. Si los IDs se obtienen previamente, son solo candidatos: el callback debe verificar que el conjunto no cambió. Si descubre cabeceras o viajes adicionales, debe cancelar y reiniciar con el conjunto completo; no bloquearlos fuera de orden.

```ts
await conTransaccionFiscal({ empresaId, usuarioId, accion: "gestion", viajes: planIds, cabeceras }, async ctx => {
  await revalidarVersionesRelacionesYElegibilidad(ctx.conexion, ctx.viajes, ctx.cabeceras);
  return escribirCambios(ctx.conexion);
});
```

El ejemplo es esquemático: las funciones de validación y escritura pertenecen al consumidor y no están implementadas por esta API. `permitirSinEntidad` solo permite bloquear un viaje no clasificado; el consumidor debe comprobar la autorización de destino antes de asignar. El helper no libera una conexión prestada: es dueño de la que adquiere y rechaza un contexto fiscal anidado. Usa `READ COMMITTED` y hasta tres intentos para deadlock o timeout solo si el rollback se confirmó; nunca reintenta un commit incierto. El callback no debe realizar efectos externos ni controlar la transacción, porque podría ejecutarse varias veces. `ErrorTransaccionFiscal.codigo` distingue entrada inválida, autorización, conflicto, anidación y commit incierto; los errores SQL no previstos se propagan.

## Límites obligatorios

La primitiva no descubre automáticamente todos los documentos relacionados ni bloquea `rep_linea_facturas`, ni valida por sí misma versiones o coincidencia entre documentos. El consumidor debe bloquear y verificar vínculos adicionales en orden común después de los bloqueos de esta primitiva; el orden exacto de esas tablas y la coordinación de escritores existentes siguen pendientes. `autorizarFiscalB1Tx` convierte errores de su propia consulta en `NO_INTEGRADO`, por lo que esos errores no se reintentan automáticamente. Si falta `rep_reporte_lineas`, la transacción falla cerrada; TX-01B todavía no implementa un estado deshabilitado acreditado. Ninguna ausencia de tabla significa ausencia de vínculos.

Las pruebas dirigidas usan dobles y comprueban orden, ciclo de vida, denegación, errores y reintentos. No sustituyen la prueba de interbloqueos, aislamiento, revocación y esquemas reales con MariaDB 11.8.9 de TX-01D. TX-01C aún debe integrar los consumidores existentes sin mezclar órdenes y probar que los caminos de escritura no evitan este protocolo.
