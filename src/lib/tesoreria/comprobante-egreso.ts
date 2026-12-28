import PDFDocument from "pdfkit";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { totalEnLetras } from "@/lib/facturacion/numero-letras";
import { obtenerDesembolso, type Desembolso } from "./desembolsos";
import { listarEventos } from "./chequeras";
import type { AmbitoTes } from "./nucleo";

/**
 * Comprobante (voucher) de egreso de un desembolso (MIL-ACEL-15, laboratorio). Reúne lo que ya existe: voucher numerado, firmas, cheque, historial de Tesorería y, si hubo
 * contabilización, los eventos/asientos del motor (con su reverso). No crea numeración nueva ni formato bancario: el PDF es SINTÉTICO y lo declara. Solo lee.
 */
export type ComprobanteEgreso = {
  desembolso: Desembolso; banco: { banco: string; alias: string; moneda: string } | null;
  cheque: { serie: string; numero: number; estado: string; impresiones: number; fechaCheque: string } | null;
  firmas: { orden: number; usuarioId: number; en: string }[];
  contabilidad: { eventoId: number; tipo: string; asientoId: number; fecha: string; revertido: boolean; etapa: "EMISION" | "LIQUIDACION" | "OTRO"; reversoAsientoId: number | null }[];
  /** UAT-03 P1-02: clasificación legible del beneficiario según el origen persistido (el tipo de beneficiario de Tesorería solo distingue PROVEEDOR/EMPLEADO/OTRO). */
  origen: { tipo: string; etiqueta: string; referencia: string | null } | null;
  /** UAT-03 P1-02: conciliaciones del desembolso (vigente y deshechas) con quién y cuándo; las deshechas conservan su historial. */
  conciliaciones: { id: number; vigente: boolean; tipo: string; conciliadoPor: number; conciliadoEn: string; deshechoPor: number | null; deshechoEn: string | null; motivo: string | null }[];
  cxpPagoId: number | null;
  historial: { accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; en: string; motivo: string | null }[];
  aviso: string;
};
const ETIQUETAS_ORIGEN: Record<string, string> = { CXC_DEVOLUCION_ANTICIPO: "Cliente — devolución de anticipo" };
const AVISO = "Comprobante de laboratorio: formato sintético sin validez bancaria ni fiscal.";

