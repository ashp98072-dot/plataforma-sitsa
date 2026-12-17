/**
 * MIL-CONSOL-03 G — REPORTE UNIFICADO DE COMPRAS Y VENTAS (SOLO LECTURA, B1 consulta, aislado por empresa y entidad). Un período, dos libros: VENTAS (facturas de venta EMITIDAS) y COMPRAS (facturas de proveedor REGISTRADAS),
 * con base, IVA y total, totales por mes y por tercero, IVA neto (débito − crédito), y trazabilidad de cada documento al asiento contable (evento de emisión / obligación). Los documentos sin asiento se señalan (no se ocultan).
 * Solo GTQ: las facturas de compra sin moneda acreditada se cuentan aparte y NO se suman. No es una declaración fiscal: laboratorio, sin homologar con ningún libro oficial.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";

const d = (v: unknown) => new Decimal(String(v ?? 0));
const fechaOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export type DocCV = { libro: "VENTAS" | "COMPRAS"; documentoId: number; documento: string; fecha: string; tercero: string; base: string; iva: string; total: string; asientoId: number | null };
export type TotalesCV = { documentos: number; base: string; iva: string; total: string };
export type ReporteComprasVentas = { empresaId: number; entidadId: number; desde: string; hasta: string; moneda: "GTQ"; ventas: TotalesCV; compras: TotalesCV; ivaNeto: string; ivaNetoSentido: "A_PAGAR" | "A_FAVOR" | "CERO";
  porMes: { mes: string; ventas: string; compras: string; ivaVentas: string; ivaCompras: string }[]; porTercero: { libro: "VENTAS" | "COMPRAS"; tercero: string; documentos: number; total: string }[];
  documentos: DocCV[]; sinAsiento: { ventas: number; compras: number }; comprasExcluidasSinMoneda: number; aviso: string };

export const reporteComprasVentas = (empresaId: number, ambito: AmbitoContable, f: { desde: string; hasta: string }): Promise<ReporteComprasVentas> => lector(empresaId, ambito, async c => {
  if (!fechaOk(f.desde) || !fechaOk(f.hasta) || f.desde > f.hasta) throw new AccesoContable("Rango de fechas inválido.", 400);
  const e = ambito.entidadId;
  const [v] = await c.query<RowDataPacket[]>(`SELECT x.id, x.numero_factura, DATE_FORMAT(x.fecha_emision,'%Y-%m-%d') fecha, COALESCE(x.cliente_nombre_snapshot, CONCAT('Cliente #', x.cliente_id)) tercero, COALESCE(x.subtotal,0) base, COALESCE(x.iva_monto,0) iva, x.monto_total total,
      (SELECT ev.asiento_id FROM cont_eventos ev WHERE ev.empresa_id=x.empresa_id AND ev.entidad_id=x.entidad_id AND ev.factura_id=x.id AND ev.tipo_evento='FACTURA_EMITIDA' AND ev.reverso_de_id IS NULL ORDER BY ev.id LIMIT 1) asiento_id
    FROM fact_facturas x WHERE x.empresa_id=? AND x.entidad_id=? AND x.estado_admin='Emitida' AND x.moneda='GTQ' AND x.fecha_emision BETWEEN ? AND ? ORDER BY x.fecha_emision, x.id`, [empresaId, e, f.desde, f.hasta]);
  const [k] = await c.query<RowDataPacket[]>(`SELECT x.id, x.serie, x.numero, DATE_FORMAT(x.fecha_documento,'%Y-%m-%d') fecha, COALESCE(p.nombre_comercial, CONCAT('Proveedor #', x.proveedor_id)) tercero, x.base_neto base, x.iva_monto iva, x.total_documento total, m.moneda,
      (SELECT ev.asiento_id FROM cont_eventos ev WHERE ev.empresa_id=x.empresa_id AND ev.entidad_id=x.entidad_id AND ev.origen_tipo='CXP_FACTURA' AND ev.origen_id=x.id AND ev.tipo_evento IN ('CXP_OBLIGACION','CXP_OBLIGACION_DIRECTA','CXP_OBLIGACION_RET','CXP_OBLIGACION_DIRECTA_RET') AND ev.reverso_de_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=ev.empresa_id AND r.entidad_id=ev.entidad_id AND r.reverso_de_id=ev.id) ORDER BY ev.id LIMIT 1) asiento_id
    FROM cxp_facturas x LEFT JOIN compras_proveedores p ON p.empresa_id=x.empresa_id AND p.id=x.proveedor_id LEFT JOIN cxp_factura_moneda_lab m ON m.empresa_id=x.empresa_id AND m.entidad_id=x.entidad_id AND m.factura_id=x.id
    WHERE x.empresa_id=? AND x.entidad_id=? AND x.estado_admin='REGISTRADA' AND x.fecha_documento BETWEEN ? AND ? ORDER BY x.fecha_documento, x.id`, [empresaId, e, f.desde, f.hasta]);
  const docs: DocCV[] = [
    ...v.map(x => ({ libro: "VENTAS" as const, documentoId: Number(x.id), documento: String(x.numero_factura ?? `#${x.id}`), fecha: String(x.fecha), tercero: String(x.tercero), base: d(x.base).toFixed(2), iva: d(x.iva).toFixed(2), total: d(x.total).toFixed(2), asientoId: x.asiento_id == null ? null : Number(x.asiento_id) })),
    ...k.filter(x => x.moneda === "GTQ").map(x => ({ libro: "COMPRAS" as const, documentoId: Number(x.id), documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, fecha: String(x.fecha), tercero: String(x.tercero), base: d(x.base).toFixed(2), iva: d(x.iva).toFixed(2), total: d(x.total).toFixed(2), asientoId: x.asiento_id == null ? null : Number(x.asiento_id) })),
  ];
  const tot = (l: "VENTAS" | "COMPRAS"): TotalesCV => { const s = docs.filter(x => x.libro === l); return { documentos: s.length, base: s.reduce((t, x) => t.plus(x.base), new Decimal(0)).toFixed(2), iva: s.reduce((t, x) => t.plus(x.iva), new Decimal(0)).toFixed(2), total: s.reduce((t, x) => t.plus(x.total), new Decimal(0)).toFixed(2) }; };
  const ventas = tot("VENTAS"), compras = tot("COMPRAS"), neto = d(ventas.iva).minus(compras.iva);
  const meses = new Map<string, { v: Decimal; c: Decimal; iv: Decimal; ic: Decimal }>();
  for (const x of docs) { const m = x.fecha.slice(0, 7), a = meses.get(m) ?? { v: new Decimal(0), c: new Decimal(0), iv: new Decimal(0), ic: new Decimal(0) };
    if (x.libro === "VENTAS") { a.v = a.v.plus(x.total); a.iv = a.iv.plus(x.iva); } else { a.c = a.c.plus(x.total); a.ic = a.ic.plus(x.iva); } meses.set(m, a); }
  const terceros = new Map<string, { libro: "VENTAS" | "COMPRAS"; tercero: string; documentos: number; total: Decimal }>();
  for (const x of docs) { const key = `${x.libro}|${x.tercero}`, a = terceros.get(key) ?? { libro: x.libro, tercero: x.tercero, documentos: 0, total: new Decimal(0) }; terceros.set(key, { ...a, documentos: a.documentos + 1, total: a.total.plus(x.total) }); }
  return { empresaId, entidadId: e, desde: f.desde, hasta: f.hasta, moneda: "GTQ", ventas, compras, ivaNeto: neto.toFixed(2), ivaNetoSentido: neto.isZero() ? "CERO" : neto.isPositive() ? "A_PAGAR" : "A_FAVOR",
    porMes: [...meses].sort(([a], [b]) => a.localeCompare(b)).map(([mes, a]) => ({ mes, ventas: a.v.toFixed(2), compras: a.c.toFixed(2), ivaVentas: a.iv.toFixed(2), ivaCompras: a.ic.toFixed(2) })),
    porTercero: [...terceros.values()].sort((a, b) => a.libro.localeCompare(b.libro) || a.tercero.localeCompare(b.tercero)).map(x => ({ ...x, total: x.total.toFixed(2) })),
    documentos: docs, sinAsiento: { ventas: docs.filter(x => x.libro === "VENTAS" && x.asientoId == null).length, compras: docs.filter(x => x.libro === "COMPRAS" && x.asientoId == null).length },
    comprasExcluidasSinMoneda: k.filter(x => x.moneda !== "GTQ").length, aviso: "Reporte unificado de laboratorio (solo GTQ). No es declaración fiscal ni libro oficial: no está homologado. Los documentos sin asiento se señalan." };
});
const celda = (v: string | number | null) => { const t = String(v ?? ""); const s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const csvComprasVentas = (r: ReporteComprasVentas) => [`# Compras y ventas ${r.desde}..${r.hasta} (laboratorio, GTQ)`, "libro,documentos,base,iva,total", `VENTAS,${r.ventas.documentos},${r.ventas.base},${r.ventas.iva},${r.ventas.total}`, `COMPRAS,${r.compras.documentos},${r.compras.base},${r.compras.iva},${r.compras.total}`, `IVA_NETO_${r.ivaNetoSentido},,,${r.ivaNeto},`,
  "", "mes,ventas,compras,iva_ventas,iva_compras", ...r.porMes.map(m => [m.mes, m.ventas, m.compras, m.ivaVentas, m.ivaCompras].map(celda).join(",")),
  "", "libro,documento_id,documento,fecha,tercero,base,iva,total,asiento", ...r.documentos.map(x => [x.libro, x.documentoId, x.documento, x.fecha, x.tercero, x.base, x.iva, x.total, x.asientoId ?? "SIN_ASIENTO"].map(celda).join(","))].join("\n");
