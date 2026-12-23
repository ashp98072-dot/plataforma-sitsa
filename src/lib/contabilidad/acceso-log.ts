import type { RowDataPacket } from "mysql2";
import { execute, query } from "@/lib/db";

/**
 * MIL-CONSOL-17/18 R04 — Bitácora de accesos de LECTURA a módulos financieros (laboratorio: la tabla `cont_acceso_log` es insert-only, ver sql/lab-2026-12-acceso-log-migrate.sql).
 * Registro best-effort: NUNCA rompe ni retrasa la lectura. Guarda usuario (de la SESIÓN), empresa, entidad, módulo, recurso (ruta sin identificadores), acción y resultado; no guarda
 * datos del documento, parámetros de consulta ni contenido. Un fallo de persistencia NO se silencia: se cuenta y se expone en `diagnosticoAccesoLog()` (y en la consulta) sin datos sensibles.
 * Sin la tabla instalada (bases reales: la migración NO está autorizada) el registro se omite y se recuerda 60 s para no consultar la base en cada lectura.
 */
export type EventoAcceso = { empresaId: number; entidadId: number | null; usuarioId: number; modulo: string; recurso: string; resultado: "PERMITIDO" | "DENEGADO" };
const MODULO = /^[a-z0-9_-]{1,40}$/, RECURSO = /^[a-z0-9_./-]{1,80}$/;

const diag = { intentos: 0, registrados: 0, omitidosPorTablaAusente: 0, fallos: 0, ultimoCodigo: null as string | null, ultimoFallo: null as string | null };
let sinTablaHasta = 0;
export const diagnosticoAccesoLog = () => ({ ...diag });
export const reiniciarDiagnosticoAccesoLog = () => { Object.assign(diag, { intentos: 0, registrados: 0, omitidosPorTablaAusente: 0, fallos: 0, ultimoCodigo: null, ultimoFallo: null }); sinTablaHasta = 0; };

export async function registrarAcceso(e: EventoAcceso): Promise<boolean> {
  if (!MODULO.test(e.modulo) || !RECURSO.test(e.recurso) || !Number.isInteger(e.empresaId) || !Number.isInteger(e.usuarioId) || (e.entidadId != null && !Number.isInteger(e.entidadId))) return false;
  diag.intentos++;
  if (Date.now() < sinTablaHasta) { diag.omitidosPorTablaAusente++; return false; }
  try {
    await execute("INSERT INTO cont_acceso_log (empresa_id, entidad_id, usuario_id, modulo, recurso, accion, resultado) VALUES (?,?,?,?,?,'LECTURA',?)",
      [e.empresaId, e.entidadId, e.usuarioId, e.modulo, e.recurso, e.resultado]);
    diag.registrados++; return true;
  } catch (err) {
    const code = (err as { code?: string }).code ?? "DESCONOCIDO";
    if (code === "ER_NO_SUCH_TABLE") { sinTablaHasta = Date.now() + 60_000; diag.omitidosPorTablaAusente++; return false; }
    diag.fallos++; diag.ultimoCodigo = code; diag.ultimoFallo = new Date().toISOString();
    console.error("[acceso-log] fallo de persistencia", { code });   // solo el código: nunca usuario, ruta ni datos
    return false;
  }
}

