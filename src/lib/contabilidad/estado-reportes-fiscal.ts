import type { PoolConnection, RowDataPacket } from "mysql2/promise";

export type EstadoReportesFiscal = "HABILITADO" | "DESHABILITADO";
export class ErrorEstadoReportes extends Error {
  constructor(readonly codigo: "DATOS_INVALIDOS" | "NO_AUTORIZADO" | "CONFLICTO" | "NO_VERIFICABLE", message: string) { super(message); }
}
const idValido = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

/** Bloquear después de la autorización y antes de viajes o documentos económicos. */
export async function bloquearEstadoReportesFiscalTx(c: PoolConnection, empresaId: number): Promise<{ estado: EstadoReportesFiscal; version: number }> {
  if (!idValido(empresaId)) throw new ErrorEstadoReportes("DATOS_INVALIDOS", "Empresa inválida.");
  try {
    const [filas] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_fiscal_estado_reportes WHERE empresa_id=? FOR UPDATE", [empresaId]);
    const version = Number(filas[0]?.version);
    if (filas.length !== 1 || !["HABILITADO", "DESHABILITADO"].includes(String(filas[0].estado)) || !Number.isSafeInteger(version) || version < 1) throw new ErrorEstadoReportes("NO_VERIFICABLE", "Estado de Reportes no verificable.");
    return { estado: filas[0].estado as EstadoReportesFiscal, version };
  } catch (e) {
    if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string })?.code ?? "")) throw new ErrorEstadoReportes("NO_VERIFICABLE", "Esquema de estado de Reportes incompleto.");
    throw e;
  }
}

async function existenReportesOVinculos(c: PoolConnection, empresaId: number): Promise<boolean> {
  try {
    // Las tres consultas se ejecutan incluso cuando la primera ya encontró filas.
    const [reportes] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE empresa_id=? LIMIT 1 FOR UPDATE", [empresaId]);
    const [lineas] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reporte_lineas WHERE empresa_id=? LIMIT 1 FOR UPDATE", [empresaId]);
    const [vinculos] = await c.query<RowDataPacket[]>("SELECT id FROM rep_linea_facturas WHERE empresa_id=? LIMIT 1 FOR UPDATE", [empresaId]);
    return !!(reportes.length || lineas.length || vinculos.length);
  } catch (e) {
    if (["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string })?.code ?? "")) throw new ErrorEstadoReportes("NO_VERIFICABLE", "Esquema de Reportes incompleto.");
    throw e;
  }
}

/** El llamador debe abrir la transacción y mantenerla hasta confirmar o revertir. */
export async function registrarEstadoReportesFiscalTx(c: PoolConnection, s: { empresaId: number; actorId: number; estado: EstadoReportesFiscal; versionEsperada: number; motivo: string }): Promise<number> {
  if (![s.empresaId, s.actorId].every(idValido) || !Number.isSafeInteger(s.versionEsperada) || s.versionEsperada < 0 || s.versionEsperada >= 4294967295 || !["HABILITADO", "DESHABILITADO"].includes(s.estado) || typeof s.motivo !== "string" || s.motivo.trim().length < 3 || s.motivo.trim().length > 500) throw new ErrorEstadoReportes("DATOS_INVALIDOS", "Datos inválidos.");
  const [empresa] = await c.query<RowDataPacket[]>("SELECT id FROM empresas WHERE id=? FOR UPDATE", [s.empresaId]);
  const [autoridad] = await c.query<RowDataPacket[]>(`SELECT a.usuario_id FROM cont_fiscal_autoridades a
    JOIN usuarios u ON u.id=a.usuario_id AND u.activo=1 JOIN usuario_empresa ue ON ue.empresa_id=a.empresa_id AND ue.usuario_id=a.usuario_id
    WHERE a.empresa_id=? AND a.usuario_id=? AND a.activa=1 FOR UPDATE`, [s.empresaId, s.actorId]);
  if (empresa.length !== 1 || autoridad.length !== 1) throw new ErrorEstadoReportes("NO_AUTORIZADO", "Sin autorización fiscal.");
  const [actual] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_fiscal_estado_reportes WHERE empresa_id=? FOR UPDATE", [s.empresaId]);
  const version = actual.length ? Number(actual[0].version) : 0;
  if (version !== s.versionEsperada) throw new ErrorEstadoReportes("CONFLICTO", "Estado de Reportes desactualizado.");
  const existen = await existenReportesOVinculos(c, s.empresaId);
  if (s.estado === "DESHABILITADO" && existen) throw new ErrorEstadoReportes("CONFLICTO", "Existen reportes o vinculaciones que requieren revisión.");
  if (actual.length && actual[0].estado === s.estado) return version;
  const siguiente = version + 1;
  await c.query("INSERT INTO cont_fiscal_estado_reportes(empresa_id,estado,version,actualizado_por) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE estado=VALUES(estado),version=VALUES(version),actualizado_por=VALUES(actualizado_por)", [s.empresaId, s.estado, siguiente, s.actorId]);
  await c.query("INSERT INTO cont_fiscal_estado_reportes_historial(empresa_id,estado_anterior,estado_nuevo,version,actor_id,motivo) VALUES(?,?,?,?,?,?)", [s.empresaId, actual[0]?.estado ?? null, s.estado, siguiente, s.actorId, s.motivo.trim()]);
  return siguiente;
}

/** Falta de fila o esquema nunca significa módulo deshabilitado. */
export async function leerEstadoReportesFiscalTx(c: PoolConnection, empresaId: number): Promise<{ estado: EstadoReportesFiscal; version: number; integracionAcreditada: false }> {
  if (!idValido(empresaId)) throw new ErrorEstadoReportes("DATOS_INVALIDOS", "Empresa inválida.");
  const [filas] = await c.query<RowDataPacket[]>("SELECT estado,version FROM cont_fiscal_estado_reportes WHERE empresa_id=? FOR UPDATE", [empresaId]);
  if (filas.length !== 1 || !["HABILITADO", "DESHABILITADO"].includes(String(filas[0].estado))) throw new ErrorEstadoReportes("NO_VERIFICABLE", "Estado de Reportes no verificable.");
  const existen = await existenReportesOVinculos(c, empresaId);
  if (filas[0].estado === "DESHABILITADO" && existen) throw new ErrorEstadoReportes("CONFLICTO", "El estado declarado contradice los reportes existentes.");
  return { estado: filas[0].estado as EstadoReportesFiscal, version: Number(filas[0].version), integracionAcreditada: false };
}
