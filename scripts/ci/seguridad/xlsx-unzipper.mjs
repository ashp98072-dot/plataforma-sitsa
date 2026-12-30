// NOVALVION SEG-03 — Pruebas reales de XLSX (ExcelJS) y de unzipper en el árbol de dependencias bajo prueba. Datos sintéticos.
// Uso (desde la raíz del árbol a probar): node <ruta>/xlsx-unzipper.mjs [--esperar-zipslip=bloqueado|vulnerable]
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const req = createRequire(path.join(process.cwd(), "package.json"));
const ExcelJS = req("exceljs");
const unzipper = req("unzipper");
const JSZip = req("jszip");
const version = (n) => JSON.parse(fs.readFileSync(path.join(process.cwd(), "node_modules", n, "package.json"), "utf8")).version;
const esperar = (process.argv.find((a) => a.startsWith("--esperar-zipslip=")) ?? "").slice(18) || "bloqueado";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seg03-xlsx-"));
const resultados = [];
const prueba = async (nombre, fn) => { try { await fn(); resultados.push({ nombre, ok: true }); console.log(`OK    ${nombre}`); } catch (e) { resultados.push({ nombre, ok: false, error: String(e.message).slice(0, 200) }); console.log(`FALLA ${nombre} :: ${String(e.message).slice(0, 200)}`); } };
console.log(`exceljs=${version("exceljs")} unzipper=${version("unzipper")} node=${process.version}`);

