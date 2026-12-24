/**
 * MIL-ACEL-CIERRE-07 P0-D — Incidentes financieros que impiden un CIERRE ACREDITABLE (SOLO LECTURA, laboratorio). Opt-in (`cierreAcreditable`): no cambia el cierre ordinario.
 * Un cierre acreditable exige: residuo inexplicado Q0 en cartera y proveedores, ningún pago/factura/devolución sin su asiento (aunque la diferencia se explique), ningún evento vigente sin asiento
 * y ninguna factura pendiente de certificación sin resolver. Reutiliza los lectores canónicos: no recalcula ni crea asientos.
 */
import type { RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";
import { diferenciaCarteraMayor } from "@/lib/contabilidad/notas/diferencia-cartera-mayor";
import { proveedoresVsMayor } from "@/lib/contabilidad/reportes/auxiliares-mayor";

export type IncidenteCierre = { codigo: string; mensaje: string };
export async function incidentesCierreAcreditable(empresaId: number, ambito: AmbitoContable): Promise<IncidenteCierre[]> {
  const out: IncidenteCierre[] = [];
  const car = await diferenciaCarteraMayor(empresaId, ambito);
  if (car.residuoNoExplicado !== null && car.residuoNoExplicado !== "0.00") out.push({ codigo: "CARTERA_RESIDUO_NO_EXPLICADO", mensaje: `Cartera contra Mayor de Clientes con residuo inexplicado ${car.residuoNoExplicado}.` });
  for (const f of car.facturasSinAsiento) {
    if (f.clase === "CERTIFICADA_SIN_ASIENTO") out.push({ codigo: "FACTURA_CERTIFICADA_SIN_ASIENTO", mensaje: `Factura ${f.facturaId} certificada SIN asiento (saldo ${f.saldo}).` });
    else out.push({ codigo: "FACTURA_PENDIENTE_CERTIFICACION", mensaje: `Factura ${f.facturaId} con certificación ${f.clase === "CERTIFICACION_RECHAZADA" ? "rechazada" : "pendiente"} sin resolver (saldo ${f.saldo}).` });
  }
  const pv = await proveedoresVsMayor(empresaId, ambito);
  if (pv.estado === "SIN_CUENTA_PROVEEDORES") out.push({ codigo: "PROVEEDORES_SIN_CUENTA", mensaje: "No hay cuenta de Proveedores configurada: no se puede acreditar el cierre." });
  else if (pv.residuoNoExplicado !== "0.00") out.push({ codigo: "PROVEEDORES_RESIDUO_NO_EXPLICADO", mensaje: `Proveedores contra Mayor con residuo inexplicado ${pv.residuoNoExplicado}.` });
  for (const p of pv.pagos.pagos) {
    if (p.clase === "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION") out.push({ codigo: "PAGO_CXP_SIN_ASIENTO", mensaje: `Pago CxP ${p.pagoId} (Q${p.monto}) sin desembolso ni asiento.` });
    if (p.clase === "PAGO_VINCULADO_INCONSISTENTE") out.push({ codigo: "PAGO_CXP_INCONSISTENTE", mensaje: `Pago CxP ${p.pagoId} (Q${p.monto}) con desembolso vinculado inconsistente.` });
  }
  for (const d of pv.pagos.desembolsosSinAplicacion) out.push({ codigo: "DESEMBOLSO_SIN_APLICACION_CXP", mensaje: `Desembolso ${d.desembolsoId} (Q${d.monto}) a proveedor sin aplicación en CxP.` });
  if (pv.explicacion.devolucionesAnticipoSinAsientoOriginal !== "0.00") out.push({ codigo: "ANTICIPO_DEVOLUCION_SIN_ASIENTO_ORIGINAL", mensaje: `Devoluciones de anticipo por Q${pv.explicacion.devolucionesAnticipoSinAsientoOriginal} sin asiento del anticipo original.` });
  const sinAsiento = await lector(empresaId, ambito, async c => { const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND asiento_id IS NULL", [empresaId, ambito.entidadId]); return Number(r[0].n); });
  if (sinAsiento > 0) out.push({ codigo: "EVENTO_SIN_ASIENTO", mensaje: `${sinAsiento} evento(s) financiero(s) sin su asiento requerido.` });
  return out;
}
