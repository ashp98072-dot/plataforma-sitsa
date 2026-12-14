import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { AccesoContable } from "./ambito";

/**
 * Libros de compras y ventas — CONSULTA/GENERACIÓN INTERNA con datos del sistema (MIL-ACEL-03, laboratorio).
 * Formato: INTERNO-SINTETICO-1. NO es el formato oficial de ASISTE LIBROS (SAT): no se ha recibido su especificación ni existe validación contra ella, así que este
 * archivo NO debe presentarse a la autoridad fiscal y el sistema NO declara homologado ningún formato oficial. Sirve para revisar los datos y cuadrar totales.
 * Reglas que NO se inventan: un documento sin desglose de IVA se lista marcado SIN_DESGLOSE y NO suma a las bases; las anuladas se listan en cero (nunca se borran del libro).
 * Importes con aritmética en centavos (BigInt); sin números flotantes.
 */
export const FORMATO_LIBRO = "INTERNO-SINTETICO-1";
export type Libro = "ventas" | "compras";
export type LineaLibro = { fecha: string; documento: string; tipo: string; nit: string | null; nombre: string | null; base: string; iva: string; total: string; moneda: string; marcas: string[]; origenId: number };
export type ResultadoLibro = { libro: Libro; formato: string; aviso: string; desde: string; hasta: string; lineas: LineaLibro[]; totales: { base: string; iva: string; total: string; documentos: number; anuladas: number; sinDesglose: number } };
const AVISO = "Formato interno sintético: NO es ASISTE LIBROS ni está homologado con la SAT. No presentar a la autoridad fiscal.";

const c100 = (m: string | number | null): bigint => { if (m == null) return BigInt(0); const t = String(m); const neg = t.startsWith("-"); const [e, f = ""] = (neg ? t.slice(1) : t).split("."); const v = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -v : v; };
const dec = (c: bigint) => { const n = c < BigInt(0); const a = n ? -c : c; return `${n ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
const fecha = (v: unknown, campo: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new AccesoContable(`${campo} inválida (AAAA-MM-DD).`, 400);
  return v;
};
function periodo(desde: unknown, hasta: unknown) {
  const d = fecha(desde, "Fecha inicial"), h = fecha(hasta, "Fecha final");
  if (d > h) throw new AccesoContable("La fecha inicial no puede ser posterior a la final.", 400);
  if (Date.parse(h) - Date.parse(d) > 366 * 86400000) throw new AccesoContable("El período no puede exceder 366 días.", 400);
  return { d, h };
}
function totalizar(libro: Libro, d: string, h: string, lineas: LineaLibro[]): ResultadoLibro {
  let base = BigInt(0), iva = BigInt(0), total = BigInt(0), anuladas = 0, sin = 0;
  for (const l of lineas) {
    if (l.marcas.includes("ANULADA")) { anuladas++; continue; }
    total += c100(l.total);
    if (l.marcas.includes("SIN_DESGLOSE")) { sin++; continue; }
    base += c100(l.base); iva += c100(l.iva);
  }
  return { libro, formato: FORMATO_LIBRO, aviso: AVISO, desde: d, hasta: h, lineas, totales: { base: dec(base), iva: dec(iva), total: dec(total), documentos: lineas.length, anuladas, sinDesglose: sin } };
}

/** Ventas: facturas EMITIDAS y ANULADAS del período de la EMPRESA (fact_facturas no tiene entidad contable). Se mantiene el aislamiento por empresa_id. */
export async function libroVentas(empresaId: number, desdeIn: unknown, hastaIn: unknown): Promise<ResultadoLibro> {
  const { d, h } = periodo(desdeIn, hastaIn);
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT id, DATE_FORMAT(fecha_emision,'%Y-%m-%d') f, numero_factura, estado_admin, cliente_nit_snapshot nit, cliente_nombre_snapshot nombre, moneda, subtotal, iva_monto, monto_total
     FROM fact_facturas WHERE empresa_id=? AND estado_admin IN ('Emitida','Anulada') AND fecha_emision BETWEEN ? AND ? ORDER BY fecha_emision, id LIMIT 20000`, [empresaId, d, h]);
  return totalizar("ventas", d, h, r.map(x => {
    const anulada = x.estado_admin === "Anulada", marcas: string[] = [];
    if (anulada) marcas.push("ANULADA");
    else if (x.subtotal == null || x.iva_monto == null) marcas.push("SIN_DESGLOSE");
    if (!x.nit) marcas.push("SIN_NIT");
    return { fecha: x.f, documento: x.numero_factura ?? `#${x.id}`, tipo: "FACTURA", nit: x.nit ?? null, nombre: x.nombre ?? null, moneda: x.moneda ?? "GTQ", origenId: Number(x.id), marcas,
      base: anulada ? "0.00" : x.subtotal == null ? "0.00" : String(x.subtotal), iva: anulada ? "0.00" : x.iva_monto == null ? "0.00" : String(x.iva_monto), total: anulada ? "0.00" : String(x.monto_total) };
  }));
}

/** Compras: documentos de Cuentas por Pagar de la entidad (empresa + entidad) por fecha del documento. */
export async function libroCompras(empresaId: number, entidadId: number, desdeIn: unknown, hastaIn: unknown): Promise<ResultadoLibro> {
  const { d, h } = periodo(desdeIn, hastaIn);
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT f.id, DATE_FORMAT(f.fecha_documento,'%Y-%m-%d') fd, f.tipo_documento, f.serie, f.numero, f.estado_admin, f.base_neto, f.iva_monto, f.total_documento, p.nit, p.nombre
     FROM cxp_facturas f LEFT JOIN compras_proveedores p ON p.empresa_id=f.empresa_id AND p.id=f.proveedor_id
     WHERE f.empresa_id=? AND f.entidad_id=? AND f.fecha_documento BETWEEN ? AND ? ORDER BY f.fecha_documento, f.id LIMIT 20000`, [empresaId, entidadId, d, h]);
  return totalizar("compras", d, h, r.map(x => {
    const anulada = x.estado_admin === "ANULADA", marcas: string[] = [];
    if (anulada) marcas.push("ANULADA");
    if (x.tipo_documento === "FACTURA_ESPECIAL") marcas.push("FACTURA_ESPECIAL");
    if (!x.nit) marcas.push("SIN_NIT");
    return { fecha: x.fd, documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, tipo: x.tipo_documento, nit: x.nit ?? null, nombre: x.nombre ?? null, moneda: "GTQ", origenId: Number(x.id), marcas,
      base: anulada ? "0.00" : String(x.base_neto), iva: anulada ? "0.00" : String(x.iva_monto), total: anulada ? "0.00" : String(x.total_documento) };
  }));
}

const csvCelda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };   // sin inyección de fórmulas en hojas de cálculo
export function libroACsv(l: ResultadoLibro): string {
  const f = [`# ${l.aviso}`, `# formato=${l.formato} libro=${l.libro} desde=${l.desde} hasta=${l.hasta}`, "fecha,documento,tipo,nit,nombre,base,iva,total,moneda,marcas"];
  for (const x of l.lineas) f.push([x.fecha, x.documento, x.tipo, x.nit ?? "", x.nombre ?? "", x.base, x.iva, x.total, x.moneda, x.marcas.join("|")].map(csvCelda).join(","));
  f.push(["TOTAL", `${l.totales.documentos} documentos`, "", "", "", l.totales.base, l.totales.iva, l.totales.total, "", `anuladas=${l.totales.anuladas}|sin_desglose=${l.totales.sinDesglose}`].map(csvCelda).join(","));
  return f.join("\n") + "\n";
}
