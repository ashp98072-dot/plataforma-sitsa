import { seguimientoClientes, viajesSinClasificacionFiscal, type ActorSeg, type FiltrosSeg, type MontosSeg, type PoolSeg } from "./seguimiento";
import { controlesConsistencia } from "./trazabilidad";

/**
 * NOVALVION 2027 — Centro de control operativo. SOLO LECTURA, sin auxiliares: no calcula nada nuevo, resume el seguimiento por cliente
 * (cohorte del período) y los controles de consistencia ya existentes, y dice a qué pantalla existente ir. Sin plazos, umbrales ni políticas.
 * Cada indicador lleva su `enlace` (ruta relativa a `/e/{slug}` + parámetros) hacia la vista que lista los documentos responsables.
 */
export type Enlace = { ruta: string; params: Record<string, string> };
export type Indicador = { clave: string; titulo: string; cantidad: number; detalle?: string; importes?: Record<string, string>; enlace: Enlace };
export type CentroControl = {
  ok: true; montos: MontosSeg; periodo: { desde: string; hasta: string; corte: string };
  indicadores: Indicador[];
  inconsistencias: { errores: number; advertencias: number; porCodigo: Record<string, number>; reportes: { id: number; hallazgos: number }[] };
  nota: string;
};
const NOTA = "Resumen del período seleccionado (viajes del cliente con fecha de plan en el período). No define plazos ni indicadores nuevos: cada cifra viene del seguimiento por cliente y de los controles de consistencia, y cada enlace abre la pantalla que lista los documentos.";
const MAX_REPORTES = 20;

export async function centroControl(pool: PoolSeg, a: ActorSeg, f: FiltrosSeg): Promise<CentroControl | { ok: false; codigo: "VALIDACION"; mensaje: string }> {
  const s = await seguimientoClientes(pool, a, { ...f, estado: undefined, page: 1, pageSize: 1 });
  if (!s.ok) return s;
  const t = s.totales;
  const qp = { desde: f.desde, hasta: f.hasta, ...(f.entidadId ? { entidadId: String(f.entidadId) } : {}), ...(f.clienteId ? { clienteId: String(f.clienteId) } : {}), ...(f.moneda ? { moneda: f.moneda } : {}) };
  const exc = (etapa: string, vista = "excepciones"): Enlace => ({ ruta: "admin/reportes-semanales/seguimiento", params: { ...qp, vista, etapa } });
  const saldos: Record<string, string> = {}; for (const [m, z] of Object.entries(t.porMoneda)) if (Number(z.saldo) > 0) saldos[m] = z.saldo;
  const sinFacturar: Record<string, string> = {}; for (const [m, z] of Object.entries(t.porMoneda)) if (Number(z.aprobadoSinFacturar) > 0) sinFacturar[m] = z.aprobadoSinFacturar;
  const sc = await viajesSinClasificacionFiscal(pool, a, { ...f, estado: undefined, page: 1, pageSize: 1, etapa: undefined });
  const c = await controlesConsistencia(pool, a, {});
  const hall = c.ok ? c.hallazgos : []; const porCodigo: Record<string, number> = {}; const porRep = new Map<number, number>();
  for (const h of hall) { porCodigo[h.codigo] = (porCodigo[h.codigo] ?? 0) + 1; if (h.reporteId !== null) porRep.set(h.reporteId, (porRep.get(h.reporteId) ?? 0) + 1); }
  const errores = hall.filter((h) => h.severidad === "ERROR").length;
  const indicadores: Indicador[] = [
    { clave: "VIAJES_PENDIENTES_EJECUCION", titulo: "Viajes pendientes de ejecución", cantidad: t.viajes.pendientesEjecucion, enlace: exc("PENDIENTE_EJECUCION", "servicios") },
    { clave: "VIAJES_SIN_CLASIFICACION_FISCAL", titulo: "Viajes pendientes de clasificación fiscal", cantidad: sc.ok ? sc.total : 0, detalle: "Sin entidad fiscal asignada: no aparecen en los importes ni en el resto de indicadores hasta clasificarlos en Programación", enlace: exc("SIN_CLASIFICACION_FISCAL") },
    { clave: "EJECUTADOS_SIN_REPORTAR", titulo: "Servicios ejecutados sin reportar", cantidad: t.servicios.sinReportar, enlace: exc("SIN_REPORTAR") },
    { clave: "REPORTES_PENDIENTES_AUTORIZACION", titulo: "Reportes pendientes de revisión y autorización", cantidad: t.reportes.enRevision, detalle: `${t.servicios.enRevision} servicio(s)`, enlace: { ruta: "admin/reportes-semanales/reportes", params: { estado: "EN_REVISION", desde: f.desde, hasta: f.hasta } } },
    { clave: "APROBADOS_SIN_FACTURAR", titulo: "Servicios aprobados sin facturar", cantidad: t.servicios.aprobadosSinFacturar, ...(t.servicios.facturaFueraAlcance > 0 ? { detalle: `${t.servicios.facturaFueraAlcance} servicio(s) aprobados ya tienen factura en una entidad fuera de su alcance (no se cuentan como pendientes)` } : {}), importes: sinFacturar, enlace: exc("APROBADO_SIN_FACTURAR") },
    { clave: "FACTURAS_PENDIENTES_CERTIFICACION", titulo: "Facturas pendientes de certificación", cantidad: t.facturas.pendientesCertificacion, detalle: `${t.facturas.borrador} en borrador, ${t.facturas.emitidas} emitidas`, enlace: { ruta: "facturacion", params: {} } },
    { clave: "CARTERA_PENDIENTE", titulo: "Cartera pendiente de cobro (facturas emitidas de los viajes del período)", cantidad: t.facturas.conSaldo, importes: saldos, detalle: t.facturas.conViajesOtroPeriodo > 0 ? `${t.facturas.conViajesOtroPeriodo} factura(s) incluyen viajes de otros períodos` : undefined, enlace: { ruta: "contabilidad/cxc", params: {} } },
    { clave: "INCONSISTENCIAS", titulo: "Inconsistencias detectadas", cantidad: hall.length, detalle: `${errores} error(es), ${hall.length - errores} advertencia(s)`, enlace: { ruta: "admin/reportes-semanales/reportes", params: {} } },
  ];
  return { ok: true, montos: s.montos, periodo: { desde: f.desde, hasta: f.hasta, corte: s.corte }, indicadores,
    inconsistencias: { errores, advertencias: hall.length - errores, porCodigo, reportes: [...porRep.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, MAX_REPORTES).map(([id, hallazgos]) => ({ id, hallazgos })) }, nota: NOTA };
}
