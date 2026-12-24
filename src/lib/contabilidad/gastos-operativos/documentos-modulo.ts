/**
 * MIL-ACEL-CIERRE-05 P1-B — documento económico mínimo de Reciclaje y Tarimas (SOLO laboratorio). Reutiliza los lotes/órdenes EXISTENTES (mod_reciclaje_lotes, mod_tarimas_ordenes), que no tienen importe:
 * el documento los referencia (debe existir en la empresa), lo PROPONE una persona y lo AUTORIZA otra (aprobación B1), con importe acreditado e inmutable. Habilita el origen RECICLAJE_LOTE / TARIMAS_ORDEN
 * de gastos operativos (que además exige asociación autorizada a la entidad fiscal). No define costeo, precios ni política: el importe es el que el negocio capturó y autorizó.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { importe2 } from "@/lib/contabilidad/operaciones/operaciones";

export class ErrorDocMod extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorDocMod(m, c, s);
export const MODULOS_DOC = { RECICLAJE: { tabla: "mod_reciclaje_lotes", origen: "RECICLAJE_LOTE" }, TARIMAS: { tabla: "mod_tarimas_ordenes", origen: "TARIMAS_ORDEN" } } as const;
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const s = String(v ?? "").trim(); if (s.length < min || s.length > max) throw err(`${campo}: entre ${min} y ${max} caracteres.`, "CAMPO_INVALIDO", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400); return s; };
const modulo = (v: unknown) => { const m = String(v ?? ""); if (m !== "RECICLAJE" && m !== "TARIMAS") throw err("Módulo: RECICLAJE o TARIMAS.", "CAMPO_INVALIDO", 400); return m; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };

const COLS = "id, modulo, origen_id, CAST(monto AS CHAR) monto, concepto, estado, creado_por, autorizado_por";
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), modulo: String(x.modulo), origenTipo: x.modulo === "RECICLAJE" ? "RECICLAJE_LOTE" : "TARIMAS_ORDEN", origenId: Number(x.origen_id), monto: String(x.monto), concepto: String(x.concepto), estado: String(x.estado), creadoPor: Number(x.creado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por) });

export async function proponerDocumentoModuloLab(empresaId: number, ambito: AmbitoContable, x: { modulo?: unknown; origenId?: unknown; monto?: unknown; concepto?: unknown; clave?: unknown }) {
  const mod = modulo(x.modulo) as keyof typeof MODULOS_DOC, origenId = entero(x.origenId, "origenId"), monto = importe2(x.monto, "Monto"), concepto = texto(x.concepto, "Concepto", 200, 3), cl = clave(x.clave);
  if (new Decimal(monto).lte(0)) throw err("El importe debe ser mayor que cero.", "CAMPO_INVALIDO", 400);
  const h = createHash("sha256").update(JSON.stringify({ mod, origenId, monto, concepto })).digest("hex");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_gop_doc_modulo_lab WHERE empresa_id=? AND clave=? FOR UPDATE", [empresaId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { documentoId: Number(pv[0].id), repetido: true }; }
    const [o] = await c.query<RowDataPacket[]>(`SELECT id FROM ${MODULOS_DOC[mod].tabla} WHERE empresa_id=? AND id=? LOCK IN SHARE MODE`, [empresaId, origenId]);
    if (!o[0]) throw err(`El ${mod === "RECICLAJE" ? "lote" : "la orden"} no existe en esta empresa.`, "ORIGEN_NO_ENCONTRADO", 404);
    try {
      const [r] = await c.execute("INSERT INTO cont_gop_doc_modulo_lab (empresa_id, modulo, origen_id, monto, concepto, creado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?)", [empresaId, mod, origenId, monto, concepto, ambito.usuarioId, cl, h]);
      return { documentoId: Number((r as { insertId: number }).insertId), repetido: false, estado: "PROPUESTO" };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("El lote/orden ya tiene un documento económico vigente.", "DOCUMENTO_DUPLICADO"); throw e; }
  });
}

export async function resolverDocumentoModuloLab(empresaId: number, ambito: AmbitoContable, x: { documentoId?: unknown; decision?: unknown; motivo?: unknown }) {
  const id = entero(x.documentoId, "documentoId"), decision = String(x.decision ?? "");
  if (decision !== "AUTORIZAR" && decision !== "ANULAR") throw err("Decisión: AUTORIZAR o ANULAR.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_doc_modulo_lab WHERE empresa_id=? AND id=? FOR UPDATE`, [empresaId, id]);
    if (!r[0]) throw err("Documento no encontrado en esta empresa.", "DOCUMENTO_NO_ENCONTRADO", 404);
    const d = mapa(r[0]);
    if (decision === "AUTORIZAR") {
      if (d.estado === "AUTORIZADO") return { documentoId: id, estado: "AUTORIZADO", repetido: true };
      if (d.estado !== "PROPUESTO") throw err(`El documento está ${d.estado}.`, "ESTADO_INVALIDO");
      if (d.creadoPor === ambito.usuarioId) throw err("Quien propone el documento no lo autoriza (segregación).", "SEGREGACION_FUNCIONES", 403);
      await c.execute("UPDATE cont_gop_doc_modulo_lab SET estado='AUTORIZADO', autorizado_por=?, autorizado_en=NOW(3) WHERE empresa_id=? AND id=?", [ambito.usuarioId, empresaId, id]);
      return { documentoId: id, estado: "AUTORIZADO", repetido: false };
    }
    const motivo = texto(x.motivo, "Motivo", 300, 5);
    if (d.estado === "ANULADO") return { documentoId: id, estado: "ANULADO", repetido: true };
    const [uso] = await c.query<RowDataPacket[]>("SELECT id FROM cont_gop_operacion_lab WHERE empresa_id=? AND origen_tipo=? AND origen_id=? AND estado NOT IN ('RECHAZADA','ANULADA','REVERSADA') LIMIT 1", [empresaId, d.origenTipo, d.origenId]).catch(() => [[]] as unknown as [RowDataPacket[]]);
    if (uso[0]) throw err("El documento está en uso por una operación de gastos operativos: reviértela antes de anularlo.", "DOCUMENTO_EN_USO");
    await c.execute("UPDATE cont_gop_doc_modulo_lab SET estado='ANULADO', anulado_por=?, motivo_anulacion=? WHERE empresa_id=? AND id=?", [ambito.usuarioId, motivo, empresaId, id]);
    return { documentoId: id, estado: "ANULADO", repetido: false };
  });
}

export async function listarDocumentosModuloLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const p = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!p.permitido) throw err("El usuario no tiene acceso a esta entidad.", "SIN_ACCESO", 403);
    await labTx(c);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_doc_modulo_lab WHERE empresa_id=? ORDER BY id DESC LIMIT 200`, [empresaId]);
    return r.map(mapa);
  });
}