export async function comprobanteEgreso(a: AmbitoTes, desembolsoId: number): Promise<ComprobanteEgreso> {
  const desembolso = await obtenerDesembolso(a, desembolsoId);   // 404 si no pertenece a la empresa/entidad
  const p = getPool(), w = [a.empresaId, a.entidadId, desembolsoId];
  const tolera = <T,>(x: Promise<T>, v: T) => x.catch((e: { code?: string }) => { if (e?.code === "ER_NO_SUCH_TABLE" || e?.code === "ER_BAD_FIELD_ERROR") return v; throw e; });
  const [[cb], [ck], [fi], [ev], [pg], [og], [cc]] = await Promise.all([
    p.query<RowDataPacket[]>("SELECT b.banco, b.alias, b.moneda FROM cont_cuentas_bancarias b WHERE b.empresa_id=? AND b.entidad_id=? AND b.id=?", [a.empresaId, a.entidadId, desembolso.cuentaBancariaId]),
    p.query<RowDataPacket[]>("SELECT serie, numero, estado, impresiones, DATE_FORMAT(fecha_cheque,'%Y-%m-%d') f FROM tes_cheques WHERE empresa_id=? AND entidad_id=? AND desembolso_id=?", w),
    p.query<RowDataPacket[]>("SELECT orden, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_desembolso_firmas WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? ORDER BY orden", w),
    p.query<RowDataPacket[]>(`SELECT e.id, e.tipo_evento, e.asiento_id, DATE_FORMAT(e.fecha_contable,'%Y-%m-%d') f,
        EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id) AS revertido,
        (SELECT r.asiento_id FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id ORDER BY r.id LIMIT 1) reverso_asiento
      FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='TES_DESEMBOLSO' AND e.origen_id=? AND e.reverso_de_id IS NULL ORDER BY e.id`, w)
      .catch((x: { code?: string }) => { if (x?.code === "ER_NO_SUCH_TABLE" || x?.code === "ER_BAD_FIELD_ERROR") return [[] as RowDataPacket[]]; throw x; }),
    p.query<RowDataPacket[]>("SELECT cxp_pago_id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", w),
    tolera(p.query<RowDataPacket[]>("SELECT origen_tipo, referencia FROM tes_desembolso_origen_lab WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? LIMIT 1", w), [[] as RowDataPacket[]] as never),
    tolera(p.query<RowDataPacket[]>("SELECT id, activa, tipo, conciliado_por, DATE_FORMAT(conciliado_en,'%Y-%m-%d %H:%i:%s') c_en, deshecho_por, DATE_FORMAT(deshecho_en,'%Y-%m-%d %H:%i:%s') d_en, motivo_deshacer FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? ORDER BY id", w), [[] as RowDataPacket[]] as never),
  ]);
  // La liquidación bancaria contabiliza con origen TES_CONCILIACION (no TES_DESEMBOLSO): se resuelve por la relación persistida (conciliación del desembolso), nunca por importe ni fecha.
  const idsCon = cc.map(x => Number(x.id));
  const [evl] = idsCon.length ? await tolera(p.query<RowDataPacket[]>(`SELECT e.id, e.tipo_evento, e.asiento_id, DATE_FORMAT(e.fecha_contable,'%Y-%m-%d') f,
        (SELECT r.asiento_id FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id ORDER BY r.id LIMIT 1) reverso_asiento
      FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='TES_CONCILIACION' AND e.origen_id IN (${idsCon.map(() => "?").join(",")}) AND e.reverso_de_id IS NULL ORDER BY e.id`, [a.empresaId, a.entidadId, ...idsCon]), [[] as RowDataPacket[]] as never) : [[] as RowDataPacket[]];
  // UAT-03 P1-02: la transición EMITIDO→LIQUIDADO (y su desconciliación) se registra bajo el objeto CONCILIACION; el historial del comprobante la incorpora.
  const evCon = (await Promise.all(idsCon.map(id => listarEventos(a, { objeto: "CONCILIACION", objetoId: id, limite: 50 })))).flat();
  const historial = [...(await listarEventos(a, { objeto: "DESEMBOLSO", objetoId: desembolsoId, limite: 200 })), ...evCon].sort((x, y) => y.creadoEn.localeCompare(x.creadoEn) || y.id - x.id).reverse()
    .map(e => ({ accion: e.accion, anterior: e.anterior ?? null, nuevo: e.nuevo ?? null, usuarioId: e.usuarioId, en: e.creadoEn, motivo: e.motivo ?? null }));
  return {
    desembolso, banco: cb[0] ? { banco: cb[0].banco, alias: cb[0].alias, moneda: cb[0].moneda } : null,
    cheque: ck[0] ? { serie: ck[0].serie, numero: Number(ck[0].numero), estado: ck[0].estado, impresiones: Number(ck[0].impresiones), fechaCheque: ck[0].f } : null,
    firmas: fi.map(x => ({ orden: Number(x.orden), usuarioId: Number(x.usuario_id), en: x.en })),
    contabilidad: [...ev.map(x => ({ eventoId: Number(x.id), tipo: x.tipo_evento as string, asientoId: Number(x.asiento_id), fecha: x.f as string, revertido: Number(x.revertido) === 1, etapa: "EMISION" as const, reversoAsientoId: x.reverso_asiento == null ? null : Number(x.reverso_asiento) })),
      ...evl.map(x => ({ eventoId: Number(x.id), tipo: x.tipo_evento as string, asientoId: Number(x.asiento_id), fecha: x.f as string, revertido: x.reverso_asiento != null, etapa: "LIQUIDACION" as const, reversoAsientoId: x.reverso_asiento == null ? null : Number(x.reverso_asiento) }))].sort((x, y) => x.eventoId - y.eventoId),
    origen: og[0] ? { tipo: String(og[0].origen_tipo), etiqueta: ETIQUETAS_ORIGEN[String(og[0].origen_tipo)] ?? String(og[0].origen_tipo), referencia: og[0].referencia ?? null } : null,
    conciliaciones: cc.map(x => ({ id: Number(x.id), vigente: Number(x.activa) === 1, tipo: String(x.tipo), conciliadoPor: Number(x.conciliado_por), conciliadoEn: x.c_en as string, deshechoPor: x.deshecho_por == null ? null : Number(x.deshecho_por), deshechoEn: x.d_en ?? null, motivo: x.motivo_deshacer ?? null })),
    cxpPagoId: pg[0]?.cxp_pago_id == null ? null : Number(pg[0].cxp_pago_id), historial, aviso: AVISO,
  };
}

