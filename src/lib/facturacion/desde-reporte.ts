/**
 * F7 — Reporte Semanal APROBADO → BORRADOR de factura.
 *
 * Garantías:
 *  - NUNCA emite ni certifica: solo crea la factura en Borrador (la emisión/certificación siguen siendo acciones explícitas).
 *  - Verifica la integridad de la aprobación (la huella congelada debe COINCIDIR con el contenido actual) antes de leer nada.
 *  - Idempotente: repetir (o concurrir) devuelve la MISMA factura; una línea del reporte jamás se factura dos veces
 *    (UNIQUE de línea vigente en rep_linea_facturas + revalidación bajo bloqueo en la misma transacción de creación).
 *  - Trazabilidad reporte↔factura por línea (rep_linea_facturas); anular la factura cierra el vínculo y libera las líneas.
 *  - Tratamiento de IVA: lo define la PLANTILLA del reporte (INCLUIDO | AGREGADO | POR_LINEA). Con POR_LINEA cada línea debe traer
 *    su definición; si falta alguna, la generación se BLOQUEA (nunca se infiere ni se asume).
 *  - Sin proveedores externos ni datos de producción: usa solo el flujo fiscal existente (conTransaccionFiscal vía crearFactura).
 */
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { aprobacionVerificada, type ActorAprob } from "@/lib/reportes-semanales/aprobacion";
import type { ProveedorFiscalTx } from "@/lib/reportes-semanales/fiscal-tx";
import { crearFactura, type ActorFacturacion } from "./facturas";

export type CodigoBloqueoReporte =
  | "REPORTE_INEXISTENTE" | "NO_APROBADO" | "INTEGRIDAD_NO_VERIFICADA" | "SIN_ENTIDAD" | "SIN_LINEAS" | "CLIENTE_SIN_VINCULO"
  | "IVA_NO_DEFINIDO" | "FACTURACION_PARCIAL" | "MONEDAS_MIXTAS" | "RECHAZADA";

export type ResultadoDesdeReporte =
  | { estado: "CREADA" | "REUTILIZADA"; facturaId: number; lineas: number }
  | { estado: "BLOQUEADA"; codigo: CodigoBloqueoReporte; mensaje: string; status: number; lineasSinIva?: string[] };

const bloqueo = (codigo: CodigoBloqueoReporte, mensaje: string, status = 409, extra: { lineasSinIva?: string[] } = {}): ResultadoDesdeReporte => ({ estado: "BLOQUEADA", codigo, mensaje, status, ...extra });

export type OpcionesDesdeReporte = { fiscal: ProveedorFiscalTx; actorAprob: ActorAprob; condicionPago?: "CREDITO" | "CONTADO"; fechaEmision?: string | null };

