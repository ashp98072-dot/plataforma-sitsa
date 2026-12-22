/**
 * N05 (MIL-CONSOL-12, SOLO laboratorio): estados financieros ENTRE entidades/empresas expresamente seleccionadas. Tres cosas distintas, nunca confundidas:
 *  - INDIVIDUAL: el mismo estado de cada entidad, lado a lado, concepto por concepto. No suma nada.
 *  - AGREGACION_INFORMATIVA: suma por concepto SOLO de los conceptos presentes en todas las entidades y solo si la compatibilidad está acreditada
 *    (mismo tipo de estado y mismo rango de fechas por construcción; clasificación configurada en todas; una sola moneda contable del libro: el Mayor es GTQ y no tiene columna de moneda).
 *    Es informativa: no elimina operaciones entre compañías, no convierte monedas y NO es una consolidación.
 *  - CONSOLIDACION (con eliminaciones): BLOQUEADA. No hay política de Contabilidad para eliminaciones intercompañía ni tasas de conversión: no se inventan.
 * Autorización: cada entidad solicitada exige autorización fiscal B1 de CONSULTA vigente del usuario de la sesión en ESA empresa/entidad (el servidor la revalida en la base). Si falta una sola,
 * se rechaza TODO sin revelar datos ni cuál faltó. Sin comodines: la lista se indica expresamente (2 a 10). Trazabilidad: cada columna cita el rango y la huella de clasificación de su propio estado.
 */
import type { RowDataPacket } from "mysql2/promise";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { aCentavos, deCentavos } from "@/lib/contabilidad/reportes/calculo";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { calcularEstadoTx, conTx, ErrorEstados, planoEstado, TIPOS_VIVO } from "./estados";

