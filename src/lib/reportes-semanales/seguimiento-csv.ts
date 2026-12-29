import { celdaSegura } from "./lista-csv";
import { TRAMOS_ANTIGUEDAD } from "@/lib/facturacion/antiguedad-cxc-shared";
import type { FilaSeg, ServicioSeg } from "./seguimiento";

/** NOVALVION 2027 — CSV del seguimiento por cliente (una fila por cliente y moneda) y de servicios/excepciones. BOM + CRLF; celdas neutralizadas. */
const t = (cabecera: string[], filas: unknown[][]) => "\uFEFF" + [cabecera.join(","), ...filas.map((f) => f.map(celdaSegura).join(","))].join("\r\n") + "\r\n";

export function csvSeguimiento(filas: FilaSeg[], periodo: { desde: string; hasta: string; corte: string }): string {
  const cab = ["Período desde", "Período hasta", "Corte", "Cliente", "Viajes planificados", "Ejecutados", "Pendientes de ejecución", "Cancelados", "Sin entidad fiscal", "Sin reportar", "Incorporados a reportes", "En borrador", "En revisión", "Aprobados sin facturar", "Facturados en entidad fuera de su alcance", "Facturas borrador", "Facturas emitidas", "Pendientes de certificación", "Moneda", "Importe aprobado", "Aprobado sin facturar", "Facturado (emitidas)", "Cobrado", "Saldo de cartera vigente a la fecha de consulta", "Saldo de factura (total - cobrado)", "Anticipos aplicados", "Notas", "Compensaciones", "Facturas con viajes de otros períodos", "Total de esas facturas", ...TRAMOS_ANTIGUEDAD.map((x) => `Antigüedad ${x} días (corte)`)];
  const out: unknown[][] = [];
  for (const f of filas) {
    const base = [periodo.desde, periodo.hasta, periodo.corte, f.cliente ?? `#${f.clienteId}`, f.viajes.planificados, f.viajes.ejecutados, f.viajes.pendientesEjecucion, f.viajes.cancelados, f.viajes.sinEntidadFiscal, f.servicios.sinReportar, f.servicios.incorporados, f.servicios.enBorrador, f.servicios.enRevision, f.servicios.aprobadosSinFacturar, f.servicios.facturaFueraAlcance, f.facturas.borrador, f.facturas.emitidas, f.facturas.pendientesCertificacion];
    const ms = Object.entries(f.porMoneda);
    if (!ms.length) out.push([...base, "", "", "", "", "", "", "", "", "", "", "", "", ...TRAMOS_ANTIGUEDAD.map(() => "")]);
    for (const [m, z] of ms) out.push([...base, m, z.aprobado, z.aprobadoSinFacturar, z.facturadoEmitido, z.cobrado, z.saldo, z.saldoFactura, z.anticipado, z.ajusteNotas, z.compensado, z.otrosPeriodos.facturas, z.otrosPeriodos.total, ...TRAMOS_ANTIGUEDAD.map((x) => z.antiguedad[x])]);
  }
  return t(cab, out);
}

export function csvServicios(s: ServicioSeg[]): string {
  return t(["Viaje", "Cliente", "Fecha", "Estado del viaje", "Etapa", "Días desde el servicio", "Reporte", "Estado del reporte", "Factura", "Estado de la factura", "Importe", "Moneda"],
    s.map((x) => [x.codigo, x.cliente ?? `#${x.clienteId}`, x.fecha, x.estadoViaje, x.etapa, x.diasDesdeServicio, x.reporteNumero ?? (x.reporteId ? `#${x.reporteId}` : ""), x.reporteEstado ?? "", x.facturaNumero ?? (x.facturaId ? `#${x.facturaId}` : ""), x.facturaEstado ?? "", x.importe ?? "", x.moneda ?? ""]));
}
