import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import { totalEnLetras } from "@/lib/facturacion/numero-letras";

/**
 * Formato de impresión SINTÉTICO de laboratorio. No reproduce el formato de ningún banco y su leyenda lo dice: se reemplazará por los formatos
 * reales (tes_formatos_impresion, aprobados por Contabilidad con una muestra del banco) cuando existan. No contiene datos de producción.
 */
export const FORMATO_SINTETICO = "SINTETICO-LAB-1";
export type DatosCheque = {
  banco: string; alias: string; serie: string; numero: number; fechaCheque: string; beneficiario: string; moneda: string; monto: string; concepto: string; voucher: string | null; reimpresion: boolean;
};
export function huellaCheque(d: Omit<DatosCheque, "reimpresion">): string { return createHash("sha256").update(JSON.stringify([FORMATO_SINTETICO, d.banco, d.alias, d.serie, d.numero, d.fechaCheque, d.beneficiario, d.moneda, d.monto, d.concepto, d.voucher])).digest("hex"); }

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
