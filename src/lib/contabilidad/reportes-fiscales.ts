/**
 * Reportes fiscales INTERNOS por entidad fiscal (MIL-ACEL-08 §7, laboratorio): libro de ventas, resumen de IVA, retenciones de IVA y conciliación documento↔partida.
 * Todos exigen autorización fiscal B1 de CONSULTA para la entidad (no basta pertenecer a la empresa) y filtran por empresa Y entidad. Formato INTERNO-SINTETICO-1:
 * NO es ASISTE LIBROS ni una declaración; no se declara homologado ningún formato oficial. Los documentos sin entidad fiscal NO se atribuyen a ninguna entidad: se cuentan
 * aparte (`sinEntidad`) para que no desaparezcan en silencio. Importes en centavos con BigInt.
 */
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "./ambito";
import { autorizarFiscalB1Tx } from "./autorizacion-fiscal-b1";
import { conTx } from "./estados/estados";
import { FORMATO_LIBRO, libroACsv, libroCompras, type ResultadoLibro } from "./libros-fiscales";

const AVISO = "Reporte interno sintético: NO es una declaración ni ASISTE LIBROS; no presentar a la autoridad fiscal.";
const c100 = (m: unknown): bigint => { if (m == null) return BigInt(0); const t = String(m), neg = t.startsWith("-"), [e, f = ""] = (neg ? t.slice(1) : t).split("."); const v = BigInt(e || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -v : v; };
const dec = (c: bigint) => { const n = c < BigInt(0), a = n ? -c : c; return `${n ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
function periodo(desde: unknown, hasta: unknown) {
  const ok = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  if (!ok(desde) || !ok(hasta)) throw new AccesoContable("Fechas inválidas (AAAA-MM-DD).", 400);
  const d = desde as string, h = hasta as string;
  if (d > h) throw new AccesoContable("La fecha inicial no puede ser posterior a la final.", 400);
  if (Date.parse(h) - Date.parse(d) > 366 * 86400000) throw new AccesoContable("El período no puede exceder 366 días.", 400);
  return { d, h };
}
/** Lectura con autorización fiscal de consulta vigente para LA entidad del ámbito (se bloquea la concesión durante la consulta). */
async function conConsulta<T>(empresaId: number, ambito: AmbitoContable, fn: (c: import("mysql2/promise").PoolConnection) => Promise<T>): Promise<T> {
  return conTx(async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!r.permitido) throw new AccesoContable("El usuario no tiene autorización fiscal vigente para esta entidad.", 403);
    return fn(c);
  });
}

export async function libroVentasEntidad(empresaId: number, ambito: AmbitoContable, desdeIn: unknown, hastaIn: unknown): Promise<ResultadoLibro & { sinEntidad: number }> {
  const { d, h } = periodo(desdeIn, hastaIn);
  return conConsulta(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, DATE_FORMAT(fecha_emision,'%Y-%m-%d') f, numero_factura, estado_admin, cliente_nit_snapshot nit, cliente_nombre_snapshot nombre, moneda, subtotal, iva_monto, monto_total
      FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND estado_admin IN ('Emitida','Anulada') AND fecha_emision BETWEEN ? AND ? ORDER BY fecha_emision, id LIMIT 20000`, [empresaId, ambito.entidadId, d, h]);
    const [sn] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM fact_facturas WHERE empresa_id=? AND entidad_id IS NULL AND estado_admin IN ('Emitida','Anulada') AND fecha_emision BETWEEN ? AND ?", [empresaId, d, h]);
    let base = BigInt(0), iva = BigInt(0), total = BigInt(0), anuladas = 0, sin = 0;
    const lineas = r.map(x => {
      const anulada = x.estado_admin === "Anulada", marcas: string[] = [];
      if (anulada) marcas.push("ANULADA"); else if (x.subtotal == null || x.iva_monto == null) marcas.push("SIN_DESGLOSE");
      if (!x.nit) marcas.push("SIN_NIT");
      const l = { fecha: x.f as string, documento: (x.numero_factura ?? `#${x.id}`) as string, tipo: "FACTURA", nit: (x.nit ?? null) as string | null, nombre: (x.nombre ?? null) as string | null, moneda: (x.moneda ?? "GTQ") as string, origenId: Number(x.id), marcas,
        base: anulada || x.subtotal == null ? "0.00" : String(x.subtotal), iva: anulada || x.iva_monto == null ? "0.00" : String(x.iva_monto), total: anulada ? "0.00" : String(x.monto_total) };
      if (anulada) anuladas++; else { total += c100(l.total); if (marcas.includes("SIN_DESGLOSE")) sin++; else { base += c100(l.base); iva += c100(l.iva); } }
      return l;
    });
    return { libro: "ventas" as const, formato: FORMATO_LIBRO, aviso: AVISO, desde: d, hasta: h, lineas, totales: { base: dec(base), iva: dec(iva), total: dec(total), documentos: lineas.length, anuladas, sinDesglose: sin }, sinEntidad: Number(sn[0].n) };
  });
}
/** Compras de la entidad, con la MISMA autorización fiscal de consulta (el libro original sólo filtraba por ámbito). */
export async function libroComprasEntidad(empresaId: number, ambito: AmbitoContable, desde: unknown, hasta: unknown) {
  periodo(desde, hasta);
  await conConsulta(empresaId, ambito, async () => undefined);
  return libroCompras(empresaId, ambito.entidadId, desde, hasta);
}

