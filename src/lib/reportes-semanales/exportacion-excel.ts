import ExcelJS from "exceljs";
import { columnasPara, type ClaveColumna, type ConfigExportacion } from "./exportacion-config";

/**
 * REP-SEM-06 (F5) — constructor PURO del libro Excel (sin base de datos). Recibe datos YA REGISTRADOS del reporte (nada se recalcula aquí ni se consulta el catálogo de tarifas).
 * Hoja «Reporte» (cliente): valores finales; el total es una FÓRMULA SUM con su resultado en caché. Los viajes pendientes o con moneda no determinada se muestran como «PENDIENTE»
 * (texto) y por eso NUNCA entran en la suma. Hoja «Conciliación» (solo INTERNO): valores calculados, ajustados y finales por separado. Sin costos operativos, márgenes ni rentabilidad.
 */
export type LineaExport = {
  orden: number; fecha: string; viaje: string; placa: string | null; piloto: string | null; auxiliar: string | null; puntos: string | null; ruta: string | null;
  tamanoSugerido: string | null; tamanoUsado: string | null; kmOrigen: number | null; kmFinal: number | null; precioUnitario: string | null;
  montoCalculado: string | null; montoFinal: string | null; modo: string | null; tarifaId: number | null; ajustada: boolean; cortesia: boolean;
  estadoCalculo: string; monedaConfirmada: string | null; moneda: string | null; desfase: string[];
  incluida: boolean; motivoExclusion: string | null;
};
export type DatosExport = {
  numero: string | null; estado: string; periodoDesde: string; periodoHasta: string; empresa: string; entidad: string | null; cliente: { nombre: string; nit: string | null; direccion: string | null };
  ivaTratamiento: "INCLUIDO" | "AGREGADO" | "POR_LINEA"; lineas: LineaExport[]; generadoEn: string; huellaDatos: string; codigo: string; audiencia: "CLIENTE" | "INTERNO"; formato: string; versionReporte: number;
  /** REP-SEM-09: el reporte está APROBADO y su huella e integridad se verificaron (recalculadas ahora contra lo aprobado). Ausente o false ⇒ sigue PRELIMINAR (falla cerrada). */
  aprobacionVerificada?: boolean;
};
export type ResumenExport = { total: string; km: number; incluidas: number; pendientes: number; sinMoneda: number; ajustadas: number; cortesias: number; desfasadas: number; preliminar: boolean; motivosPreliminar: string[]; totalCalculado: string };

const centavos = (s: string | null): number => (s === null ? 0 : Math.round(Number(s) * 100));
const aMonto = (c: number): string => (c / 100).toFixed(2);
const NUM = (s: string | null) => (s === null ? null : Number(s));
const fechaDate = (f: string) => new Date(`${f}T00:00:00Z`);
const fmtFecha = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
const ESTADO_TXT: Record<string, string> = { TARIFADA: "Tarifada", SIN_TARIFA: "Sin tarifa", SIN_KM: "Sin kilómetros", AMBIGUA: "Tarifa ambigua", MONEDA_NO_DETERMINADA: "Moneda no determinada", MONEDA_NO_SOPORTADA: "Moneda no soportada", MONTO_CERO: "Monto en cero", ENTRADA_INVALIDA: "Entrada no válida", SIN_CALCULAR: "Sin calcular" };

