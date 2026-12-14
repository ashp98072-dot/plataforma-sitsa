import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes } from "./errores";
import { conTxTes, registrarEvento, type ActorTes, type AmbitoTes } from "./nucleo";

export type PoliticaTes = {
  configurada: boolean; segregacionModo: "ESTRICTA" | "CONFIGURADA"; segundaFirmaDesde: string | null; vigenciaChequeDias: number | null;
  numeracionCheque: "AL_EMITIR" | null; voucherPrefijo: string | null; provisional: boolean;
  /** NULL = Tesorería no contabiliza; LABORATORIO = reglas sintéticas permitidas; PRODUCCION = exige reglas APROBADAS por Contabilidad. */
  contabilizacion: "LABORATORIO" | "PRODUCCION" | null;
};
const SIN_POLITICA: PoliticaTes = { configurada: false, segregacionModo: "ESTRICTA", segundaFirmaDesde: null, vigenciaChequeDias: null, numeracionCheque: null, voucherPrefijo: null, provisional: true, contabilizacion: null };

export async function obtenerPolitica(a: AmbitoTes): Promise<PoliticaTes> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT segregacion_modo, segunda_firma_desde, vigencia_cheque_dias, numeracion_cheque, voucher_prefijo, contabilizacion, politica_provisional FROM tes_politica_entidad WHERE empresa_id=? AND entidad_id=?", [a.empresaId, a.entidadId]);
  if (!rows.length) return SIN_POLITICA;
  const r = rows[0];
  return { configurada: true, segregacionModo: r.segregacion_modo, segundaFirmaDesde: r.segunda_firma_desde == null ? null : String(r.segunda_firma_desde),
    vigenciaChequeDias: r.vigencia_cheque_dias == null ? null : Number(r.vigencia_cheque_dias), numeracionCheque: r.numeracion_cheque, voucherPrefijo: r.voucher_prefijo ?? null, provisional: Number(r.politica_provisional) === 1, contabilizacion: r.contabilizacion ?? null };
}

/** Los valores no enviados quedan en NULL = «no configurado»; las operaciones que dependen de ellos fallan cerradas. */
export async function guardarPolitica(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<PoliticaTes> {
  const modo = d.segregacionModo ?? "ESTRICTA";
  if (modo !== "ESTRICTA" && modo !== "CONFIGURADA") throw new ErrorTes("Modo de segregación inválido.", 400, "CAMPO_INVALIDO");
  const firma = d.segundaFirmaDesde == null || d.segundaFirmaDesde === "" ? null : String(d.segundaFirmaDesde);
  if (firma !== null && !/^\d{1,12}(\.\d{1,2})?$/.test(firma)) throw new ErrorTes("Monto de segunda firma inválido.", 400, "CAMPO_INVALIDO");
  if (firma !== null && Number(firma) <= 0) throw new ErrorTes("Monto de segunda firma inválido.", 400, "CAMPO_INVALIDO");
  const vig = d.vigenciaChequeDias == null || d.vigenciaChequeDias === "" ? null : Number(d.vigenciaChequeDias);
  if (vig !== null && (!Number.isInteger(vig) || vig < 1 || vig > 3650)) throw new ErrorTes("Vigencia de cheque inválida.", 400, "CAMPO_INVALIDO");
  const num = d.numeracionCheque == null || d.numeracionCheque === "" ? null : d.numeracionCheque;
  if (num !== null && num !== "AL_EMITIR") throw new ErrorTes("Política de numeración no soportada.", 400, "CAMPO_INVALIDO");
  const vp = d.voucherPrefijo == null || d.voucherPrefijo === "" ? null : d.voucherPrefijo;
  if (vp !== null && (typeof vp !== "string" || !/^[A-Z0-9-]{1,10}$/.test(vp))) throw new ErrorTes("Prefijo de voucher inválido (A-Z, 0-9 y guion, hasta 10).", 400, "CAMPO_INVALIDO");
  const cont = d.contabilizacion == null || d.contabilizacion === "" ? null : d.contabilizacion;
  if (cont !== null && cont !== "LABORATORIO" && cont !== "PRODUCCION") throw new ErrorTes("Modo de contabilización inválido.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const antes = await obtenerPoliticaTx(c, a);
    await c.query(
      `INSERT INTO tes_politica_entidad (empresa_id, entidad_id, segregacion_modo, segunda_firma_desde, vigencia_cheque_dias, numeracion_cheque, voucher_prefijo, contabilizacion, politica_provisional, actualizado_por)
       VALUES (?,?,?,?,?,?,?,?,1,?) ON DUPLICATE KEY UPDATE segregacion_modo=VALUES(segregacion_modo), segunda_firma_desde=VALUES(segunda_firma_desde),
       vigencia_cheque_dias=VALUES(vigencia_cheque_dias), numeracion_cheque=VALUES(numeracion_cheque), voucher_prefijo=VALUES(voucher_prefijo), contabilizacion=VALUES(contabilizacion), politica_provisional=1, actualizado_por=VALUES(actualizado_por), actualizado_en=CURRENT_TIMESTAMP`,
      [a.empresaId, a.entidadId, modo, firma, vig, num, vp, cont, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "POLITICA", objetoId: a.entidadId, accion: "GUARDAR", detalle: { antes, despues: { modo, firma, vig, num, vp, cont } } });
    return obtenerPoliticaTx(c, a);
  });
}
export async function obtenerPoliticaTx(c: import("mysql2/promise").PoolConnection, a: AmbitoTes): Promise<PoliticaTes> {
  const [rows] = await c.query<RowDataPacket[]>(
    "SELECT segregacion_modo, segunda_firma_desde, vigencia_cheque_dias, numeracion_cheque, voucher_prefijo, contabilizacion, politica_provisional FROM tes_politica_entidad WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [a.empresaId, a.entidadId]);
  if (!rows.length) return SIN_POLITICA;
  const r = rows[0];
  return { configurada: true, segregacionModo: r.segregacion_modo, segundaFirmaDesde: r.segunda_firma_desde == null ? null : String(r.segunda_firma_desde),
    vigenciaChequeDias: r.vigencia_cheque_dias == null ? null : Number(r.vigencia_cheque_dias), numeracionCheque: r.numeracion_cheque, voucherPrefijo: r.voucher_prefijo ?? null, provisional: Number(r.politica_provisional) === 1, contabilizacion: r.contabilizacion ?? null };
}
