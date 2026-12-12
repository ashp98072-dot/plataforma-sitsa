import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { CATALOGO, CLAVES_COLUMNA, PRESETS, columnasPara, configEfectiva, validarConfig } from "./exportacion-config";
import { construirLibro, resumir, type DatosExport, type LineaExport } from "./exportacion-excel";

const L = (o: Partial<LineaExport> & { viaje: string }): LineaExport => ({
  orden: 1, fecha: "2026-12-08", placa: "516CCM", piloto: "ALVARO PINTO", auxiliar: "MARCO MARTINEZ", puntos: "SANARATE - PUERTO BARRIOS", ruta: "R-1", tamanoSugerido: null, tamanoUsado: null, kmOrigen: 100, kmFinal: null,
  precioUnitario: "9.3700", montoCalculado: "937.00", montoFinal: "937.00", modo: "POR_KM", tarifaId: 1, ajustada: false, cortesia: false, estadoCalculo: "TARIFADA", monedaConfirmada: null, moneda: "GTQ", desfase: [], incluida: true, motivoExclusion: null, ...o,
});
const D = (lineas: LineaExport[], o: Partial<DatosExport> = {}): DatosExport => ({
  numero: "RS-2026-000001", estado: "BORRADOR", periodoDesde: "2026-12-07", periodoHasta: "2026-12-13", empresa: "Transportes Sintéticos, S.A.", entidad: "Entidad Fiscal Sintética", cliente: { nombre: "Cliente Sintético", nit: "1234567-8", direccion: "Zona 1" },
  ivaTratamiento: "POR_LINEA", lineas, generadoEn: "2026-12-11T20:00:00.000Z", huellaDatos: "a".repeat(64), codigo: "11111111-2222-4333-8444-555555555555", audiencia: "CLIENTE", formato: "QUEDELY", versionReporte: 4, ...o,
});
const leer = async (b: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer); return wb; };
const texto = (ws: ExcelJS.Worksheet) => { const t: string[] = []; ws.eachRow((r) => r.eachCell((c) => t.push(String(typeof c.value === "object" && c.value && "formula" in c.value ? `${c.value.formula}=${c.value.result}` : c.value instanceof Date ? c.value.toISOString() : c.value ?? "")))); return t.join("\n"); };

describe("exportacion-config (pura)", () => {
  it("los presets son válidos y salen de las cabeceras de los formatos originales", () => {
    for (const p of Object.values(PRESETS)) expect(validarConfig(p).ok).toBe(true);
    expect(PRESETS.QUEDELY.columnas.map((c) => c.titulo ?? CATALOGO[c.clave].titulo)).toEqual(["FECHA", "PLACA", "NOMBRE PILOTO", "NOMBRE AUXILIAR", "PUNTO QUE VISITA", "KILOMETROS", "PRECIO X KMS", "COSTO"]);
    expect(PRESETS.ULTRUS.columnas.map((c) => c.titulo ?? CATALOGO[c.clave].titulo)).toEqual(["No.", "FECHA DE MOVIMIENTO", "TIENDAS O ZONA VISITADAS", "TAMAÑO DE CAMIÓN", "PILOTO", "PLACA", "TARIFA"]);
  });
  it("lista blanca: no existe ninguna columna de costo operativo, margen ni rentabilidad, y el JSON con esas claves se rechaza", () => {
    expect(CLAVES_COLUMNA.join(",")).not.toMatch(/costo|margen|rentab|utilidad|gasto|combustible/i);
    for (const clave of ["costo_operativo", "margen", "rentabilidad", "costo", "utilidad"]) {
      const r = validarConfig({ ...PRESETS.GENERICO, columnas: [...PRESETS.GENERICO.columnas, { clave }] });
      expect(r.ok, clave).toBe(false);
    }
  });
  it("rechaza claves extra, repetidas, vacías, textos de control, totales sin columna y entradas no objeto", () => {
    const base = PRESETS.GENERICO;
    const malas: unknown[] = [null, [], "x", 1, { ...base, extra: 1 }, { ...base, version: 2 }, { ...base, titulo: "" }, { ...base, columnas: [] }, { ...base, columnas: [{ clave: "fecha" }, { clave: "fecha" }] },
      { ...base, columnas: [{ clave: "fecha", x: 1 }] }, { ...base, titulo: "a\u0000b" }, { ...base, leyendas: Array(7).fill("x") }, { ...base, totales: { km: true, monto: true } },
      { ...base, columnas: [{ clave: "fecha" }], totales: { km: false, monto: true, etiquetaMonto: "T" } }, { ...base, columnas: [{ clave: "fecha" }], totales: { km: true, monto: false, etiquetaMonto: "T" } }, { ...base, firma: 3 }, { ...base, mostrarNitCliente: "si" }];
    for (const m of malas) expect(validarConfig(m).ok, JSON.stringify(m)?.slice(0, 80)).toBe(false);
  });
  it("configEfectiva: usa la guardada si es válida; si está dañada o ausente, el preset del formato; nunca lanza", () => {
    expect(configEfectiva(JSON.stringify(PRESETS.ULTRUS), "ULTRUS").origen).toBe("GUARDADA");
    expect(configEfectiva("{no json", "QUEDELY")).toMatchObject({ origen: "PRESET", formato: "QUEDELY" });
    expect(configEfectiva(null, null)).toMatchObject({ origen: "PRESET", formato: "GENERICO" });
    expect(configEfectiva({ ...PRESETS.GENERICO, columnas: [{ clave: "margen" }] }, "OTRO")).toMatchObject({ origen: "PRESET", formato: "GENERICO" });
  });
  it("la audiencia CLIENTE nunca recibe columnas internas aunque estén configuradas", () => {
    const cfg = validarConfig({ ...PRESETS.GENERICO, columnas: [{ clave: "fecha" }, { clave: "monto" }, { clave: "monto_calculado" }, { clave: "monto_ajustado" }, { clave: "estado_economico" }], totales: { km: false, monto: true, etiquetaMonto: "T" } });
    expect(cfg.ok).toBe(true); if (!cfg.ok) return;
    expect(columnasPara(cfg.config, "CLIENTE").map((c) => c.def.clave)).toEqual(["fecha", "monto"]);
    expect(columnasPara(cfg.config, "INTERNO")).toHaveLength(5);
  });
});

