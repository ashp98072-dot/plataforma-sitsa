import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { importarExtracto, type Extracto } from "./conciliacion";
import { conTxTes, entero, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-11 E (G11) — IMPORTACIÓN OPERATIVA de extractos bancarios (CSV/Excel) con MAPEO EXPLÍCITO de columnas (laboratorio).
 * No define ni homologa formatos bancarios reales: la persona indica qué columna es cada dato, el formato de fecha y el separador decimal; nada se adivina.
 * Importar SOLO crea el extracto y sus líneas (vía `importarExtracto`); no toca movimientos bancarios, no concilia y no genera asientos.
 * Todo o nada: con una sola fila rechazada no se importa nada (el saldo final declarado debe cuadrar con las líneas).
 */
export const MAX_BYTES = 2 * 1024 * 1024, MAX_FILAS = 5000;
export type Columna = string | number;
export type Mapeo = {
  tipo: "CSV" | "XLSX"; delimitador?: "," | ";" | "\t" | "|"; tieneEncabezado: boolean; formatoFecha: "AAAA-MM-DD" | "DD/MM/AAAA" | "MM/DD/AAAA"; separadorDecimal: "." | ",";
  columnas: { fecha: Columna; descripcion: Columna; referencia?: Columna; monto?: Columna; debito?: Columna; credito?: Columna; moneda?: Columna; saldo?: Columna };
};
export type FilaRechazada = { fila: number; motivo: string; detalle: string };
export type Previsualizacion = {
  cuentaBancariaId: number; moneda: string; archivoSha256: string; tipo: "CSV" | "XLSX"; bytes: number; filasRecibidas: number; aceptadas: number; rechazadas: FilaRechazada[]; advertencias: string[];
  saldoInicial: string | null; saldoFinal: string | null; periodoDesde: string | null; periodoHasta: string | null; totalCreditos: string; totalDebitos: string; yaImportado: { extractoId: number } | null; puedeImportar: boolean;
  muestra: { fila: number; fecha: string; descripcion: string; referencia: string | null; monto: string }[]; lineas: { fecha: string; descripcion: string; referencia: string | null; monto: string }[];
};
const err = (m: string, c = "CAMPO_INVALIDO") => new ErrorTes(m, 400, c);
const cent = (m: string) => { const neg = m.startsWith("-"), [e, d = ""] = (neg ? m.slice(1) : m).split("."), v = BigInt(e) * BigInt(100) + BigInt((d + "00").slice(0, 2)); return neg ? -v : v; };
const dec = (c: bigint) => `${c < BigInt(0) ? "-" : ""}${(c < BigInt(0) ? -c : c) / BigInt(100)}.${String((c < BigInt(0) ? -c : c) % BigInt(100)).padStart(2, "0")}`;

/** CSV con comillas dobles y delimitador explícito (RFC 4180 simplificado). */
export function parsearCsv(txt: string, delim: string): string[][] {
  const t = txt.replace(/^﻿/, ""), filas: string[][] = []; let fila: string[] = [], c = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; continue; }
    if (ch === '"' && c === "") q = true;
    else if (ch === delim) { fila.push(c); c = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; fila.push(c); if (fila.some(x => x.trim() !== "")) filas.push(fila); fila = []; c = ""; }
    else c += ch;
  }
  if (q) throw err("El CSV tiene comillas sin cerrar.", "ARCHIVO_INVALIDO");
  fila.push(c); if (fila.some(x => x.trim() !== "")) filas.push(fila);
  if (filas.length > MAX_FILAS + 1) throw err(`El archivo excede ${MAX_FILAS} filas.`, "ARCHIVO_INVALIDO");
  return filas.map(f => f.map(x => x.trim()));
}
async function matrizExcel(buf: Buffer): Promise<string[][]> {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw err("El archivo no es un libro de Excel (.xlsx).", "ARCHIVO_INVALIDO");
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as never); } catch { throw err("No se pudo leer el libro de Excel.", "ARCHIVO_INVALIDO"); }
  const h = wb.worksheets[0]; if (!h) throw err("El libro no tiene hojas.", "ARCHIVO_INVALIDO");
  if (h.rowCount > MAX_FILAS + 1) throw err(`El archivo excede ${MAX_FILAS} filas.`, "ARCHIVO_INVALIDO");
  const out: string[][] = [], ncol = Math.min(h.columnCount, 30);
  h.eachRow({ includeEmpty: false }, row => {
    const f: string[] = [];
    for (let i = 1; i <= ncol; i++) {
      const v = row.getCell(i).value as unknown;
      let s = "";
      if (v == null) s = ""; else if (v instanceof Date) s = v.toISOString().slice(0, 10);
      else if (typeof v === "object") { const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] }; s = o.result != null ? (o.result instanceof Date ? o.result.toISOString().slice(0, 10) : String(o.result)) : o.richText ? o.richText.map(r => r.text).join("") : o.text != null ? String(o.text) : ""; }
      else s = typeof v === "number" ? String(v) : String(v);
      f.push(s.trim());
    }
    if (f.some(x => x !== "")) out.push(f);
  });
  return out;
}
function resolver(enc: string[] | null, col: Columna | undefined, nombre: string, requerida: boolean, ncol: number): number | null {
  if (col == null || col === "") { if (requerida) throw err(`Falta mapear la columna «${nombre}».`, "MAPEO_INVALIDO"); return null; }
  if (typeof col === "number") { if (!Number.isInteger(col) || col < 1 || col > ncol) throw err(`La columna «${nombre}» (${col}) no existe en el archivo.`, "MAPEO_INVALIDO"); return col - 1; }
  if (!enc) throw err(`Sin encabezado, la columna «${nombre}» debe indicarse por número.`, "MAPEO_INVALIDO");
  const k = col.trim().toLowerCase(), hits = enc.map((x, i) => (x.trim().toLowerCase() === k ? i : -1)).filter(i => i >= 0);
  if (hits.length !== 1) throw err(hits.length ? `El encabezado «${col}» es ambiguo (aparece ${hits.length} veces).` : `El encabezado «${col}» no existe en el archivo.`, "MAPEO_INVALIDO");
  return hits[0];
}
const fechaDe = (s: string, f: Mapeo["formatoFecha"]): string | null => {
  const m = f === "AAAA-MM-DD" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); if (!m) return null;
  const [a, b, c] = [m[1], m[2], m[3]], [y, mo, d] = f === "AAAA-MM-DD" ? [a, b, c] : f === "DD/MM/AAAA" ? [c, b, a] : [c, a, b];
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`; return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
};
const montoDe = (s: string, sep: "." | ","): string | null => {
  let t = s.replace(/\s/g, ""); if (t === "") return null;
  const par = /^\((.*)\)$/.exec(t); if (par) t = `-${par[1]}`;
  t = sep === "," ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(t)) return null;
  const c = cent(t); return dec(c);
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function decodificar(d: Record<string, unknown>): { buf: Buffer; nombre: string } {
  const nombre = typeof d.nombreArchivo === "string" ? d.nombreArchivo.trim().slice(0, 200) : "";
  if (!nombre) throw err("Indica el nombre del archivo.", "ARCHIVO_INVALIDO");
  let buf: Buffer;
  if (typeof d.contenidoBase64 === "string") { if (d.contenidoBase64.length > Math.ceil(MAX_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(d.contenidoBase64)) throw err("Contenido no válido o mayor a 2 MB.", "ARCHIVO_INVALIDO"); buf = Buffer.from(d.contenidoBase64, "base64"); }
  else if (typeof d.contenidoTexto === "string") buf = Buffer.from(d.contenidoTexto, "utf8"); else throw err("Envía `contenidoBase64` o `contenidoTexto`.", "ARCHIVO_INVALIDO");
  if (!buf.length) throw err("El archivo está vacío.", "ARCHIVO_INVALIDO"); if (buf.length > MAX_BYTES) throw err("El archivo excede 2 MB.", "ARCHIVO_INVALIDO");
  return { buf, nombre };
}
export function validarMapeo(m: unknown): Mapeo {
  const x = m as Mapeo; if (!x || typeof x !== "object") throw err("Falta el mapeo de columnas.", "MAPEO_INVALIDO");
  if (x.tipo !== "CSV" && x.tipo !== "XLSX") throw err("Tipo de archivo inválido (CSV o XLSX).", "MAPEO_INVALIDO");
  if (x.tipo === "CSV" && ![",", ";", "\t", "|"].includes(x.delimitador as string)) throw err("Indica el delimitador del CSV.", "MAPEO_INVALIDO");
  if (typeof x.tieneEncabezado !== "boolean") throw err("Indica si la primera fila es encabezado.", "MAPEO_INVALIDO");
  if (!["AAAA-MM-DD", "DD/MM/AAAA", "MM/DD/AAAA"].includes(x.formatoFecha)) throw err("Indica el formato de fecha (no se adivina).", "MAPEO_INVALIDO");
  if (x.separadorDecimal !== "." && x.separadorDecimal !== ",") throw err("Indica el separador decimal.", "MAPEO_INVALIDO");
  if (!x.columnas || typeof x.columnas !== "object") throw err("Faltan las columnas.", "MAPEO_INVALIDO");
  const c = x.columnas, usaMonto = c.monto != null && c.monto !== "", usaDC = (c.debito != null && c.debito !== "") || (c.credito != null && c.credito !== "");
  if (usaMonto === usaDC) throw err("Mapea «monto» (con signo) O «débito» y «crédito», no ambos ni ninguno.", "MAPEO_INVALIDO");
  if (usaDC && (c.debito == null || c.debito === "" || c.credito == null || c.credito === "")) throw err("Con débito/crédito se mapean las dos columnas.", "MAPEO_INVALIDO");
  return x;
}
/** Vista previa SIN efectos: valida, separa rechazos y detecta archivo repetido y duplicados contra extractos ya importados. */
export async function previsualizarExtracto(a: AmbitoTes, d: Record<string, unknown>): Promise<Previsualizacion> {
  const cuentaId = entero(d.cuentaBancariaId, "Cuenta bancaria"), mapeo = validarMapeo(d.mapeo), { buf } = decodificar(d), pool = getPool();
  const [cu] = await pool.query<RowDataPacket[]>("SELECT moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cuentaId]);
  if (!cu.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
  const moneda = String(cu[0].moneda), archivoSha256 = sha(buf);
  const matriz = mapeo.tipo === "CSV" ? parsearCsv(buf.toString("utf8"), mapeo.delimitador!) : await matrizExcel(buf);
  if (!matriz.length) throw err("El archivo no tiene filas.", "ARCHIVO_INVALIDO");
  const enc = mapeo.tieneEncabezado ? matriz[0] : null, datos = mapeo.tieneEncabezado ? matriz.slice(1) : matriz, base = mapeo.tieneEncabezado ? 2 : 1;
  if (!datos.length) throw err("El archivo no tiene filas de datos.", "ARCHIVO_INVALIDO");
  const ncol = Math.max(...matriz.map(f => f.length)), co = mapeo.columnas;
  const ix = { fecha: resolver(enc, co.fecha, "fecha", true, ncol)!, desc: resolver(enc, co.descripcion, "descripción", true, ncol)!, ref: resolver(enc, co.referencia, "referencia", false, ncol), monto: resolver(enc, co.monto, "monto", false, ncol), deb: resolver(enc, co.debito, "débito", false, ncol), cre: resolver(enc, co.credito, "crédito", false, ncol), mon: resolver(enc, co.moneda, "moneda", false, ncol), sal: resolver(enc, co.saldo, "saldo", false, ncol) };
  const usados = Object.values(ix).filter((v): v is number => v !== null); if (new Set(usados).size !== usados.length) throw err("Una misma columna no puede mapearse a dos datos.", "MAPEO_INVALIDO");
  const rech: FilaRechazada[] = [], adv: string[] = [], lineas: { fila: number; fecha: string; descripcion: string; referencia: string | null; monto: string; saldo: string | null }[] = [];
  const rc = (fila: number, motivo: string, detalle: string) => rech.push({ fila, motivo, detalle });
  datos.forEach((f, i) => {
    const fila = base + i, g = (k: number | null) => (k === null ? "" : (f[k] ?? ""));
    const fecha = fechaDe(g(ix.fecha), mapeo.formatoFecha); if (!fecha) return rc(fila, "FECHA_INVALIDA", `«${g(ix.fecha)}» no es una fecha ${mapeo.formatoFecha}.`);
    const desc = g(ix.desc); if (!desc) return rc(fila, "DESCRIPCION_VACIA", "La descripción es obligatoria."); if (desc.length > 300) return rc(fila, "DESCRIPCION_LARGA", "La descripción excede 300 caracteres.");
    const ref = g(ix.ref) || null; if (ref && ref.length > 80) return rc(fila, "REFERENCIA_LARGA", "La referencia excede 80 caracteres.");
    if (ix.mon !== null && g(ix.mon).toUpperCase() !== moneda) return rc(fila, "MONEDA_DISTINTA", `La fila indica «${g(ix.mon)}» y la cuenta es ${moneda}.`);
    let monto: string;
    if (ix.monto !== null) { const m = montoDe(g(ix.monto), mapeo.separadorDecimal); if (m === null) return rc(fila, "MONTO_INVALIDO", `«${g(ix.monto)}» no es un monto válido.`); monto = m; }
    else {
      const de = g(ix.deb), cr = g(ix.cre), vd = de === "" ? "0.00" : montoDe(de, mapeo.separadorDecimal), vc = cr === "" ? "0.00" : montoDe(cr, mapeo.separadorDecimal);
      if (vd === null || vc === null || vd.startsWith("-") || vc.startsWith("-")) return rc(fila, "MONTO_INVALIDO", "Débito o crédito inválido (deben ser positivos).");
      if (cent(vd) !== BigInt(0) && cent(vc) !== BigInt(0)) return rc(fila, "DEBITO_Y_CREDITO", "La fila trae débito y crédito a la vez (ambiguo).");
      monto = dec(cent(vc) - cent(vd));
    }
    if (cent(monto) === BigInt(0)) return rc(fila, "MONTO_CERO", "El monto de la línea es cero.");
    let saldo: string | null = null; if (ix.sal !== null) { saldo = montoDe(g(ix.sal), mapeo.separadorDecimal); if (saldo === null) return rc(fila, "SALDO_INVALIDO", `«${g(ix.sal)}» no es un saldo válido.`); }
    lineas.push({ fila, fecha, descripcion: desc, referencia: ref, monto, saldo });
  });
  // Duplicados dentro del archivo (misma fecha + referencia + monto) y contra extractos ya importados de la misma cuenta
  const vistas = new Set<string>(), sinRef = new Map<string, number>();
  for (const l of lineas) {
    if (l.referencia) { const k = `${l.fecha}|${l.referencia}|${l.monto}`; if (vistas.has(k)) rc(l.fila, "DUPLICADO_EN_ARCHIVO", "Misma fecha, referencia y monto que otra fila del archivo."); vistas.add(k); }
    else { const k = `${l.fecha}|${l.descripcion}|${l.monto}`; sinRef.set(k, (sinRef.get(k) ?? 0) + 1); }
  }
  const rep = [...sinRef.values()].filter(n => n > 1).length; if (rep) adv.push(`${rep} grupo(s) de filas idénticas sin referencia: se aceptan (pueden ser movimientos legítimos repetidos); revísalas.`);
  const conRef = lineas.filter(l => l.referencia);
  for (let i = 0; i < conRef.length; i += 200) {
    const lote = conRef.slice(i, i + 200);
    const [ex] = await pool.query<RowDataPacket[]>(`SELECT l.fecha, l.referencia, l.monto FROM tes_extracto_lineas l WHERE l.empresa_id=? AND l.entidad_id=? AND l.cuenta_bancaria_id=? AND (${lote.map(() => "(l.fecha=? AND l.referencia=? AND l.monto=?)").join(" OR ")})`, [a.empresaId, a.entidadId, cuentaId, ...lote.flatMap(l => [l.fecha, l.referencia, l.monto])]);
    const hay = new Set(ex.map(r => `${r.fecha instanceof Date ? r.fecha.toISOString().slice(0, 10) : String(r.fecha).slice(0, 10)}|${r.referencia}|${Number(r.monto).toFixed(2)}`));
    for (const l of lote) if (hay.has(`${l.fecha}|${l.referencia}|${Number(l.monto).toFixed(2)}`)) rc(l.fila, "DUPLICADO_EXISTENTE", "Ya existe en un extracto importado de esta cuenta (misma fecha, referencia y monto).");
  }
  // Saldos: con columna de saldo, deben encadenar fila a fila (no se reordena ni se adivina); sin ella, los declara quien importa
  let saldoInicial: string | null = null, saldoFinal: string | null = null;
  if (lineas.length && ix.sal !== null) {
    for (let i = 1; i < lineas.length; i++) { const p = lineas[i - 1], l = lineas[i]; if (p.saldo !== null && l.saldo !== null && cent(p.saldo) + cent(l.monto) !== cent(l.saldo)) rc(l.fila, "SALDO_INCONSISTENTE", `El saldo ${l.saldo} no resulta de ${p.saldo} ${l.monto}.`); }
    const p0 = lineas[0], pn = lineas[lineas.length - 1]; if (p0.saldo !== null) saldoInicial = dec(cent(p0.saldo) - cent(p0.monto)); if (pn.saldo !== null) saldoFinal = pn.saldo;
  } else {
    const si = d.saldoInicial, sf = d.saldoFinal;
    if (si != null && sf != null) { const a1 = montoDe(String(si), "."), a2 = montoDe(String(sf), "."); if (a1 === null || a2 === null) throw err("Saldo inicial/final inválido.", "CAMPO_INVALIDO"); saldoInicial = a1; saldoFinal = a2; }
    else adv.push("El archivo no trae columna de saldo: indica saldo inicial y final para poder importar.");
  }
  if (saldoInicial !== null && saldoFinal !== null && !rech.length && cent(saldoInicial) + lineas.reduce((s, l) => s + cent(l.monto), BigInt(0)) !== cent(saldoFinal)) rc(0, "EXTRACTO_DESCUADRADO", "Saldo inicial + movimientos no es igual al saldo final.");
  const [reg] = await pool.query<RowDataPacket[]>("SELECT extracto_id FROM tes_extracto_importaciones_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND archivo_sha256=?", [a.empresaId, a.entidadId, cuentaId, archivoSha256]).catch((e: { code?: string }) => { if (e?.code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]]; throw e; });
  const fechas = lineas.map(l => l.fecha).sort(), cr = lineas.filter(l => !l.monto.startsWith("-")).reduce((s, l) => s + cent(l.monto), BigInt(0)), db = lineas.filter(l => l.monto.startsWith("-")).reduce((s, l) => s - cent(l.monto), BigInt(0));
  rech.sort((x, y) => x.fila - y.fila);
  return { cuentaBancariaId: cuentaId, moneda, archivoSha256, tipo: mapeo.tipo, bytes: buf.length, filasRecibidas: datos.length, aceptadas: lineas.length, rechazadas: rech.slice(0, 500), advertencias: adv, saldoInicial, saldoFinal, periodoDesde: fechas[0] ?? null, periodoHasta: fechas[fechas.length - 1] ?? null, totalCreditos: dec(cr), totalDebitos: dec(db),
    yaImportado: reg.length ? { extractoId: Number(reg[0].extracto_id) } : null, puedeImportar: !rech.length && lineas.length > 0 && saldoInicial !== null && saldoFinal !== null && !reg.length,
    muestra: lineas.slice(0, 20).map(({ fila, fecha, descripcion, referencia, monto }) => ({ fila, fecha, descripcion, referencia, monto })), lineas: lineas.map(({ fecha, descripcion, referencia, monto }) => ({ fecha, descripcion, referencia, monto })) };
}
/** Importación idempotente por hash del archivo. Con filas rechazadas NO se importa nada. */
export async function importarExtractoMapeado(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ extracto: Extracto; repetido: boolean; filasRecibidas: number; archivoSha256: string }> {
  const mapeo = validarMapeo(d.mapeo), { nombre } = decodificar(d);
  let p = await previsualizarExtracto(a, d);
  const hecho = async (extractoId: number) => ({ extracto: await (await import("./conciliacion")).obtenerExtracto(a, extractoId), repetido: true, filasRecibidas: p.filasRecibidas, archivoSha256: p.archivoSha256 });
  if (p.yaImportado) return hecho(p.yaImportado.extractoId);
  if (!p.puedeImportar) {
    p = await previsualizarExtracto(a, d);   // una importación concurrente del MISMO archivo pudo confirmarse entre medias
    if (p.yaImportado) return hecho(p.yaImportado.extractoId);
    throw new ErrorTes(p.rechazadas.length ? `El archivo tiene ${p.rechazadas.length} fila(s) rechazada(s); no se importó nada.` : "El archivo no se puede importar (faltan saldos o no hay filas).", 422, "FILAS_RECHAZADAS");
  }
  const r = await importarExtracto(a, actor, { cuentaBancariaId: p.cuentaBancariaId, lineas: p.lineas, saldoInicial: p.saldoInicial, saldoFinal: p.saldoFinal });
  await conTxTes(a, actor, async c => {
    await c.query("INSERT IGNORE INTO tes_extracto_importaciones_lab (empresa_id, entidad_id, cuenta_bancaria_id, archivo_sha256, nombre_archivo, tipo_archivo, bytes_archivo, mapeo, filas_recibidas, filas_importadas, extracto_id, importado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, p.cuentaBancariaId, p.archivoSha256, nombre, p.tipo, p.bytes, JSON.stringify(mapeo), p.filasRecibidas, p.aceptadas, r.id, actor.id]);
  });
  return { extracto: r, repetido: r.repetido, filasRecibidas: p.filasRecibidas, archivoSha256: p.archivoSha256 };
}
export async function historialImportaciones(a: AmbitoTes, cuentaId?: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, cuenta_bancaria_id, archivo_sha256, nombre_archivo, tipo_archivo, bytes_archivo, filas_recibidas, filas_importadas, extracto_id, importado_por, DATE_FORMAT(importado_en,'%Y-%m-%d %H:%i:%s') importado_en FROM tes_extracto_importaciones_lab WHERE empresa_id=? AND entidad_id=?" + (cuentaId ? " AND cuenta_bancaria_id=?" : "") + " ORDER BY id DESC LIMIT 200", cuentaId ? [a.empresaId, a.entidadId, cuentaId] : [a.empresaId, a.entidadId]);
  return r.map(x => ({ id: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), archivoSha256: String(x.archivo_sha256), nombreArchivo: String(x.nombre_archivo), tipo: String(x.tipo_archivo), bytes: Number(x.bytes_archivo), filasRecibidas: Number(x.filas_recibidas), filasImportadas: Number(x.filas_importadas), extractoId: Number(x.extracto_id), importadoPor: Number(x.importado_por), importadoEn: String(x.importado_en) }));
}
