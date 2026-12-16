import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ErrorAdaptador, normalizarCelda, plantillaCsv, plantillaXlsx, tablaDesdeCsv, tablaDesdeXlsx } from "./adaptadores";
import { DEFINICIONES, FORMATOS_NEUTROS, columnasPlantilla, ejemploPlantilla } from "./formatos-neutros";
import { normalizarImporte } from "./motor-neutro";

const xlsx = async (filas: (string | number | Date | null)[][]) => { const wb = new ExcelJS.Workbook(), h = wb.addWorksheet("H"); filas.forEach(f => h.addRow(f)); return new Uint8Array(await wb.xlsx.writeBuffer()); };

describe("Adaptadores de archivo de la migración neutral (sin base de datos)", () => {
  it("normaliza celdas (NFC, espacios, BOM, controles) y descarta filas vacías", () => {
    expect(normalizarCelda("  Cafe\u0301   dos \u0007")).toBe("Caf\u00e9 dos");
    const t = tablaDesdeCsv("﻿codigo,nombre\n A1 , Uno  \n\n,\nA2,Dos\n");
    expect(t.columnas).toEqual(["codigo", "nombre"]); expect(t.filas).toEqual([["A1", "Uno"], ["A2", "Dos"]]);
  });
  it("rechaza archivos vacíos, encabezados repetidos o vacíos, comillas abiertas y delimitadores raros", () => {
    expect(() => tablaDesdeCsv("")).toThrow(ErrorAdaptador);
    expect(() => tablaDesdeCsv("a,A\n1,2")).toThrow(/Encabezado inválido/);
    expect(() => tablaDesdeCsv("a,\n1,2")).toThrow(/Encabezado inválido/);
    expect(() => tablaDesdeCsv('a,b\n"1,2')).toThrow(/Comillas/);
    expect(() => tablaDesdeCsv("a,b\n1,2", "#")).toThrow(/Delimitador/);
  });
  it("registra las filas de ancho irregular (1 = encabezado)", () => { expect(tablaDesdeCsv("a,b\n1,2\n3\n4,5,6\n").anchosIrregulares).toEqual([3, 4]); });
  it("Excel y CSV con los mismos datos producen la misma tabla y la misma huella; las fechas salen AAAA-MM-DD y las fórmulas por su resultado", async () => {
    const x = await tablaDesdeXlsx(await xlsx([["codigo", "fecha", "monto"], ["A1", new Date(Date.UTC(2026, 11, 31)), 1500.25], ["A2", "2026-12-30", 10]]));
    const c = tablaDesdeCsv("codigo,fecha,monto\nA1,2026-12-31,1500.25\nA2,2026-12-30,10\n");
    expect(x.filas).toEqual(c.filas); expect(x.huella).toBe(c.huella);
    const wb = new ExcelJS.Workbook(), h = wb.addWorksheet("F"); h.addRow(["a", "b"]); h.addRow([2, { formula: "A2*3", result: 6 }]);
    expect((await tablaDesdeXlsx(new Uint8Array(await wb.xlsx.writeBuffer()))).filas).toEqual([["2", "6"]]);
  });
  it("un archivo que no es Excel o está vacío se rechaza con un código explícito", async () => {
    await expect(tablaDesdeXlsx(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({ codigo: "XLSX_INVALIDO" });
    await expect(tablaDesdeXlsx(await xlsx([]))).rejects.toBeInstanceOf(ErrorAdaptador);
  });
  it("cada formato neutral tiene plantilla CSV y Excel coherentes con sus campos y con un ejemplo de igual ancho", async () => {
    for (const f of FORMATOS_NEUTROS) {
      const cols = columnasPlantilla(f), ej = ejemploPlantilla(f);
      expect(cols.length).toBe(ej.length); expect(DEFINICIONES[f].campos.some(c => c.obligatorio)).toBe(true);
      expect(tablaDesdeCsv(plantillaCsv(cols, ej)).columnas).toEqual(cols);
      expect((await tablaDesdeXlsx(await plantillaXlsx(f, cols, ej))).columnas).toEqual(cols);
    }
  });
});
describe("Importes de la migración neutral", () => {
  it("acepta Q, miles bien formados, decimales completos y negativos solo si se piden; rechaza la coma decimal y los formatos ambiguos", () => {
    expect(normalizarImporte("Q 1,234.5")).toBe("1234.50"); expect(normalizarImporte("0")).toBe("0.00"); expect(normalizarImporte("-20", { negativo: true })).toBe("-20.00"); expect(normalizarImporte("-0", { negativo: true })).toBe("0.00");
    for (const malo of ["-20", "12,5", "1.234,50", "1,23", "abc", "1.234", "", "1e3", "99999999999999999"]) expect(normalizarImporte(malo), malo).toBeNull();
  });
});