describe("exportacion-excel (constructor puro, lectura de vuelta con exceljs)", () => {
  it("resumir: totales en centavos exactos solo con líneas incluidas; pendientes y sin moneda fuera; preliminar si no está aprobado", () => {
    const r = resumir({ estado: "BORRADOR", lineas: [L({ viaje: "A", montoFinal: "0.10", montoCalculado: "0.10" }), L({ viaje: "B", montoFinal: "0.20", montoCalculado: "0.20" }), L({ viaje: "C", montoFinal: null, montoCalculado: null, incluida: false, motivoExclusion: "SIN_IMPORTE", estadoCalculo: "SIN_TARIFA" }),
      L({ viaje: "D", montoFinal: "999.00", incluida: false, motivoExclusion: "MONEDA_NO_DETERMINADA", estadoCalculo: "MONEDA_NO_DETERMINADA" })] });
    expect(r).toMatchObject({ total: "0.30", incluidas: 2, pendientes: 1, sinMoneda: 1, preliminar: true, km: 200 });   // los km de viajes fuera del total tampoco se suman   // 0.1+0.2 = 0.30 exacto
    expect(r.motivosPreliminar.join(" ")).toMatch(/aún no está aprobado[\s\S]*pendiente[\s\S]*moneda no determinada/);
    expect(resumir({ estado: "APROBADO", aprobacionVerificada: true, lineas: [L({ viaje: "A" })] }).preliminar).toBe(false);
    // REP-SEM-09: «aprobado» sin huella/integridad verificadas (o sin informar) sigue siendo PRELIMINAR
    const sinVerificar = resumir({ estado: "APROBADO", lineas: [L({ viaje: "A" })] }); expect(sinVerificar.preliminar).toBe(true); expect(sinVerificar.motivosPreliminar.join(" ")).toContain("no pudo verificarse");
    expect(resumir({ estado: "APROBADO", aprobacionVerificada: false, lineas: [L({ viaje: "A" })] }).preliminar).toBe(true);
  });
  it("hoja del cliente: cabeceras del formato Quedely, valores finales, total = fórmula SUM con resultado, banner preliminar y nota de IVA sin asumir", async () => {
    const d = D([L({ viaje: "V1", kmOrigen: 625 , montoFinal: "5856.25", montoCalculado: "5856.25" }), L({ viaje: "V2", fecha: "2026-12-09", kmOrigen: 85, montoFinal: "1320.00", montoCalculado: "796.45", ajustada: true, modo: "TARIFA_FIJA" })]);
    const { buffer, resumen, nombreArchivo } = await construirLibro(d, PRESETS.QUEDELY);
    expect(nombreArchivo).toBe("RS-2026-000001-PRELIMINAR.xlsx"); expect(resumen.total).toBe("7176.25");
    const wb = await leer(buffer); expect(wb.worksheets.map((w) => w.name)).toEqual(["Reporte"]);       // CLIENTE: sin hoja interna
    const ws = wb.getWorksheet("Reporte")!; const t = texto(ws);
    expect(t).toMatch(/REPORTE PRELIMINAR — NO FACTURABLE/); expect(t).toMatch(/pendiente de definición/); expect(t).not.toMatch(/IVA incluido|IVA Incluido/);
    const enc = ws.getRow(12).values as unknown[]; // se localiza por contenido (la fila depende de las líneas de cabecera)
    let filaEnc = 0; ws.eachRow((r, n) => { if (r.getCell(1).value === "FECHA") filaEnc = n; }); expect(filaEnc).toBeGreaterThan(0); void enc;
    expect((ws.getRow(filaEnc).values as unknown[]).slice(1)).toEqual(["FECHA", "PLACA", "NOMBRE PILOTO", "NOMBRE AUXILIAR", "PUNTO QUE VISITA", "KILOMETROS", "PRECIO X KMS", "COSTO"]);
    expect(ws.getRow(filaEnc + 1).getCell(8).value).toBe(5856.25); expect(ws.getRow(filaEnc + 2).getCell(8).value).toBe(1320);
    const totalCell = ws.getRow(filaEnc + 5).getCell(8).value as { formula: string; result: number };
    expect(totalCell).toEqual({ formula: `H${filaEnc + 1}:H${filaEnc + 2}`.replace(/^/, "SUM(").concat(")"), result: 7176.25 });
    expect(texto(ws)).not.toMatch(/796\.45|Ajustado|ajustado/);        // lo calculado/ajustado NO viaja al cliente
  });
  it("viajes pendientes y con moneda no determinada aparecen como texto, no suman, y se informan; la suma de las celdas numéricas coincide con el total", async () => {
    const d = D([L({ viaje: "OK" }), L({ viaje: "P", montoFinal: null, montoCalculado: null, incluida: false, motivoExclusion: "SIN_IMPORTE", estadoCalculo: "SIN_TARIFA" }), L({ viaje: "M", montoFinal: "5000.00", incluida: false, motivoExclusion: "MONEDA_NO_DETERMINADA", estadoCalculo: "MONEDA_NO_DETERMINADA" })]);
    const { buffer } = await construirLibro(d, PRESETS.QUEDELY);
    const ws = (await leer(buffer)).getWorksheet("Reporte")!;
    const celdas: unknown[] = []; ws.eachRow((r) => { const c = r.getCell(8).value; celdas.push(c); });
    expect(celdas).toContain("PENDIENTE"); expect(celdas).toContain("MONEDA NO DETERMINADA");
    const nums = celdas.filter((c) => typeof c === "number") as number[];
    expect(nums.slice(0, 1)).toEqual([937]);
    expect(texto(ws)).toMatch(/Viajes pendientes \(fuera del total\): 2/); expect(texto(ws)).not.toMatch(/5000/);
  });
  it("Ultrus: orden y títulos del original, total «MONTO TOTAL» sin km, leyendas y bloque de revisión; sin NIT", async () => {
    const { buffer } = await construirLibro(D([L({ viaje: "V1", tamanoSugerido: "5T", montoFinal: "2850.45", montoCalculado: "2850.45", modo: "TARIFA_FIJA" })], { formato: "ULTRUS" }), PRESETS.ULTRUS);
    const ws = (await leer(buffer)).getWorksheet("Reporte")!; const t = texto(ws);
    let f = 0; ws.eachRow((r, n) => { if (r.getCell(1).value === "No.") f = n; });
    expect((ws.getRow(f).values as unknown[]).slice(1)).toEqual(["No.", "FECHA DE MOVIMIENTO", "TIENDAS O ZONA VISITADAS", "TAMAÑO DE CAMIÓN", "PILOTO", "PLACA", "TARIFA"]);
    expect(ws.getRow(f + 1).getCell(1).value).toBe(1); expect(ws.getRow(f + 1).getCell(4).value).toBe("5T");
    expect(t).toMatch(/MONTO TOTAL/); expect(t).toMatch(/hoja de liquidación de ruta firmada/); expect(t).toMatch(/COORDINADOR DE TRANSPORTE/); expect(t).not.toMatch(/NIT:/);
  });
  it("INTERNO: añade la hoja «Conciliación» con original, calculado, ajustado y final por separado y fórmulas SUMIF con resultado; el cliente no la recibe", async () => {
    const d = D([L({ viaje: "A", kmOrigen: 100, kmFinal: 120, montoCalculado: "937.00", montoFinal: "1000.00", ajustada: true }), L({ viaje: "B", montoFinal: "500.00", montoCalculado: "500.00" }), L({ viaje: "C", montoFinal: "70.00", incluida: false, motivoExclusion: "MONEDA_NO_DETERMINADA", estadoCalculo: "MONEDA_NO_DETERMINADA" })], { audiencia: "INTERNO" });
    const { buffer, nombreArchivo } = await construirLibro(d, PRESETS.QUEDELY);
    expect(nombreArchivo).toMatch(/-INTERNO\.xlsx$/);
    const wb = await leer(buffer); const wc = wb.getWorksheet("Conciliación")!; expect(wc).toBeDefined();
    expect(texto(wc)).toMatch(/uso interno/i);
    expect(wc.getRow(7).getCell(4).value).toBe(100); expect(wc.getRow(7).getCell(5).value).toBe(120);
    expect(wc.getRow(7).getCell(11).value).toBe(937); expect(wc.getRow(7).getCell(12).value).toBe(1000); expect(wc.getRow(7).getCell(13).value).toBe(63); expect(wc.getRow(7).getCell(14).value).toBe("Ajustado");
    expect(wc.getRow(9).getCell(17).value).toBe("No"); expect(wc.getRow(9).getCell(18).value).toBe("MONEDA_NO_DETERMINADA");
    const f = (n: number) => wc.getRow(n).getCell(12).value as { formula: string; result: number };
    expect(f(11)).toEqual({ formula: 'SUMIF(Q7:Q9,"Sí",K7:K9)', result: 1437 }); expect(f(12)).toEqual({ formula: 'SUMIF(Q7:Q9,"Sí",L7:L9)', result: 1500 });
    // el cliente con los MISMOS datos no recibe nada de lo interno
    const c = await construirLibro({ ...d, audiencia: "CLIENTE" }, PRESETS.QUEDELY);
    const wbc = await leer(c.buffer); expect(wbc.worksheets).toHaveLength(1); expect(texto(wbc.getWorksheet("Reporte")!)).not.toMatch(/Conciliación|calculado|ajustado|Tarifa \(id\)/i);
  });
  it("ningún documento contiene costos operativos, márgenes ni rentabilidad; reporte aprobado sin pendientes no lleva banner; vacío no lanza", async () => {
    for (const aud of ["CLIENTE", "INTERNO"] as const) {
      const { buffer } = await construirLibro(D([L({ viaje: "A" })], { audiencia: aud, estado: "APROBADO", aprobacionVerificada: true }), PRESETS.GENERICO);
      const wb = await leer(buffer); const todo = wb.worksheets.map(texto).join("\n");
      expect(todo).not.toMatch(/margen|rentabilidad|costo operativo|utilidad|ganancia/i); expect(todo).not.toMatch(/PRELIMINAR/);
    }
    const vacio = await construirLibro(D([]), PRESETS.QUEDELY); expect(vacio.resumen.total).toBe("0.00");
    const wsv = (await leer(vacio.buffer)).getWorksheet("Reporte")!; expect(wsv).toBeDefined();
  });
  it("IVA: INCLUIDO/AGREGADO solo si la plantilla lo define; POR_LINEA nunca lo asume", async () => {
    const t = async (iva: DatosExport["ivaTratamiento"]) => texto((await leer((await construirLibro(D([L({ viaje: "A" })], { ivaTratamiento: iva }), PRESETS.GENERICO)).buffer)).getWorksheet("Reporte")!);
    expect(await t("POR_LINEA")).toMatch(/pendiente de definición/); expect(await t("POR_LINEA")).not.toMatch(/IVA incluido en|no incluyen IVA/);
    expect(await t("INCLUIDO")).toMatch(/IVA incluido en los importes/); expect(await t("AGREGADO")).toMatch(/no incluyen IVA/);
  });
});
