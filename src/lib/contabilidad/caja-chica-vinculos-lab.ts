/**
 * MIL-CONSOL-15B D (J01/J05/J04, SOLO laboratorio): trazabilidad REFERENCIAL del origen de un fondo de caja chica y consulta financiera informativa.
 * - Vincula un fondo con una solicitud de fondos de TMS (Autorizada/Liquidada) o con un desembolso de Tesorería (AUTORIZADO/EMITIDO/LIQUIDADO) de la MISMA empresa
 *   (y entidad, en el caso del desembolso). Un origen vigente respalda a UN solo fondo. No mueve dinero ni crea desembolsos/anticipos: no hay efecto contable.
 * - La conciliación es INFORMATIVA: compara lo entregado al fondo (apertura + reposiciones netas de reversos) con lo respaldado por los orígenes vinculados; NO asume que
 *   la caja coincida con el saldo bancario y NO ajusta diferencias (de arqueo tampoco: solo se consultan).
 */
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorCajaVinculo extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorCajaVinculo(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min: number) => { const t = String(v ?? "").trim(); if (t.length < min || t.length > max) throw err(`${campo} inválido (${min} a ${max} caracteres).`, "CAMPO_INVALIDO", 400); return t; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403); };
export const TIPOS_VINCULO = ["SOLICITUD_FONDO", "DESEMBOLSO_TESORERIA"] as const;

export async function vincularOrigenCajaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const fondoId = entero(x.fondoId, "fondoId"), tipo = String(x.tipo ?? ""), origenId = entero(x.origenId, "origenId"), clave = texto(x.clave, "clave", 60, 8), nota = x.nota == null || x.nota === "" ? null : texto(x.nota, "nota", 200, 3);
  if (!(TIPOS_VINCULO as readonly string[]).includes(tipo)) throw err("Tipo de origen inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [f] = await c.query<RowDataPacket[]>("SELECT id, estado FROM cont_caja_fondo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, fondoId]);
    if (!f[0]) throw err("Fondo no encontrado en esta entidad.", "FONDO_NO_ENCONTRADO", 404);
    if (String(f[0].estado) !== "ABIERTO") throw err("El fondo está cerrado.", "FONDO_CERRADO");
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, fondo_id, tipo, origen_id FROM cont_caja_vinculo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? AND clave=? FOR UPDATE", [e, ambito.entidadId, fondoId, clave]);
    if (previa[0]) { if (String(previa[0].tipo) !== tipo || Number(previa[0].origen_id) !== origenId) throw err("La clave ya se usó con otro origen.", "CLAVE_REUTILIZADA"); return { vinculoId: Number(previa[0].id), repetido: true }; }
    let monto: Decimal;
    if (tipo === "SOLICITUD_FONDO") {
      const [s] = await c.query<RowDataPacket[]>("SELECT total, estado, entidad_requirente_id FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=? FOR UPDATE", [e, origenId]);
      if (!s[0]) throw err("La solicitud de fondos no existe en esta empresa.", "ORIGEN_NO_ENCONTRADO", 404);
      if (!["Autorizada", "Liquidada"].includes(String(s[0].estado))) throw err("La solicitud de fondos debe estar Autorizada o Liquidada.", "ORIGEN_NO_VALIDO");
      if (s[0].entidad_requirente_id != null && Number(s[0].entidad_requirente_id) !== ambito.entidadId) throw err("La solicitud pertenece a otra entidad requirente.", "ORIGEN_OTRA_ENTIDAD", 403);
      monto = new Decimal(String(s[0].total));
    } else {
      const [d] = await c.query<RowDataPacket[]>("SELECT monto, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, origenId]);
      if (!d[0]) throw err("El desembolso no existe en esta entidad.", "ORIGEN_NO_ENCONTRADO", 404);
      if (!["AUTORIZADO", "EMITIDO", "LIQUIDADO"].includes(String(d[0].estado))) throw err("El desembolso debe estar autorizado, emitido o liquidado.", "ORIGEN_NO_VALIDO");
      monto = new Decimal(String(d[0].monto));
    }
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_caja_vinculo_lab (empresa_id, entidad_id, fondo_id, tipo, origen_id, monto_ref, nota, clave, creado_por) VALUES (?,?,?,?,?,?,?,?,?)", [e, ambito.entidadId, fondoId, tipo, origenId, monto.toFixed(2), nota, clave, ambito.usuarioId]);
      await registrarAuditoriaTx(c, { empresaId: e, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "caja_vinculo", detalle: JSON.stringify({ entidadId: ambito.entidadId, fondoId, tipo, origenId }) });
      return { vinculoId: Number(r.insertId), repetido: false };
    } catch (k) { if ((k as { code?: string }).code === "ER_DUP_ENTRY") throw err("Ese origen ya respalda a otro fondo vigente (no se duplica).", "ORIGEN_YA_VINCULADO"); throw k; }
  });
}

