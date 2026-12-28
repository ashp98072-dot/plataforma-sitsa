import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { totalEnLetras } from "@/lib/facturacion/numero-letras";
import { ErrorTes, ErroresTes } from "./errores";
import { listarEventos } from "./chequeras";
import { conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * Comprobante de INGRESO de laboratorio y su reimpresión controlada (MIL-ACEL-17 C). Se arma solo con fuentes persistentes (tes_ingresos_lab, cuenta bancaria, eventos contables e historial de Tesorería).
 * Imprimir o reimprimir NUNCA crea un movimiento: no toca tes_ingresos_lab, no genera evento ni asiento; la reimpresión solo agrega un registro inmutable (secuencia, motivo, usuario, huella del original).
 * Orden de bloqueos: empresa → entidad → cuenta bancaria → ingreso → registro de reimpresión. El PDF es SINTÉTICO y lo declara; no hay numeración de recibo nueva (se identifica como ING-<id>).
 */
const AVISO = "Comprobante de laboratorio: formato sintético sin validez bancaria ni fiscal.";
export type ComprobanteIngreso = {
  ingreso: { id: number; numero: string; origenTipo: string; origenId: number; cuentaBancariaId: number; fecha: string; monto: string; moneda: string; referencia: string | null; estado: string; conciliacion: string; motivoReverso: string | null; creadoPor: number; creadoEn: string };
  banco: { banco: string; alias: string; moneda: string } | null;
  contabilidad: { eventoId: number; asientoId: number | null; revertido: boolean } | null;
  historial: { accion: string; usuarioId: number; en: string; motivo: string | null }[];
  aviso: string;
};
export type ReimpresionIngreso = { id: number; secuencia: number; ingresoId: number; huellaOriginal: string; motivo: string; usuarioId: number; en: string };
const COLS = "id, secuencia, ingreso_id, huella_original, motivo, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS en";
const fila = (r: RowDataPacket): ReimpresionIngreso => ({ id: Number(r.id), secuencia: Number(r.secuencia), ingresoId: Number(r.ingreso_id), huellaOriginal: String(r.huella_original), motivo: String(r.motivo), usuarioId: Number(r.usuario_id), en: String(r.en) });
/** Identidad del comprobante ORIGINAL: solo datos de registro del ingreso (no el estado posterior, p. ej. conciliación o reverso). */
const huellaOriginal = (a: AmbitoTes, r: RowDataPacket) => createHash("sha256").update(JSON.stringify([a.empresaId, a.entidadId, Number(r.id), r.origen_tipo, Number(r.origen_id), Number(r.cuenta_bancaria_id), r.fecha, String(r.monto), r.moneda, r.referencia ?? null])).digest("hex");
const SEL = "SELECT id, origen_tipo, origen_id, cuenta_bancaria_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, monto, moneda, referencia, estado, conciliacion, motivo_reverso, evento_id, creado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado_en FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND id=?";

export async function comprobanteIngreso(a: AmbitoTes, ingresoId: number): Promise<ComprobanteIngreso> {
  const id = entero(ingresoId, "Ingreso"), p = getPool();
  const [r] = await p.query<RowDataPacket[]>(SEL, [a.empresaId, a.entidadId, id]);
  if (!r.length) throw ErroresTes.noEncontrado("Ingreso");
  const x = r[0];
  const [cb] = await p.query<RowDataPacket[]>("SELECT banco, alias, moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, x.cuenta_bancaria_id]);
  let contabilidad: ComprobanteIngreso["contabilidad"] = null;
  if (x.evento_id != null) {
    const [ev] = await p.query<RowDataPacket[]>("SELECT e.id, e.asiento_id, EXISTS (SELECT 1 FROM cont_eventos v WHERE v.empresa_id=e.empresa_id AND v.entidad_id=e.entidad_id AND v.reverso_de_id=e.id) revertido FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.id=?", [a.empresaId, a.entidadId, x.evento_id]);
    if (ev.length) contabilidad = { eventoId: Number(ev[0].id), asientoId: ev[0].asiento_id == null ? null : Number(ev[0].asiento_id), revertido: Number(ev[0].revertido) === 1 };
  }
  const historial = (await listarEventos(a, { objeto: "INGRESO", objetoId: id, limite: 200 })).reverse().map(e => ({ accion: e.accion, usuarioId: e.usuarioId, en: e.creadoEn, motivo: e.motivo ?? null }));
  return {
    ingreso: { id, numero: `ING-${id}`, origenTipo: String(x.origen_tipo), origenId: Number(x.origen_id), cuentaBancariaId: Number(x.cuenta_bancaria_id), fecha: String(x.fecha), monto: String(x.monto), moneda: String(x.moneda), referencia: x.referencia ?? null, estado: String(x.estado), conciliacion: String(x.conciliacion), motivoReverso: x.motivo_reverso ?? null, creadoPor: Number(x.creado_por), creadoEn: String(x.creado_en) },
    banco: cb[0] ? { banco: String(cb[0].banco), alias: String(cb[0].alias), moneda: String(cb[0].moneda) } : null, contabilidad, historial, aviso: AVISO,
  };
}

export async function reimprimirComprobanteIngreso(a: AmbitoTes, actor: ActorTes, ingresoId: number, d: Record<string, unknown>): Promise<{ reimpresion: ReimpresionIngreso; comprobante: ComprobanteIngreso }> {
  const id = entero(ingresoId, "Ingreso"), motivo = texto(d.motivo, "Motivo", 300)!.replace(/\s+/g, " ");
  if (motivo.length < 5) throw new ErrorTes("El motivo de la reimpresión debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  const reimpresion = await conTxTes(a, actor, async c => {
    const [i] = await c.query<RowDataPacket[]>("SELECT cuenta_bancaria_id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, id]);
    if (!i.length) throw ErroresTes.noEncontrado("Ingreso");
    await c.query("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, i[0].cuenta_bancaria_id]);
    const [r] = await c.query<RowDataPacket[]>(`${SEL} FOR UPDATE`, [a.empresaId, a.entidadId, id]);
    if (!r.length) throw ErroresTes.noEncontrado("Ingreso");
    const [s] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(secuencia),0)+1 AS n FROM tes_comprobante_ingreso_reimpresiones_lab WHERE empresa_id=? AND entidad_id=? AND ingreso_id=?", [a.empresaId, a.entidadId, id]);
    const [ins] = await c.execute<ResultSetHeader>("INSERT INTO tes_comprobante_ingreso_reimpresiones_lab (empresa_id, entidad_id, ingreso_id, secuencia, huella_original, motivo, usuario_id) VALUES (?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, id, Number(s[0].n), huellaOriginal(a, r[0]), motivo, actor.id]);
    const [x] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_comprobante_ingreso_reimpresiones_lab WHERE id=?`, [ins.insertId]);
    return fila(x[0]);
  });
  return { reimpresion, comprobante: await comprobanteIngreso(a, id) };
}
export async function listarReimpresionesIngreso(a: AmbitoTes, ingresoId: number): Promise<ReimpresionIngreso[]> {
  const id = entero(ingresoId, "Ingreso");
  const [ex] = await getPool().query<RowDataPacket[]>("SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, id]);
  if (!ex.length) throw ErroresTes.noEncontrado("Ingreso");
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_comprobante_ingreso_reimpresiones_lab WHERE empresa_id=? AND entidad_id=? AND ingreso_id=? ORDER BY secuencia`, [a.empresaId, a.entidadId, id]);
  return rows.map(fila);
}

export function comprobanteIngresoPdf(c: ComprobanteIngreso, sello?: ReimpresionIngreso, reimpresiones: readonly ReimpresionIngreso[] = []): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const i = c.ingreso, doc = new PDFDocument({ size: "LETTER", margin: 48, info: { Title: `${sello ? `REIMPRESIÓN ${sello.secuencia} del comprobante` : "Comprobante de ingreso"} ${i.numero} (formato sintético)`, Producer: "Plataforma SITSA — laboratorio" }, compress: false });
    const parts: Buffer[] = [];
    doc.on("data", b => parts.push(b)); doc.on("end", () => resolve(Buffer.concat(parts))); doc.on("error", reject);
    doc.fontSize(8).text(AVISO.toUpperCase(), { align: "center" });
    if (sello) { doc.fontSize(12).text(`REIMPRESIÓN ${sello.secuencia} — NO ES UN NUEVO INGRESO`, { align: "center" }); doc.fontSize(8).text(`Comprobante original ${i.numero}. Reimpreso por el usuario ${sello.usuarioId} el ${sello.en}. Motivo: ${sello.motivo}. Identidad del original (SHA-256): ${sello.huellaOriginal}`, { align: "center" }); }
    doc.moveDown().fontSize(14).text("Comprobante de ingreso", { align: "center" });
    doc.fontSize(10).text(`Número: ${i.numero}`, { align: "right" }).text(`Estado: ${i.estado} · Conciliación: ${i.conciliacion}`, { align: "right" });
    if (i.estado === "REVERTIDO") doc.fontSize(12).text(`REVERTIDO — ${i.motivoReverso ?? ""}`, { align: "center" });
    doc.moveDown().fontSize(10).text(`Fecha: ${i.fecha}`);
    doc.text(`Origen: ${i.origenTipo} #${i.origenId}`);
    doc.text(`Importe: ${i.moneda} ${Number(i.monto).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    if (i.moneda === "GTQ") doc.text(`Son: ${totalEnLetras(Number(i.monto))}`);
    if (i.referencia) doc.text(`Referencia bancaria: ${i.referencia}`);
    if (c.banco) doc.text(`Cuenta: ${c.banco.banco} — ${c.banco.alias} (${c.banco.moneda})`);
    doc.moveDown().text("Trazabilidad contable:");
    doc.text(c.contabilidad ? `  Evento ${c.contabilidad.eventoId}${c.contabilidad.asientoId != null ? `, asiento ${c.contabilidad.asientoId}` : ""}${c.contabilidad.revertido ? " (REVERTIDO)" : ""}` : "  Sin contabilización de este ingreso.");
    doc.moveDown().text("Historial:");
    for (const h of c.historial) doc.fontSize(8).text(`  ${h.en} — ${h.accion} (usuario ${h.usuarioId})${h.motivo ? ` — ${h.motivo}` : ""}`);
    // UAT-02 P1-7: el comprobante consultado identifica TODAS las reimpresiones registradas (secuencia, usuario, fecha y motivo); no son movimientos financieros.
    doc.moveDown().fontSize(10).text(`Reimpresiones registradas: ${reimpresiones.length}${reimpresiones.length ? " (no crean movimientos financieros)" : ""}`);
    for (const r of reimpresiones) doc.fontSize(8).text(`  Reimpresión ${r.secuencia} — usuario ${r.usuarioId} — ${r.en} — ${r.motivo}`);
    doc.end();
  });
}
