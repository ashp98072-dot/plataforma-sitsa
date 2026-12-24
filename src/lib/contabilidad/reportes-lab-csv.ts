/**
 * MIL-ACEL-CIERRE-06 P1-D: exportaciones CSV de los lectores CANÓNICOS de laboratorio (retenciones, fondos, gastos operativos). Solo lectura: no recalculan ni ajustan; muestran la conciliación
 * tal como la entrega el lector, sin ocultar diferencias. Neutralizan fórmulas de hoja de cálculo.
 */
import type { listarRetLab } from "@/lib/contabilidad/controles-lab/retenciones-compras-lab";
import type { listarFdlLab } from "@/lib/contabilidad/fondos-liquidacion/fondos-liq-lab";
import type { listarGopLab } from "@/lib/contabilidad/gastos-operativos/gastos-op-lab";

export const celdaCsvLab = (v: unknown) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const armar = (aviso: string, cab: string[], filas: unknown[][], pie: string[] = []) => `\uFEFF# ${aviso}\r\n${[cab, ...filas].map(r => r.map(celdaCsvLab).join(",")).join("\r\n")}\r\n${pie.map(x => `# ${x}`).join("\r\n")}${pie.length ? "\r\n" : ""}`;

/** CIERRE-10 P1-A: toda exportación de un lector paginado declara su alcance; al llegar al límite de pantalla se rotula PARCIAL (no sustituye la conciliación completa del cierre). */
const alcance = (n: number, limite: number, que: string) => `Alcance: ${n} ${que} (límite de pantalla ${limite}${n >= limite ? "; exportación PARCIAL: puede haber más registros" : "; exportación completa del lector"}).`;
export function csvRetLab(l: Awaited<ReturnType<typeof listarRetLab>>): string {
  return armar(l.aviso, ["Retención", "Factura", "Proveedor", "NIT", "Tipo", "Versión", "Base", "Porcentaje", "Monto", "Bruto", "Neto", "Constancia", "Estado", "Saldo CxP", "Conciliación"],
    l.retenciones.map(r => [r.id, r.facturaId, r.proveedorId, r.nit, r.tipo, r.configVersion, r.baseImporte, r.porcentaje, r.monto, r.bruto, r.neto, r.constancia, r.estado, r.saldoCxp, (r as { conciliacion?: string }).conciliacion ?? ""]),
    [alcance(l.retenciones.length, 500, "retenciones"), `Obligación de retenciones en el Mayor: ${l.contab.obligacionRetencionesMayor}`, `Retenciones asentadas vigentes: ${l.contab.retencionesAsentadasVigentes}`, `Conciliado: ${l.contab.conciliado ? "Sí" : "NO (diferencia visible, sin ajuste automático)"}`]);
}
export function csvFdlLab(l: Awaited<ReturnType<typeof listarFdlLab>>): string {
  return armar(l.aviso, ["Fondo", "Solicitud", "Alternativa", "Estado", "Entregado", "Comprobado", "Devuelto", "Reintegro", "Pendiente por liquidar", "Referencia", "Devolución (ingreso)", "Conciliación del ingreso"],
    l.fondos.map(f => { const x = f as unknown as Record<string, unknown> & { devolucionIngreso?: { estado?: string; conciliacion?: string } | null }; return [x.id, x.solicitudId, x.alternativa, x.estado, x.montoEntregado, x.comprobado, x.devuelto, x.reintegro, x.pendienteLiquidar, x.referencia, x.devolucionIngreso?.estado ?? "", x.devolucionIngreso?.conciliacion ?? ""]; }), [alcance(l.fondos.length, 200, "fondos"), "Los totales de conciliación y el cierre acreditable usan agregados completos, no esta lista."]);
}
export function csvGopLab(l: Awaited<ReturnType<typeof listarGopLab>>): string {
  return armar(l.aviso, ["Operación", "Configuración", "Versión", "Origen", "Origen ID", "Referencia", "Tipo de evento", "Monto", "Estado", "Fecha del evento", "Evento", "Asiento", "Factura CxP"],
    l.operaciones.map(o => { const x = o as unknown as Record<string, unknown>; return [x.id, x.configId, x.configVersion, x.origenTipo, x.origenId, x.origenRef, x.tipoEvento, x.monto, x.estado, x.fechaEvento, x.eventoId, x.asientoId, x.facturaCxpId]; }),
    [`Página ${l.paginacion.page}: la exportación cubre solo esta página; los totales de conciliación no dependen de ella.`]);
}
