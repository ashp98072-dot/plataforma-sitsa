/**
 * MIL-CONSOL-13 (D24, SOLO laboratorio): envío CONTROLADO de documentos con bandeja de salida (outbox) y un proveedor de correo SIMULADO.
 * NO se envía correo real: el proveedor es una función determinista local (sin red). Destinatario explícito, vista previa con el adjunto, historial de intentos,
 * idempotencia por clave, reintento manual acotado, permisos y aislamiento por entidad. Enviar o reenviar no crea facturas, cobros ni asientos.
 * Proveedor simulado: dominio `falla.test` → error TRANSITORIO (reintentable); `rechaza.test` → rechazo PERMANENTE; cualquier otro → aceptado.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { LEYENDA_CONSTANCIA } from "@/lib/contabilidad/constancias-retencion-lab";

export class ErrorEnvio extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const TIPOS_DOC_ENVIO = ["FACT_FACTURA", "CONSTANCIA_RETENCION"] as const;
export type TipoDocEnvio = (typeof TIPOS_DOC_ENVIO)[number];
const err = (m: string, c: string, s = 409) => new ErrorEnvio(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const esc = (t: unknown) => String(t).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, e: number, a: AmbitoContable) => { const b = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,}$/;
const destinatarioOk = (v: unknown) => { const t = String(v ?? "").trim(); if (!t) throw err("Indica el destinatario: no hay destinatario por omisión.", "DESTINATARIO_REQUERIDO", 400); if (t.length > 254 || /[\r\n,;\s]/.test(t) || !EMAIL.test(t)) throw err("El destinatario debe ser UNA dirección de correo válida.", "DESTINATARIO_INVALIDO", 400); return t.toLowerCase(); };
const textoOk = (v: unknown, campo: string, max: number) => { const t = String(v ?? "").trim(); if (!t || t.length > max || /[\r\n]/.test(t)) throw err(`${campo} inválido (1 a ${max} caracteres, una sola línea).`, "CAMPO_INVALIDO", 400); return t; };

/** Proveedor SIMULADO: determinista y local; sin red ni credenciales. */
export function proveedorCorreoSimulado(m: { destinatario: string; asunto: string; adjuntoSha256: string }): { ok: true; id: string } | { ok: false; transitorio: boolean; error: string } {
  const dominio = m.destinatario.split("@")[1] ?? "";
  if (dominio === "falla.test") return { ok: false, transitorio: true, error: "Proveedor simulado: servicio no disponible (transitorio)." };
  if (dominio === "rechaza.test") return { ok: false, transitorio: false, error: "Proveedor simulado: destinatario rechazado (permanente)." };
  return { ok: true, id: `SIM-${createHash("sha256").update(m.destinatario + m.asunto + m.adjuntoSha256).digest("hex").slice(0, 16)}` };
}

