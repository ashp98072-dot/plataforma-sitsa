/**
 * D11 (MIL-CONSOL-11, SOLO laboratorio): ejecución CONTROLADA de `reconciliarPendientes` contra el proveedor SIMULADO.
 *  - NUNCA reenvía ni certifica: reconciliarPendientes solo CONSULTA; la unicidad (referencia, serie/número, autorización) sigue impuesta por la base.
 *  - Una sola ejecución activa por empresa (clave única); un lote limitado (1–200); modo MANUAL o PROGRAMADA (según programa vigente).
 *  - Latido y arrendamiento: una ejecución EN_CURSO sin latido reciente se marca INTERRUMPIDA y otra puede tomar el relevo.
 *  - Historial por empresa (y entidad opcional). El programa guarda intervalo y lote; `ejecutarSiCorresponde` lo invoca un planificador externo.
 * Exige NODE_ENV≠production y FEL_ANULACION_SIMULADA=LABORATORIO (mismo contrato que la anulación simulada): el servicio recibido solo resuelve el proveedor MOCK.
 */
import { produccionReal } from "@/lib/homologacion/estado";
import type { RowDataPacket } from "mysql2";
import { getPool } from "@/lib/db";
import { resumenNumeracionFiscal } from "./numeracion";
import { MockFelProvider } from "./providers/mock";
import { crearServicioFel, type ActorFel } from "./servicio";
/** Error propio del laboratorio de reconciliación (no amplía los códigos del dominio FEL). */
export class ErrorReconciliacion extends Error { constructor(readonly codigo: string, mensaje: string, readonly status = 409) { super(mensaje); this.name = "ErrorReconciliacion"; } }

type Servicio = { reconciliarPendientes(actor: ActorFel, opc?: { limite?: number; entidadId?: number }): Promise<unknown> };
export const ARRENDAMIENTO_SEGUNDOS = 600;
const lab = () => { if (produccionReal() || process.env.FEL_ANULACION_SIMULADA !== "LABORATORIO") throw new ErrorReconciliacion("NO_DISPONIBLE", "La reconciliación periódica solo existe en el entorno de laboratorio con proveedor simulado.", 503); };
const lim = (v: unknown) => { const n = Number(v ?? 50); if (!Number.isSafeInteger(n) || n < 1 || n > 200) throw new ErrorReconciliacion("CAMPO_INVALIDO", "El lote debe estar entre 1 y 200 documentos.", 400); return n; };

export async function ejecutarReconciliacionLab(servicio: Servicio, actor: ActorFel, opc: { modo?: "MANUAL" | "PROGRAMADA"; limite?: unknown; entidadId?: number | null } = {}) {
  lab();
  const modo = opc.modo ?? "MANUAL", limite = lim(opc.limite), entidadId = opc.entidadId ?? null;
  if (entidadId !== null && (!Number.isSafeInteger(entidadId) || entidadId < 1)) throw new ErrorReconciliacion("CAMPO_INVALIDO", "Entidad inválida.", 400);
  const pool = getPool();
  if (entidadId !== null) {
    const [e] = await pool.query<RowDataPacket[]>("SELECT 1 FROM cont_entidades WHERE empresa_id=? AND id=?", [actor.empresaId, entidadId]).catch(() => [[{ x: 1 }]] as unknown as [RowDataPacket[]]);
    if (!e.length) throw new ErrorReconciliacion("NO_ENCONTRADO", "Entidad no encontrada en esta empresa.", 404);
  }
  // toma el relevo de ejecuciones sin latido reciente y reclama el turno (única activa por empresa)
  await pool.execute("UPDATE fel_reconciliacion_ejecuciones_lab SET estado='INTERRUMPIDA', activa=NULL, finalizado_en=NOW(3), error_codigo='SIN_LATIDO' WHERE empresa_id=? AND estado='EN_CURSO' AND latido_en < DATE_SUB(NOW(3), INTERVAL ? SECOND)", [actor.empresaId, ARRENDAMIENTO_SEGUNDOS]);
  let id: number;
  try {
    const [r] = await pool.execute("INSERT INTO fel_reconciliacion_ejecuciones_lab (empresa_id, entidad_id, modo, limite, iniciado_por) VALUES (?,?,?,?,?)", [actor.empresaId, entidadId, modo, limite, actor.usuarioId]) as unknown as [{ insertId: number }];
    id = Number(r.insertId);
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorReconciliacion("EJECUCION_EN_CURSO", "Ya hay una reconciliación en curso para esta empresa.", 409);
    throw e;
  }
  try {
    const resumen = await servicio.reconciliarPendientes(actor, { limite, ...(entidadId !== null ? { entidadId } : {}) });
    await pool.execute("UPDATE fel_reconciliacion_ejecuciones_lab SET estado='COMPLETADA', activa=NULL, resumen_json=?, finalizado_en=NOW(3), latido_en=NOW(3) WHERE id=? AND estado='EN_CURSO'", [JSON.stringify(resumen), id]);
    return { ejecucionId: id, estado: "COMPLETADA" as const, resumen };
  } catch (e) {
    await pool.execute("UPDATE fel_reconciliacion_ejecuciones_lab SET estado='FALLIDA', activa=NULL, error_codigo=?, finalizado_en=NOW(3) WHERE id=? AND estado='EN_CURSO'", [String((e as { codigo?: string }).codigo ?? "ERROR").slice(0, 60), id]);
    throw e;
  }
}

