import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes } from "./errores";
import type { AmbitoTes } from "./nucleo";
import { centavos } from "./desembolsos";

/**
 * MIL-CONSOL-03 H11 — Trazabilidad CHEQUE ↔ OBLIGACIÓN de proveedor (SOLO LECTURA; no crea ni cambia nada). Por cada cheque muestra la cadena
 * obligación (factura CxP) → pago de CxP vinculado → desembolso → cheque → evento/asiento de emisión → conciliación bancaria → reverso.
 * Señala, sin ocultarlos, los cheques SIN ORIGEN ACREDITADO (beneficiario proveedor sin pago de CxP vigente) y las diferencias entre el cheque y lo aplicado a obligaciones.
 * La emisión y las reversas siguen siendo de los escritores propietarios (CxP y Tesorería); aquí solo se lee.
 */
export type ChequeObligacion = {
  chequeId: number; numero: number; serie: string; estadoCheque: string; desembolsoId: number; estadoDesembolso: string; voucher: string | null; beneficiario: string; beneficiarioTipo: string; monto: string; moneda: string;
  pagoCxpId: number | null; estadoPago: string | null; aplicaciones: { facturaId: number; documento: string; monto: string }[]; aplicado: string;
  emision: { eventoId: number; asientoId: number } | null; reversoEmision: { eventoId: number; asientoId: number } | null; liquidacion: { conciliacionId: number } | null;
  origen: "ACREDITADO" | "SIN_ORIGEN" | "PAGO_REVERSADO" | "NO_APLICA"; diferencia: string | null;
};
export type ReporteChequesObligaciones = { filas: ChequeObligacion[]; resumen: { cheques: number; acreditados: number; sinOrigen: number; pagoReversado: number; noAplica: number; conDiferencia: number } };
const dec = (v: bigint) => `${v < BigInt(0) ? "-" : ""}${(v < BigInt(0) ? -v : v) / BigInt(100)}.${String((v < BigInt(0) ? -v : v) % BigInt(100)).padStart(2, "0")}`;

