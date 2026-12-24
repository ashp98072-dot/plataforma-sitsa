/**
 * MIL-ACEL-CIERRE-03 P1-C (O06) — SOLO laboratorio: expediente administrativo de obligaciones fiscales por entidad.
 * Tipos configurables, período, responsable (con acceso a la empresa y B1), vencimiento CAPTURADO por el usuario, estado, soportes, evidencia de revisión, referencias de presentación/pago, historial y consulta pendiente.
 * NO presenta nada ante la SAT, NO paga y NO contabiliza; no inventa calendarios, tasas ni reglas. Se informa el estado del período contable (cierre) existente como contexto.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorObl extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorObl(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const s = String(v ?? "").trim(); if (s.length < min || s.length > max) throw err(`${campo}: entre ${min} y ${max} caracteres.`, "CAMPO_INVALIDO", 400); return s; };
const fecha = (v: unknown) => { const s = String(v ?? ""); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw err("La fecha de vencimiento debe capturarse (AAAA-MM-DD).", "CAMPO_INVALIDO", 400); return s; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, d: unknown) => c.execute("INSERT INTO cont_obl_hist_lab (empresa_id, entidad_id, expediente_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?)", [e, ent, id, accion, u, d == null ? null : JSON.stringify(d).slice(0, 1500)]);
async function responsableValido(c: PoolConnection, e: number, ent: number, id: number) {
  const [u] = await c.query<RowDataPacket[]>("SELECT u.id FROM usuarios u JOIN usuario_empresa ue ON ue.usuario_id=u.id AND ue.empresa_id=? WHERE u.id=?", [e, id]);
  if (!u[0]) throw err("El responsable no existe o no pertenece a la empresa.", "RESPONSABLE_SIN_ACCESO", 403);
  const r = await autorizarFiscalB1Tx(c, { usuarioId: id, empresaId: e, entidadId: ent, accion: "consulta" }); if (!r.permitido) throw err("El responsable no tiene acceso fiscal a esta entidad.", "RESPONSABLE_SIN_ACCESO", 403);
}

export async function crearTipoOblLab(empresaId: number, ambito: AmbitoContable, x: { codigo?: unknown; nombre?: unknown }) {
  const codigo = texto(x.codigo, "Código", 30, 2).toUpperCase(); if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(codigo)) throw err("Código: letras mayúsculas, dígitos y guion bajo.", "CAMPO_INVALIDO", 400); const nombre = texto(x.nombre, "Nombre", 80);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    try { const [r] = await c.execute("INSERT INTO cont_obl_tipo_lab (empresa_id, entidad_id, codigo, nombre, creado_por) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, ambito.usuarioId]); return { tipoId: Number((r as { insertId: number }).insertId), codigo }; }
    catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe un tipo con ese código.", "CODIGO_DUPLICADO"); throw e; }
  });
}

export async function crearExpedienteOblLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const tipoId = entero(x.tipoId, "tipoId"), periodo = String(x.periodo ?? ""), resp = entero(x.responsableId, "responsableId"), venc = fecha(x.fechaVencimiento);
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(periodo)) throw err("Período inválido (AAAA-MM).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [t] = await c.query<RowDataPacket[]>("SELECT activo FROM cont_obl_tipo_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, tipoId]);
    if (!t[0]) throw err("Tipo de obligación no encontrado en esta entidad.", "TIPO_NO_ENCONTRADO", 404); if (Number(t[0].activo) !== 1) throw err("El tipo está inactivo.", "TIPO_INACTIVO");
    await responsableValido(c, empresaId, ambito.entidadId, resp);
    try { const [r] = await c.execute("INSERT INTO cont_obl_expediente_lab (empresa_id, entidad_id, tipo_id, periodo, responsable_id, fecha_vencimiento, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipoId, periodo, resp, venc, ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, id, "CREAR", ambito.usuarioId, { tipoId, periodo, resp, venc }); return { expedienteId: id, estado: "PENDIENTE", version: 1 };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe el expediente de ese tipo y período.", "EXPEDIENTE_DUPLICADO"); throw e; }
  });
}

export async function agregarDocumentoOblLab(empresaId: number, ambito: AmbitoContable, x: { expedienteId?: unknown; clase?: unknown; descripcion?: unknown; referencia?: unknown }) {
  const id = entero(x.expedienteId, "expedienteId"), clase = String(x.clase ?? ""); if (clase !== "SOPORTE" && clase !== "REVISION") throw err("Clase inválida (SOPORTE o REVISION).", "CAMPO_INVALIDO", 400);
  const desc = texto(x.descripcion, "Descripción", 200), ref = texto(x.referencia, "Referencia", 120);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [e] = await c.query<RowDataPacket[]>("SELECT estado, creado_por FROM cont_obl_expediente_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!e[0]) throw err("Expediente no encontrado en esta entidad.", "EXPEDIENTE_NO_ENCONTRADO", 404); if (e[0].estado === "PAGADA") throw err("El expediente está cerrado.", "ESTADO_INVALIDO");
    const [r] = await c.execute("INSERT INTO cont_obl_doc_lab (empresa_id, entidad_id, expediente_id, clase, descripcion, referencia, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, id, clase, desc, ref, ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, id, clase === "SOPORTE" ? "AGREGAR_SOPORTE" : "AGREGAR_REVISION", ambito.usuarioId, { ref }); return { documentoId: Number((r as { insertId: number }).insertId) };
  });
}

const SIGUIENTE: Record<string, string> = { PENDIENTE: "EN_REVISION", EN_REVISION: "PRESENTADA", PRESENTADA: "PAGADA" };
/** Avanza el estado administrativo con versión optimista. Presentación y pago son solo REFERENCIAS capturadas (no se presenta ni se paga nada). */
export async function avanzarExpedienteOblLab(empresaId: number, ambito: AmbitoContable, x: { expedienteId?: unknown; version?: unknown; refPresentacion?: unknown; refPago?: unknown }) {
  const id = entero(x.expedienteId, "expedienteId"), version = entero(x.version, "version");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [e] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_obl_expediente_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!e[0]) throw err("Expediente no encontrado en esta entidad.", "EXPEDIENTE_NO_ENCONTRADO", 404);
    if (Number(e[0].version) !== version) throw err("El expediente cambió: recarga.", "VERSION_DESACTUALIZADA");
    const sig = SIGUIENTE[String(e[0].estado)]; if (!sig) throw err("El expediente ya está en su estado final.", "ESTADO_INVALIDO");
    const [d] = await c.query<RowDataPacket[]>("SELECT clase, COUNT(*) n FROM cont_obl_doc_lab WHERE empresa_id=? AND entidad_id=? AND expediente_id=? GROUP BY clase", [empresaId, ambito.entidadId, id]);
    const n = (k: string) => Number(d.find(r => r.clase === k)?.n ?? 0);
    let refP: string | null = null, refG: string | null = null;
    if (sig === "EN_REVISION" && n("SOPORTE") < 1) throw err("Se requiere al menos un documento de soporte para pasar a revisión.", "FALTA_SOPORTE");
    if (sig === "PRESENTADA") { if (n("REVISION") < 1) throw err("Se requiere evidencia de revisión para registrar la presentación.", "FALTA_EVIDENCIA_REVISION"); refP = texto(x.refPresentacion, "Referencia de presentación", 80); }
    if (sig === "PAGADA") refG = texto(x.refPago, "Referencia de pago", 80);
    await c.execute("UPDATE cont_obl_expediente_lab SET estado=?, ref_presentacion=COALESCE(?, ref_presentacion), ref_pago=COALESCE(?, ref_pago), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [sig, refP, refG, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, id, `A_${sig}`, ambito.usuarioId, { refP, refG }); return { expedienteId: id, estado: sig, version: version + 1 };
  });
}

