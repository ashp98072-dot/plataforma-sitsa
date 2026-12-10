import type { PoolConnection, RowDataPacket } from 'mysql2/promise';

/** Fuente preparada: no conectada a rutas operativas ni habilitada por esta migración. */
export type AmbitoFuenteFiscal = { empresaId: number; entidadId: number; usuarioId: number };
const idValido = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

/** El llamador conserva la transacción y la conexión hasta terminar la lectura protegida. */
export async function leerAsignacionFiscalTx(c: PoolConnection, a: AmbitoFuenteFiscal): Promise<boolean> {
  if (![a.empresaId,a.entidadId,a.usuarioId].every(idValido)) return false;
  try {
    const [r] = await c.query<RowDataPacket[]>(`SELECT x.vigente FROM cont_fiscal_asignaciones x
      JOIN usuarios u ON u.id=x.usuario_id AND u.activo=1
      JOIN usuario_empresa ue ON ue.empresa_id=x.empresa_id AND ue.usuario_id=x.usuario_id
      JOIN cont_entidades e ON e.empresa_id=x.empresa_id AND e.id=x.entidad_id AND e.activa=1
      WHERE x.empresa_id=? AND x.entidad_id=? AND x.usuario_id=? FOR UPDATE`, [a.empresaId,a.entidadId,a.usuarioId]);
    return r.length === 1 && Number(r[0].vigente) === 1;
  } catch { return false; }
}

/**
 * Requiere transacción abierta. Los IDs de empresa y actor deben proceder de la sesión
 * autenticada, nunca del cuerpo HTTP. El bloqueo de empresa serializa estos cambios.
 * Las bajas y desvinculaciones todavía no participan en este protocolo: no activar en producción.
 */
export async function cambiarAsignacionFiscalTx(c: PoolConnection, empresaId: number, entidadId: number, actorId: number, usuarioId: number, vigente: boolean, motivo: string, versionEsperada: number): Promise<number> {
  if (![empresaId,entidadId,actorId,usuarioId].every(idValido) || !Number.isSafeInteger(versionEsperada) || versionEsperada < 0 || versionEsperada >= 4294967295 || typeof vigente !== 'boolean' || typeof motivo !== 'string' || motivo.trim().length < 3 || motivo.trim().length > 500) throw new Error('Solicitud fiscal inválida.');
  if (vigente && actorId === usuarioId) throw new Error('Autoasignación fiscal no permitida.');
  const [empresa] = await c.query<RowDataPacket[]>('SELECT id FROM empresas WHERE id=? FOR UPDATE',[empresaId]);
  if (empresa.length !== 1) throw new Error('Acceso fiscal denegado.');
  const [autoridad] = await c.query<RowDataPacket[]>(`SELECT a.usuario_id FROM cont_fiscal_autoridades a
    JOIN usuarios u ON u.id=a.usuario_id AND u.activo=1
    JOIN usuario_empresa ue ON ue.empresa_id=a.empresa_id AND ue.usuario_id=a.usuario_id
    WHERE a.empresa_id=? AND a.usuario_id=? AND a.activa=1 FOR UPDATE`,[empresaId,actorId]);
  if (autoridad.length !== 1) throw new Error('Acceso fiscal denegado.');
  const [entidad] = await c.query<RowDataPacket[]>('SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE',[empresaId,entidadId]);
  if (entidad.length !== 1) throw new Error('Acceso fiscal denegado.');
  if (vigente) {
    const [destino] = await c.query<RowDataPacket[]>(`SELECT u.id FROM usuarios u JOIN usuario_empresa ue ON ue.usuario_id=u.id
      WHERE u.id=? AND u.activo=1 AND ue.empresa_id=? FOR UPDATE`,[usuarioId,empresaId]);
    if (destino.length !== 1) throw new Error('Acceso fiscal denegado.');
  }
  const [anterior] = await c.query<RowDataPacket[]>('SELECT vigente,version FROM cont_fiscal_asignaciones WHERE empresa_id=? AND entidad_id=? AND usuario_id=? FOR UPDATE',[empresaId,entidadId,usuarioId]);
  const previo = anterior.length === 1 && Number(anterior[0].vigente) === 1;
  const version = anterior.length === 1 ? Number(anterior[0].version) : 0;
  if (version !== versionEsperada) throw new Error('Versión fiscal desactualizada.');
  if (previo === vigente) return version;
  await c.execute(`INSERT INTO cont_fiscal_asignaciones (empresa_id,entidad_id,usuario_id,vigente,actualizado_por,version) VALUES (?,?,?,?,?,?)
    ON DUPLICATE KEY UPDATE vigente=VALUES(vigente),actualizado_por=VALUES(actualizado_por),version=VALUES(version)`,[empresaId,entidadId,usuarioId,vigente ? 1 : 0,actorId,version+1]);
  await c.execute(`INSERT INTO cont_fiscal_eventos (empresa_id,entidad_id,usuario_id,actor_id,vigente_anterior,vigente_nuevo,motivo)
    VALUES (?,?,?,?,?,?,?)`,[empresaId,entidadId,usuarioId,actorId,previo ? 1 : 0,vigente ? 1 : 0,motivo.trim()]);
  return version + 1;
}