/** Recurso estable a partir de la ruta: «/api/empresas/<slug>/contabilidad/tesoreria/extractos/12/x» → «tesoreria/extractos/_id/x». Sin consulta ni identificadores. */
export function recursoDeRuta(url: string): string {
  const ruta = new URL(url).pathname.replace(/^\/api\/empresas\/[^/]+\//, "").replace(/^contabilidad\//, "");
  return ruta.split("/").filter(Boolean).map(s => (/^\d+$/.test(s) ? "_id" : s.toLowerCase().replace(/[^a-z0-9_.-]/g, "-"))).join("/").slice(0, 80) || "raiz";
}

/** Registra el resultado de una LECTURA (GET): <400 permitido; 401/403/404 denegado; otros errores no son decisiones de acceso. */
export async function registrarAccesoRespuesta(req: Request, c: { empresaId: number; entidadId: number | null; usuarioId: number; modulo: string }, status: number): Promise<void> {
  if (req.method !== "GET") return;
  const resultado = status < 400 ? "PERMITIDO" : status === 401 || status === 403 || status === 404 ? "DENEGADO" : null;
  if (!resultado) return;
  await registrarAcceso({ ...c, recurso: recursoDeRuta(req.url), resultado });
}

export class FiltroAccesoInvalido extends Error { constructor(m: string) { super(m); } }
export type FiltroAcceso = { entidadIds: number[]; usuarioId?: number | null; modulo?: string | null; resultado?: string | null; desde?: string | null; hasta?: string | null; pagina?: number; tamano?: number };
export type FilaAcceso = { id: number; entidadId: number; usuarioId: number; usuario: string | null; modulo: string; recurso: string; accion: string; resultado: string; creadoEn: string };
const fechaOk = (f: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false; const d = new Date(`${f}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().startsWith(f); };

/**
 * Consulta SOLO las entidades indicadas (`entidadIds`, ya autorizadas por B1 en el llamador). Filtros inválidos se RECHAZAN (no se ignoran en silencio). Paginada con total.
 * Los accesos sin entidad (entidad_id NULL) no pertenecen a ninguna entidad autorizada y no se devuelven: la auditoría global requeriría un permiso y contrato propios que no existen.
 */
export async function consultarAccesos(empresaId: number, f: FiltroAcceso): Promise<{ instalada: boolean; filas: FilaAcceso[]; total: number; pagina: number; tamano: number }> {
  const ids = [...new Set(f.entidadIds)].filter(n => Number.isSafeInteger(n) && n > 0);
  const tamano = f.tamano ?? 50, pagina = f.pagina ?? 1;
  if (!Number.isInteger(tamano) || tamano < 1 || tamano > 200) throw new FiltroAccesoInvalido("Tamaño de página inválido (1–200).");
  if (!Number.isInteger(pagina) || pagina < 1 || pagina > 100000) throw new FiltroAccesoInvalido("Página inválida.");
  if (f.usuarioId != null && (!Number.isSafeInteger(f.usuarioId) || f.usuarioId < 1)) throw new FiltroAccesoInvalido("Usuario inválido.");
  if (f.modulo && !MODULO.test(f.modulo)) throw new FiltroAccesoInvalido("Módulo inválido.");
  if (f.resultado && !["PERMITIDO", "DENEGADO"].includes(f.resultado)) throw new FiltroAccesoInvalido("Resultado inválido.");
  if (f.desde && !fechaOk(f.desde)) throw new FiltroAccesoInvalido("Fecha «desde» inválida.");
  if (f.hasta && !fechaOk(f.hasta)) throw new FiltroAccesoInvalido("Fecha «hasta» inválida.");
  if (!ids.length) return { instalada: true, filas: [], total: 0, pagina, tamano };
  const w = ["a.empresa_id = ?", "a.entidad_id IN (?)"], p: unknown[] = [empresaId, ids];
  if (f.usuarioId) { w.push("a.usuario_id = ?"); p.push(f.usuarioId); }
  if (f.modulo) { w.push("a.modulo = ?"); p.push(f.modulo); }
  if (f.resultado) { w.push("a.resultado = ?"); p.push(f.resultado); }
  if (f.desde) { w.push("a.creado_en >= ?"); p.push(`${f.desde} 00:00:00`); }
  if (f.hasta) { w.push("a.creado_en < DATE_ADD(?, INTERVAL 1 DAY)"); p.push(f.hasta); }
  try {
    const [tot] = await query<RowDataPacket[]>(`SELECT COUNT(*) n FROM cont_acceso_log a WHERE ${w.join(" AND ")}`, p as never[]);
    const filas = await query<RowDataPacket[]>(
      `SELECT a.id, a.entidad_id, a.usuario_id, u.username usuario, a.modulo, a.recurso, a.accion, a.resultado, DATE_FORMAT(a.creado_en,'%Y-%m-%d %H:%i:%s') creado
         FROM cont_acceso_log a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE ${w.join(" AND ")} ORDER BY a.id DESC LIMIT ${tamano} OFFSET ${(pagina - 1) * tamano}`, p as never[]);
    return { instalada: true, total: Number(tot.n), pagina, tamano, filas: filas.map(r => ({ id: Number(r.id), entidadId: Number(r.entidad_id), usuarioId: Number(r.usuario_id), usuario: r.usuario ?? null, modulo: String(r.modulo), recurso: String(r.recurso), accion: String(r.accion), resultado: String(r.resultado), creadoEn: String(r.creado) })) };
  } catch (e) {
    if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return { instalada: false, filas: [], total: 0, pagina, tamano };
    throw e;
  }
}
