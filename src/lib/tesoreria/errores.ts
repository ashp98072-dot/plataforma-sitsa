export class ErrorTes extends Error {
  constructor(message: string, public status = 400, public codigo = "SOLICITUD_INVALIDA") { super(message); }
}
export const ErroresTes = {
  politica: () => new ErrorTes("La política de numeración de cheques de la entidad no está configurada.", 409, "POLITICA_NO_CONFIGURADA"),
  version: () => new ErrorTes("El registro cambió. Recarga e inténtalo de nuevo.", 409, "VERSION_OBSOLETA"),
  noEncontrado: (que: string) => new ErrorTes(`${que} no encontrada en esta entidad.`, 404, "NO_ENCONTRADO"),
};
