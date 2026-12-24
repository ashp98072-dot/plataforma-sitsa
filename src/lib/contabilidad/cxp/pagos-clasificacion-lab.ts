/**
 * MIL-ACEL-CIERRE-07 P0-B — Clasificación PERSISTIDA de los pagos de CxP frente al Mayor (SOLO LECTURA; ni asienta, ni modifica, ni «recupera» retroactivamente).
 * Un pago de CxP baja el auxiliar; solo baja el Mayor si existe el desembolso de Tesorería EMITIDO/LIQUIDADO vinculado (`tes_desembolsos.cxp_pago_id`) con su asiento.
 * Clases (cada pago/desembolso se identifica por evidencia, nunca por importe):
 *  - PAGO_CONTABILIZADO: REGISTRADO + desembolso vinculado EMITIDO/LIQUIDADO con asiento y mismo importe.
 *  - PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION: REGISTRADO sin desembolso vinculado. Se EXPLICA la diferencia, pero NO es sano: es un incidente de integridad que se muestra siempre.
 *  - PAGO_VINCULADO_INCONSISTENTE: REGISTRADO con desembolso vinculado que no está EMITIDO/LIQUIDADO, sin asiento o con otro importe (diferencia real: NO se explica).
 *  - PAGO_REVERTIDO: estado REVERSADO (no cuenta en el auxiliar); si conserva un desembolso vigente vinculado es inconsistente.
 *  - DESEMBOLSO_SIN_APLICACION_CXP: desembolso a proveedor emitido sin pago de CxP vinculado (baja el Mayor, no el auxiliar).
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import type { PoolConnection } from "mysql2/promise";

export const CLASES_PAGO_CXP = ["PAGO_CONTABILIZADO", "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION", "PAGO_VINCULADO_INCONSISTENTE", "PAGO_REVERTIDO"] as const;
export type ClasePagoCxp = (typeof CLASES_PAGO_CXP)[number];
export type PagoCxpClasificado = { pagoId: number; proveedorId: number; fecha: string; monto: string; clase: ClasePagoCxp; desembolsoId: number | null; asientoId: number | null; montoSobreObligacionContabilizada: string };
export type ClasificacionPagosCxp = {
  pagos: PagoCxpClasificado[]; porClase: Record<ClasePagoCxp, { pagos: number; monto: string }>;
  /** Σ de las aplicaciones de pagos ADMINISTRATIVOS sobre facturas con obligación contabilizada: bajan el auxiliar y NO el Mayor (la diferencia se explica con esta cifra, que no deja de ser incidente). */
  administrativoSobreObligacion: string; inconsistenteSobreObligacion: string;
  desembolsosSinAplicacion: { desembolsoId: number; monto: string; asientoId: number | null }[];
};

const d = (v: unknown) => new Decimal(String(v ?? 0));
const vacio = (): ClasificacionPagosCxp["porClase"] => Object.fromEntries(CLASES_PAGO_CXP.map(k => [k, { pagos: 0, monto: "0.00" }])) as ClasificacionPagosCxp["porClase"];

