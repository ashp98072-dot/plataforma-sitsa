/**
 * MIL-CONSOL-13 (O05, SOLO laboratorio): constancias INTERNAS de retención de ISR practicada a proveedores.
 * DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL: no es el formato oficial de la SAT ni se presenta como tal.
 * Nace únicamente de una retención ya registrada por el escritor acreditado de Cuentas por pagar (cxp_facturas.isr_monto): los importes se copian de esa fila,
 * nunca llegan del cliente, no se recalcula la retención, no se genera una segunda retención ni asientos. Una constancia vigente por documento; se anula con motivo.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorConstancia extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const LEYENDA_CONSTANCIA = "DOCUMENTO SINTÉTICO SIN VALIDEZ FISCAL — constancia interna de laboratorio; no es el formato oficial de la SAT.";
const err = (m: string, c: string, s = 409) => new ErrorConstancia(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const fechaOpc = (v: unknown, campo: string) => { if (v == null || v === "") return null; const t = String(v); const d = new Date(`${t}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return t; };
const esc = (t: unknown) => String(t).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, e: number, a: AmbitoContable) => { const b = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, motivo: string | null) => c.execute("INSERT INTO cont_constancia_retencion_hist_lab (constancia_id, empresa_id, entidad_id, accion, usuario_id, motivo) VALUES (?,?,?,?,?,?)", [id, e, ent, accion, u, motivo]);
const COLS = "c.id, c.numero, c.origen_id, c.proveedor_id, c.documento, DATE_FORMAT(c.fecha_documento,'%Y-%m-%d') fecha, c.base, c.porcentaje, c.monto, c.regla, c.estado, c.huella, c.emitida_por, c.anulada_por, c.motivo_anulacion, c.descargas, f.estado_admin origen_estado, f.isr_monto origen_monto";
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), numero: String(x.numero), facturaId: Number(x.origen_id), proveedorId: Number(x.proveedor_id), documento: String(x.documento), fechaDocumento: String(x.fecha), base: Number(x.base).toFixed(2), porcentaje: Number(x.porcentaje).toFixed(2), monto: Number(x.monto).toFixed(2), regla: String(x.regla), estado: String(x.estado), emitidaPor: Number(x.emitida_por), anuladaPor: x.anulada_por == null ? null : Number(x.anulada_por), motivoAnulacion: x.motivo_anulacion == null ? null : String(x.motivo_anulacion), descargas: Number(x.descargas),
  origenEstado: x.origen_estado == null ? null : String(x.origen_estado),
  // Conciliación: una constancia EMITIDA cuyo origen se anuló, o cuyo importe ya no coincide con la retención registrada, requiere revisión (no se corrige sola).
  revision: x.estado === "EMITIDA" && (x.origen_estado !== "REGISTRADA" || !new Decimal(String(x.origen_monto ?? 0)).eq(String(x.monto))) ? (x.origen_estado !== "REGISTRADA" ? "ORIGEN_ANULADO" : "IMPORTE_DISTINTO") : null });

export async function emitirConstanciaLab(empresaId: number, ambito: AmbitoContable, x: { facturaId: unknown }) {
  const facturaId = entero(x.facturaId, "facturaId");
  return conTx(async c => {
    // Orden de bloqueo: documentos CxP < ámbito/B1.
    const [f] = await c.query<RowDataPacket[]>("SELECT proveedor_id, serie, numero, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha, base_neto, isr_porcentaje, isr_monto, regla_isr, estado_admin FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    if (!f[0]) throw err("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    if (f[0].estado_admin !== "REGISTRADA") throw err("La factura está anulada: no se emite constancia.", "ORIGEN_ANULADO");
    if (!new Decimal(String(f[0].isr_monto)).gt(0)) throw err("La factura no tiene retención de ISR registrada: no hay constancia que emitir.", "SIN_RETENCION");
    const [dup] = await c.query<RowDataPacket[]>("SELECT id, numero FROM cont_constancia_retencion_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='CXP_FACTURA' AND origen_id=? AND activa=1 FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    if (dup[0]) throw err(`Ya existe la constancia vigente ${dup[0].numero} para esta factura.`, "CONSTANCIA_DUPLICADA");
    const [m] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(seq),0) s FROM cont_constancia_retencion_lab WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [empresaId, ambito.entidadId]);
    const seq = Number(m[0].s) + 1, numero = `CRL-${ambito.entidadId}-${String(seq).padStart(6, "0")}`;
    const documento = `${f[0].serie ? `${f[0].serie}-` : ""}${f[0].numero}`;
    const huella = createHash("sha256").update(JSON.stringify([empresaId, ambito.entidadId, numero, facturaId, Number(f[0].proveedor_id), documento, String(f[0].fecha), new Decimal(String(f[0].base_neto)).toFixed(2), new Decimal(String(f[0].isr_porcentaje)).toFixed(2), new Decimal(String(f[0].isr_monto)).toFixed(2)])).digest("hex");
    const [r] = await c.execute("INSERT INTO cont_constancia_retencion_lab (empresa_id, entidad_id, seq, numero, origen_id, proveedor_id, documento, fecha_documento, base, porcentaje, monto, regla, huella, emitida_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, seq, numero, facturaId, f[0].proveedor_id, documento, f[0].fecha, f[0].base_neto, f[0].isr_porcentaje, f[0].isr_monto, f[0].regla_isr, huella, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, Number(r.insertId), "EMITIR", ambito.usuarioId, null);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "constancia_retencion_emitir", detalle: JSON.stringify({ entidadId: ambito.entidadId, constanciaId: Number(r.insertId), numero, facturaId, monto: new Decimal(String(f[0].isr_monto)).toFixed(2), sintetica: true }) });
    return { constanciaId: Number(r.insertId), numero, monto: new Decimal(String(f[0].isr_monto)).toFixed(2) };
  });
}

export async function anularConstanciaLab(empresaId: number, ambito: AmbitoContable, x: { constanciaId: unknown; motivo: unknown }) {
  const id = entero(x.constanciaId, "constanciaId"), motivo = String(x.motivo ?? "").trim(); if (motivo.length < 5 || motivo.length > 300) throw err("Indica el motivo (5 a 300 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_constancia_retencion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Constancia no encontrada en esta entidad.", "CONSTANCIA_NO_ENCONTRADA", 404);
    if (r[0].estado !== "EMITIDA") throw err("La constancia ya está anulada.", "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_constancia_retencion_lab SET estado='ANULADA', activa=NULL, anulada_por=?, anulada_en=NOW(3), motivo_anulacion=? WHERE id=?", [ambito.usuarioId, motivo, id]);
    await hist(c, empresaId, ambito.entidadId, id, "ANULAR", ambito.usuarioId, motivo);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "constancia_retencion_anular", detalle: JSON.stringify({ entidadId: ambito.entidadId, constanciaId: id }) });
    return { constanciaId: id, estado: "ANULADA" as const };
  });
}

export async function listarConstanciasLab(empresaId: number, ambito: AmbitoContable, filtros: { desde?: unknown; hasta?: unknown; proveedor?: unknown; estado?: unknown } = {}) {
  const desde = fechaOpc(filtros.desde, "desde"), hasta = fechaOpc(filtros.hasta, "hasta"), proveedor = filtros.proveedor == null || filtros.proveedor === "" ? null : entero(filtros.proveedor, "proveedor");
  const estado = filtros.estado == null || filtros.estado === "" ? null : String(filtros.estado); if (estado && !["EMITIDA", "ANULADA"].includes(estado)) throw err("Estado inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_constancia_retencion_lab c JOIN cxp_facturas f ON f.empresa_id=c.empresa_id AND f.entidad_id=c.entidad_id AND f.id=c.origen_id WHERE c.empresa_id=? AND c.entidad_id=? AND (? IS NULL OR c.fecha_documento>=?) AND (? IS NULL OR c.fecha_documento<=?) AND (? IS NULL OR c.proveedor_id=?) AND (? IS NULL OR c.estado=?) ORDER BY c.id DESC LIMIT 500`, [empresaId, ambito.entidadId, desde, desde, hasta, hasta, proveedor, proveedor, estado, estado]);
    const [h] = await c.query<RowDataPacket[]>("SELECT constancia_id, accion, usuario_id, motivo, creado_en FROM cont_constancia_retencion_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 500", [empresaId, ambito.entidadId]);
    return { leyenda: LEYENDA_CONSTANCIA, constancias: r.map(mapa), historial: h.map(x => ({ constanciaId: Number(x.constancia_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), motivo: x.motivo == null ? null : String(x.motivo), en: String(x.creado_en) })) };
  });
}

/** Conciliación contra lo retenido: retenciones registradas en CxP (facturas REGISTRADAS) vs constancias EMITIDAS. Solo lectura; no corrige nada. */
export async function conciliarConstanciasLab(empresaId: number, ambito: AmbitoContable, filtros: { desde?: unknown; hasta?: unknown } = {}) {
  const desde = fechaOpc(filtros.desde, "desde"), hasta = fechaOpc(filtros.hasta, "hasta");
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito);
    const [ret] = await c.query<RowDataPacket[]>("SELECT f.id, f.serie, f.numero, f.proveedor_id, f.isr_monto, (SELECT c.numero FROM cont_constancia_retencion_lab c WHERE c.empresa_id=f.empresa_id AND c.entidad_id=f.entidad_id AND c.origen_id=f.id AND c.activa=1) numero_constancia FROM cxp_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin='REGISTRADA' AND f.isr_monto>0 AND (? IS NULL OR f.fecha_documento>=?) AND (? IS NULL OR f.fecha_documento<=?) ORDER BY f.id", [empresaId, ambito.entidadId, desde, desde, hasta, hasta]);
    const [con] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_constancia_retencion_lab c JOIN cxp_facturas f ON f.empresa_id=c.empresa_id AND f.entidad_id=c.entidad_id AND f.id=c.origen_id WHERE c.empresa_id=? AND c.entidad_id=? AND c.estado='EMITIDA' AND (? IS NULL OR c.fecha_documento>=?) AND (? IS NULL OR c.fecha_documento<=?) ORDER BY c.id`, [empresaId, ambito.entidadId, desde, desde, hasta, hasta]);
    const retenido = ret.reduce((a, x) => a.plus(String(x.isr_monto)), new Decimal(0)), constancias = con.reduce((a, x) => a.plus(String(x.monto)), new Decimal(0));
    const sinConstancia = ret.filter(x => x.numero_constancia == null).map(x => ({ facturaId: Number(x.id), documento: `${x.serie ? `${x.serie}-` : ""}${x.numero}`, proveedorId: Number(x.proveedor_id), retenido: Number(x.isr_monto).toFixed(2) }));
    const conRevision = con.map(mapa).filter(x => x.revision).map(x => ({ numero: x.numero, facturaId: x.facturaId, revision: x.revision, monto: x.monto }));
    const sinConstanciaTotal = sinConstancia.reduce((a, x) => a.plus(x.retenido), new Decimal(0));
    return { leyenda: LEYENDA_CONSTANCIA, retencionesRegistradas: retenido.toFixed(2), constanciasEmitidas: constancias.toFixed(2), diferencia: retenido.minus(constancias).toFixed(2), sinConstancia, sinConstanciaTotal: sinConstanciaTotal.toFixed(2), conRevision, conciliado: sinConstancia.length === 0 && conRevision.length === 0 && retenido.eq(constancias) };
  });
}

/** Contenido descargable (HTML autocontenido, imprimible). Registra la descarga en el historial. La leyenda de documento sintético va SIEMPRE. */
export async function descargarConstanciaLab(empresaId: number, ambito: AmbitoContable, constanciaId: unknown) {
  const id = entero(constanciaId, "id");
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_constancia_retencion_lab c JOIN cxp_facturas f ON f.empresa_id=c.empresa_id AND f.entidad_id=c.entidad_id AND f.id=c.origen_id WHERE c.empresa_id=? AND c.entidad_id=? AND c.id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Constancia no encontrada en esta entidad.", "CONSTANCIA_NO_ENCONTRADA", 404);
    const k = mapa(r[0]);
    await c.execute("UPDATE cont_constancia_retencion_lab SET descargas=descargas+1 WHERE id=?", [id]); await hist(c, empresaId, ambito.entidadId, id, "DESCARGAR", ambito.usuarioId, null);
    const fila = (a: string, b: string) => `<tr><th scope="row" style="text-align:left;padding:4px 12px 4px 0">${esc(a)}</th><td>${esc(b)}</td></tr>`;
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(k.numero)}</title></head><body style="font-family:sans-serif;max-width:720px;margin:2rem auto">
<p style="border:2px solid #b00;padding:8px;font-weight:bold;color:#b00">${esc(LEYENDA_CONSTANCIA)}</p>
${k.estado === "ANULADA" ? `<p style="border:2px solid #555;padding:8px;font-weight:bold">CONSTANCIA ANULADA — ${esc(k.motivoAnulacion ?? "")}</p>` : ""}
<h1>Constancia interna de retención de ISR</h1><table>${fila("Número", k.numero)}${fila("Documento de origen", k.documento)}${fila("Proveedor (id)", String(k.proveedorId))}${fila("Fecha del documento", k.fechaDocumento)}${fila("Base", k.base)}${fila("Porcentaje retenido", `${k.porcentaje} %`)}${fila("Monto retenido", k.monto)}${fila("Regla aplicada por Cuentas por pagar", k.regla)}${fila("Estado", k.estado)}${fila("Huella de integridad", String(r[0].huella))}</table>
<p>Los importes se copian de la retención registrada en Cuentas por pagar; este documento no recalcula ni genera otra retención ni asiento contable.</p></body></html>`;
    return { numero: k.numero, html };
  });
}