export async function desvincularOrigenCajaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.vinculoId, "vinculoId"), motivo = texto(x.motivo, "motivo", 200, 5);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [v] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_caja_vinculo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!v[0]) throw err("Vínculo no encontrado.", "VINCULO_NO_ENCONTRADO", 404);
    if (String(v[0].estado) !== "VIGENTE") throw err("El vínculo ya está anulado.", "YA_ANULADO");
    await c.execute("UPDATE cont_caja_vinculo_lab SET estado='ANULADO', anulado_por=?, anulado_en=NOW(3), motivo_anulacion=? WHERE id=?", [ambito.usuarioId, motivo, id]);
    return { vinculoId: id, estado: "ANULADO" as const };
  });
}

/** Consulta financiera informativa por fondo (solo lectura). */
export async function consultaFinancieraCajaLab(e: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId: e, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [fs] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre, monto_autorizado, estado FROM cont_caja_fondo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [e, ambito.entidadId]);
    const fondos = [];
    for (const f of fs) {
      const id = Number(f.id);
      // Entregado al fondo = apertura + reposiciones, neto de reversos de esos mismos movimientos. Utilizado = gastos (netos de reversos). Anticipos: entregado y liquidado (comprobado + devuelto).
      const [t] = await c.query<RowDataPacket[]>(`SELECT
          COALESCE(SUM(CASE WHEN m.tipo IN ('APERTURA','REPOSICION') THEN m.monto WHEN m.tipo='REVERSO' AND o.tipo IN ('APERTURA','REPOSICION') THEN -m.monto ELSE 0 END),0) entregado,
          COALESCE(SUM(CASE WHEN m.tipo='GASTO' THEN m.monto WHEN m.tipo='REVERSO' AND o.tipo='GASTO' THEN -m.monto ELSE 0 END),0) utilizado
        FROM cont_caja_mov_lab m LEFT JOIN cont_caja_mov_lab o ON o.id=m.reverso_de WHERE m.empresa_id=? AND m.entidad_id=? AND m.fondo_id=?`, [e, ambito.entidadId, id]);
      const [an] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) ant, COALESCE(SUM(CASE WHEN estado='LIQUIDADO' THEN comprobado+devuelto ELSE 0 END),0) liq, COALESCE(SUM(CASE WHEN estado='ENTREGADO' THEN monto ELSE 0 END),0) pend FROM cont_caja_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=?", [e, ambito.entidadId, id]);
      const [vs] = await c.query<RowDataPacket[]>("SELECT id, tipo, origen_id, monto_ref, nota FROM cont_caja_vinculo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? AND estado='VIGENTE' ORDER BY id", [e, ambito.entidadId, id]);
      const [aq] = await c.query<RowDataPacket[]>("SELECT id, diferencia, resultado, observacion, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_caja_arqueo_lab WHERE empresa_id=? AND entidad_id=? AND fondo_id=? AND resultado<>'CUADRA' ORDER BY id", [e, ambito.entidadId, id]);
      const entregado = new Decimal(String(t[0].entregado)), respaldado = vs.reduce((a, v) => a.plus(String(v.monto_ref)), new Decimal(0));
      fondos.push({ id, codigo: String(f.codigo), nombre: String(f.nombre), estado: String(f.estado), autorizado: new Decimal(String(f.monto_autorizado)).toFixed(2), entregado: entregado.toFixed(2), utilizado: new Decimal(String(t[0].utilizado)).toFixed(2),
        anticipado: new Decimal(String(an[0].ant)).toFixed(2), liquidado: new Decimal(String(an[0].liq)).toFixed(2), anticiposPendientes: new Decimal(String(an[0].pend)).toFixed(2),
        respaldado: respaldado.toFixed(2), diferenciaInformativa: entregado.minus(respaldado).toFixed(2),
        correspondencia: vs.length === 0 ? "SIN_ORIGEN_FINANCIERO" : entregado.gt(respaldado) ? "ENTREGADO_SUPERA_RESPALDO" : "RESPALDADO",
        origenes: vs.map(v => ({ id: Number(v.id), tipo: String(v.tipo), origenId: Number(v.origen_id), monto: new Decimal(String(v.monto_ref)).toFixed(2), nota: v.nota })),
        diferenciasArqueo: aq.map(r => ({ id: Number(r.id), diferencia: new Decimal(String(r.diferencia)).toFixed(2), resultado: String(r.resultado), observacion: r.observacion, creado: String(r.creado) })) });
    }
    return { fondos, sinCorrespondencia: fondos.filter(f => f.correspondencia !== "RESPALDADO").map(f => f.id),
      aviso: "Consulta informativa de laboratorio: no asume que la caja coincida con el saldo bancario, no genera desembolsos ni anticipos y no contabiliza diferencias de arqueo." };
  });
}