export interface ResumenIva { formato: string; aviso: string; desde: string; hasta: string; ventas: { base: string; iva: string; documentos: number; sinDesglose: number }; compras: { base: string; iva: string; documentos: number }; retencionesIvaRecibidas: string; ivaPorPagarAntesDeRetenciones: string; ivaPorPagarDespuesDeRetenciones: string; sinEntidad: number }
/** Débito (ventas) − crédito (compras) − retenciones recibidas. Aritmética informativa: no determina la declaración (reglas de crédito, prorrata, etc. son decisiones fiscales pendientes). */
export async function resumenIva(empresaId: number, ambito: AmbitoContable, desde: unknown, hasta: unknown): Promise<ResumenIva> {
  const v = await libroVentasEntidad(empresaId, ambito, desde, hasta), k = await libroComprasEntidad(empresaId, ambito, desde, hasta);
  const ret = await retencionesIva(empresaId, ambito, desde, hasta);
  const antes = c100(v.totales.iva) - c100(k.totales.iva);
  return { formato: FORMATO_LIBRO, aviso: AVISO, desde: v.desde, hasta: v.hasta,
    ventas: { base: v.totales.base, iva: v.totales.iva, documentos: v.totales.documentos - v.totales.anuladas, sinDesglose: v.totales.sinDesglose },
    compras: { base: k.totales.base, iva: k.totales.iva, documentos: k.totales.documentos - k.totales.anuladas },
    retencionesIvaRecibidas: ret.total, ivaPorPagarAntesDeRetenciones: dec(antes), ivaPorPagarDespuesDeRetenciones: dec(antes - c100(ret.total)), sinEntidad: v.sinEntidad };
}

export interface LineaRetencion { fecha: string; documento: string; nit: string | null; nombre: string | null; ivaFactura: string; porcentaje: number; retencion: string; facturaId: number }
export async function retencionesIva(empresaId: number, ambito: AmbitoContable, desdeIn: unknown, hastaIn: unknown): Promise<{ formato: string; aviso: string; desde: string; hasta: string; lineas: LineaRetencion[]; total: string }> {
  const { d, h } = periodo(desdeIn, hastaIn);
  return conConsulta(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, DATE_FORMAT(fecha_emision,'%Y-%m-%d') f, numero_factura, cliente_nit_snapshot nit, cliente_nombre_snapshot nombre, iva_monto, retencion_iva_pct pct, retencion_iva_monto ret
      FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND estado_admin='Emitida' AND retencion_iva_monto>0 AND fecha_emision BETWEEN ? AND ? ORDER BY fecha_emision, id LIMIT 20000`, [empresaId, ambito.entidadId, d, h]);
    let t = BigInt(0);
    const lineas = r.map(x => { t += c100(x.ret); return { fecha: x.f as string, documento: (x.numero_factura ?? `#${x.id}`) as string, nit: (x.nit ?? null) as string | null, nombre: (x.nombre ?? null) as string | null, ivaFactura: x.iva_monto == null ? "0.00" : String(x.iva_monto), porcentaje: Number(x.pct), retencion: String(x.ret), facturaId: Number(x.id) }; });
    return { formato: FORMATO_LIBRO, aviso: AVISO, desde: d, hasta: h, lineas, total: dec(t) };
  });
}

export type EstadoConciliacion = "CONCILIADO" | "SIN_ASIENTO" | "ASIENTO_NO_REGISTRADO" | "DIFERENCIA_IMPORTE" | "REVERSADA" | "ANULADA_SIN_REVERSO" | "ANULADA_NO_CONTABILIZADA";
export interface LineaConciliacion { facturaId: number; documento: string; estadoDocumento: string; totalDocumento: string; asientoId: number | null; totalAsiento: string | null; estado: EstadoConciliacion; diferencia: string | null }
/**
 * Conciliación documento fiscal ↔ partida contable de la entidad. Para facturas EMITIDAS: debe existir su evento FACTURA_EMITIDA con partida Registrada; el importe del debe
 * se compara con el total del documento y una diferencia se SEÑALA (puede ser legítima, p. ej. retenciones) sin declararla error. Para ANULADAS: debe existir el REVERSO.
 */