export type SelloReimpresion = { secuencia: number; numeroVoucher: string; motivo: string; usuarioId: number; en: string; huellaOriginal: string };
export function comprobanteEgresoPdf(c: ComprobanteEgreso, sello?: SelloReimpresion, reimpresiones: readonly { secuencia: number; usuarioId: number; en: string; motivo: string }[] = []): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const d = c.desembolso, doc = new PDFDocument({ size: "LETTER", margin: 48, info: { Title: `${sello ? `REIMPRESIÓN ${sello.secuencia} del comprobante` : "Comprobante de egreso"} ${d.numeroVoucher ?? `#${d.id}`} (formato sintético)`, Producer: "Plataforma SITSA — laboratorio" }, compress: false });
    const parts: Buffer[] = [];
    doc.on("data", b => parts.push(b)); doc.on("end", () => resolve(Buffer.concat(parts))); doc.on("error", reject);
    doc.fontSize(8).text(AVISO.toUpperCase(), { align: "center" });
    if (sello) { doc.fontSize(12).text(`REIMPRESIÓN ${sello.secuencia} — NO ES UN NUEVO EGRESO`, { align: "center" }); doc.fontSize(8).text(`Voucher original ${sello.numeroVoucher}. Reimpreso por el usuario ${sello.usuarioId} el ${sello.en}. Motivo: ${sello.motivo}. Identidad del original (SHA-256): ${sello.huellaOriginal}`, { align: "center" }); }
    doc.moveDown().fontSize(14).text("Comprobante de egreso", { align: "center" });
    doc.fontSize(10).text(`Voucher: ${d.numeroVoucher ?? "sin número (aún no autorizado)"}`, { align: "right" }).text(`Estado: ${d.estado}`, { align: "right" });
    if (d.estado === "ANULADO") doc.fontSize(12).text(`ANULADO — ${d.motivoAnulacion ?? ""}`, { align: "center" });
    doc.moveDown().fontSize(10).text(`Fecha del documento: ${d.fechaDocumento}`);
    doc.text(`Beneficiario: ${d.beneficiarioNombre} (${c.origen ? c.origen.etiqueta : d.beneficiarioTipo})`);
    if (c.origen?.referencia) doc.text(`Referencia de origen: ${c.origen.referencia}`);
    doc.text(`Importe: ${d.moneda} ${Number(d.monto).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    if (d.moneda === "GTQ") doc.text(`Son: ${totalEnLetras(Number(d.monto))}`);
    doc.text(`Concepto: ${d.concepto}`);
    if (c.banco) doc.text(`Cuenta: ${c.banco.banco} — ${c.banco.alias} (${c.banco.moneda})`);
    doc.text(d.instrumento === "CHEQUE" && c.cheque ? `Cheque ${c.cheque.serie ? `${c.cheque.serie}-` : ""}${c.cheque.numero} (${c.cheque.estado})` : `Transferencia${d.referenciaPago ? ` — referencia ${d.referenciaPago}` : ""}`);
    doc.moveDown().text("Firmas registradas:");
    if (!c.firmas.length) doc.text("  (ninguna)");
    for (const f of c.firmas) doc.text(`  ${f.orden}. usuario ${f.usuarioId} — ${f.en}`);
    doc.moveDown().text("Trazabilidad contable:");
    if (!c.contabilidad.length) doc.text("  Sin contabilización de este documento.");
    for (const e of c.contabilidad) doc.text(`  ${e.etapa === "LIQUIDACION" ? "Liquidación bancaria" : "Emisión"}: ${e.tipo} — evento ${e.eventoId}, asiento ${e.asientoId}, ${e.fecha}${e.revertido ? ` (REVERTIDO${e.reversoAsientoId ? ` por el asiento ${e.reversoAsientoId}` : ""})` : ""}`);
    if (c.conciliaciones.length) { doc.moveDown().text("Conciliación bancaria:"); for (const k of c.conciliaciones) doc.text(`  Conciliación ${k.id} (${k.tipo}) por usuario ${k.conciliadoPor} el ${k.conciliadoEn} — ${k.vigente ? "VIGENTE" : `DESHECHA por usuario ${k.deshechoPor} el ${k.deshechoEn}${k.motivo ? ` — ${k.motivo}` : ""}`}`); }
    if (c.cxpPagoId != null) doc.text(`  Pago de CxP vinculado: ${c.cxpPagoId}`);
    doc.moveDown().text("Historial:");
    for (const h of c.historial) doc.fontSize(8).text(`  ${h.en} — ${h.accion} ${h.anterior ?? ""}→${h.nuevo ?? ""} (usuario ${h.usuarioId})${h.motivo ? ` — ${h.motivo}` : ""}`);
    // UAT-02 P1-7: el comprobante consultado identifica todas las reimpresiones registradas (no son movimientos financieros).
    doc.moveDown().fontSize(10).text(`Reimpresiones registradas: ${reimpresiones.length}${reimpresiones.length ? " (no crean movimientos financieros)" : ""}`);
    for (const r of reimpresiones) doc.fontSize(8).text(`  Reimpresión ${r.secuencia} — usuario ${r.usuarioId} — ${r.en} — ${r.motivo}`);
    doc.end();
  });
}
