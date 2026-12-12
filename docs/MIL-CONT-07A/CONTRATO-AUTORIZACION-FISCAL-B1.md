# Contrato técnico del proveedor fiscal B1

Estado: integración parcial, para coordinación y pruebas; no aprobado para producción. El contrato propuesto por Reportes Semanales está en `REP-SEM-05-01-CONTRATO-AUTORIZACION-FISCAL.md` del commit `68c419345fcbab997c077f0f9ae664604a3894b6`. No se modificó ni fusionó esa rama.

## API de servidor

La fuente central es `src/lib/contabilidad/autorizacion-fiscal-b1.ts`. `autorizarFiscalB1Tx(conn, solicitud)` recibe una conexión MariaDB con una transacción iniciada y `{ usuarioId, empresaId, entidadId?, accion }`. Los dos primeros valores provienen de la sesión autenticada; la entidad opcional es una restricción adicional y nunca una concesión. `accion` es `consulta`, `gestion` o `aprobacion`; son permisos independientes.

La respuesta es `{ permitido: true, entidadIds: number[] }` o `{ permitido: false, motivo }`, donde el motivo es `SIN_AUTORIZACION_FISCAL`, `SIN_AUTORIZACION_ENTIDAD` o `NO_INTEGRADO`. Un filtro de entidad concreta solo produce esa entidad o denegación. Usuario inactivo, empresa ajena, entidad inactiva, asignación no vigente, permiso ausente, parámetro inválido y fallo de la fuente se deniegan. No existe excepción por rol ni se sustituye el permiso propio del módulo.

El proveedor utiliza `SELECT ... FOR UPDATE` y no tiene caché. La transacción debe mantenerse abierta hasta terminar la operación protegida, y toda revocación debe actualizar la misma asignación en una transacción: la operación y la revocación se serializan, y una nueva operación observa la revocación confirmada. No se debe autorizar, cerrar la transacción y después escribir. Si se revoca durante una operación ya autorizada, la revocación espera a que esta termine; una vez confirmada afecta a la siguiente operación, incluso dentro de una sesión activa.

`conAccionFiscalB1(solicitud, callback)` abre la transacción, pasa al callback `entidadIds` y la conexión que mantiene los bloqueos, y confirma o revierte al terminar. `conConsultaFiscalB1(solicitud, callback)` es una variante compatible de consulta que pasa solo los IDs. El callback debe aplicar esos IDs a **todas** las consultas, totales, relaciones y exportaciones. Las funciones `query` y `execute` compartidas reutilizan la conexión fiscal durante el callback; una consulta que abra su propia conexión debe adaptarse expresamente. No se admiten operaciones fiscales anidadas ni combinar este contexto con `conPlazo`. El callback debe esperar todas las operaciones antes de retornar. Las escrituras deben llamar `autorizarFiscalB1Tx` desde la misma transacción que modifica los datos y conservar los bloqueos hasta el commit.

La atribución fiscal del viaje aprobada mediante D1–D3 todavía no está implementada. Este contrato de autorización no acredita por sí solo la entidad de un viaje ni habilita F6/F7; su relación, historial y controles económicos requieren una implementación común y pruebas de aislamiento antes de integrar Reportes Semanales.

## Reportes Semanales

`autorizarRepSemB1Tx(conn, solicitud)` adapta el vocabulario del contrato publicado: `ver_viajes` y `ver_reportes` requieren `consulta`; `gestionar_borradores` requiere `gestion`. Una acción desconocida devuelve `NO_INTEGRADO`. El campo `rol` del contrato de Reportes no concede autorización fiscal y los permisos del módulo se verifican por separado. La adaptación solo utiliza motivos presentes en el contrato de Reportes; no distingue todavía expiración ni revocación histórica mediante un motivo específico.

```ts
await conn.beginTransaction();
try {
  const alcance = await autorizarRepSemB1Tx(conn, {
    usuarioId: sesion.id, empresaId: empresa.id,
    entidadId: filtroEntidad, accion: "ver_reportes",
  });
  if (!alcance.permitido) throw new Error("Acceso fiscal denegado");
  // Consultar dentro de la transacción y limitar entidad_id a alcance.entidadIds.
  await conn.commit();
} catch (error) {
  await conn.rollback();
  throw error;
}
```

El adaptador aún no está conectado al puerto de Reportes Semanales y no convierte por sí mismo su interfaz asíncrona en una transacción completa. La integración debe asegurar que los datos se leen o modifican durante el mismo alcance transaccional; no basta conservar `entidadIds` y liberar el bloqueo antes de operar.

## Esquema y gobernanza

Requiere `cont_fiscal_asignaciones`, usuarios activos, membresía `usuario_empresa` y `cont_entidades` activas. En laboratorio se aplican, en orden, `sql/migrate-2026-12-fiscal-fuente-preparada.sql`, `sql/migrate-2026-12-fiscal-version-asignacion.sql` y `sql/migrate-2026-12-fiscal-permisos-b1.sql`. La última añade `puede_consultar`, `puede_gestionar` y `puede_aprobar`, todos inicialmente cero. Las concesiones anteriores no se convierten automáticamente en permisos nuevos. No se ha ejecutado esta migración en producción.

La administración segura de autoridades, recuperación, transición de asignaciones históricas y auditoría de concesiones quedan fuera de B1 y requieren la continuación del bloque B. Hasta entonces no debe interpretarse este contrato como habilitación productiva.
