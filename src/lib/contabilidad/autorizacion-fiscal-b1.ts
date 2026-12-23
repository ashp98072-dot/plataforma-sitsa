import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { AccesoContable } from "./ambito";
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
    // ORDEN DE BLOQUEO FIJO, una sentencia por tabla: [cont_entidades si hay entidad concreta →] usuarios → usuario_empresa → cont_entidades (candidatas, por id) → cont_fiscal_asignaciones (por entidad).
    // Un único SELECT … JOIN … FOR UPDATE dejaba el orden de los bloqueos al optimizador: dos sesiones podían recorrer el JOIN en sentido contrario
    // (asignaciones→entidades frente a entidades→asignaciones) y provocar un deadlock real de InnoDB (visto en MariaDB 11.8.9).
    // Con entidad concreta, la entidad se bloquea PRIMERO (orden global: empresa → entidad → autorización fiscal). Los escritores (bloquearAmbito, y los de CxP publicados por Codex) toman
    // la entidad antes que el usuario; si aquí se tomara al revés (usuario → entidad) dos solicitudes del mismo usuario formaban un ciclo y se abortaban (MIL-ACEL-09 §5).
    if (entidadId != null) {
      const [e0] = await conn.query<RowDataPacket[]>("SELECT id FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1 FOR UPDATE", [empresaId, entidadId]);
      if (e0.length === 0) return { permitido: false, motivo: "SIN_AUTORIZACION_ENTIDAD" };
    }
    const [us] = await conn.query<RowDataPacket[]>("SELECT id FROM usuarios WHERE id=? AND activo=1 FOR UPDATE", [usuarioId]);
    if (us.length === 0) return { permitido: false, motivo: entidadId == null ? "SIN_AUTORIZACION_FISCAL" : "SIN_AUTORIZACION_ENTIDAD" };
    const [ue] = await conn.query<RowDataPacket[]>("SELECT usuario_id FROM usuario_empresa WHERE empresa_id=? AND usuario_id=? FOR UPDATE", [empresaId, usuarioId]);
    if (ue.length === 0) return { permitido: false, motivo: entidadId == null ? "SIN_AUTORIZACION_FISCAL" : "SIN_AUTORIZACION_ENTIDAD" };
    const filtro = `empresa_id=? AND usuario_id=? AND vigente=1 AND ${columna[accion]}=1${entidadId == null ? "" : " AND entidad_id=?"}`;
    const params = entidadId == null ? [empresaId, usuarioId] : [empresaId, usuarioId, entidadId];
    const [cand] = await conn.query<RowDataPacket[]>(`SELECT DISTINCT entidad_id FROM cont_fiscal_asignaciones WHERE ${filtro} ORDER BY entidad_id`, params);
    const candidatas = cand.map(r => Number(r.entidad_id)).filter(idValido);
    if (candidatas.length === 0) return { permitido: false, motivo: entidadId == null ? "SIN_AUTORIZACION_FISCAL" : "SIN_AUTORIZACION_ENTIDAD" };
    const [ents] = await conn.query<RowDataPacket[]>("SELECT id FROM cont_entidades WHERE empresa_id=? AND activa=1 AND id IN (?) ORDER BY id FOR UPDATE", [empresaId, candidatas]);
    const activas = ents.map(r => Number(r.id)).filter(idValido);
    if (activas.length === 0) return { permitido: false, motivo: entidadId == null ? "SIN_AUTORIZACION_FISCAL" : "SIN_AUTORIZACION_ENTIDAD" };
    // Relectura con bloqueo: la concesión queda bloqueada hasta el final y la revocación concurrente se serializa contra este mismo registro.
    const [rows] = await conn.query<RowDataPacket[]>(`SELECT entidad_id FROM cont_fiscal_asignaciones WHERE ${filtro} AND entidad_id IN (?) ORDER BY entidad_id FOR UPDATE`, [...params, activas]);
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

/** Perfil de prueba RESTRINGIDO que no instala el esquema B1 (p. ej. pruebas de un módulo aislado). Solo con esta variable explícita se tolera la ausencia de la tabla de asignaciones. */
export const perfilRestringidoSinB1 = () => {
  // MIL-CONSOL-17 P0-B: la variable por sí sola NO basta. Solo se respeta en un arnés de pruebas identificado (Vitest) o en GitHub Actions con CI y fuera de producción;
  // en producción o en cualquier instalación consolidada con el esquema B1 incompleto, el control falla cerrado aunque la variable esté puesta por accidente.
  if (process.env.MIL_PERFIL_RESTRINGIDO_SIN_B1 !== "SI") return false;
  if (process.env.NODE_ENV === "production") return false;
  return process.env.VITEST === "true" || (process.env.GITHUB_ACTIONS === "true" && process.env.CI === "true");
};

/**
 * MIL-CONSOL-16 P0-D (R02/R07): los escritores financieros que no tenían autorización fiscal por entidad (Tesorería y CxP heredado) exigen, DENTRO de su transacción y
 * después de bloquear empresa y entidad, que el usuario de la sesión tenga una asignación fiscal vigente de gestión o de aprobación sobre ESA entidad. Falla cerrada:
 * esquema ausente, usuario inactivo, sin vínculo con la empresa, asignación revocada o de otra entidad → 403.
 */
/** Tablas que solo existen en una instalación consolidada/laboratorio: su presencia con el esquema B1 incompleto impide el perfil restringido. */
export const MARCAS_INSTALACION_CONSOLIDADA = ["cont_fiscal_autoridades", "cont_fiscal_eventos", "cont_fiscal_estado_reportes", "cont_motor_laboratorio", "cont_lab_desechable", "rep_arnes_identidad", "cont_acceso_log"] as const;
export async function exigirFiscalEscrituraTx(conn: PoolConnection, s: { usuarioId: number; empresaId: number; entidadId: number }): Promise<void> {
  if (perfilRestringidoSinB1()) {
    // MIL-CONSOL-18: incluso en CI, una instalación CONSOLIDADA incompleta (falta la asignación pero existen otras tablas del esquema fiscal/laboratorio) NO omite B1: falla cerrado.
    const [t] = await conn.query<RowDataPacket[]>(`SELECT SUM(table_name='cont_fiscal_asignaciones') asignaciones, SUM(table_name IN (${MARCAS_INSTALACION_CONSOLIDADA.map(() => "?").join(",")})) consolidadas
      FROM information_schema.tables WHERE table_schema=DATABASE()`, [...MARCAS_INSTALACION_CONSOLIDADA]);
    if (Number(t[0]?.asignaciones ?? 0) === 0 && Number(t[0]?.consolidadas ?? 0) === 0) return;
  }
  for (const accion of ["gestion", "aprobacion"] as const) {
    const r = await autorizarFiscalB1Tx(conn, { ...s, accion });
    if (r.permitido) return;
  }
  throw new ErrorFiscalB1("El usuario no tiene autorización fiscal vigente para esta entidad.");
}
export class ErrorFiscalB1 extends AccesoContable { readonly codigo = "SIN_AUTORIZACION_FISCAL"; constructor(message: string) { super(message, 403); } }