/** Resumen y totales: se calculan en centavos enteros (sin errores de coma flotante) SOLO con las líneas incluidas. */
export function resumir(d: Pick<DatosExport, "lineas" | "estado" | "aprobacionVerificada">): ResumenExport {
  const inc = d.lineas.filter((l) => l.incluida);
  const pendientes = d.lineas.filter((l) => !l.incluida && l.motivoExclusion !== "MONEDA_NO_DETERMINADA").length;
  const sinMoneda = d.lineas.filter((l) => l.motivoExclusion === "MONEDA_NO_DETERMINADA").length;
  const desfasadas = d.lineas.filter((l) => l.desfase.length > 0).length;
  const motivos: string[] = [];
  if (d.estado !== "APROBADO") motivos.push("El reporte aún no está aprobado.");
  else if (d.aprobacionVerificada !== true) motivos.push("La huella o la integridad de la aprobación no pudo verificarse.");
  if (pendientes > 0) motivos.push(`${pendientes} viaje(s) con importe pendiente: no incluidos en el total.`);
  if (sinMoneda > 0) motivos.push(`${sinMoneda} viaje(s) con moneda no determinada: no incluidos en el total.`);
  if (desfasadas > 0) motivos.push(`${desfasadas} viaje(s) con información desfasada respecto al catálogo o a los datos del viaje.`);
  return {
    total: aMonto(inc.reduce((n, l) => n + centavos(l.montoFinal), 0)), totalCalculado: aMonto(inc.reduce((n, l) => n + centavos(l.montoCalculado ?? l.montoFinal), 0)),
    km: inc.reduce((n, l) => n + (l.kmFinal ?? l.kmOrigen ?? 0), 0), incluidas: inc.length, pendientes, sinMoneda,
    ajustadas: d.lineas.filter((l) => l.ajustada && !l.cortesia).length, cortesias: d.lineas.filter((l) => l.cortesia).length, desfasadas,
    preliminar: motivos.length > 0, motivosPreliminar: motivos,
  };
}

const LETRA = (n: number) => { let s = ""; for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return s; };
const BORDE: Partial<ExcelJS.Borders> = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };

function valorColumna(clave: ClaveColumna, l: LineaExport, idx: number, incluida: boolean): string | number | Date | null {
  switch (clave) {
    case "numero": return idx + 1;
    case "fecha": return fechaDate(l.fecha);
    case "viaje": return l.viaje;
    case "placa": return l.placa;
    case "piloto": return l.piloto;
    case "auxiliar": return l.auxiliar;
    case "puntos": return l.puntos;
    case "ruta": return l.ruta;
    case "tamano": return l.tamanoUsado ?? l.tamanoSugerido;
    case "km": return incluida ? (l.kmFinal ?? l.kmOrigen) : null;   // los km de viajes fuera del total tampoco se suman
    case "precio_unitario": return incluida ? NUM(l.precioUnitario) : null;
    case "monto": return incluida ? NUM(l.montoFinal) : (l.motivoExclusion === "MONEDA_NO_DETERMINADA" ? "MONEDA NO DETERMINADA" : "PENDIENTE");
    case "monto_calculado": return NUM(l.montoCalculado);
    case "monto_ajustado": return l.ajustada ? NUM(l.montoFinal) : null;
    case "estado_economico": return `${ESTADO_TXT[l.estadoCalculo] ?? l.estadoCalculo}${l.cortesia ? " · cortesía" : l.ajustada ? " · ajustado" : ""}${l.incluida ? "" : " · no incluido"}`;
  }
}

