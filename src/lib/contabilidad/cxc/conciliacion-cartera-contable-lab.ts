/**
 * MIL-CONSOL-20 P0-A — Conciliación de la CARTERA CONTABILIZADA con el Mayor (solo lectura). Ver estado-contable-factura-lab.ts para las clases.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";
import { SQL_COBRADO } from "@/lib/facturacion/cobrado";
import { expresionAjustesNotasLab } from "./ajustes-notas-lab";
import { expresionCompensacionesVigentesTx } from "./compensaciones-saldo-lab";
import { CLASES_CONTABLES, SQL_CLASE_CONTABLE, type ClaseContableFactura } from "./estado-contable-factura-lab";

const esquemaPendiente = (e: unknown) => ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string })?.code ?? "");
export type FilaClase = { clase: ClaseContableFactura; documentos: number; total: string; saldo: string };
export type ConciliacionCarteraContable = {
  moneda: "GTQ"; porClase: FilaClase[];
  carteraContabilizada: string; mayorClientes: string | null; diferencia: string | null;
  efectosNotaSinAsiento: { efectoId: number; notaId: number; facturaId: number; efecto: string; monto: string }[]; notasSinAsiento: string; pagosLegadosSinAsiento: string; residuoNoExplicado: string | null;
  exposicionComercialPendiente: string; liquidadoSobreNoContabilizadas: string;
  estado: "CONCILIADO" | "DIFERENCIA_EXPLICADA" | "RESIDUO_NO_EXPLICADO" | "SIN_CUENTA_CLIENTES";
  aviso: string;
};

/**
 * Conciliación de la CARTERA CONTABILIZADA con el Mayor de CLIENTES (solo lectura, B1 consulta, por empresa y entidad).
 * La exposición comercial (documentos sin asiento) es OTRA dimensión: se informa aparte y nunca se mezcla con la cartera contabilizada.
 */
