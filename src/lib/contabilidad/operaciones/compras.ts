/**
 * Trazabilidad contable del recorrido de COMPRAS (MIL-ACEL-10 §1, laboratorio): solicitud → compra autorizada → recepción → documento del proveedor → obligación CxP → contabilización → Tesorería.
 * Es de SOLO LECTURA y reutiliza lo existente (requerimientos, recepción de laboratorio, `cxp_facturas`, `cxp_pago_aplicaciones`, `tes_desembolsos`, `cont_eventos`); NO escribe CxP ni la modifica
 * (Codex) y no duplica la obligación: la etapa de obligación solo muestra el evento CXP_OBLIGACION si el escritor de CxP ya lo registró. Cada etapa indica su estado y su evidencia.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones } from "./operaciones";

export type Etapa = { etapa: string; clase: "ADMINISTRATIVO" | "RESERVA" | "ECONOMICO" | "OBLIGACION_CXP" | "EFECTIVO_TESORERIA"; estado: "COMPLETA" | "PENDIENTE" | "NO_DISPONIBLE" | "OMITIDA"; detalle: string; evidencia: Record<string, string | number | null> };
const tolera = async <T>(f: () => Promise<T>, vacio: T): Promise<T> => { try { return await f(); } catch (e) { const c = (e as { code?: string }).code; if (c === "ER_NO_SUCH_TABLE" || c === "ER_BAD_FIELD_ERROR") return vacio; throw e; } };

export async function trazabilidadCompra(empresaId: number, ambito: AmbitoContable, lineaIn: unknown) {
  const lineaId = Number(lineaIn);
  if (!Number.isSafeInteger(lineaId) || lineaId < 1) throw new ErrorOperaciones("Línea inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async (c: PoolConnection) => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [l] = await c.query<RowDataPacket[]>(`SELECT l.id, l.requerimiento_id req, l.proveedor_id, l.serie_factura, l.numero_factura, l.total, r.codigo, r.estado, r.entidad_requirente_id ent,
        DATE_FORMAT(r.fecha_requerimiento,'%Y-%m-%d') fr, DATE_FORMAT(r.autorizado_en,'%Y-%m-%d') fa
      FROM compras_requerimiento_lineas l JOIN compras_requerimientos r ON r.empresa_id=l.empresa_id AND r.id=l.requerimiento_id WHERE l.empresa_id=? AND l.id=?`, [empresaId, lineaId]);
    // Línea inexistente o de otra entidad: misma respuesta (no se revela si existe).
    if (!l.length || (l[0].ent != null && Number(l[0].ent) !== ambito.entidadId)) throw new ErrorOperaciones("Línea de compra no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    const x = l[0], etapas: Etapa[] = [];
    etapas.push({ etapa: "Solicitud de compra", clase: "ADMINISTRATIVO", estado: "COMPLETA", detalle: `Requerimiento ${x.codigo} (${x.estado}); no genera partida.`, evidencia: { requerimiento: String(x.codigo), fecha: String(x.fr) } });
    const aut = x.estado === "Autorizada";
    etapas.push({ etapa: "Compra autorizada", clase: "RESERVA", estado: aut ? "COMPLETA" : x.estado === "Rechazada" ? "OMITIDA" : "PENDIENTE", detalle: aut ? "Autorizada: reserva administrativa, no implica recepción ni factura." : `Estado ${x.estado}.`, evidencia: { autorizadaEn: x.fa == null ? null : String(x.fa) } });
    const rec = await tolera(async () => (await c.query<RowDataPacket[]>("SELECT tipo, DATE_FORMAT(registrado_en,'%Y-%m-%d') f FROM mil04_eventos_lab WHERE empresa_id=? AND requerimiento_id=? AND linea_id=? ORDER BY id DESC LIMIT 1", [empresaId, x.req, lineaId]))[0], null);
    etapas.push({ etapa: "Recepción", clase: "ECONOMICO", estado: rec === null ? "NO_DISPONIBLE" : rec.length ? "COMPLETA" : "PENDIENTE", detalle: rec === null ? "La recepción de compras no está habilitada en esta base (solo laboratorio)." : rec.length ? `Última recepción: ${rec[0].tipo}.` : "Sin recepción registrada.", evidencia: { tipo: rec?.length ? String(rec[0].tipo) : null, fecha: rec?.length ? String(rec[0].f) : null } });
    const [ca] = await c.query<RowDataPacket[]>("SELECT a.evento_id, e.asiento_id, EXISTS(SELECT 1 FROM cont_eventos r WHERE r.empresa_id=a.empresa_id AND r.entidad_id=a.entidad_id AND r.reverso_de_id=a.evento_id) rev FROM cont_op_atribuciones a JOIN cont_eventos e ON e.id=a.evento_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.tipo_evento='OP_COMPRA_RECEPCION' AND a.origen_tipo='COMPRA_LINEA' AND a.origen_id=?", [empresaId, ambito.entidadId, lineaId]);
    etapas.push({ etapa: "Contabilización de la recepción", clase: "ECONOMICO", estado: ca.length && !Number(ca[0].rev) ? "COMPLETA" : "PENDIENTE", detalle: ca.length ? (Number(ca[0].rev) ? "Hecho reversado." : "Contabilizada contra «recepciones por facturar».") : "Aún no contabilizada.", evidencia: { eventoId: ca.length ? Number(ca[0].evento_id) : null, asientoId: ca.length ? Number(ca[0].asiento_id) : null } });
    const sn = (v: unknown) => String(v ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const fac = await tolera(async () => (await c.query<RowDataPacket[]>("SELECT id, estado_admin, total_documento FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND proveedor_id=? AND serie_norm=? AND numero_norm=? LIMIT 1", [empresaId, ambito.entidadId, x.proveedor_id, sn(x.serie_factura), sn(x.numero_factura)]))[0], null);
    const tieneDoc = x.numero_factura != null && String(x.numero_factura).trim() !== "";
    etapas.push({ etapa: "Documento del proveedor", clase: "OBLIGACION_CXP", estado: fac?.length ? "COMPLETA" : fac === null ? "NO_DISPONIBLE" : "PENDIENTE", detalle: fac?.length ? `Factura registrada en CxP (${fac[0].estado_admin}).` : tieneDoc ? "Factura referenciada en la línea pero no registrada en CxP." : "La línea no trae número de factura.", evidencia: { facturaCxpId: fac?.length ? Number(fac[0].id) : null, total: fac?.length ? String(fac[0].total_documento) : null } });
    const ob = fac?.length ? (await c.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento IN ('CXP_OBLIGACION','CXP_OBLIGACION_DIRECTA','CXP_OBLIGACION_RET','CXP_OBLIGACION_DIRECTA_RET') AND origen_tipo='CXP_FACTURA' AND origen_id=?", [empresaId, ambito.entidadId, fac[0].id]))[0] : [];
    etapas.push({ etapa: "Obligación CxP contabilizada", clase: "OBLIGACION_CXP", estado: ob.length ? "COMPLETA" : "PENDIENTE", detalle: ob.length ? "Obligación contabilizada por CxP (CXP_OBLIGACION)." : "Pendiente: se contabiliza desde CxP (escritor real, contrato MIL-ACEL-10-06); este módulo no la duplica.", evidencia: { eventoId: ob.length ? Number(ob[0].id) : null, asientoId: ob.length ? Number(ob[0].asiento_id) : null } });
    const pg = fac?.length ? await tolera(async () => (await c.query<RowDataPacket[]>("SELECT p.id pago_id, d.id des_id, d.estado FROM cxp_pago_aplicaciones ap JOIN cxp_pagos p ON p.empresa_id=ap.empresa_id AND p.entidad_id=ap.entidad_id AND p.id=ap.pago_id LEFT JOIN tes_desembolsos d ON d.empresa_id=p.empresa_id AND d.entidad_id=p.entidad_id AND d.cxp_pago_id=p.id WHERE ap.empresa_id=? AND ap.entidad_id=? AND ap.factura_id=? ORDER BY p.id DESC LIMIT 1", [empresaId, ambito.entidadId, fac[0].id]))[0], null) : [];
    etapas.push({ etapa: "Tesorería", clase: "EFECTIVO_TESORERIA", estado: pg?.length && pg[0].des_id != null ? "COMPLETA" : pg === null ? "NO_DISPONIBLE" : "PENDIENTE", detalle: pg?.length && pg[0].des_id != null ? `Desembolso ${pg[0].estado}.` : "Sin desembolso vinculado (Tesorería contabiliza TES_DESEMBOLSO_*).", evidencia: { pagoCxpId: pg?.length ? Number(pg[0].pago_id) : null, desembolsoId: pg?.length && pg[0].des_id != null ? Number(pg[0].des_id) : null } });
    return { lineaId, total: String(x.total), etapas, completas: etapas.filter(e => e.estado === "COMPLETA").length, aviso: "Lectura de laboratorio: Autorizada no implica recepción; la obligación CxP la escribe el escritor de CxP y no se duplica aquí." };
  });
}
