import ExcelJS from "exceljs";
import { aCentavos, deCentavos } from "../reportes/calculo";
import type { Seccion } from "./calculo";

/** Excel de los estados financieros. Cargado BAJO DEMANDA. Importes siempre desde texto exacto (centavos); si superan 15 cifras quedan como texto. */
type Estado = { tipo: string; desde: string; hasta: string; entidad: { codigo: string; nombre: string }; etiqueta: string; resultado: object };
export const TITULOS: Record<string, string> = { BALANCE_GENERAL: "Balance general", ESTADO_RESULTADOS: "Estado de resultados", CAMBIOS_PATRIMONIO: "Estado de cambios en el patrimonio", FLUJO_EFECTIVO: "Flujo de efectivo (método directo)" };
const num = (v: string): number | string => { const e = deCentavos(aCentavos(v)); return e.replace(/[-.]/g, "").replace(/^0+/, "").length > 15 ? e : Number(e); };

/** Filas planas [concepto, importe|null, negrita] compartidas por Excel y por la vista imprimible. */
export function filasEstado(e: Estado): [string, string | null, boolean][] {
  const r = e.resultado as Record<string, never>, out: [string, string | null, boolean][] = [];
  const bloque = (titulo: string, secs: Seccion[], total: string) => { out.push([titulo, null, true]); for (const s of secs) { out.push([`  ${s.seccion}`, null, true]); for (const l of s.lineas) out.push([`    ${l.codigo} ${l.nombre}`, l.importe, false]); out.push([`  Total ${s.seccion}`, s.total, true]); } out.push([`Total ${titulo.toLowerCase()}`, total, true]); };
  if (e.tipo === "BALANCE_GENERAL") { bloque("Activo", r.activo, r.totalActivo); bloque("Pasivo", r.pasivo, r.totalPasivo); bloque("Patrimonio", r.patrimonio, r.totalPatrimonio); out.push(["Resultado del período no cerrado", r.resultadoNoCerrado, false], ["Total pasivo + patrimonio", r.totalPasivoPatrimonio, true]); }
  else if (e.tipo === "ESTADO_RESULTADOS") { bloque("Ingresos", r.ingresos, r.totalIngresos); bloque("Gastos", r.gastos, r.totalGastos); out.push(["Resultado del período", r.resultado, true]); }
  else if (e.tipo === "CAMBIOS_PATRIMONIO") { out.push(["Cuenta de patrimonio · saldo inicial / movimiento / final", null, true]); for (const c of r.cuentas as { codigo: string; nombre: string; inicial: string; movimiento: string; final: string }[]) out.push([`  ${c.codigo} ${c.nombre} — inicial ${c.inicial}; movimiento ${c.movimiento}`, c.final, false]);
    out.push(["Resultado de ejercicios anteriores no cerrado", r.resultadoEjerciciosAnterioresNoCerrado, false], ["Patrimonio inicial", r.totalInicial, true], ["Resultado del período", r.resultadoPeriodo, false], ["Patrimonio final", r.totalFinal, true]); }
  else { out.push(["Efectivo inicial", r.efectivoInicial, false], ["Actividades de operación", r.operacion, false], ["Actividades de inversión", r.inversion, false], ["Actividades de financiamiento", r.financiamiento, false], ["Variación neta del efectivo", r.neto, true], ["Efectivo final", r.efectivoFinal, true]); }
  return out;
}
export async function exportarEstadoXlsx(e: Estado): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(TITULOS[e.tipo] ?? e.tipo);
  ws.addRow([TITULOS[e.tipo] ?? e.tipo]).font = { bold: true, size: 14 };
  ws.addRow([`Entidad: ${e.entidad.codigo} — ${e.entidad.nombre}`]); ws.addRow([`Período: ${e.desde} a ${e.hasta}`]); ws.addRow([e.etiqueta]); ws.addRow([]);
  const h = ws.addRow(["Concepto", "Importe"]); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  for (const [c, i, b] of filasEstado(e)) { const row = ws.addRow([c, i === null ? null : num(i)]); if (b) row.font = { bold: true }; row.getCell(2).numFmt = "#,##0.00"; }
  ws.getColumn(1).width = 70; ws.getColumn(2).width = 20;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Excel del comparativo por períodos acreditados: una columna por período (los no acreditados llevan el motivo y ninguna cifra). */
export async function exportarComparativoXlsx(c: { tipo: string; periodos: { desde: string; hasta: string; acreditado: boolean; motivo: string | null }[]; lineas: { concepto: string; valores: (string | null)[]; variaciones: (string | null)[] }[]; etiqueta: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Comparativo");
  ws.addRow([`Comparativo · ${TITULOS[c.tipo] ?? c.tipo}`]).font = { bold: true, size: 14 }; ws.addRow([c.etiqueta]); ws.addRow([]);
  const enc = ["Concepto", ...c.periodos.map(p => `${p.desde} a ${p.hasta}${p.acreditado ? "" : ` (NO ACREDITADO: ${p.motivo})`}`), ...c.periodos.slice(1).map(p => `Variación → ${p.hasta}`)];
  const h = ws.addRow(enc); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  for (const l of c.lineas) { const row = ws.addRow([l.concepto, ...l.valores.map(v => (v == null ? null : num(v))), ...l.variaciones.slice(1).map(v => (v == null ? null : num(v)))]); for (let i = 2; i <= row.cellCount; i++) row.getCell(i).numFmt = "#,##0.00"; }
  ws.getColumn(1).width = 60; for (let i = 2; i <= c.periodos.length * 2; i++) ws.getColumn(i).width = 24;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
