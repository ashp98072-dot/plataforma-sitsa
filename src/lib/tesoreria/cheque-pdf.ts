import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import { totalEnLetras } from "@/lib/facturacion/numero-letras";
import type { LayoutCheque } from "./formatos-cheque";

/**
 * Formato de impresión SINTÉTICO de laboratorio. No reproduce el formato de ningún banco y su leyenda lo dice: se reemplazará por los formatos
 * reales (tes_formatos_impresion, aprobados por Contabilidad con una muestra del banco) cuando existan. No contiene datos de producción.
 */
export const FORMATO_SINTETICO = "SINTETICO-LAB-1";
export type DatosCheque = {
  banco: string; alias: string; serie: string; numero: number; fechaCheque: string; beneficiario: string; moneda: string; monto: string; concepto: string; voucher: string | null; reimpresion: boolean;
};
export function huellaCheque(d: Omit<DatosCheque, "reimpresion">, formato: string = FORMATO_SINTETICO): string { return createHash("sha256").update(JSON.stringify([formato, d.banco, d.alias, d.serie, d.numero, d.fechaCheque, d.beneficiario, d.moneda, d.monto, d.concepto, d.voucher])).digest("hex"); }

export function generarChequePdf(d: DatosCheque): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [612, 252], margin: 24, info: { Title: `Cheque ${d.serie}${d.numero} (formato sintético)`, Producer: "Plataforma SITSA — laboratorio" }, compress: false });
    const parts: Buffer[] = [];
    doc.on("data", b => parts.push(b)); doc.on("end", () => resolve(Buffer.concat(parts))); doc.on("error", reject);
    doc.fontSize(8).text("FORMATO SINTÉTICO DE LABORATORIO — SIN VALIDEZ BANCARIA", { align: "center" });
    if (d.reimpresion) doc.fontSize(8).text("REIMPRESIÓN", { align: "right" });
    doc.moveDown(0.5).fontSize(10).text(`${d.banco} — ${d.alias}`);
    doc.text(`Cheque No. ${d.serie ? `${d.serie}-` : ""}${d.numero}`, { align: "right" });
    doc.text(`Fecha: ${d.fechaCheque}`, { align: "right" });
    doc.moveDown().fontSize(11).text(`Páguese a: ${d.beneficiario}`);
    doc.text(`${d.moneda} ${Number(d.monto).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, { align: "right" });
    doc.fontSize(9).text(`Son: ${totalEnLetras(Number(d.monto))}`);
    doc.moveDown().text(`Concepto: ${d.concepto}`);
    if (d.voucher) doc.text(`Voucher: ${d.voucher}`);
    doc.end();
  });
}

/** Formato APROBADO por banco (H12): cada campo en sus coordenadas; sin leyenda sintética porque el diseño sale de una muestra real aprobada por otra persona. */
export function generarChequePdfConFormato(d: DatosCheque, layout: LayoutCheque, etiqueta: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [layout.ancho, layout.alto], margin: 0, info: { Title: `Cheque ${d.serie}${d.numero} (${etiqueta})`, Producer: "Plataforma SITSA — laboratorio" }, compress: false });
    const parts: Buffer[] = [];
    doc.on("data", b => parts.push(b)); doc.on("end", () => resolve(Buffer.concat(parts))); doc.on("error", reject);
    const valor: Record<string, string> = { numero: `${d.serie ? `${d.serie}-` : ""}${d.numero}`, fecha: d.fechaCheque, beneficiario: d.beneficiario, monto: Number(d.monto).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), monto_letras: totalEnLetras(Number(d.monto)), concepto: d.concepto, voucher: d.voucher ?? "", banco: `${d.banco} — ${d.alias}` };
    for (const c of layout.campos) { const ancho = c.ancho ?? Math.max(10, layout.ancho - c.x); doc.fontSize(c.tam).text(valor[c.campo] ?? "", c.x, c.y, { width: ancho, align: c.alinear === "izquierda" ? "left" : c.alinear === "derecha" ? "right" : "center", lineBreak: false }); }
    if (d.reimpresion) doc.fontSize(6).text("REIMPRESIÓN", 2, 2, { lineBreak: false });
    doc.fontSize(6).text("FORMATO DE LABORATORIO — SIN VALIDEZ BANCARIA", 2, layout.alto - 10, { width: layout.ancho - 4, align: "center", lineBreak: false });
    doc.end();
  });
}