/** Adjunto del documento (HTML autocontenido). Lee del documento VIGENTE de la entidad; nunca del cliente. */
async function adjuntoTx(c: PoolConnection, e: number, ent: number, tipo: TipoDocEnvio, id: number) {
  if (tipo === "FACT_FACTURA") {
    const [f] = await c.query<RowDataPacket[]>("SELECT id, numero_factura, cliente_nombre_snapshot, monto_total, moneda, estado_admin FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
    if (!f[0]) throw err("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (f[0].estado_admin !== "Emitida") throw err("Solo se envían facturas EMITIDAS.", "DOCUMENTO_NO_ENVIABLE");
    const nombre = `factura-${f[0].numero_factura ?? f[0].id}.html`;
    return { nombre, html: `<!doctype html><html lang="es"><meta charset="utf-8"><title>${esc(nombre)}</title><body><p><b>Resumen sintético de laboratorio (no es el DTE certificado).</b></p><p>Factura ${esc(f[0].numero_factura ?? f[0].id)} · ${esc(f[0].cliente_nombre_snapshot)} · ${esc(f[0].moneda)} ${Number(f[0].monto_total).toFixed(2)}</p></body></html>` };
  }
  const [k] = await c.query<RowDataPacket[]>("SELECT numero, documento, monto, estado, huella FROM cont_constancia_retencion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
  if (!k[0]) throw err("Constancia no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
  if (k[0].estado !== "EMITIDA") throw err("Solo se envían constancias EMITIDAS.", "DOCUMENTO_NO_ENVIABLE");
  return { nombre: `${k[0].numero}.html`, html: `<!doctype html><html lang="es"><meta charset="utf-8"><title>${esc(k[0].numero)}</title><body><p><b>${esc(LEYENDA_CONSTANCIA)}</b></p><p>${esc(k[0].numero)} · documento ${esc(k[0].documento)} · retenido ${Number(k[0].monto).toFixed(2)} · huella ${esc(k[0].huella)}</p></body></html>` };
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), documentoTipo: String(x.documento_tipo), documentoId: Number(x.documento_id), destinatario: String(x.destinatario), asunto: String(x.asunto), adjunto: String(x.adjunto_nombre), estado: String(x.estado), reintentable: Number(x.reintentable) === 1 && x.estado === "FALLIDO" && Number(x.intentos) < Number(x.max_intentos), intentos: Number(x.intentos), maxIntentos: Number(x.max_intentos), reenvio: Number(x.reenvio) === 1, mensajeId: x.proveedor_msg_id == null ? null : String(x.proveedor_msg_id), ultimoError: x.ultimo_error == null ? null : String(x.ultimo_error), motivoCancelacion: x.motivo_cancelacion == null ? null : String(x.motivo_cancelacion), creadoPor: Number(x.creado_por) });
const COLS = "id, documento_tipo, documento_id, destinatario, asunto, adjunto_nombre, estado, reintentable, intentos, max_intentos, reenvio, proveedor_msg_id, ultimo_error, motivo_cancelacion, creado_por";
const entradaOk = (x: Record<string, unknown>) => { const tipo = String(x.documentoTipo ?? ""); if (!(TIPOS_DOC_ENVIO as readonly string[]).includes(tipo)) throw err("Tipo de documento no enviable.", "CAMPO_INVALIDO", 400); return { tipo: tipo as TipoDocEnvio, id: entero(x.documentoId, "documentoId"), destinatario: destinatarioOk(x.destinatario), asunto: textoOk(x.asunto, "asunto", 200) }; };

/** Vista previa (solo lectura): lo que se enviaría, con el adjunto. No crea nada. */
export async function previsualizarEnvioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const v = entradaOk(x);
  return conTx(async c => { await consultaTx(c, empresaId, ambito); const a = await adjuntoTx(c, empresaId, ambito.entidadId, v.tipo, v.id);
    const [prev] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND destinatario=? AND estado='ENVIADO'", [empresaId, ambito.entidadId, v.tipo, v.id, v.destinatario]);
    return { destinatario: v.destinatario, asunto: v.asunto, adjunto: a.nombre, adjuntoSha256: sha(a.html), cuerpoAdjunto: a.html, yaEnviadoAEsteDestinatario: Number(prev[0].n) > 0, proveedor: "SIMULADO (no se envía correo real)" }; });
}

/** Prepara el envío en la bandeja de salida (PENDIENTE). Idempotente por clave: misma clave y mismo contenido → el mismo envío; mismo clave con otro contenido → 409. */
export async function prepararEnvioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const v = entradaOk(x), clave = String(x.clave ?? ""); if (!/^[A-Za-z0-9_.:-]{8,80}$/.test(clave)) throw err("La clave de idempotencia debe tener entre 8 y 80 caracteres.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const a = await adjuntoTx(c, empresaId, ambito.entidadId, v.tipo, v.id), hAdj = sha(a.html);
    const huella = sha(JSON.stringify([v.tipo, v.id, v.destinatario, v.asunto, hAdj]));
    const [ex] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
    if (ex[0]) { if (ex[0].huella !== huella) throw err("Esa clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { envioId: Number(ex[0].id), repetido: true }; }
    const [prev] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND destinatario=? AND estado IN ('ENVIADO','PENDIENTE')", [empresaId, ambito.entidadId, v.tipo, v.id, v.destinatario]);
    const [r] = await c.execute("INSERT INTO cont_envio_doc_lab (empresa_id, entidad_id, documento_tipo, documento_id, destinatario, asunto, adjunto_nombre, adjunto_sha256, clave, huella, reenvio, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, v.tipo, v.id, v.destinatario, v.asunto, a.nombre, hAdj, clave, huella, Number(prev[0].n) > 0 ? 1 : 0, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "envio_documento_preparar", detalle: JSON.stringify({ entidadId: ambito.entidadId, envioId: Number(r.insertId), documentoTipo: v.tipo, documentoId: v.id }) });
    return { envioId: Number(r.insertId), repetido: false };
  });
}

/** Intenta el envío con el proveedor SIMULADO (también es el reintento manual acotado). Un envío ENVIADO nunca se vuelve a enviar. */
export async function procesarEnvioLab(empresaId: number, ambito: AmbitoContable, x: { envioId: unknown }) {
  const id = entero(x.envioId, "envioId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT * FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    const e = r[0]; if (!e) throw err("Envío no encontrado en esta entidad.", "ENVIO_NO_ENCONTRADO", 404);
    if (e.estado === "ENVIADO") return { envioId: id, estado: "ENVIADO" as const, yaEnviado: true, mensajeId: String(e.proveedor_msg_id) };   // idempotente: no se reenvía
    if (e.estado === "CANCELADO") throw err("El envío está cancelado.", "TRANSICION_INVALIDA");
    if (Number(e.reintentable) !== 1) throw err("El envío fue rechazado de forma permanente: no se reintenta.", "NO_REINTENTABLE");
    if (Number(e.intentos) >= Number(e.max_intentos)) throw err("Se agotaron los intentos del envío.", "INTENTOS_AGOTADOS");
    const a = await adjuntoTx(c, empresaId, ambito.entidadId, e.documento_tipo, Number(e.documento_id));   // el documento debe seguir vigente
    if (sha(a.html) !== e.adjunto_sha256) throw err("El documento cambió desde que se preparó el envío: prepara uno nuevo.", "DOCUMENTO_CAMBIO");
    const n = Number(e.intentos) + 1, res = proveedorCorreoSimulado({ destinatario: String(e.destinatario), asunto: String(e.asunto), adjuntoSha256: String(e.adjunto_sha256) });
    await c.execute("INSERT INTO cont_envio_doc_intento_lab (envio_id, n, resultado, detalle, usuario_id) VALUES (?,?,?,?,?)", [id, n, res.ok ? "OK" : res.transitorio ? "TRANSITORIO" : "PERMANENTE", res.ok ? res.id : res.error, ambito.usuarioId]);
    if (res.ok) await c.execute("UPDATE cont_envio_doc_lab SET estado='ENVIADO', intentos=?, proveedor_msg_id=?, ultimo_error=NULL, enviado_en=NOW(3) WHERE id=?", [n, res.id, id]);
    else await c.execute("UPDATE cont_envio_doc_lab SET estado='FALLIDO', intentos=?, reintentable=?, ultimo_error=? WHERE id=?", [n, res.transitorio ? 1 : 0, res.error, id]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "envio_documento_intento", detalle: JSON.stringify({ entidadId: ambito.entidadId, envioId: id, intento: n, resultado: res.ok ? "OK" : res.transitorio ? "TRANSITORIO" : "PERMANENTE" }) });
    return res.ok ? { envioId: id, estado: "ENVIADO" as const, yaEnviado: false, mensajeId: res.id } : { envioId: id, estado: "FALLIDO" as const, yaEnviado: false, error: res.error, reintentable: res.transitorio && n < Number(e.max_intentos) };
  });
}