export async function conciliacionDocumentoPartida(empresaId: number, ambito: AmbitoContable, desdeIn: unknown, hastaIn: unknown) {
  const { d, h } = periodo(desdeIn, hastaIn);
  return conConsulta(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT f.id, f.numero_factura, f.estado_admin, f.monto_total, ev.asiento_id, a.estado aestado,
        (SELECT COALESCE(SUM(dt.debe),0) FROM cont_asiento_detalle dt WHERE dt.empresa_id=ev.empresa_id AND dt.entidad_id=ev.entidad_id AND dt.asiento_id=ev.asiento_id) debe,
        (SELECT COUNT(*) FROM cont_eventos rv WHERE rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id AND rv.tipo_evento='REVERSO') reversos
      FROM fact_facturas f
      LEFT JOIN cont_eventos ev ON ev.empresa_id=f.empresa_id AND ev.entidad_id=f.entidad_id AND ev.factura_id=f.id AND ev.tipo_evento='FACTURA_EMITIDA'
      LEFT JOIN cont_asientos a ON a.empresa_id=ev.empresa_id AND a.entidad_id=ev.entidad_id AND a.id=ev.asiento_id
      WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin IN ('Emitida','Anulada') AND f.fecha_emision BETWEEN ? AND ? ORDER BY f.fecha_emision, f.id LIMIT 20000`, [empresaId, ambito.entidadId, d, h]);
    const resumen: Record<string, number> = {};
    const lineas: LineaConciliacion[] = r.map(x => {
      const anulada = x.estado_admin === "Anulada", conAsiento = x.asiento_id != null;
      let estado: EstadoConciliacion, diferencia: string | null = null;
      if (anulada) estado = !conAsiento ? "ANULADA_NO_CONTABILIZADA" : Number(x.reversos) > 0 ? "REVERSADA" : "ANULADA_SIN_REVERSO";
      else if (!conAsiento) estado = "SIN_ASIENTO";
      else if (x.aestado !== "Registrado") estado = "ASIENTO_NO_REGISTRADO";
      else { const dif = c100(x.debe) - c100(x.monto_total); diferencia = dec(dif); estado = dif === BigInt(0) ? "CONCILIADO" : "DIFERENCIA_IMPORTE"; }
      resumen[estado] = (resumen[estado] ?? 0) + 1;
      return { facturaId: Number(x.id), documento: String(x.numero_factura ?? `#${x.id}`), estadoDocumento: String(x.estado_admin), totalDocumento: String(x.monto_total), asientoId: conAsiento ? Number(x.asiento_id) : null, totalAsiento: conAsiento ? dec(c100(x.debe)) : null, estado, diferencia };
    });
    return { formato: FORMATO_LIBRO, aviso: AVISO, desde: d, hasta: h, lineas, resumen, conciliado: lineas.every(l => ["CONCILIADO", "REVERSADA", "ANULADA_NO_CONTABILIZADA"].includes(l.estado)) };
  });
}

const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvRetenciones = (r: Awaited<ReturnType<typeof retencionesIva>>) => [`# ${r.aviso}`, `# formato=${r.formato} reporte=retenciones-iva desde=${r.desde} hasta=${r.hasta}`, "fecha,documento,nit,nombre,iva_factura,porcentaje,retencion", ...r.lineas.map(l => [l.fecha, l.documento, l.nit ?? "", l.nombre ?? "", l.ivaFactura, String(l.porcentaje), l.retencion].map(celda).join(",")), ["TOTAL", "", "", "", "", "", r.total].map(celda).join(",")].join("\n") + "\n";
export const csvConciliacion = (r: Awaited<ReturnType<typeof conciliacionDocumentoPartida>>) => [`# ${r.aviso}`, `# formato=${r.formato} reporte=conciliacion desde=${r.desde} hasta=${r.hasta}`, "factura_id,documento,estado_documento,total_documento,asiento_id,total_asiento,estado,diferencia", ...r.lineas.map(l => [String(l.facturaId), l.documento, l.estadoDocumento, l.totalDocumento, String(l.asientoId ?? ""), l.totalAsiento ?? "", l.estado, l.diferencia ?? ""].map(celda).join(","))].join("\n") + "\n";
export const csvVentas = libroACsv;
