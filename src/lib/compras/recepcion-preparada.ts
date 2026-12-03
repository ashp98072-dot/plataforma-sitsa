/** Preparación interna: no existe una vía para habilitarla con configuración o permisos. */
export const RECEPCION_HABILITADA = false;
export const PERMISOS_RECEPCION = Object.freeze({ ver: "compras_recepcion_ver", registrar: "compras_recepcion_registrar" });
/** No conectada a rutas ni a un núcleo de escritura. */
export async function registrarRecepcionPreparada(_entrada: unknown): Promise<never> {
  throw new Error("RECEPCION_DESHABILITADA");
}
