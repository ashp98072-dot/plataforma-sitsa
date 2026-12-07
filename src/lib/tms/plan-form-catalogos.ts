// PS-H12B — estado de carga de los catálogos del formulario de Programación (unidades, pilotos, auxiliares, clientes, tipos de vehículo).
// Al abrir el formulario las consultas tardan un instante; mientras tanto las listas están vacías de forma PROVISIONAL. Antes esa vacuidad se mostraba como un dato («0 disponibles», «Sin pilotos en RRHH»,
// «Sin coincidencia exacta») y el formulario se podía guardar con recursos incompletos. Lógica PURA (sin React ni red) para probarla directo.
export type EstadoCatalogos = 'cargando' | 'listo' | 'error';
export const MSG_CATALOGOS_CARGANDO = 'Cargando catálogos (unidades, pilotos, auxiliares y clientes)… Espera un momento antes de guardar.';
export const MSG_CATALOGOS_ERROR = 'No se pudieron cargar todos los catálogos. Las listas pueden estar incompletas: recarga la página antes de guardar.';

/**
 * Estado tras terminar las consultas. Un 401/403/404 es «este rol no tiene ese catálogo» (el formulario ya lo manejaba: lista vacía y nombre escrito a mano), NO un fallo. Un error de red (`red: true`) o un
 * 5xx sí deja las listas incompletas por una falla, no por ausencia de datos: `error` (no se puede guardar hasta recargar).
 */
export function estadoTrasCarga(resultado: { red: boolean; respuestas: ReadonlyArray<{ status: number }> }): EstadoCatalogos {
  if (resultado.red) return 'error';
  return resultado.respuestas.some((r) => r.status >= 500) ? 'error' : 'listo';
}
/** Solo se permite guardar con los catálogos completos. */
export const puedeGuardarConCatalogos = (estado: EstadoCatalogos): boolean => estado === 'listo';
