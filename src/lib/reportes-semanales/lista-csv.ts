import type { ReporteResumen } from "./borradores";

/** NOVALVION 2027 — CSV de la lista de reportes (seguimiento). Neutraliza celdas que un programa de hojas de cálculo interpretaría como fórmula. */
const ENCABEZADO = ["Número", "Cliente", "Entidad", "Período desde", "Período hasta", "Estado", "Viajes", "Sin cerrar", "Importe aprobado", "Importe facturado", "Facturas vigentes", "Actualizado"];
export function celdaSegura(v: unknown): string {
  let t = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}
export function csvDeReportes(rs: ReporteResumen[]): string {
  const filas = rs.map((r) => [r.numero ?? `#${r.id}`, r.clienteNombre, r.entidadNombre, r.periodoDesde, r.periodoHasta, r.estado, r.lineas, r.noCerrados, r.importeAprobado, r.importeFacturado, r.facturas, r.actualizadoEn].map(celdaSegura).join(","));
  return "\uFEFF" + [ENCABEZADO.join(","), ...filas].join("\r\n") + "\r\n";
}