export async function construirLibro(d: DatosExport, config: ConfigExportacion): Promise<{ buffer: Buffer; resumen: ResumenExport; nombreArchivo: string }> {
  const resumen = resumir(d);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Novalvion — Reportes semanales"; wb.created = new Date(d.generadoEn); wb.title = `${d.numero ?? "Reporte"} — ${resumen.preliminar ? "PRELIMINAR" : "Aprobado"}`;
  wb.subject = d.audiencia === "INTERNO" ? "Uso interno: incluye conciliación económica" : "Documento para el cliente"; wb.description = `Exportación ${d.codigo}; huella de datos ${d.huellaDatos}`;
  const ws = wb.addWorksheet("Reporte", { views: [{ showGridLines: false }] });
  const cols = columnasPara(config, d.audiencia);
  const nc = Math.max(cols.length, 4);
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.def.ancho; });
  let r = 1;
  const linea = (t: string, o: { bold?: boolean; size?: number; color?: string; fill?: string } = {}) => {
    const row = ws.getRow(r); row.getCell(1).value = t; row.getCell(1).font = { bold: o.bold, size: o.size ?? 11, color: o.color ? { argb: o.color } : undefined };
    ws.mergeCells(r, 1, r, nc); row.getCell(1).alignment = { wrapText: true, vertical: "top" };
    if (o.fill) row.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: o.fill } };
    if (t.length > 110) row.height = 15 * Math.ceil(t.length / 110);
    r++;
  };
  linea(config.titulo, { bold: true, size: 14 });
  linea(d.empresa, { bold: true });
  if (resumen.preliminar) {
    linea("REPORTE PRELIMINAR — NO FACTURABLE", { bold: true, color: "FFB00020", fill: "FFFDE7E9" });
    for (const m of resumen.motivosPreliminar) linea(`• ${m}`, { color: "FFB00020" });
  }
  r++;
  linea(`Reporte: ${d.numero ?? "(sin número)"}   ·   Período: ${fmtFecha(d.periodoDesde)} al ${fmtFecha(d.periodoHasta)}`);
  linea(`Cliente: ${d.cliente.nombre}`, { bold: true });
  if (config.mostrarNitCliente && d.cliente.nit) linea(`NIT: ${d.cliente.nit}`);
  if (d.cliente.direccion) linea(`Dirección: ${d.cliente.direccion}`);
  if (d.entidad) linea(`Entidad que factura: ${d.entidad}`);
  linea("Importes en quetzales (GTQ), según los datos registrados del reporte.");
  linea(d.ivaTratamiento === "INCLUIDO" ? "IVA incluido en los importes (según la configuración de Contabilidad)." : d.ivaTratamiento === "AGREGADO" ? "Los importes no incluyen IVA (según la configuración de Contabilidad)." : "Tratamiento de IVA pendiente de definición: los importes se presentan sin asumir ningún tratamiento de IVA.");
  r++;
  const filaEnc = r;
  cols.forEach((c, i) => { const cell = ws.getRow(r).getCell(i + 1); cell.value = c.titulo; cell.font = { bold: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } }; cell.border = BORDE; cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; });
  r++;
  const primera = r;
  d.lineas.forEach((l, idx) => {
    cols.forEach((c, i) => {
      const cell = ws.getRow(r).getCell(i + 1);
      cell.value = valorColumna(c.def.clave, l, idx, l.incluida); cell.border = BORDE;
      if (c.def.tipo === "fecha") cell.numFmt = "dd/mm/yyyy"; else if (c.def.tipo === "monto") cell.numFmt = "#,##0.00"; else if (c.def.tipo === "entero") cell.numFmt = "#,##0";
      if (typeof cell.value === "string" && (cell.value === "PENDIENTE" || cell.value === "MONEDA NO DETERMINADA")) { cell.font = { bold: true, color: { argb: "FFB00020" } }; cell.alignment = { horizontal: "right" }; }
    });
    r++;
  });
  const ultima = r - 1;
  const idxCol = (k: ClaveColumna) => cols.findIndex((c) => c.def.clave === k) + 1;
  r++;
  if (config.totales.km && idxCol("km") > 0 && d.lineas.length > 0) {
    const c = idxCol("km"); ws.getRow(r).getCell(Math.max(c - 1, 1)).value = "Cantidad de Kms. Recorridos"; ws.getRow(r).getCell(Math.max(c - 1, 1)).font = { bold: true };
    const cell = ws.getRow(r).getCell(c); cell.value = { formula: `SUM(${LETRA(c)}${primera}:${LETRA(c)}${ultima})`, result: resumen.km }; cell.numFmt = "#,##0"; cell.font = { bold: true }; r++;
  }
  if (config.totales.monto && idxCol("monto") > 0) {
    const c = idxCol("monto");
    ws.getRow(r).getCell(Math.max(c - 1, 1)).value = config.totales.etiquetaMonto; ws.getRow(r).getCell(Math.max(c - 1, 1)).font = { bold: true };
    const cell = ws.getRow(r).getCell(c); cell.value = d.lineas.length === 0 ? 0 : { formula: `SUM(${LETRA(c)}${primera}:${LETRA(c)}${ultima})`, result: Number(resumen.total) }; cell.numFmt = "#,##0.00"; cell.font = { bold: true }; cell.border = BORDE; r++;
    if (resumen.pendientes + resumen.sinMoneda > 0) { ws.getRow(r).getCell(Math.max(c - 1, 1)).value = `Viajes pendientes (fuera del total): ${resumen.pendientes + resumen.sinMoneda}`; ws.getRow(r).getCell(Math.max(c - 1, 1)).font = { color: { argb: "FFB00020" }, bold: true }; r++; }
  }
  r++;
  for (const l of config.leyendas) linea(l);
  if (config.firma) { r++; linea("_______________________________"); linea(config.firma); }
  ws.getRow(filaEnc).height = 30;

  if (d.audiencia === "INTERNO") {
    const wc = wb.addWorksheet("Conciliación", { views: [{ state: "frozen", ySplit: 6, showGridLines: false }] });
    wc.getCell("A1").value = "CONCILIACIÓN ECONÓMICA — USO INTERNO (no enviar al cliente)"; wc.getCell("A1").font = { bold: true, size: 13, color: { argb: "FFB00020" } };
    wc.getCell("A2").value = `Reporte ${d.numero ?? ""} · versión ${d.versionReporte} · estado ${d.estado} · generado ${d.generadoEn}`;
    wc.getCell("A3").value = `Exportación ${d.codigo} · huella de datos ${d.huellaDatos}`;
    wc.getCell("A4").value = "Original = dato de Programación; Calculado = resultado del catálogo registrado; Final = calculado o ajustado autorizado. No se recalcula con tarifas nuevas.";
    const H = ["No.", "Viaje", "Fecha", "Km original", "Km final", "Tamaño sugerido", "Tamaño usado", "Estado de cálculo", "Tarifa (id)", "Tarifa unitaria", "Monto calculado", "Monto final", "Diferencia", "Ajuste", "Moneda", "Desfase", "En el total", "Motivo de exclusión"];
    const W = [6, 14, 12, 12, 10, 14, 14, 22, 10, 14, 16, 16, 14, 12, 10, 28, 12, 28];
    H.forEach((t, i) => { const cell = wc.getRow(6).getCell(i + 1); cell.value = t; cell.font = { bold: true }; cell.border = BORDE; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDED" } }; wc.getColumn(i + 1).width = W[i]; });
    let k = 7;
    d.lineas.forEach((l, i) => {
      const dif = l.montoCalculado !== null && l.montoFinal !== null ? (centavos(l.montoFinal) - centavos(l.montoCalculado)) / 100 : null;
      const vals: (string | number | Date | null)[] = [i + 1, l.viaje, fechaDate(l.fecha), l.kmOrigen, l.kmFinal, l.tamanoSugerido, l.tamanoUsado, ESTADO_TXT[l.estadoCalculo] ?? l.estadoCalculo, l.tarifaId, NUM(l.precioUnitario), NUM(l.montoCalculado), NUM(l.montoFinal), dif, l.cortesia ? "Cortesía" : l.ajustada ? "Ajustado" : "", l.monedaConfirmada ? `${l.monedaConfirmada} (confirmada)` : l.moneda, l.desfase.join(", "), l.incluida ? "Sí" : "No", l.motivoExclusion ?? ""];
      vals.forEach((v, j) => { const cell = wc.getRow(k).getCell(j + 1); cell.value = v; cell.border = BORDE; if (j === 2) cell.numFmt = "dd/mm/yyyy"; if (j >= 9 && j <= 12) cell.numFmt = "#,##0.00"; });
      k++;
    });
    const a = 7, z = k - 1; k++;
    const tot = (etq: string, formula: string, result: number) => { wc.getRow(k).getCell(10).value = etq; wc.getRow(k).getCell(10).font = { bold: true }; const cell = wc.getRow(k).getCell(12); cell.value = { formula, result }; cell.numFmt = "#,##0.00"; cell.font = { bold: true }; k++; };
    if (d.lineas.length > 0) {
      tot("Σ calculado (en el total)", `SUMIF(Q${a}:Q${z},"Sí",K${a}:K${z})`, Number(resumen.totalCalculado));
      tot("Σ final (en el total)", `SUMIF(Q${a}:Q${z},"Sí",L${a}:L${z})`, Number(resumen.total));
    }
  }
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const base = (d.numero ?? `reporte-${d.codigo.slice(0, 8)}`).replace(/[^A-Za-z0-9_-]/g, "_");
  return { buffer, resumen, nombreArchivo: `${base}${resumen.preliminar ? "-PRELIMINAR" : ""}${d.audiencia === "INTERNO" ? "-INTERNO" : ""}.xlsx` };
}
