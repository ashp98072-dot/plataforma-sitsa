/** Contrato preparado, sin fuente ratificada ni rutas conectadas. El adaptador futuro debe
 * comprobar y bloquear la autorización en la misma transacción que la operación protegida.
 * La ausencia de un adaptador o cualquier error deniega. No infiere permisos por rol.
 */
export type AmbitoFiscal = { empresaId: number; entidadId: number; usuarioId: number };
export type EvidenciaFiscal = AmbitoFiscal & { vigente: boolean; ratificada: boolean };
export type LectorFiscalTx = (ambito: Readonly<AmbitoFiscal>) => Promise<EvidenciaFiscal | null>;

export async function autorizacionFiscalPreparada(ambito: AmbitoFiscal, leer?: LectorFiscalTx): Promise<boolean> {
  const { empresaId, entidadId, usuarioId } = ambito;
  if (![empresaId, entidadId, usuarioId].every((id) => Number.isSafeInteger(id) && id > 0) || !leer) return false;
  try {
    const e = await leer(Object.freeze({ empresaId, entidadId, usuarioId }));
    return !!e && e.empresaId === empresaId && e.entidadId === entidadId && e.usuarioId === usuarioId && e.vigente === true && e.ratificada === true;
  } catch { return false; }
}
