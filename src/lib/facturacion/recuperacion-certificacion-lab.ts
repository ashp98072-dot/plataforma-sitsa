/**
 * MIL-ACEL-CIERRE-01 P0-A — recuperación controlada de facturas EMITIDAS sin certificar (laboratorio, certificador SIMULADO).
 *
 * Orquesta, sin escritor alternativo: (1) certificación por el servicio FEL (`solicitarRecuperacionCertificacion`, misma máquina de estados e idempotencia: ante un documento
 * PENDIENTE/INCIERTO consulta antes de reenviar); (2) si queda CERTIFICADO, la contabilización explícita existente (`regularizarContabilizacionFactura`, un único evento/asiento).
 * No consume correlativos ni crea facturas; B1 y permisos los aplican los escritores reutilizados. Importa el servicio FEL por INYECCIÓN (la guarda FEL-2A prohíbe importarlo desde fuera de src/lib/fel).
 * Sin ruta ni UI por la misma razón; el rechazo definitivo NO se recupera (decisión de negocio pendiente).
 */
import { produccionReal } from "@/lib/homologacion/estado";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { clasificarFacturasLote, type ClaseContableFactura } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import { getPool, query } from "@/lib/db";
import { regularizarContabilizacionFactura, type ResultadoContFactura } from "@/lib/facturacion/contabilizacion";

export type ActorRecuperacion = { empresaId: number; usuarioId: number; usuario: string };
/** Contrato mínimo del servicio FEL que se inyecta (estructural: este módulo no importa FEL). */
export type ServicioRecuperacionFel = {
  solicitarRecuperacionCertificacion(actor: ActorRecuperacion, e: { facturaId: number; claveSolicitud: string }): Promise<
    | { resultado: "DOCUMENTO"; documento: { id?: number; estado: string }; idempotente: boolean; enProceso: boolean }
    | { resultado: "BLOQUEADO"; bloqueos: { codigo: string; mensaje: string }[] }
    | { resultado: "ERROR_CONFIG"; codigo: string; mensaje: string }
    | { resultado: "ANULACION_INCIERTA"; mensaje: string }>;
};
export type ResultadoRecuperacion =
  | { estado: "RECUPERADA"; documentoEstado: "CERTIFICADO"; contabilizacion: ResultadoContFactura }
  | { estado: "YA_CONTABILIZADA" }
  | { estado: "PENDIENTE_CONFIRMACION"; documentoEstado: string }   // incertidumbre: no se reenvía; la siguiente llamada consulta primero
  | { estado: "RECHAZO_DEFINITIVO"; mensaje: string }
  | { estado: "FALLO_TEMPORAL"; codigo: string; mensaje: string }   // reintentable con la misma clave
  | { estado: "BLOQUEADA"; codigo: string; mensaje: string };

const CLASES_RECUPERABLES: ClaseContableFactura[] = ["PENDIENTE_CERTIFICACION", "CERTIFICADA_SIN_ASIENTO"];

export async function recuperarFacturaPendienteLab(actor: ActorRecuperacion, facturaId: number, fel: ServicioRecuperacionFel, claveSolicitud: string): Promise<ResultadoRecuperacion> {
  // Gate de laboratorio: base MARCADA como laboratorio (cont_motor_laboratorio) y fuera de producción; sin certificador real posible (el servicio inyectado es el simulado).
  const cn = await getPool().getConnection();
  let lab = false;
  try { lab = await esLaboratorioTx(cn); } finally { cn.release(); }
  if (produccionReal() || !lab) return { estado: "BLOQUEADA", codigo: "SOLO_LABORATORIO", mensaje: "La recuperación de certificación solo existe en laboratorio con certificador simulado." };
  const clase = (await clasificarFacturasLote(async (sql, p) => (await query(sql, p as never)) as never, actor.empresaId, [facturaId])).get(facturaId);
  if (!clase) return { estado: "BLOQUEADA", codigo: "FACTURA_INEXISTENTE", mensaje: "Factura no encontrada." };
  if (clase === "CONTABILIZADA") return { estado: "YA_CONTABILIZADA" };
  if (!CLASES_RECUPERABLES.includes(clase)) {
    return clase === "CERTIFICACION_RECHAZADA"
      ? { estado: "RECHAZO_DEFINITIVO", mensaje: "La certificación fue rechazada de forma definitiva: no se recupera." }
      : { estado: "BLOQUEADA", codigo: "CLASE_NO_RECUPERABLE", mensaje: `La factura (${clase}) no es recuperable.` };
  }
  if (clase === "CERTIFICADA_SIN_ASIENTO") return { estado: "RECUPERADA", documentoEstado: "CERTIFICADO", contabilizacion: await regularizarContabilizacionFactura(actor, facturaId) };
  const r = await fel.solicitarRecuperacionCertificacion(actor, { facturaId, claveSolicitud });
  if (r.resultado === "BLOQUEADO") {
    const b = r.bloqueos[0];
    return b?.codigo === "RECUPERACION_RECHAZO_DEFINITIVO" ? { estado: "RECHAZO_DEFINITIVO", mensaje: b.mensaje } : { estado: "BLOQUEADA", codigo: b?.codigo ?? "BLOQUEADO", mensaje: b?.mensaje ?? "Bloqueada." };
  }
  if (r.resultado === "ERROR_CONFIG") return { estado: "FALLO_TEMPORAL", codigo: r.codigo, mensaje: r.mensaje };
  if (r.resultado === "ANULACION_INCIERTA") return { estado: "BLOQUEADA", codigo: "ANULACION_INCIERTA", mensaje: r.mensaje };
  if (r.documento.estado === "CERTIFICADO") return { estado: "RECUPERADA", documentoEstado: "CERTIFICADO", contabilizacion: await regularizarContabilizacionFactura(actor, facturaId) };
  if (r.documento.estado === "RECHAZADO") return { estado: "RECHAZO_DEFINITIVO", mensaje: "El certificador simulado rechazó el documento." };
  return { estado: "PENDIENTE_CONFIRMACION", documentoEstado: r.documento.estado };
}
