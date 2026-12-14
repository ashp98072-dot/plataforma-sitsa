/**
 * Anulación de facturas CERTIFICADAS (MIL-ACEL-07 §2) — flujo explícito de LABORATORIO:
 *   solicitud → anulación fiscal (proveedor simulado, FUERA de toda transacción de Facturación) → confirmación → anulación local + reverso contable (una transacción).
 * Una factura certificada NO se anula con un simple cambio de estado interno (anularFactura lo rechaza). Si la respuesta es incierta o inexistente, la factura queda en
 * PENDIENTE_CONFIRMACION: sigue Emitida, el documento FEL sigue CERTIFICADO y NO se revierte nada. La reanudación (`completarAnulacionConfirmada`) solo avanza cuando el documento FEL ya figura
 * ANULADO por la vía de FEL; no se inventa el contrato de consulta/anulación de INFILE (FEL-3). La política definitiva queda pendiente de homologación fiscal.
 */
import type { RowDataPacket } from "mysql2/promise";
import { query } from "@/lib/db";
import { conAccionFiscalB1, AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { anularFactura, type ActorFacturacion, type ResultadoSimple } from "./facturas";

/** Contrato estructural mínimo del servicio FEL (se INYECTA: Facturación no importa el módulo FEL; la guarda de arquitectura FEL-2A lo exige). */
export type ResultadoFelAnulacion =
  | { resultado: "DOCUMENTO"; documento: { estado: string }; idempotente: boolean; enProceso: boolean }
  | { resultado: "ANULACION_INCIERTA"; mensaje: string }
  | { resultado: "ERROR_CONFIG"; mensaje: string }
  | { resultado: "BLOQUEADO" };
export type ServicioAnulacionFiscal = { anularDocumento(actor: { empresaId: number; usuarioId: number; usuario: string }, entrada: { documentoId: number; motivo: string; claveSolicitud: string }): Promise<ResultadoFelAnulacion> };
export type ResultadoAnulacionCertificada =
  | { estado: "COMPLETADA"; contabilizacion?: { estado: string; eventoId?: number; asientoId?: number; motivo?: string }; reanudada: boolean }
  | { estado: "PENDIENTE_CONFIRMACION"; mensaje: string }
  | { estado: "RECHAZADA"; error: string; status: number };
const rechazo = (error: string, status = 409): ResultadoAnulacionCertificada => ({ estado: "RECHAZADA", error, status });

async function leer(empresaId: number, facturaId: number) {
  const [f] = await query<RowDataPacket[]>("SELECT estado_admin, entidad_id FROM fact_facturas WHERE empresa_id=? AND id=?", [empresaId, facturaId]);
  if (!f) return null;
  const [d] = await query<RowDataPacket[]>("SELECT id, estado FROM fel_documentos WHERE empresa_id=? AND factura_id=? AND tipo_documento='FACTURA' ORDER BY id DESC LIMIT 1", [empresaId, facturaId]);
  return { estadoAdmin: String(f.estado_admin), entidadId: f.entidad_id == null ? null : Number(f.entidad_id), docId: d ? Number(d.id) : null, docEstado: d ? String(d.estado) : null };
}

/** Cierra localmente una factura cuya anulación fiscal YA está confirmada. Idempotente: si ya estaba anulada devuelve COMPLETADA sin repetir nada. */
async function completar(actor: ActorFacturacion, facturaId: number, motivo: string, reanudada: boolean): Promise<ResultadoAnulacionCertificada> {
  const r: ResultadoSimple = await anularFactura(actor, facturaId, motivo);
  if (r.ok) return { estado: "COMPLETADA", contabilizacion: r.contabilizacion, reanudada };
  if (/ya está anulada/i.test(r.error)) return { estado: "COMPLETADA", reanudada: true };
  return rechazo(r.error, r.status);
}

export async function solicitarAnulacionFactura(actor: ActorFacturacion, facturaId: number, motivo: string, fel: ServicioAnulacionFiscal): Promise<ResultadoAnulacionCertificada> {
  const m = motivo.replace(/\s+/g, " ").trim();
  if (m.length < 5 || m.length > 500) return rechazo("El motivo de anulación debe tener entre 5 y 500 caracteres.", 400);
  const est = await leer(actor.empresaId, facturaId);
  if (!est) return rechazo("Factura no encontrada.", 404);
  if (est.estadoAdmin === "Anulada") return { estado: "COMPLETADA", reanudada: true };
  if (est.docId === null || !["CERTIFICADO", "ANULADO"].includes(est.docEstado ?? "")) return rechazo("La factura no está certificada: usa la anulación normal.", 409);
  if (est.docEstado === "ANULADO") return completar(actor, facturaId, m, true);
  // La anulación fiscal es IRREVERSIBLE: se verifica la autorización fiscal vigente (gestión de la entidad de la factura) ANTES de la llamada externa, en una transacción corta que no queda abierta durante ella.
  if (est.entidadId == null) return rechazo("Sin autorización fiscal para la entidad.", 403);
  try { await conAccionFiscalB1({ usuarioId: actor.usuarioId, empresaId: actor.empresaId, entidadId: est.entidadId, accion: "gestion" }, async () => undefined); }
  catch (e) { if (e instanceof AccesoFiscalB1) return rechazo("Sin autorización fiscal para la entidad.", 403); throw e; }
  try {
    // Llamada externa SIN transacciones ni bloqueos de Facturación abiertos; la clave determinista hace idempotentes los reintentos.
    const r = await fel.anularDocumento({ empresaId: actor.empresaId, usuarioId: actor.usuarioId, usuario: actor.usuario }, { documentoId: est.docId, motivo: m, claveSolicitud: `anulacion-factura-${facturaId}` });
    if (r.resultado === "DOCUMENTO" && r.documento.estado === "ANULADO") return completar(actor, facturaId, m, false);
    if (r.resultado === "DOCUMENTO" && r.enProceso) return { estado: "PENDIENTE_CONFIRMACION", mensaje: "La anulación fiscal está en proceso; no se revierte nada hasta confirmarla." };
    if (r.resultado === "ANULACION_INCIERTA") return { estado: "PENDIENTE_CONFIRMACION", mensaje: r.mensaje };
    if (r.resultado === "ERROR_CONFIG") return rechazo(r.mensaje, 409);
    return rechazo("La anulación fiscal no fue confirmada.", 409);
  } catch (e) {
    if (e instanceof Error && e.name === "ErrorFel") return rechazo(e.message, (e as { status?: number }).status ?? 409);
    throw e;
  }
}

/** Reanuda una anulación pendiente: solo avanza si el documento FEL YA figura ANULADO; si no, sigue pendiente y no se revierte nada. */
export async function completarAnulacionConfirmada(actor: ActorFacturacion, facturaId: number, motivo: string): Promise<ResultadoAnulacionCertificada> {
  const est = await leer(actor.empresaId, facturaId);
  if (!est) return rechazo("Factura no encontrada.", 404);
  if (est.estadoAdmin === "Anulada") return { estado: "COMPLETADA", reanudada: true };
  if (est.docEstado !== "ANULADO") return { estado: "PENDIENTE_CONFIRMACION", mensaje: "La anulación fiscal aún no está confirmada; no se revierte nada." };
  return completar(actor, facturaId, motivo.replace(/\s+/g, " ").trim() || "Anulación de factura certificada", true);
}
