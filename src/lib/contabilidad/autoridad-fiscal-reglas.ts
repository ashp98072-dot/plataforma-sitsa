/** Reglas puras; el servicio debe consultar y bloquear los datos en una misma transacción. */
export type AutoridadFiscal = { usuarioId: number; activa: boolean; usuarioActivo: boolean; miembroEmpresa: boolean };
export type AccionFiscal = 'conceder_consulta' | 'revocar_consulta' | 'designar_autoridad' | 'revocar_autoridad';
export type DecisionFiscal = { permitido: true } | { permitido: false; motivo: 'ACCION_INVALIDA' | 'ACTOR_NO_AUTORIZADO' | 'AUTOASIGNACION' | 'DESTINATARIO_NO_VALIDO' | 'ULTIMA_AUTORIDAD' | 'REQUIERE_GERENCIA' };

/** No implementa la recuperación excepcional; esa vía requiere doble aprobación independiente. */
export function decidirCambioFiscal(actorId: number, destinatarioId: number, accion: unknown, autoridades: readonly AutoridadFiscal[], destinatarioValido: boolean): DecisionFiscal {
  if (accion !== 'conceder_consulta' && accion !== 'revocar_consulta' && accion !== 'designar_autoridad' && accion !== 'revocar_autoridad') return { permitido: false, motivo: 'ACCION_INVALIDA' };
  const valida = (a: AutoridadFiscal) => a.activa && a.usuarioActivo && a.miembroEmpresa;
  if (!Number.isSafeInteger(actorId) || actorId < 1 || !autoridades.some(a => a.usuarioId === actorId && valida(a))) return { permitido: false, motivo: 'ACTOR_NO_AUTORIZADO' };
  if (!Number.isSafeInteger(destinatarioId) || destinatarioId < 1 || (!destinatarioValido && (accion === 'conceder_consulta' || accion === 'designar_autoridad'))) return { permitido: false, motivo: 'DESTINATARIO_NO_VALIDO' };
  if (actorId === destinatarioId && (accion === 'conceder_consulta' || accion === 'designar_autoridad')) return { permitido: false, motivo: 'AUTOASIGNACION' };
  if (accion === 'designar_autoridad') return { permitido: false, motivo: 'REQUIERE_GERENCIA' };
  if (accion === 'revocar_autoridad' && autoridades.some(a => a.usuarioId === destinatarioId && valida(a)) && !autoridades.some(a => a.usuarioId !== destinatarioId && valida(a))) return { permitido: false, motivo: 'ULTIMA_AUTORIDAD' };
  return { permitido: true };
}