export async function consultaPendienteOblLab(empresaId: number, ambito: AmbitoContable, x: { expedienteId?: unknown; consulta?: unknown }) {
  const id = entero(x.expedienteId, "expedienteId"), q = x.consulta == null || String(x.consulta).trim() === "" ? null : texto(x.consulta, "Consulta", 500);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [e] = await c.query<RowDataPacket[]>("SELECT id FROM cont_obl_expediente_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]); if (!e[0]) throw err("Expediente no encontrado en esta entidad.", "EXPEDIENTE_NO_ENCONTRADO", 404);
    await c.execute("UPDATE cont_obl_expediente_lab SET consulta_pendiente=? WHERE empresa_id=? AND entidad_id=? AND id=?", [q, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, id, q ? "CONSULTA_ABIERTA" : "CONSULTA_RESUELTA", ambito.usuarioId, { q }); return { expedienteId: id, consultaPendiente: q };
  });
}

export async function listarOblLab(empresaId: number, ambito: AmbitoContable, hoy: string) {
  return conTx(async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); await labTx(c);
    const [t] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre, activo FROM cont_obl_tipo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY codigo", [empresaId, ambito.entidadId]);
    const [x] = await c.query<RowDataPacket[]>(`SELECT x.id, x.tipo_id, t.codigo, x.periodo, x.responsable_id, DATE_FORMAT(x.fecha_vencimiento,'%Y-%m-%d') venc, x.estado, x.ref_presentacion, x.ref_pago, x.consulta_pendiente, x.version,
        (SELECT p.estado FROM cont_periodos p WHERE p.empresa_id=x.empresa_id AND p.entidad_id=x.entidad_id AND p.codigo=x.periodo LIMIT 1) estado_periodo,
        (SELECT COUNT(*) FROM cont_obl_doc_lab d WHERE d.empresa_id=x.empresa_id AND d.entidad_id=x.entidad_id AND d.expediente_id=x.id AND d.clase='SOPORTE') soportes,
        (SELECT COUNT(*) FROM cont_obl_doc_lab d WHERE d.empresa_id=x.empresa_id AND d.entidad_id=x.entidad_id AND d.expediente_id=x.id AND d.clase='REVISION') revisiones
      FROM cont_obl_expediente_lab x JOIN cont_obl_tipo_lab t ON t.empresa_id=x.empresa_id AND t.entidad_id=x.entidad_id AND t.id=x.tipo_id WHERE x.empresa_id=? AND x.entidad_id=? ORDER BY x.fecha_vencimiento, x.id LIMIT 500`, [empresaId, ambito.entidadId]);
    const [h] = await c.query<RowDataPacket[]>("SELECT expediente_id, accion, usuario_id, creado_en FROM cont_obl_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return { aviso: "Laboratorio administrativo: no presenta ante la SAT, no paga ni genera asientos. Los vencimientos los captura el usuario; el sistema no define calendarios ni reglas fiscales.",
      tipos: t.map(y => ({ id: Number(y.id), codigo: String(y.codigo), nombre: String(y.nombre), activo: Number(y.activo) === 1 })),
      expedientes: x.map(y => ({ id: Number(y.id), tipoId: Number(y.tipo_id), tipo: String(y.codigo), periodo: String(y.periodo), responsableId: Number(y.responsable_id), fechaVencimiento: String(y.venc), estado: String(y.estado), vencido: y.estado !== "PAGADA" && y.estado !== "PRESENTADA" && String(y.venc) < hoy, refPresentacion: y.ref_presentacion ?? null, refPago: y.ref_pago ?? null, consultaPendiente: y.consulta_pendiente ?? null, version: Number(y.version), estadoPeriodoContable: y.estado_periodo ?? null, soportes: Number(y.soportes), revisiones: Number(y.revisiones) })),
      historial: h.map(y => ({ expedienteId: Number(y.expediente_id), accion: String(y.accion), usuarioId: Number(y.usuario_id), creadoEn: String(y.creado_en) })) };
  });
}

/** MIL-ACEL-CIERRE-04 (O06): exportación CSV del expediente administrativo (solo lectura; neutraliza fórmulas de hoja de cálculo). */
const celdaCsv = (v: unknown) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function csvOblLab(l: Awaited<ReturnType<typeof listarOblLab>>): string {
  const cab = ["Expediente", "Tipo", "Período", "Responsable", "Vencimiento", "Estado", "Vencido", "Referencia de presentación", "Referencia de pago", "Soportes", "Revisiones", "Estado del período contable", "Consulta pendiente"];
  const f = l.expedientes.map(x => [x.id, x.tipo, x.periodo, x.responsableId, x.fechaVencimiento, x.estado, x.vencido ? "Sí" : "No", x.refPresentacion, x.refPago, x.soportes, x.revisiones, x.estadoPeriodoContable, x.consultaPendiente]);
  return `\uFEFF# ${l.aviso}\r\n${[cab, ...f].map(r => r.map(celdaCsv).join(",")).join("\r\n")}\r\n`;
}