export const conciliacionCarteraContable = (empresaId: number, ambito: AmbitoContable): Promise<ConciliacionCarteraContable> => lector(empresaId, ambito, async c => {
  const [tAnt] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='fact_anticipo_aplicacion_lab'");
  const notas = await expresionAjustesNotasLab(c), comp = await expresionCompensacionesVigentesTx(c);
  const cobrado = `(SELECT COALESCE(SUM(monto),0) FROM ${SQL_COBRADO} WHERE empresa_id=f.empresa_id AND factura_id=f.id)`;
  const anticipado = Number(tAnt[0].n) === 0 ? "0" : `(SELECT COALESCE(SUM(monto),0) FROM fact_anticipo_aplicacion_lab WHERE empresa_id=f.empresa_id AND entidad_id=f.entidad_id AND factura_id=f.id AND reversado_en IS NULL)`;
  const liquidado = `(${cobrado} + ${anticipado} + ${notas} + ${comp})`;
  const [filas] = await c.query<RowDataPacket[]>(
    `SELECT clase, COUNT(*) n, COALESCE(SUM(monto_total),0) total, COALESCE(SUM(CASE WHEN estado_admin='Emitida' THEN monto_total-liq ELSE 0 END),0) saldo, COALESCE(SUM(CASE WHEN estado_admin='Emitida' THEN liq ELSE 0 END),0) liq
       FROM (SELECT f.estado_admin, f.monto_total, ${SQL_CLASE_CONTABLE} clase, ${liquidado} liq FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.moneda='GTQ') x GROUP BY clase`, [empresaId, ambito.entidadId]);
  const porClase: FilaClase[] = CLASES_CONTABLES.map(k => { const r = filas.find(x => String(x.clase) === k); return { clase: k, documentos: Number(r?.n ?? 0), total: new Decimal(String(r?.total ?? 0)).toFixed(2), saldo: new Decimal(String(r?.saldo ?? 0)).toFixed(2) }; });
  const saldoDe = (k: ClaseContableFactura) => new Decimal(porClase.find(x => x.clase === k)!.saldo);
  const cartera = saldoDe("CONTABILIZADA");
  const exposicion = (["PENDIENTE_CERTIFICACION", "CERTIFICACION_RECHAZADA", "CERTIFICADA_SIN_ASIENTO"] as const).reduce((t, k) => t.plus(saldoDe(k)), new Decimal(0));
  const liqNoContab = filas.filter(x => ["PENDIENTE_CERTIFICACION", "CERTIFICACION_RECHAZADA", "CERTIFICADA_SIN_ASIENTO"].includes(String(x.clase))).reduce((t, x) => t.plus(String(x.liq)), new Decimal(0));
  // Efectos de nota SIN asiento sobre facturas contabilizadas: bajan/suben la cartera sin tocar el Mayor (efecto conocido, no un residuo).
  const [ef] = await c.query<RowDataPacket[]>(
    `SELECT e.efecto, e.monto, e.efecto_id, e.nota_id, e.factura_id FROM cxc_efectos_nota_lab e JOIN fact_facturas f ON f.empresa_id=e.empresa_id AND f.entidad_id=e.entidad_id AND f.id=e.factura_id
      WHERE e.empresa_id=? AND e.entidad_id=? AND ${SQL_CLASE_CONTABLE}='CONTABILIZADA'
        AND NOT EXISTS (SELECT 1 FROM cont_eventos ev WHERE ev.empresa_id=e.empresa_id AND ev.entidad_id=e.entidad_id AND ev.origen_tipo='CXC_EFECTO_NOTA' AND ev.origen_id=e.efecto_id)
        AND NOT (e.efecto LIKE 'REVERTIR_%' AND EXISTS (SELECT 1 FROM cxc_efectos_nota_lab o JOIN cont_eventos ev ON ev.empresa_id=o.empresa_id AND ev.entidad_id=o.entidad_id AND ev.origen_tipo='CXC_EFECTO_NOTA' AND ev.origen_id=o.efecto_id
              WHERE o.empresa_id=e.empresa_id AND o.entidad_id=e.entidad_id AND o.nota_id=e.nota_id AND o.efecto=IF(e.efecto='REVERTIR_NC_CXC','APLICAR_NC_CXC','CARGAR_ND_CXC')))`, [empresaId, ambito.entidadId]).catch(e => { if (esquemaPendiente(e)) return [[] as RowDataPacket[]]; throw e; });
  const signo: Record<string, number> = { APLICAR_NC_CXC: -1, CARGAR_ND_CXC: 1, REVERTIR_NC_CXC: 1, REVERTIR_ND_CXC: -1 };
  const sinAsiento = ef.reduce((t, e) => t.plus(new Decimal(String(e.monto)).mul(signo[String(e.efecto)] ?? 0)), new Decimal(0));
  // Pagos simples legados (fact_pagos) sobre facturas contabilizadas: bajan la cartera y NO generan asiento (el cobro integrado sí). Efecto conocido y clasificado, no un residuo.
  const [pl] = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(p.monto),0) s FROM fact_pagos p JOIN fact_facturas f ON f.empresa_id=p.empresa_id AND f.id=p.factura_id WHERE f.empresa_id=? AND f.entidad_id=? AND f.moneda='GTQ' AND f.estado_admin='Emitida' AND ${SQL_CLASE_CONTABLE}='CONTABILIZADA'`, [empresaId, ambito.entidadId]);
  const pagosLegados = new Decimal(String(pl[0].s));
  const aviso = "Cartera contabilizada = saldo de facturas con evento FACTURA_EMITIDA vigente. Los documentos pendientes de certificación o sin asiento son EXPOSICIÓN COMERCIAL y se informan aparte; no se generan asientos para cuadrar ni se ajusta el residuo (laboratorio).";
  const base = { moneda: "GTQ" as const, porClase, carteraContabilizada: cartera.toFixed(2), efectosNotaSinAsiento: ef.map(e => ({ efectoId: Number(e.efecto_id), notaId: Number(e.nota_id), facturaId: Number(e.factura_id), efecto: String(e.efecto), monto: new Decimal(String(e.monto)).toFixed(2) })), notasSinAsiento: sinAsiento.toFixed(2), pagosLegadosSinAsiento: pagosLegados.toFixed(2), exposicionComercialPendiente: exposicion.toFixed(2), liquidadoSobreNoContabilizadas: liqNoContab.toFixed(2), aviso };
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='CLIENTES' AND activa=1", [empresaId, ambito.entidadId]);
  if (cta.length !== 1) return { ...base, mayorClientes: null, diferencia: null, residuoNoExplicado: null, estado: "SIN_CUENTA_CLIENTES" as const };
  const [m] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(debe-haber),0) s FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [empresaId, ambito.entidadId, Number(cta[0].cuenta_id)]);
  const mayor = new Decimal(String(m[0].s)), dif = cartera.minus(mayor), residuo = dif.minus(sinAsiento).plus(pagosLegados);
  return { ...base, mayorClientes: mayor.toFixed(2), diferencia: dif.toFixed(2), residuoNoExplicado: residuo.toFixed(2),
    estado: !residuo.isZero() ? "RESIDUO_NO_EXPLICADO" as const : dif.isZero() ? "CONCILIADO" as const : "DIFERENCIA_EXPLICADA" as const };
});
