import { createHash } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes } from "./errores";
import { cargarConCuenta } from "./desembolsos";
import { comprobanteEgreso, comprobanteEgresoPdf, type ComprobanteEgreso } from "./comprobante-egreso";
import { conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * Reimpresión CONTROLADA del comprobante de egreso (MIL-ACEL-16 E; laboratorio). La reimpresión conserva el voucher original y deja un registro inmutable
 * (usuario, fecha, motivo, secuencia, huella del original); NO crea egreso, evento contable, asiento, correlativo ni voucher nuevo. Solo existe voucher desde AUTORIZADO.
 * Orden de bloqueos: empresa → entidad → cuenta bancaria → desembolso → registro de reimpresión (la secuencia se serializa por el bloqueo del desembolso).
 */
export type Reimpresion = { id: number; secuencia: number; desembolsoId: number; numeroVoucher: string; huellaOriginal: string; motivo: string; usuarioId: number; en: string };
const fila = (r: RowDataPacket): Reimpresion => ({ id: Number(r.id), secuencia: Number(r.secuencia), desembolsoId: Number(r.desembolso_id), numeroVoucher: String(r.numero_voucher), huellaOriginal: String(r.huella_original), motivo: String(r.motivo), usuarioId: Number(r.usuario_id), en: String(r.en) });
const COLS = "id, secuencia, desembolso_id, numero_voucher, huella_original, motivo, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS en";

/** Identidad del comprobante ORIGINAL: depende solo de los datos con que se autorizó (no del estado posterior). */
export const huellaOriginalComprobante = (a: AmbitoTes, r: RowDataPacket) => createHash("sha256").update(JSON.stringify([a.empresaId, a.entidadId, Number(r.id), r.numero_voucher, String(r.monto), r.moneda, r.fecha_documento, r.beneficiario_tipo, r.beneficiario_ref ?? null, r.beneficiario_nombre, r.concepto, Number(r.cuenta_bancaria_id)])).digest("hex");

export async function reimprimirComprobante(a: AmbitoTes, actor: ActorTes, desembolsoId: number, d: Record<string, unknown>): Promise<{ reimpresion: Reimpresion; comprobante: ComprobanteEgreso }> {
  const id = entero(desembolsoId, "Desembolso"), motivo = texto(d.motivo, "Motivo", 300)!.replace(/\s+/g, " ");
  if (motivo.length < 5) throw new ErrorTes("El motivo de la reimpresión debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  const reimpresion = await conTxTes(a, actor, async c => {
    const r = await cargarConCuenta(c, a, id);
    if (!r.numero_voucher) throw new ErrorTes("El desembolso aún no tiene voucher (se asigna al autorizar): no hay comprobante que reimprimir.", 409, "SIN_VOUCHER");
    const [s] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(secuencia),0)+1 AS n FROM tes_comprobante_reimpresiones_lab WHERE empresa_id=? AND entidad_id=? AND desembolso_id=?", [a.empresaId, a.entidadId, id]);
    const [ins] = await c.execute<ResultSetHeader>("INSERT INTO tes_comprobante_reimpresiones_lab (empresa_id, entidad_id, desembolso_id, secuencia, numero_voucher, huella_original, motivo, usuario_id) VALUES (?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, id, Number(s[0].n), r.numero_voucher, huellaOriginalComprobante(a, r), motivo, actor.id]);
    const [x] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_comprobante_reimpresiones_lab WHERE id=?`, [ins.insertId]);
    return fila(x[0]);
  });
  return { reimpresion, comprobante: await comprobanteEgreso(a, id) };
}

export async function listarReimpresiones(a: AmbitoTes, desembolsoId: number): Promise<Reimpresion[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_comprobante_reimpresiones_lab WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? ORDER BY secuencia`, [a.empresaId, a.entidadId, entero(desembolsoId, "Desembolso")]);
  return rows.map(fila);
}

/** PDF de la reimpresión: el MISMO comprobante original (mismo voucher y datos) con el sello «REIMPRESIÓN n», motivo, usuario, fecha y huella del original. */
export const reimpresionPdf = (c: ComprobanteEgreso, r: Reimpresion, todas: readonly Reimpresion[] = []): Promise<Buffer> => comprobanteEgresoPdf(c, r, todas);
