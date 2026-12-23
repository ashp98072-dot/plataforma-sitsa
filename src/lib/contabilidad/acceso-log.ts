import type { RowDataPacket } from "mysql2";
import { execute, query } from "@/lib/db";

/**
 * MIL-CONSOL-17 R04 — Bitácora de accesos de LECTURA a módulos financieros (laboratorio: la tabla `cont_acceso_log` es insert-only, ver sql/lab-2026-12-acceso-log-migrate.sql).
 * Registro best-effort: NUNCA rompe ni retrasa la lectura (sin tabla instalada no hace nada). Guarda usuario, empresa, entidad, módulo, recurso, acción y resultado; no guarda datos del
 * documento consultado, parámetros ni contenido. Consulta limitada por empresa (y por entidad opcional); solo quien tenga el permiso de auditoría la consulta (ver la ruta).
 */
export type EventoAcceso = { empresaId: number; entidadId: number | null; usuarioId: number; modulo: string; recurso: string; resultado: "PERMITIDO" | "DENEGADO" };
const MODULO = /^[a-z0-9_-]{1,40}$/, RECURSO = /^[a-z0-9_./-]{1,80}$/;

export async function registrarAcceso(e: EventoAcceso): Promise<void> {
  if (!MODULO.test(e.modulo) || !RECURSO.test(e.recurso) || !Number.isInteger(e.empresaId) || !Number.isInteger(e.usuarioId)) return;
  try {
    await execute("INSERT INTO cont_acceso_log (empresa_id, entidad_id, usuario_id, modulo, recurso, accion, resultado) VALUES (?,?,?,?,?,'LECTURA',?)",
      [e.empresaId, e.entidadId, e.usuarioId, e.modulo, e.recurso, e.resultado]);
  } catch { /* tabla no instalada o fallo transitorio: el acceso legítimo no se interrumpe */ }
}

export type FiltroAcceso = { entidadId?: number | null; usuarioId?: number | null; modulo?: string | null; desde?: string | null; hasta?: string | null; limite?: number };
export type FilaAcceso = { id: number; entidadId: number | null; usuarioId: number; usuario: string | null; modulo: string; recurso: string; accion: string; resultado: string; creadoEn: string };

export async function consultarAccesos(empresaId: number, f: FiltroAcceso): Promise<{ instalada: boolean; filas: FilaAcceso[] }> {
  const w = ["a.empresa_id = ?"], p: unknown[] = [empresaId];
  if (f.entidadId) { w.push("a.entidad_id = ?"); p.push(f.entidadId); }
  if (f.usuarioId) { w.push("a.usuario_id = ?"); p.push(f.usuarioId); }
  if (f.modulo && MODULO.test(f.modulo)) { w.push("a.modulo = ?"); p.push(f.modulo); }
  if (f.desde && /^\d{4}-\d{2}-\d{2}$/.test(f.desde)) { w.push("a.creado_en >= ?"); p.push(`${f.desde} 00:00:00`); }
  if (f.hasta && /^\d{4}-\d{2}-\d{2}$/.test(f.hasta)) { w.push("a.creado_en < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(f.hasta); }
  const limite = Math.min(Math.max(Math.trunc(f.limite ?? 100), 1), 500);
  try {
    const filas = await query<RowDataPacket[]>(
      `SELECT a.id, a.entidad_id, a.usuario_id, u.username usuario, a.modulo, a.recurso, a.accion, a.resultado, DATE_FORMAT(a.creado_en,'%Y-%m-%d %H:%i:%s') creado
         FROM cont_acceso_log a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE ${w.join(" AND ")} ORDER BY a.id DESC LIMIT ${limite}`, p as never[]);
    return { instalada: true, filas: filas.map(r => ({ id: Number(r.id), entidadId: r.entidad_id == null ? null : Number(r.entidad_id), usuarioId: Number(r.usuario_id), usuario: r.usuario ?? null, modulo: String(r.modulo), recurso: String(r.recurso), accion: String(r.accion), resultado: String(r.resultado), creadoEn: String(r.creado) })) };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { instalada: false, filas: [] };
    throw e;
  }
}