async function facturasVigentes(reporteId: number, empresaId: number): Promise<{ lineas: number; facturas: number[]; vinculadas: number }> {
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT COUNT(*) AS lineas, SUM(f.id IS NOT NULL) AS vinculadas, GROUP_CONCAT(DISTINCT f.factura_id) AS facturas
       FROM rep_reporte_lineas l LEFT JOIN rep_linea_facturas f ON f.empresa_id = l.empresa_id AND f.linea_id = l.id AND f.vigente = 1
      WHERE l.empresa_id = ? AND l.reporte_id = ? AND l.vigente = 1`, [empresaId, reporteId]);
  const facturas = String(r[0]?.facturas ?? "").split(",").filter(Boolean).map(Number);
  return { lineas: Number(r[0]?.lineas ?? 0), vinculadas: Number(r[0]?.vinculadas ?? 0), facturas };
}

export async function generarBorradorDesdeReporte(actor: ActorFacturacion, reporteId: number, op: OpcionesDesdeReporte): Promise<ResultadoDesdeReporte> {
  const pool = getPool();
  const [cab] = await pool.query<RowDataPacket[]>(
    `SELECT r.estado, r.entidad_id, r.cliente_tms_id, p.iva_tratamiento, c.id AS cliente_id
       FROM rep_reportes r JOIN rep_plantillas p ON p.empresa_id = r.empresa_id AND p.id = r.plantilla_id
       LEFT JOIN clientes c ON c.empresa_id = r.empresa_id AND c.tms_cliente_id = r.cliente_tms_id
      WHERE r.empresa_id = ? AND r.id = ? LIMIT 1`, [actor.empresaId, reporteId]);
  if (!cab.length) return bloqueo("REPORTE_INEXISTENTE", "Reporte no encontrado.", 404);
  if (String(cab[0].estado) !== "APROBADO") return bloqueo("NO_APROBADO", "Solo un reporte APROBADO puede generar un borrador de factura.");
  if (cab[0].entidad_id == null) return bloqueo("SIN_ENTIDAD", "El reporte no tiene entidad fiscal.");
  if (cab[0].cliente_id == null) return bloqueo("CLIENTE_SIN_VINCULO", "El cliente del reporte no está vinculado a Facturación.");

  // Idempotencia: ya facturado completo → misma factura. Parcial → se bloquea (estado inconsistente que requiere revisión humana).
  const previo = await facturasVigentes(reporteId, actor.empresaId);
  if (previo.vinculadas > 0) {
    if (previo.vinculadas === previo.lineas && previo.facturas.length === 1) return { estado: "REUTILIZADA", facturaId: previo.facturas[0], lineas: previo.lineas };
    return bloqueo("FACTURACION_PARCIAL", "Algunas líneas del reporte ya están facturadas; revisa la trazabilidad antes de continuar.");
  }

  // Integridad: misma verificación que usan enviar/aprobar (huella congelada vs contenido actual).
  if (!(await aprobacionVerificada(pool, op.actorAprob, op.fiscal, reporteId))) {
    return bloqueo("INTEGRIDAD_NO_VERIFICADA", "La aprobación del reporte no pudo verificarse (la huella no coincide o no es verificable).");
  }

  const [ls] = await pool.query<RowDataPacket[]>(
    `SELECT id, plan_id, plan_codigo, DATE_FORMAT(fecha_servicio,'%Y-%m-%d') AS fecha, CAST(monto_final AS CHAR) AS monto, moneda, precio_incluye_iva
       FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1 ORDER BY orden, id`, [actor.empresaId, reporteId]);
  if (!ls.length) return bloqueo("SIN_LINEAS", "El reporte no tiene líneas vigentes.");
  if (new Set(ls.map((l) => String(l.moneda))).size > 1) return bloqueo("MONEDAS_MIXTAS", "Las líneas del reporte tienen monedas distintas.");

  const trat = String(cab[0].iva_tratamiento);
  const iva = ls.map((l) => trat === "INCLUIDO" ? true : trat === "AGREGADO" ? false : l.precio_incluye_iva === null ? null : Number(l.precio_incluye_iva) === 1);
  const sinIva = ls.filter((_, i) => iva[i] === null).map((l) => String(l.plan_codigo));
  if (sinIva.length) return bloqueo("IVA_NO_DEFINIDO", `Falta definir el tratamiento de IVA en ${sinIva.length} línea(s) del reporte; no se infiere.`, 409, { lineasSinIva: sinIva });

  const entidadId = Number(cab[0].entidad_id);
  const r = await crearFactura(actor, {
    clienteId: Number(cab[0].cliente_id), entidadId, condicionPago: op.condicionPago ?? "CREDITO", fechaEmision: op.fechaEmision ?? null,
    planes: ls.map((l, i) => ({ planId: Number(l.plan_id), montoAsignado: Number(l.monto), precioIncluyeIva: iva[i] as boolean })),
    lineas: ls.map((l, i) => ({ planIds: [Number(l.plan_id)], cantidad: 1, descripcion: `Servicio ${String(l.plan_codigo)} · ${String(l.fecha)}`, precioUnitario: Number(l.monto), clasificacion: "SERVICIO" as const, precioIncluyeIva: iva[i] as boolean })),
    reporte: { reporteId, lineas: ls.map((l) => ({ lineaId: Number(l.id), planId: Number(l.plan_id), monto: String(l.monto) })) },
  });
  if (r.ok) return { estado: "CREADA", facturaId: r.facturaId, lineas: ls.length };

  // Carrera: otra llamada ganó. Si ahora está facturado completo en una sola factura, es el mismo resultado idempotente.
  const despues = await facturasVigentes(reporteId, actor.empresaId);
  if (despues.vinculadas === despues.lineas && despues.facturas.length === 1) return { estado: "REUTILIZADA", facturaId: despues.facturas[0], lineas: despues.lineas };
  return bloqueo("RECHAZADA", r.error, r.status);
}

export type FacturaVinculada = { facturaId: number; estadoAdmin: string; numero: string | null; total: string; vigente: boolean; lineas: number; cerradoMotivo: string | null };

/** Facturas vinculadas al reporte (vigentes e históricas). Solo lectura; el caller ya autorizó empresa/entidad. */
export async function consultarFacturasDeReporte(empresaId: number, reporteId: number): Promise<FacturaVinculada[]> {
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT f.id, f.estado_admin, f.numero_factura, CAST(f.monto_total AS CHAR) AS total, lf.vigente, COUNT(*) AS lineas, MAX(lf.cerrado_motivo) AS motivo
       FROM rep_linea_facturas lf JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id
      WHERE lf.empresa_id = ? AND lf.reporte_id = ? GROUP BY f.id, f.estado_admin, f.numero_factura, f.monto_total, lf.vigente ORDER BY f.id DESC`, [empresaId, reporteId]);
  return r.map((x) => ({ facturaId: Number(x.id), estadoAdmin: String(x.estado_admin), numero: x.numero_factura == null ? null : String(x.numero_factura), total: String(x.total), vigente: Number(x.vigente) === 1, lineas: Number(x.lineas), cerradoMotivo: x.motivo == null ? null : String(x.motivo) }));
}