export async function clasificarPagosCxpTx(c: PoolConnection, empresaId: number, entidadId: number, asientoPorFactura: Map<number, number>): Promise<ClasificacionPagosCxp> {
  const [pg] = await c.query<RowDataPacket[]>(
    `SELECT p.id, p.proveedor_id, DATE_FORMAT(p.fecha_pago,'%Y-%m-%d') fecha, p.monto_total, p.estado,
            d.id des_id, d.estado des_estado, d.monto des_monto, d.beneficiario_tipo des_benef_tipo, d.beneficiario_ref des_benef_ref,
            (SELECT COUNT(*) FROM tes_desembolsos x WHERE x.empresa_id=p.empresa_id AND x.entidad_id=p.entidad_id AND x.cxp_pago_id=p.id) des_vinculos,
            -- CIERRE-09 P0-C: «contabilizado» exige EVIDENCIA vigente y correctamente vinculada: el asiento nace del evento TES_DESEMBOLSO cuyo origen económico es ESTE desembolso (misma empresa/entidad), está Registrado,
            -- no tiene reverso, coincide con la vinculación persistida (d.asiento_id) y su debe sobre la cuenta del rol PROVEEDORES iguala el importe del pago. Un asiento existente con el mismo importe NO basta.
            (SELECT a.id FROM cont_eventos ev
               JOIN cont_asientos a ON a.empresa_id=ev.empresa_id AND a.entidad_id=ev.entidad_id AND a.id=ev.asiento_id AND a.estado='Registrado'
              WHERE ev.empresa_id=d.empresa_id AND ev.entidad_id=d.entidad_id AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=d.id AND ev.tipo_evento<>'REVERSO'
                AND (d.asiento_id IS NULL OR d.asiento_id=a.id)
                AND NOT EXISTS (SELECT 1 FROM cont_eventos rv WHERE rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id)
                AND (SELECT COALESCE(SUM(l.debe),0) FROM cont_asiento_detalle l JOIN cont_cuentas_rol r ON r.empresa_id=l.empresa_id AND r.entidad_id=l.entidad_id AND r.cuenta_id=l.cuenta_id AND r.rol='PROVEEDORES' AND r.activa=1
                      WHERE l.asiento_id=a.id AND l.empresa_id=a.empresa_id AND l.entidad_id=a.entidad_id)=p.monto_total
              ORDER BY ev.id LIMIT 1) des_asiento
       FROM cxp_pagos p LEFT JOIN tes_desembolsos d ON d.empresa_id=p.empresa_id AND d.entidad_id=p.entidad_id AND d.cxp_pago_id=p.id
      WHERE p.empresa_id=? AND p.entidad_id=? ORDER BY p.id`, [empresaId, entidadId]);
  const [ap] = await c.query<RowDataPacket[]>("SELECT a.pago_id, a.factura_id, a.monto FROM cxp_pago_aplicaciones a WHERE a.empresa_id=? AND a.entidad_id=?", [empresaId, entidadId]);
  const sobreObl = new Map<number, Decimal>();
  for (const a of ap) if (asientoPorFactura.has(Number(a.factura_id))) sobreObl.set(Number(a.pago_id), (sobreObl.get(Number(a.pago_id)) ?? new Decimal(0)).plus(d(a.monto)));
  const porClase = vacio(); let admin = new Decimal(0), incons = new Decimal(0);
  const pagos: PagoCxpClasificado[] = pg.map(r => {
    const monto = d(r.monto_total), vig = r.des_id != null && ["EMITIDO", "LIQUIDADO"].includes(String(r.des_estado));
    const clase: ClasePagoCxp = String(r.estado) === "REVERSADO" ? (vig ? "PAGO_VINCULADO_INCONSISTENTE" : "PAGO_REVERTIDO")
      : r.des_id == null ? "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION"
      : vig && Number(r.des_vinculos) === 1 && String(r.des_benef_tipo) === "PROVEEDOR" && String(r.des_benef_ref ?? "") === String(r.proveedor_id) && r.des_asiento != null && d(r.des_monto).eq(monto) ? "PAGO_CONTABILIZADO" : "PAGO_VINCULADO_INCONSISTENTE";
    const so = sobreObl.get(Number(r.id)) ?? new Decimal(0);
    porClase[clase] = { pagos: porClase[clase].pagos + 1, monto: d(porClase[clase].monto).plus(monto).toFixed(2) };
    if (clase === "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION") admin = admin.plus(so); if (clase === "PAGO_VINCULADO_INCONSISTENTE" && String(r.estado) !== "REVERSADO") incons = incons.plus(so);
    return { pagoId: Number(r.id), proveedorId: Number(r.proveedor_id), fecha: String(r.fecha), monto: monto.toFixed(2), clase, desembolsoId: r.des_id == null ? null : Number(r.des_id), asientoId: r.des_asiento == null ? null : Number(r.des_asiento), montoSobreObligacionContabilizada: so.toFixed(2) };
  });
  const [ds] = await c.query<RowDataPacket[]>("SELECT d.id, d.monto, d.asiento_id FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.beneficiario_tipo='PROVEEDOR' AND d.estado IN ('EMITIDO','LIQUIDADO') AND d.cxp_pago_id IS NULL ORDER BY d.id", [empresaId, entidadId]);
  return { pagos, porClase, administrativoSobreObligacion: admin.toFixed(2), inconsistenteSobreObligacion: incons.toFixed(2), desembolsosSinAplicacion: ds.map(x => ({ desembolsoId: Number(x.id), monto: d(x.monto).toFixed(2), asientoId: x.asiento_id == null ? null : Number(x.asiento_id) })) };
}