export async function chequesConObligaciones(a: AmbitoTes, f: { estado?: string; cuentaBancariaId?: number } = {}): Promise<ReporteChequesObligaciones> {
  if (f.estado && !["EMITIDO", "ENTREGADO", "COBRADO", "ANULADO"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO");
  const w = ["k.empresa_id=?", "k.entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { w.push("k.estado=?"); p.push(f.estado); }
  if (f.cuentaBancariaId) { w.push("k.cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  const pool = getPool();
  const [ks] = await pool.query<RowDataPacket[]>(
    `SELECT k.id, k.numero, k.serie, k.estado, d.id desembolso_id, d.estado estado_des, d.numero_voucher, d.beneficiario_nombre, d.beneficiario_tipo, d.monto, d.moneda, d.cxp_pago_id, pg.estado estado_pago
       FROM tes_cheques k JOIN tes_desembolsos d ON d.empresa_id=k.empresa_id AND d.entidad_id=k.entidad_id AND d.id=k.desembolso_id
       LEFT JOIN cxp_pagos pg ON pg.empresa_id=d.empresa_id AND pg.entidad_id=d.entidad_id AND pg.id=d.cxp_pago_id
      WHERE ${w.join(" AND ")} ORDER BY k.id DESC LIMIT 500`, p);
  const filas: ChequeObligacion[] = [];
  for (const k of ks) {
    const [ap] = k.cxp_pago_id == null ? [[] as RowDataPacket[]] : await pool.query<RowDataPacket[]>(
      `SELECT x.factura_id, x.monto, f.serie, f.numero FROM cxp_pago_aplicaciones x JOIN cxp_facturas f ON f.empresa_id=x.empresa_id AND f.entidad_id=x.entidad_id AND f.id=x.factura_id
        WHERE x.empresa_id=? AND x.entidad_id=? AND x.pago_id=? ORDER BY x.factura_id`, [a.empresaId, a.entidadId, k.cxp_pago_id]);
    const aplicaciones = ap.map(x => ({ facturaId: Number(x.factura_id), documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, monto: String(x.monto) }));
    const aplicado = aplicaciones.reduce((t, x) => t + centavos(x.monto), BigInt(0));
    let emision: ChequeObligacion["emision"] = null, reversoEmision: ChequeObligacion["reversoEmision"] = null;
    const [ev] = await pool.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento='TES_DESEMBOLSO_EMITIDO' AND origen_tipo='TES_DESEMBOLSO' AND origen_id=? AND reverso_de_id IS NULL", [a.empresaId, a.entidadId, k.desembolso_id]).catch(() => [[] as RowDataPacket[]]);
    if (ev.length) {
      emision = { eventoId: Number(ev[0].id), asientoId: Number(ev[0].asiento_id) };
      const [rv] = await pool.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [a.empresaId, a.entidadId, ev[0].id]);
      if (rv.length) reversoEmision = { eventoId: Number(rv[0].id), asientoId: Number(rv[0].asiento_id) };
    }
    const [cc] = await pool.query<RowDataPacket[]>("SELECT id FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? AND activa=1", [a.empresaId, a.entidadId, k.desembolso_id]);
    const esProveedor = k.beneficiario_tipo === "PROVEEDOR";
    const origen: ChequeObligacion["origen"] = !esProveedor ? "NO_APLICA" : k.cxp_pago_id == null ? (k.estado === "ANULADO" ? "NO_APLICA" : "SIN_ORIGEN") : k.estado_pago === "REVERSADO" ? "PAGO_REVERSADO" : "ACREDITADO";
    const diferencia = origen === "ACREDITADO" && aplicado !== centavos(String(k.monto)) ? dec(centavos(String(k.monto)) - aplicado) : null;
    filas.push({ chequeId: Number(k.id), numero: Number(k.numero), serie: String(k.serie), estadoCheque: String(k.estado), desembolsoId: Number(k.desembolso_id), estadoDesembolso: String(k.estado_des), voucher: k.numero_voucher ?? null, beneficiario: String(k.beneficiario_nombre),
      beneficiarioTipo: String(k.beneficiario_tipo), monto: String(k.monto), moneda: String(k.moneda), pagoCxpId: k.cxp_pago_id == null ? null : Number(k.cxp_pago_id), estadoPago: k.estado_pago ?? null, aplicaciones, aplicado: dec(aplicado), emision, reversoEmision,
      liquidacion: cc.length ? { conciliacionId: Number(cc[0].id) } : null, origen, diferencia });
  }
  return { filas, resumen: { cheques: filas.length, acreditados: filas.filter(x => x.origen === "ACREDITADO").length, sinOrigen: filas.filter(x => x.origen === "SIN_ORIGEN").length, pagoReversado: filas.filter(x => x.origen === "PAGO_REVERSADO").length,
    noAplica: filas.filter(x => x.origen === "NO_APLICA").length, conDiferencia: filas.filter(x => x.diferencia !== null).length } };
}
const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvChequesObligaciones = (r: ReporteChequesObligaciones) => ["# Cheques y obligaciones de proveedor (laboratorio)", "serie,numero,estado_cheque,voucher,beneficiario,monto,moneda,pago_cxp,estado_pago,documentos,aplicado,origen,diferencia,asiento_emision,asiento_reverso,conciliado",
  ...r.filas.map(x => [x.serie, x.numero, x.estadoCheque, x.voucher ?? "", x.beneficiario, x.monto, x.moneda, x.pagoCxpId ?? "", x.estadoPago ?? "", x.aplicaciones.map(y => `${y.documento}:${y.monto}`).join(" | "), x.aplicado, x.origen, x.diferencia ?? "", x.emision?.asientoId ?? "", x.reversoEmision?.asientoId ?? "", x.liquidacion ? "SI" : "NO"].map(v => celda(String(v))).join(","))].join("\n");
