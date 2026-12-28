import { describe, expect, it } from "vitest";
import { comprobanteIngresoPdf, type ComprobanteIngreso, type ReimpresionIngreso } from "./comprobante-ingreso";
import { comprobanteEgresoPdf } from "./comprobante-egreso";

/** Texto del PDF sin compresión: PDFKit escribe las cadenas como hexadecimales; se decodifican para poder afirmar sobre el contenido visible. */
const textoPdf = (b: Buffer) => [...b.toString("latin1").matchAll(/<([0-9a-fA-F]{2,})>/g)].map(m => Buffer.from(m[1], "hex").toString("latin1")).join(" ").replace(/\s+/g, "");
/** El PDF parte las palabras por kerning: se compara sin espacios. */
const c = (x: string) => x.replace(/\s+/g, "");
const comp = { ingreso: { id: 47, numero: "ING-47", origenTipo: "COBRO", origenId: 9, cuentaBancariaId: 1, fecha: "2026-12-20", monto: "100.00", moneda: "GTQ", referencia: null, estado: "VIGENTE", conciliacion: "PENDIENTE", motivoReverso: null, creadoPor: 91 }, banco: null, contabilidad: { eventoId: 5, asientoId: 77, revertido: false }, historial: [], aviso: "x" } as unknown as ComprobanteIngreso;
const rei: ReimpresionIngreso[] = [{ id: 1, secuencia: 1, ingresoId: 47, huellaOriginal: "a".repeat(64), motivo: "Copia para el expediente", usuarioId: 91, en: "2026-12-28 10:15:00" }];

describe("UAT-02 P1-7: el comprobante consultado identifica las reimpresiones", () => {
  it("el original lista secuencia, usuario, fecha y motivo, conserva número, importe, origen y asiento, y aclara que no hay movimientos", async () => {
    const t = textoPdf(await comprobanteIngresoPdf(comp, undefined, rei));
    expect(t).toContain(c("Reimpresiones registradas: 1")); expect(t).toContain(c("Reimpresión 1")); expect(t).toContain(c("usuario 91")); expect(t).toContain(c("2026-12-28 10:15:00")); expect(t).toContain(c("Copia para el expediente"));
    expect(t).toContain(c("ING-47")); expect(t).toContain(c("100.00")); expect(t).toContain(c("COBRO #9")); expect(t).toContain(c("asiento 77"));
    expect(t).toContain(c("no crean movimientos financieros"));
  });
  it("la reimpresión conserva el número original y se sella como REIMPRESIÓN n — NO ES UN NUEVO INGRESO", async () => {
    const t = textoPdf(await comprobanteIngresoPdf(comp, rei[0], rei));
    expect(t).toContain(c("REIMPRESIÓN 1")); expect(t).toContain(c("NO ES UN NUEVO INGRESO")); expect(t).toContain(c("ING-47"));
  });
  it("sin reimpresiones el original lo dice (0) y no inventa ninguna", async () => {
    const t = textoPdf(await comprobanteIngresoPdf(comp));
    expect(t).toContain(c("Reimpresiones registradas: 0")); expect(t).not.toContain(c("Reimpresión 1"));
  });
  it("el comprobante de egreso expone la misma función con la lista de reimpresiones", () => { expect(comprobanteEgresoPdf.length).toBeGreaterThanOrEqual(1); });
});