export async function cancelarEnvioLab(empresaId: number, ambito: AmbitoContable, x: { envioId: unknown; motivo: unknown }) {
  const id = entero(x.envioId, "envioId"), motivo = String(x.motivo ?? "").trim(); if (motivo.length < 5 || motivo.length > 300) throw err("Indica el motivo (5 a 300 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Envío no encontrado en esta entidad.", "ENVIO_NO_ENCONTRADO", 404);
    if (!["PENDIENTE", "FALLIDO"].includes(r[0].estado)) throw err(`No se puede cancelar un envío ${r[0].estado}.`, "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_envio_doc_lab SET estado='CANCELADO', motivo_cancelacion=? WHERE id=?", [motivo, id]);
    return { envioId: id, estado: "CANCELADO" as const };
  });
}

export async function listarEnviosLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => { await consultaTx(c, empresaId, ambito);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_envio_doc_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 300`, [empresaId, ambito.entidadId]);
    const [h] = await c.query<RowDataPacket[]>("SELECT i.envio_id, i.n, i.resultado, i.detalle, i.usuario_id, i.creado_en FROM cont_envio_doc_intento_lab i JOIN cont_envio_doc_lab e ON e.id=i.envio_id WHERE e.empresa_id=? AND e.entidad_id=? ORDER BY i.id DESC LIMIT 600", [empresaId, ambito.entidadId]);
    return { proveedor: "SIMULADO (no se envía correo real)", envios: r.map(mapa), intentos: h.map(x => ({ envioId: Number(x.envio_id), n: Number(x.n), resultado: String(x.resultado), detalle: x.detalle == null ? null : String(x.detalle), usuarioId: Number(x.usuario_id), en: String(x.creado_en) })) }; });
}