export const MODOS_ENTRE_ENTIDADES = ["INDIVIDUAL", "AGREGACION_INFORMATIVA", "CONSOLIDACION"] as const;
export type SeleccionEntidad = { empresaId: number; entidadId: number };
const idv = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= 2147483647;
const fecha = (v: unknown, c: string) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorEstados(`${c} inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return v; };
const NO_AUTORIZADO = () => new ErrorEstados("Una o más entidades seleccionadas no están autorizadas para este usuario.", "ENTIDAD_NO_AUTORIZADA", 403);

/** «empresa:entidad,empresa:entidad» → selecciones validadas (2 a 10, sin repetidas). */
export function parsearSelecciones(texto: unknown): SeleccionEntidad[] {
  const partes = typeof texto === "string" ? texto.split(",").map(s => s.trim()).filter(Boolean) : [];
  const sel = partes.map(p => { const m = /^([1-9]\d{0,9}):([1-9]\d{0,9})$/.exec(p); if (!m) throw new ErrorEstados("Selección de entidades inválida (use empresa:entidad, separadas por coma).", "SELECCION_INVALIDA", 400); return { empresaId: Number(m[1]), entidadId: Number(m[2]) }; });
  return sel;
}

export async function estadosEntreEntidadesLab(sesion: { usuarioId: number }, d: { tipo: unknown; desde: unknown; hasta: unknown; entidades: SeleccionEntidad[]; modo: unknown; concepto?: unknown }) {
  if (!idv(sesion.usuarioId)) throw NO_AUTORIZADO();
  if (!(TIPOS_VIVO as readonly string[]).includes(String(d.tipo))) throw new ErrorEstados("Tipo de estado inválido.", "TIPO_INVALIDO", 400);
  const tipo = String(d.tipo) as (typeof TIPOS_VIVO)[number];
  const modo = String(d.modo ?? "INDIVIDUAL"); if (!(MODOS_ENTRE_ENTIDADES as readonly string[]).includes(modo)) throw new ErrorEstados("Modo inválido.", "MODO_INVALIDO", 400);
  const desde = fecha(d.desde, "Fecha «desde»"), hasta = fecha(d.hasta, "Fecha «hasta»"); if (desde > hasta) throw new ErrorEstados("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400);
  const sel = d.entidades;
  if (!Array.isArray(sel) || sel.length < 2 || sel.length > 10 || sel.some(s => !idv(s?.empresaId) || !idv(s?.entidadId))) throw new ErrorEstados("Indique entre 2 y 10 entidades expresamente (empresa y entidad).", "SELECCION_INVALIDA", 400);
  if (new Set(sel.map(s => `${s.empresaId}:${s.entidadId}`)).size !== sel.length) throw new ErrorEstados("Una entidad no se repite en la selección.", "SELECCION_INVALIDA", 400);
  const filtro = typeof d.concepto === "string" ? d.concepto.trim().toLowerCase().slice(0, 80) : "";
  if (modo === "CONSOLIDACION") throw new ErrorEstados("La consolidación con eliminaciones intercompañía y conversión de moneda está BLOQUEADA: no existe política aprobada por Contabilidad. Use la comparación individual o la agregación informativa.", "CONSOLIDACION_BLOQUEADA", 409);
  const orden = [...sel].sort((a, b) => a.empresaId - b.empresaId || a.entidadId - b.entidadId);
  return conTx(async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorEstados("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    // 1) Autorización de TODAS las entidades antes de leer cifras (orden fijo empresa→entidad; una falta rechaza todo sin decir cuál).
    for (const s of orden) { const b = await autorizarFiscalB1Tx(c, { usuarioId: sesion.usuarioId, empresaId: s.empresaId, entidadId: s.entidadId, accion: "consulta" }); if (!b.permitido) throw NO_AUTORIZADO(); }
    // 2) Cálculo de cada estado con su propia lógica (la misma que el estado individual), todo desde la misma instantánea.
    const columnas: { empresaId: number; entidadId: number; codigo: string; nombre: string; configurada: boolean; configHuella: string; desde: string; hasta: string; plano: Record<string, string> }[] = [];
    for (const s of sel) {
      const e = await calcularEstadoTx(c, s.empresaId, s.entidadId, tipo, { desde, hasta });
      columnas.push({ empresaId: s.empresaId, entidadId: s.entidadId, codigo: e.entidad.codigo, nombre: e.entidad.nombre, configurada: e.configurada, configHuella: e.configHuella, desde: e.desde, hasta: e.hasta, plano: planoEstado(tipo, e.resultado) });
    }
    const [mon] = await c.query<RowDataPacket[]>("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cont_asientos' AND COLUMN_NAME IN ('moneda','moneda_original') LIMIT 1");
    const conceptos = [...new Set(columnas.flatMap(x => Object.keys(x.plano)))].sort();
    const lineas = conceptos.filter(k => !filtro || k.toLowerCase().includes(filtro)).map(concepto => ({ concepto, valores: columnas.map(x => x.plano[concepto] ?? null), enTodas: columnas.every(x => concepto in x.plano) }));
    const etiqueta = "Estados de cada entidad lado a lado. No es una consolidación: no hay eliminaciones intercompañía ni conversión de moneda.";
    const base = { tipo, modo, desde, hasta, etiqueta, columnas: columnas.map(x => ({ empresaId: x.empresaId, entidadId: x.entidadId, codigo: x.codigo, nombre: x.nombre, configurada: x.configurada, configHuella: x.configHuella, desde: x.desde, hasta: x.hasta })), lineas };
    if (modo === "INDIVIDUAL") return { ...base, agregado: null, compatibilidad: null };
    // 3) Compatibilidad acreditada para la agregación informativa
    const motivos: string[] = [];
    if (columnas.some(x => !x.configurada)) motivos.push("CLASIFICACION_NO_CONFIGURADA");
    if (mon.length) motivos.push("LIBRO_CON_MONEDA_SIN_POLITICA_DE_CONVERSION");
    const compat = { moneda: mon.length ? "NO_ACREDITADA" : "GTQ_UNICA_DEL_LIBRO", periodo: "MISMO_RANGO", clasificacion: columnas.some(x => !x.configurada) ? "NO_CONFIGURADA" : "CONFIGURADA_EN_TODAS", motivos, compatible: motivos.length === 0 };
    if (!compat.compatible) throw Object.assign(new ErrorEstados(`Agregación informativa no disponible: ${motivos.join(", ")}.`, "AGREGACION_NO_COMPATIBLE", 409), { compatibilidad: compat });
    const comunes = lineas.filter(l => l.enTodas), noAgregables = lineas.filter(l => !l.enTodas).map(l => ({ concepto: l.concepto, presenteEn: columnas.filter(x => l.concepto in x.plano).map(x => `${x.empresaId}:${x.entidadId}`) }));
    const agregado = { etiqueta: "AGREGACIÓN INFORMATIVA: suma simple por concepto de las entidades seleccionadas. NO es consolidación (sin eliminaciones intercompañía ni conversión).", lineas: comunes.map(l => ({ concepto: l.concepto, total: deCentavos(l.valores.reduce((s, v) => s + aCentavos(v), BigInt(0))) })), noAgregables };
    return { ...base, agregado, compatibilidad: compat };
  });
}

export async function estadosEntreEntidadesAExcel(r: Awaited<ReturnType<typeof estadosEntreEntidadesLab>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const libro = new ExcelJS.Workbook(), h = libro.addWorksheet("Comparativo");
  h.addRow([`Estados entre entidades (laboratorio) — ${r.tipo} — ${r.desde} a ${r.hasta} — modo ${r.modo}`]).font = { bold: true };
  h.addRow([r.etiqueta]); h.addRow([]);
  h.addRow(["Concepto", ...r.columnas.map(x => `${x.empresaId}:${x.entidadId} ${x.codigo}`)]).font = { bold: true };
  const num = (v: string | null) => (v === null ? "—" : Number(v));
  for (const l of r.lineas) h.addRow([l.concepto, ...l.valores.map(num)]);
  h.columns = [{ width: 44 }, ...r.columnas.map(() => ({ width: 22 }))];
  h.eachRow((row, i) => { if (i > 4) for (let c = 2; c <= r.columnas.length + 1; c++) if (typeof row.getCell(c).value === "number") row.getCell(c).numFmt = "#,##0.00"; });
  if (r.agregado) {
    const a = libro.addWorksheet("Agregación informativa");
    a.addRow([r.agregado.etiqueta]).font = { bold: true }; a.addRow([]); a.addRow(["Concepto", "Total"]).font = { bold: true };
    for (const l of r.agregado.lineas) a.addRow([l.concepto, Number(l.total)]);
    if (r.agregado.noAgregables.length) { a.addRow([]); a.addRow(["Conceptos NO agregables (no están en todas las entidades)"]).font = { bold: true }; for (const n of r.agregado.noAgregables) a.addRow([n.concepto, n.presenteEn.join(", ")]); }
    a.columns = [{ width: 52 }, { width: 22 }];
  }
  const t = libro.addWorksheet("Trazabilidad"); t.addRow(["Empresa", "Entidad", "Código", "Nombre", "Desde", "Hasta", "Clasificación configurada", "Huella de clasificación"]).font = { bold: true };
  for (const x of r.columnas) t.addRow([x.empresaId, x.entidadId, x.codigo, x.nombre, x.desde, x.hasta, x.configurada ? "Sí" : "No", x.configHuella]);
  t.columns = [{ width: 10 }, { width: 10 }, { width: 14 }, { width: 28 }, { width: 12 }, { width: 12 }, { width: 24 }, { width: 70 }];
  return Buffer.from(await libro.xlsx.writeBuffer());
}