const FILAS = 20000;
function construir() {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SEG-03"; wb.created = new Date("2026-12-30T12:00:00Z");
  const a = wb.addWorksheet("Antigüedad CxC ñ✓");
  a.columns = [{ header: "Cliente", key: "c", width: 30 }, { header: "Monto", key: "m", width: 14, style: { numFmt: "#,##0.00" } }, { header: "Fecha", key: "f", width: 14 }, { header: "Doble", key: "d", width: 14 }];
  for (let i = 1; i <= FILAS; i++) a.addRow({ c: `Cliente ${i} — ${"ÁÉÍÓÚáéíóúñ"[i % 11]}`, m: Math.round(i * 123.456 * 100) / 100, f: new Date(Date.UTC(2026, 0, 1 + (i % 365))), d: { formula: `B${i + 1}*2`, result: Math.round(i * 123.456 * 100) / 100 * 2 } });
  a.mergeCells("F1:H2"); a.getCell("F1").value = "Combinada"; a.getCell("F1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
  const b = wb.addWorksheet("Resumen"); b.addRow(["Total", { formula: `SUM('Antigüedad CxC ñ✓'!B2:B${FILAS + 1})` }]); b.addRow(["Texto largo", "x".repeat(30000)]);
  wb.addWorksheet("Vacía");
  return wb;
}
async function verificar(wb, etiqueta) {
  assert.equal(wb.worksheets.length, 3, `${etiqueta}: hojas`);
  const a = wb.getWorksheet("Antigüedad CxC ñ✓"); assert.ok(a, `${etiqueta}: hoja con acentos`);
  assert.equal(a.rowCount, FILAS + 1, `${etiqueta}: filas`);
  assert.equal(a.getCell("A2").value, `Cliente 1 — ${"ÁÉÍÓÚáéíóúñ"[1 % 11]}`);
  assert.equal(a.getCell("B3").value, Math.round(2 * 123.456 * 100) / 100);
  assert.ok(a.getCell("C2").value instanceof Date && a.getCell("C2").value.toISOString().startsWith("2026-01-02"));
  assert.equal(a.getCell("D5").value.formula, "B5*2");
  assert.equal(a.getCell("F1").value, "Combinada"); assert.equal(a.getCell("F1").fill.fgColor.argb, "FFFFFF00");
  assert.equal(wb.getWorksheet("Resumen").getCell("B2").value.length, 30000);
}

let ruta = path.join(tmp, "real.xlsx"), buffer;
await prueba("ExcelJS escribe XLSX (archivo y buffer) con 20 000 filas, fórmulas, fechas, acentos y celdas combinadas", async () => {
  const wb = construir(); await wb.xlsx.writeFile(ruta); buffer = Buffer.from(await construir().xlsx.writeBuffer());
  assert.ok(fs.statSync(ruta).size > 100000); assert.equal(buffer.subarray(0, 2).toString(), "PK");
});
await prueba("ExcelJS lee el XLSX desde archivo (readFile → unzipper)", async () => { const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(ruta); await verificar(wb, "readFile"); });
await prueba("ExcelJS lee el XLSX desde buffer (load, el camino de las cargas HTTP)", async () => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer); await verificar(wb, "load"); });
await prueba("ExcelJS lee en streaming (WorkbookReader) y cuenta las 20 000 filas", async () => {
  const lector = new ExcelJS.stream.xlsx.WorkbookReader(ruta, { worksheets: "emit", sharedStrings: "cache", styles: "cache" }); let filas = 0;
  for await (const hoja of lector) { if (hoja.name ?? true) for await (const _ of hoja) filas++; }
  assert.ok(filas >= FILAS, `filas=${filas}`);
});
await prueba("ExcelJS escribe en streaming (WorkbookWriter) y se relee", async () => {
  const r2 = path.join(tmp, "stream.xlsx"); const w = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: r2 }); const h = w.addWorksheet("S");
  for (let i = 0; i < 5000; i++) h.addRow([i, `fila ${i}`]).commit(); await w.commit();
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(r2); assert.equal(wb.getWorksheet("S").rowCount, 5000); assert.equal(wb.getWorksheet("S").getCell("B5000").value, "fila 4999");
});
await prueba("Idempotencia: leer y volver a escribir conserva el contenido (huella de valores)", async () => {
  const huella = (wb) => crypto.createHash("sha256").update(JSON.stringify(wb.worksheets.map((s) => { const f = []; s.eachRow((fila) => f.push(fila.values)); return [s.name, f]; }))).digest("hex");
  const w1 = new ExcelJS.Workbook(); await w1.xlsx.load(buffer); const w2 = new ExcelJS.Workbook(); await w2.xlsx.load(Buffer.from(await w1.xlsx.writeBuffer())); assert.equal(huella(w1), huella(w2));
});
for (const [nombre, datos] of [["no-ZIP (texto)", Buffer.from("esto no es un xlsx")], ["ZIP truncado", null], ["ZIP vacío", Buffer.alloc(0)]]) {
  await prueba(`Entrada defectuosa rechazada sin colgarse: ${nombre}`, async () => {
    const d = datos ?? buffer.subarray(0, Math.floor(buffer.length / 2)); const wb = new ExcelJS.Workbook();
    await assert.rejects(Promise.race([wb.xlsx.load(d), new Promise((_, rej) => setTimeout(() => rej(new Error("TIMEOUT")), 20000))]), (e) => e.message !== "TIMEOUT");
  });
}
await prueba("unzipper abre el XLSX y lista sus partes internas", async () => {
  const dir = await unzipper.Open.buffer(buffer); const nombres = dir.files.map((f) => f.path);
  assert.ok(nombres.includes("[Content_Types].xml") && nombres.some((n) => n.startsWith("xl/worksheets/sheet1")));
});
await prueba(`unzipper.Extract frente a Zip Slip por prefijo hermano (esperado: ${esperar})`, async () => {
  const zip = new JSZip(); zip.file("ok.txt", "bien"); zip.file("../out-evil/pwn.txt", "escape");
  const zbuf = await zip.generateAsync({ type: "nodebuffer" });
  const base = fs.mkdtempSync(path.join(tmp, "zs-")); const destino = path.join(base, "out"); fs.mkdirSync(destino);
  const zf = path.join(base, "evil.zip"); fs.writeFileSync(zf, zbuf);
  await new Promise((res) => fs.createReadStream(zf).pipe(unzipper.Extract({ path: destino })).on("close", res).on("finish", res).on("error", res));
  await new Promise((r) => setTimeout(r, 1500));   // la extracción escribe de forma asíncrona tras el cierre del flujo
  const escapo = fs.existsSync(path.join(base, "out-evil", "pwn.txt"));
  assert.ok(fs.existsSync(path.join(destino, "ok.txt")), "la entrada legítima debe extraerse");
  if (esperar === "bloqueado") assert.equal(escapo, false, "ESCRITURA FUERA DEL DESTINO (Zip Slip)"); else assert.equal(escapo, true, "se esperaba vulnerable (control de la prueba)");
});
fs.rmSync(tmp, { recursive: true, force: true });
const malas = resultados.filter((r) => !r.ok);
console.log(`XLSX_RESUMEN ${JSON.stringify({ total: resultados.length, fallas: malas.length })}`);
process.exit(malas.length ? 1 : 0);
