/**
 * MIL-ACEL-CIERRE-01 P1-A (E09, SOLO laboratorio): PRESENTACIÓN configurable del estado de cuenta de clientes.
 * Es una transformación PURA y de solo lectura del resultado de `estadoCuentaLab`: elige y ordena columnas, filtra y ordena filas y suma lo MOSTRADO. No recalcula saldos, no consulta otra fuente
 * y no importa Contabilidad ni FEL. Los totales de la fuente (`totalesFuente`) viajan SIN cambios. El formato definitivo del negocio NO está aprobado: estas plantillas son sintéticas.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import ExcelJS from "exceljs";

export class ErrorPresentacion extends Error { constructor(message: string, readonly codigo = "CONFIGURACION_INVALIDA") { super(message); } }
type Registro = Record<string, unknown>;
type EstadoFuente = { periodo: { desde?: string; hasta?: string }; facturas: Registro[]; documentosMigrados: Registro[]; totales: Record<string, string>; saldoMigradoActual: string; limitaciones: string[] };

export type Tipo = "texto" | "fecha" | "decimal" | "entero";
const COL = (etiqueta: string, tipo: Tipo, sumable = false) => ({ etiqueta, tipo, sumable });
/** Columnas que EXISTEN en la fuente; «vencimiento de facturas» no existe en ella y por eso no se ofrece (no se inventa). */
export const CATALOGO = {
  FACTURAS: { id: COL("Id", "entero"), numero_factura: COL("Documento", "texto"), fecha: COL("Fecha", "fecha"), moneda: COL("Moneda", "texto"), estado_admin: COL("Estado", "texto"), monto: COL("Cargo (monto)", "decimal", true),
    cobradoIndividual: COL("Cobros individuales", "decimal", true), cobradoMultiple: COL("Cobros múltiples", "decimal", true), anticipoAplicado: COL("Anticipos aplicados", "decimal", true), ajusteNotas: COL("Notas (neto)", "decimal", true), compensado: COL("Compensado", "decimal", true), saldo: COL("Saldo", "decimal", true) },
  MIGRADOS: { id: COL("Id", "entero"), documento: COL("Documento", "texto"), identidad_migracion: COL("Identidad de migración", "texto"), fecha: COL("Fecha", "fecha"), vencimiento: COL("Vencimiento", "fecha"), saldo_inicial: COL("Saldo inicial", "decimal", true), saldo: COL("Saldo", "decimal", true), procedencia: COL("Procedencia", "texto") },
} as const;
export type Seccion = keyof typeof CATALOGO;
export type ConfigPresentacion = { seccion: Seccion; columnas: string[]; orden?: { columna: string; direccion: "ASC" | "DESC" }; filtros?: { estado?: string; soloConSaldo?: boolean; saldoMinimo?: string; desde?: string; hasta?: string }; totales?: boolean };
export const PLANTILLAS_SINTETICAS: Record<string, ConfigPresentacion> = {
  COMPLETO: { seccion: "FACTURAS", columnas: Object.keys(CATALOGO.FACTURAS), totales: true },
  CONSULTA_RAPIDA: { seccion: "FACTURAS", columnas: ["numero_factura", "fecha", "monto", "saldo"], orden: { columna: "fecha", direccion: "DESC" }, filtros: { soloConSaldo: true }, totales: true },
  MIGRADOS_POR_VENCIMIENTO: { seccion: "MIGRADOS", columnas: ["documento", "fecha", "vencimiento", "saldo"], orden: { columna: "vencimiento", direccion: "ASC" }, totales: true },
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function validarConfiguracion(x: unknown): ConfigPresentacion {
  const c = (x ?? {}) as Record<string, unknown>;
  if (!c || typeof c !== "object") throw new ErrorPresentacion("Configuración ausente.");
  const seccion = String(c.seccion ?? ""); if (!(seccion in CATALOGO)) throw new ErrorPresentacion("Sección desconocida.");
  const cat = CATALOGO[seccion as Seccion] as Record<string, { tipo: Tipo; sumable: boolean }>;
  if (!Array.isArray(c.columnas) || c.columnas.length < 1 || c.columnas.length > 20) throw new ErrorPresentacion("Elige entre 1 y 20 columnas.");
  const cols = c.columnas.map(String); if (new Set(cols).size !== cols.length) throw new ErrorPresentacion("Columnas repetidas.");
  for (const k of cols) if (!Object.prototype.hasOwnProperty.call(cat, k)) throw new ErrorPresentacion(`Columna no disponible: ${k.slice(0, 40)}.`);
  const out: ConfigPresentacion = { seccion: seccion as Seccion, columnas: cols, totales: c.totales === true };
  if (c.orden != null) {
    const o = c.orden as Record<string, unknown>; const col = String(o.columna ?? ""), dir = String(o.direccion ?? "ASC");
    if (!Object.prototype.hasOwnProperty.call(cat, col) || (dir !== "ASC" && dir !== "DESC")) throw new ErrorPresentacion("Orden inválido.");
    out.orden = { columna: col, direccion: dir };
  }
  if (c.filtros != null) {
    const f = c.filtros as Record<string, unknown>, r: NonNullable<ConfigPresentacion["filtros"]> = {};
    if (f.estado != null && f.estado !== "") { const e = String(f.estado); if (e.length > 30) throw new ErrorPresentacion("Estado inválido."); r.estado = e; }
    if (f.soloConSaldo != null) { if (typeof f.soloConSaldo !== "boolean") throw new ErrorPresentacion("soloConSaldo debe ser booleano."); r.soloConSaldo = f.soloConSaldo; }
    if (f.saldoMinimo != null && f.saldoMinimo !== "") { try { r.saldoMinimo = new Decimal(String(f.saldoMinimo)).toFixed(2); } catch { throw new ErrorPresentacion("saldoMinimo inválido."); } }
    for (const k of ["desde", "hasta"] as const) if (f[k] != null && f[k] !== "") { const v = String(f[k]); if (!FECHA.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) throw new ErrorPresentacion(`${k} inválido.`); r[k] = v; }
    if (r.desde && r.hasta && r.desde > r.hasta) throw new ErrorPresentacion("desde > hasta.");
    out.filtros = r;
  }
  return out;
}

/** Huella de la parte FINANCIERA de la fuente: sirve para demostrar que presentar no la altera. */
export const huellaFuente = (e: EstadoFuente) => createHash("sha256").update(JSON.stringify({ f: e.facturas, m: e.documentosMigrados, t: e.totales, s: e.saldoMigradoActual })).digest("hex");

export function presentarEstadoCuenta(estado: EstadoFuente, configuracion: unknown) {
  const cfg = validarConfiguracion(configuracion), cat = CATALOGO[cfg.seccion] as Record<string, { etiqueta: string; tipo: Tipo; sumable: boolean }>;
  const huellaAntes = huellaFuente(estado);
  const origen = (cfg.seccion === "FACTURAS" ? estado.facturas : estado.documentosMigrados) as Registro[];
  const dec = (v: unknown) => (v == null || v === "" ? null : new Decimal(String(v)));
  let filas = origen.filter(r => {
    const f = cfg.filtros ?? {};
    if (f.estado && String(r.estado_admin ?? r.procedencia ?? "") !== f.estado) return false;
    if (f.soloConSaldo) { const s = dec(r.saldo); if (!s || s.lte(0)) return false; }
    if (f.saldoMinimo) { const s = dec(r.saldo); if (!s || s.lt(f.saldoMinimo)) return false; }
    const fe = typeof r.fecha === "string" ? r.fecha : null;
    if (f.desde && (!fe || fe < f.desde)) return false; if (f.hasta && (!fe || fe > f.hasta)) return false;
    return true;
  });
  if (cfg.orden) {
    const { columna, direccion } = cfg.orden, t = cat[columna].tipo, m = direccion === "ASC" ? 1 : -1;
    const clave = (r: Registro) => r[columna];
    filas = filas.map((r, i) => ({ r, i })).sort((a, b) => {
      const x = clave(a.r), y = clave(b.r);
      if (x == null && y == null) return a.i - b.i; if (x == null) return 1; if (y == null) return -1;   // los vacíos van al final en ambos sentidos
      const c = t === "decimal" ? new Decimal(String(x)).cmp(String(y)) : t === "entero" ? Number(x) - Number(y) : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0;
      return c === 0 ? a.i - b.i : c * m;
    }).map(z => z.r);
  }
  const columnas = cfg.columnas.map(k => ({ clave: k, etiqueta: cat[k].etiqueta, tipo: cat[k].tipo }));
  const proyectadas = filas.map(r => Object.fromEntries(cfg.columnas.map(k => [k, r[k] ?? null])));
  const totales: Record<string, string> = {};
  if (cfg.totales) for (const k of cfg.columnas) if (cat[k].sumable) totales[k] = filas.reduce((n, r) => n.plus(dec(r[k]) ?? 0), new Decimal(0)).toFixed(2);   // suma de lo MOSTRADO (no es el saldo de la cartera)
  if (huellaFuente(estado) !== huellaAntes) throw new ErrorPresentacion("La presentación alteró la fuente.", "FUENTE_ALTERADA");
  return { configuracion: cfg, columnas, filas: proyectadas, totales, filasOrigen: origen.length, filasMostradas: filas.length, totalesFuente: estado.totales, saldoMigradoActualFuente: estado.saldoMigradoActual, huellaFuente: huellaAntes, periodo: estado.periodo,
    aviso: "Presentación SINTÉTICA de laboratorio: el formato definitivo del negocio no está aprobado. Los totales mostrados suman solo las filas visibles; los totales de la fuente no cambian." };
}

export async function presentacionAExcel(p: ReturnType<typeof presentarEstadoCuenta>, cliente: number, moneda: string): Promise<Buffer> {
  const libro = new ExcelJS.Workbook(), hoja = libro.addWorksheet("Presentación");
  hoja.addRow([`Estado de cuenta (presentación) — cliente #${cliente} · ${moneda}`]); hoja.getRow(1).font = { bold: true };
  hoja.addRow([p.aviso]); hoja.addRow([`Filas mostradas ${p.filasMostradas} de ${p.filasOrigen}`]); hoja.addRow([]);
  const enc = hoja.addRow(p.columnas.map(c => c.etiqueta)); enc.font = { bold: true };
  for (const f of p.filas) hoja.addRow(p.columnas.map(c => { const v = f[c.clave]; if (v == null) return null; return c.tipo === "decimal" ? Number(v) : c.tipo === "entero" ? Number(v) : String(v); }));
  if (Object.keys(p.totales).length) { const t = hoja.addRow(p.columnas.map((c, i) => (i === 0 ? "Total mostrado" : p.totales[c.clave] != null ? Number(p.totales[c.clave]) : null))); t.font = { bold: true }; }
  hoja.columns = p.columnas.map(() => ({ width: 22 }));
  const r = libro.addWorksheet("Fuente"); r.addRow(["Totales de la fuente (sin cambios)"]); r.getRow(1).font = { bold: true };
  for (const [k, v] of Object.entries(p.totalesFuente)) r.addRow([k, v]); r.addRow(["Saldo migrado actual", p.saldoMigradoActualFuente]); r.addRow(["Huella de la fuente", p.huellaFuente]); r.columns = [{ width: 40 }, { width: 70 }];
  return Buffer.from(await libro.xlsx.writeBuffer());
}
