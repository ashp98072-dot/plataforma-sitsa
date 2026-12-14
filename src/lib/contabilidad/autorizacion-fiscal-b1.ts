import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { conConexionFiscal, conexionFiscalActual } from "./conexion-fiscal-contexto";

/** El alcance de usuario y empresa debe proceder de la sesión autenticada. */
export type AccionFiscalB1 = "consulta" | "gestion" | "aprobacion";
export type SolicitudFiscalB1 = { usuarioId: number; empresaId: number; entidadId?: number; accion: AccionFiscalB1 };
export type ResultadoFiscalB1 = { permitido: true; entidadIds: number[] } | { permitido: false; motivo: "SIN_AUTORIZACION_FISCAL" | "SIN_AUTORIZACION_ENTIDAD" | "NO_INTEGRADO" };

const columna: Record<AccionFiscalB1, string> = {
  consulta: "puede_consultar", gestion: "puede_gestionar", aprobacion: "puede_aprobar",
};
const idValido = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

/**
 * El llamador abre una transacción y mantiene los bloqueos hasta completar la operación.
 * No hay caché: la revocación debe serializarse con el mismo registro de asignación.
 * La función falla cerrada si falta el esquema, la conexión falla o el ámbito es inválido.
 */
export async function autorizarFiscalB1Tx(conn: PoolConnection, solicitud: SolicitudFiscalB1): Promise<ResultadoFiscalB1> {
  const { usuarioId, empresaId, entidadId, accion } = solicitud;
  if (!idValido(usuarioId) || !idValido(empresaId) || (entidadId != null && !idValido(entidadId)) || !Object.hasOwn(columna, accion)) {
    return { permitido: false, motivo: "SIN_AUTORIZACION_FISCAL" };
  }
  try {
    const params = entidadId == null ? [empresaId, usuarioId] : [empresaId, usuarioId, entidadId];
    const [rows] = await conn.query<RowDataPacket[]>(`SELECT x.entidad_id FROM cont_fiscal_asignaciones x
      JOIN usuarios u ON u.id=x.usuario_id AND u.activo=1
      JOIN usuario_empresa ue ON ue.empresa_id=x.empresa_id AND ue.usuario_id=x.usuario_id
      JOIN cont_entidades e ON e.empresa_id=x.empresa_id AND e.id=x.entidad_id AND e.activa=1
      WHERE x.empresa_id=? AND x.usuario_id=? AND x.vigente=1 AND x.${columna[accion]}=1${entidadId == null ? "" : " AND x.entidad_id=?"}
      ORDER BY x.entidad_id FOR UPDATE`, params);
    const entidadIds = [...new Set(rows.map(r => Number(r.entidad_id)).filter(id => idValido(id) && (entidadId == null || id === entidadId)))];
    if (entidadIds.length === 0) return { permitido: false, motivo: entidadId == null ? "SIN_AUTORIZACION_FISCAL" : "SIN_AUTORIZACION_ENTIDAD" };
    return { permitido: true, entidadIds };
  } catch (e) {
    // Un conflicto de concurrencia (deadlock / espera de bloqueo agotada) NO es una denegación: el usuario puede estar perfectamente autorizado. Se propaga para que el protocolo
    // transaccional lo reintente o lo informe como conflicto (409); convertirlo en «no autorizado» producía 403 espurios bajo contención. Cualquier otro fallo (esquema ausente,
    // conexión) sigue fallando cerrado.
    if (esConflictoDeConcurrencia(e)) throw e;
    return { permitido: false, motivo: "NO_INTEGRADO" };
  }
}

export const esConflictoDeConcurrencia = (e: unknown): boolean => ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes((e as { code?: string })?.code ?? "");

/** Adaptador de vocabulario para el puerto de Reportes Semanales; no habilita su ruta productiva. */
export function accionFiscalRepSem(accion: string): AccionFiscalB1 | null {
  if (accion === "gestionar_borradores") return "gestion";
  if (accion === "ver_viajes" || accion === "ver_reportes") return "consulta";
  return null;
}

/** Adaptador al contrato de REP-SEM-05-01; el permiso propio del módulo se comprueba por separado. */
export async function autorizarRepSemB1Tx(
  conn: PoolConnection,
  solicitud: { usuarioId: number; empresaId: number; entidadId?: number; accion: string },
): Promise<ResultadoFiscalB1> {
  const accion = accionFiscalRepSem(solicitud.accion);
  if (!accion) return { permitido: false, motivo: "NO_INTEGRADO" };
  return autorizarFiscalB1Tx(conn, { ...solicitud, accion });
}

export class AccesoFiscalB1 extends Error {
  constructor() { super("Sin autorización fiscal para la entidad."); }
}

/** Mantiene bloqueada la concesión hasta que finalice la consulta protegida. */
export async function conAccionFiscalB1<T>(solicitud: SolicitudFiscalB1, consultar: (entidadIds: number[], conn: PoolConnection) => Promise<T>): Promise<T> {
  if (conexionFiscalActual()) throw new Error("No se permiten operaciones fiscales anidadas.");
  const c = await getPool().getConnection();
  let limpio = false;
  try {
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await c.beginTransaction();
    const permiso = await autorizarFiscalB1Tx(c, solicitud);
    if (!permiso.permitido) throw new AccesoFiscalB1();
    const valor = await conConexionFiscal(c, () => consultar(permiso.entidadIds, c));
    await c.commit();
    limpio = true;
    return valor;
  } catch (e) {
    try { await c.rollback(); limpio = true; } catch { /* descartar conexión */ }
    throw e;
  } finally { if (limpio) c.release(); else c.destroy(); }
}

export async function conConsultaFiscalB1<T>(solicitud: Omit<SolicitudFiscalB1, "accion">, consultar: (entidadIds: number[]) => Promise<T>): Promise<T> {
  return conAccionFiscalB1({ ...solicitud, accion: "consulta" }, ids => consultar(ids));
}