export async function historialReconciliacionLab(empresaId: number, opc: { entidadId?: number | null; limite?: number } = {}) {
  lab();
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT id, entidad_id, modo, limite, estado, resumen_json, error_codigo, iniciado_por, iniciado_en, finalizado_en FROM fel_reconciliacion_ejecuciones_lab WHERE empresa_id=?${opc.entidadId != null ? " AND (entidad_id=? OR entidad_id IS NULL)" : ""} ORDER BY id DESC LIMIT ?`, opc.entidadId != null ? [empresaId, opc.entidadId, Math.min(opc.limite ?? 50, 200)] : [empresaId, Math.min(opc.limite ?? 50, 200)]);
  return r.map(x => ({ id: Number(x.id), entidadId: x.entidad_id == null ? null : Number(x.entidad_id), modo: String(x.modo), limite: Number(x.limite), estado: String(x.estado), resumen: x.resumen_json ? JSON.parse(String(x.resumen_json)) : null, error: x.error_codigo == null ? null : String(x.error_codigo), iniciadoPor: Number(x.iniciado_por), iniciadoEn: String(x.iniciado_en), finalizadoEn: x.finalizado_en == null ? null : String(x.finalizado_en) }));
}

/** Documentos que requieren reconciliación (PENDIENTE/INCIERTO) y certificados sin XML, de una empresa y, opcionalmente, una entidad. Solo lectura. */
export async function consultarInciertosLab(empresaId: number, entidadId?: number | null) {
  lab();
  const f = entidadId != null ? " AND d.entidad_id=?" : "", p = (x: unknown[]) => (entidadId != null ? [...x, entidadId] : x);
  const [inc] = await getPool().query<RowDataPacket[]>(`SELECT d.id, d.factura_id, d.entidad_id, d.tipo_documento, d.estado, d.ultimo_codigo FROM fel_documentos d WHERE d.empresa_id=? AND d.estado IN ('PENDIENTE','INCIERTO')${f} ORDER BY d.id LIMIT 200`, p([empresaId]));
  const [sx] = await getPool().query<RowDataPacket[]>(`SELECT d.id, d.factura_id, d.entidad_id, d.tipo_documento, d.estado FROM fel_documentos d WHERE d.empresa_id=? AND d.estado='CERTIFICADO'${f} AND NOT EXISTS (SELECT 1 FROM fel_artefactos a WHERE a.empresa_id=d.empresa_id AND a.documento_id=d.id AND a.tipo='XML') ORDER BY d.id LIMIT 200`, p([empresaId]));
  const m = (x: RowDataPacket) => ({ id: Number(x.id), facturaId: Number(x.factura_id), entidadId: Number(x.entidad_id), tipo: String(x.tipo_documento), estado: String(x.estado), codigo: x.ultimo_codigo == null ? null : String(x.ultimo_codigo) });
  return { inciertos: inc.map(m), certificadosSinXml: sx.map(m) };
}

export async function guardarProgramaLab(actor: ActorFel, d: { intervaloMinutos: unknown; limite?: unknown; habilitado: unknown }) {
  lab();
  const iv = Number(d.intervaloMinutos); if (!Number.isSafeInteger(iv) || iv < 5 || iv > 1440) throw new ErrorReconciliacion("CAMPO_INVALIDO", "El intervalo debe estar entre 5 y 1440 minutos.", 400);
  await getPool().execute("INSERT INTO fel_reconciliacion_programa_lab (empresa_id, intervalo_minutos, limite, habilitado, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE intervalo_minutos=VALUES(intervalo_minutos), limite=VALUES(limite), habilitado=VALUES(habilitado), actualizado_por=VALUES(actualizado_por)", [actor.empresaId, iv, lim(d.limite), d.habilitado ? 1 : 0, actor.usuarioId]);
  return consultarProgramaLab(actor.empresaId);
}
export async function consultarProgramaLab(empresaId: number) {
  lab();
  const [r] = await getPool().query<RowDataPacket[]>("SELECT intervalo_minutos, limite, habilitado FROM fel_reconciliacion_programa_lab WHERE empresa_id=?", [empresaId]);
  return r[0] ? { intervaloMinutos: Number(r[0].intervalo_minutos), limite: Number(r[0].limite), habilitado: Number(r[0].habilitado) === 1 } : null;
}

/** Punto de entrada del planificador externo: ejecuta solo si el programa está habilitado y venció el intervalo desde la última ejecución. Nunca reintenta por sí mismo. */
export async function ejecutarSiCorrespondeLab(servicio: Servicio, actor: ActorFel) {
  lab();
  const prog = await consultarProgramaLab(actor.empresaId);
  if (!prog || !prog.habilitado) return { ejecutada: false as const, motivo: "PROGRAMA_NO_HABILITADO" as const };
  const [u] = await getPool().query<RowDataPacket[]>("SELECT 1 FROM fel_reconciliacion_ejecuciones_lab WHERE empresa_id=? AND iniciado_en > DATE_SUB(NOW(3), INTERVAL ? MINUTE) LIMIT 1", [actor.empresaId, prog.intervaloMinutos]);
  if (u.length) return { ejecutada: false as const, motivo: "NO_VENCIDO" as const };
  return { ejecutada: true as const, ...(await ejecutarReconciliacionLab(servicio, actor, { modo: "PROGRAMADA", limite: prog.limite })) };
}

/** Servicio SIMULADO para el entorno aislado de pruebas: solo resuelve el proveedor MOCK (jamás INFILE) y expone el contrato estructural de facturación. */
export function servicioReconciliacionSimulado() {
  const mock = new MockFelProvider({});
  const svc = crearServicioFel({ proveedores: n => (n === mock.nombre ? mock : null) });
  return {
    ejecutar: (a: ActorFel, o: { limite?: unknown; entidadId?: number | null }) => ejecutarReconciliacionLab(svc, a, { modo: "MANUAL", ...o }),
    historial: (e: number, o: { entidadId?: number | null }) => historialReconciliacionLab(e, o),
    inciertos: (e: number, ent?: number | null) => consultarInciertosLab(e, ent),
    programa: (e: number) => consultarProgramaLab(e),
    guardarPrograma: (a: ActorFel, d: { intervaloMinutos: unknown; limite?: unknown; habilitado: unknown }) => guardarProgramaLab(a, d),
    ejecutarSiCorresponde: (a: ActorFel) => ejecutarSiCorrespondeLab(svc, a),
    numeracion: (e: number, ent: number) => resumenNumeracionFiscal(e, ent),
  };
}
