/**
 * MIL-CONSOL-14 P0-B (A10/D13, SOLO laboratorio): las notas de crédito/débito heredan la regla fiscal versionada del documento ORIGINAL.
 * Contrato (sintético, sin política aprobada por Contabilidad):
 *  - Solo se actúa si la entidad declaró el IVA del tipo como OBLIGATORIO; si no, devuelve null y la nota sigue su camino habitual.
 *  - La regla y versión aplicadas son las que quedaron registradas en el documento original (no las vigentes a la fecha de la nota): una nota ajusta el impuesto ya causado.
 *    Un origen sin regla registrada se rechaza (NOTA_SIN_REGLA_ORIGEN): no se adivina la tasa.
 *  - IVA de la nota = total × IVA_origen / TOTAL_origen, redondeado con el método de la regla; la nota que agota el total del origen toma el IVA restante (sin deriva de centavos).
 *  - Notas de crédito: tope acumulado = total y IVA del origen. Notas de débito: sin tope de negocio definido (igual que el escritor existente).
 *  - Insert-only (cont_nota_iva_lab); la reversión inserta la fila de naturaleza contraria y libera el tope.
 *  - No mueve cartera ni Mayor: el importe bruto sigue siendo el del escritor dueño; este módulo valida y deja el desglose trazable. Debe llamarse dentro de la transacción del escritor.
 */
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { ErrorReglaFiscal, registrarAplicacionReglaTx, type ReglaFiscal, type TipoRegla } from "@/lib/contabilidad/reglas-fiscales-lab";

const MODO = { HALF_UP: Decimal.ROUND_HALF_UP, HALF_EVEN: Decimal.ROUND_HALF_EVEN, DOWN: Decimal.ROUND_DOWN, UP: Decimal.ROUND_UP } as const;
const err = (m: string, c: string, s = 409) => new ErrorReglaFiscal(m, c, s);
const sinTabla = (x: unknown) => (x as { errno?: number })?.errno === 1146 || (x as { code?: string })?.code === "ER_NO_SUCH_TABLE";

export type Naturaleza = "ACREDITA" | "DEBITA" | "REVIERTE_ACREDITA" | "REVIERTE_DEBITA";
export type DesgloseNota = { base: string; iva: string; total: string; reglaId: number; version: number; tasa: string; redondeo: string; repetido: boolean };

export function desglosarProporcional(total: string, totalOrigen: string, ivaOrigen: string, redondeo: keyof typeof MODO): { base: string; iva: string } {
  const t = new Decimal(total), iva = new Decimal(ivaOrigen).mul(t).div(new Decimal(totalOrigen)).toDecimalPlaces(2, MODO[redondeo]);
  return { base: t.minus(iva).toFixed(2), iva: iva.toFixed(2) };
}

export async function reglaExigidaTx(c: PoolConnection, e: number, ent: number, tipo: TipoRegla): Promise<boolean> {
  try { const [x] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND activa=1 LOCK IN SHARE MODE", [e, ent, tipo]); return !!x[0]; }
  catch (x) { if (sinTabla(x)) return false; throw x; }
}

export type EntradaDesglose = { tipoRegla: "IVA_VENTAS" | "IVA_COMPRAS"; origenTipo: "FACT_FACTURA" | "CXP_FACTURA"; origenId: number; documentoTipo: "CXC_EFECTO_NOTA" | "CXP_NOTA_CREDITO"; documentoId: number; naturaleza: "ACREDITA" | "DEBITA"; total: string; totalOrigen: string; ivaOrigen: string; usuarioId: number };

/** Desglosa la nota con la regla del origen. null = la entidad no exige regla para este tipo. */
export async function desglosarNotaTx(c: PoolConnection, e: number, ent: number, x: EntradaDesglose): Promise<DesgloseNota | null> {
  if (!(await reglaExigidaTx(c, e, ent, x.tipoRegla))) return null;
  const [prev] = await c.query<RowDataPacket[]>("SELECT base, iva, total, regla_id, version, tasa, redondeo FROM cont_nota_iva_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND naturaleza=? FOR UPDATE", [e, ent, x.documentoTipo, x.documentoId, x.naturaleza]);
  if (prev[0]) return { base: String(prev[0].base), iva: String(prev[0].iva), total: String(prev[0].total), reglaId: Number(prev[0].regla_id), version: Number(prev[0].version), tasa: Number(prev[0].tasa).toFixed(6), redondeo: String(prev[0].redondeo), repetido: true };
  const [ap] = await c.query<RowDataPacket[]>("SELECT regla_id, version, tasa, redondeo FROM cont_regla_fiscal_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND tipo=? FOR UPDATE", [e, ent, x.origenTipo, x.origenId, x.tipoRegla]);
  if (!ap[0]) throw err("El documento original no tiene una regla fiscal registrada: no se adivina la tasa. La nota se bloquea hasta que Contabilidad lo resuelva.", "NOTA_SIN_REGLA_ORIGEN");
  const redondeo = String(ap[0].redondeo) as keyof typeof MODO;
  if (!(redondeo in MODO)) throw err("Método de redondeo de la regla no soportado.", "REDONDEO_NO_SOPORTADO");
  const total = new Decimal(x.total), totalOrigen = new Decimal(x.totalOrigen), ivaOrigen = new Decimal(x.ivaOrigen);
  if (total.lte(0) || totalOrigen.lte(0)) throw err("Importes de la nota u origen inválidos.", "NOTA_IMPORTE_INVALIDO", 422);
  let { base, iva } = desglosarProporcional(x.total, x.totalOrigen, x.ivaOrigen, redondeo);
  if (x.naturaleza === "ACREDITA") {
    const [acc] = await c.query<RowDataPacket[]>(`SELECT
      COALESCE(SUM(CASE naturaleza WHEN 'ACREDITA' THEN total WHEN 'REVIERTE_ACREDITA' THEN -total END),0) t,
      COALESCE(SUM(CASE naturaleza WHEN 'ACREDITA' THEN iva WHEN 'REVIERTE_ACREDITA' THEN -iva END),0) i
      FROM cont_nota_iva_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=?`, [e, ent, x.origenTipo, x.origenId]);
    const t0 = new Decimal(String(acc[0].t)), i0 = new Decimal(String(acc[0].i));
    if (t0.plus(total).gt(totalOrigen)) throw err(`La nota supera el total acreditable del documento original (${totalOrigen.minus(t0).toFixed(2)}).`, "NOTA_EXCEDE_ORIGEN", 422);
    if (t0.plus(total).eq(totalOrigen)) { iva = ivaOrigen.minus(i0).toFixed(2); base = total.minus(iva).toFixed(2); }   // última nota: toma el IVA restante exacto
    if (new Decimal(iva).plus(i0).gt(ivaOrigen)) throw err("El IVA acumulado de las notas superaría el IVA del documento original.", "NOTA_IVA_EXCEDE_ORIGEN", 422);
    if (new Decimal(iva).lt(0) || new Decimal(base).lt(0)) throw err("El desglose de la nota resulta negativo.", "NOTA_IMPORTE_INVALIDO", 422);
  }
  const r: ReglaFiscal = { id: Number(ap[0].regla_id), tipo: x.tipoRegla, version: Number(ap[0].version), tasa: Number(ap[0].tasa).toFixed(6), redondeo, cuentaRol: "", cuentaId: 0, vigenteDesde: "", vigenteHasta: null, estado: "VIGENTE", creadoPor: 0, autorizadoPor: null, motivo: null };
  await c.execute("INSERT INTO cont_nota_iva_lab (empresa_id, entidad_id, documento_tipo, documento_id, origen_tipo, origen_id, naturaleza, base, iva, total, regla_id, version, tasa, redondeo, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [e, ent, x.documentoTipo, x.documentoId, x.origenTipo, x.origenId, x.naturaleza, base, iva, x.total, r.id, r.version, r.tasa, redondeo, x.usuarioId]);
  await registrarAplicacionReglaTx(c, e, ent, x.documentoTipo, x.documentoId, r);
  return { base, iva, total: x.total, reglaId: r.id, version: r.version, tasa: r.tasa, redondeo, repetido: false };
}

/** Reversa el desglose de una nota (inserta la fila contraria con los mismos importes). Idempotente; no hace nada si la nota nunca tuvo desglose. */
export async function revertirDesgloseNotaTx(c: PoolConnection, e: number, ent: number, documentoTipo: "CXC_EFECTO_NOTA" | "CXP_NOTA_CREDITO", documentoId: number, usuarioId: number, reverso?: { documentoTipo: "CXC_EFECTO_NOTA" | "CXP_NOTA_CREDITO"; documentoId: number }): Promise<boolean> {
  let o: RowDataPacket[];
  try { [o] = await c.query<RowDataPacket[]>("SELECT origen_tipo, origen_id, naturaleza, base, iva, total, regla_id, version, tasa, redondeo FROM cont_nota_iva_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND naturaleza IN ('ACREDITA','DEBITA') FOR UPDATE", [e, ent, documentoTipo, documentoId]); }
  catch (x) { if (sinTabla(x)) return false; throw x; }
  if (!o[0]) return false;
  const doc = reverso ?? { documentoTipo, documentoId }, nat = o[0].naturaleza === "ACREDITA" ? "REVIERTE_ACREDITA" : "REVIERTE_DEBITA";
  await c.execute("INSERT IGNORE INTO cont_nota_iva_lab (empresa_id, entidad_id, documento_tipo, documento_id, origen_tipo, origen_id, naturaleza, base, iva, total, regla_id, version, tasa, redondeo, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [e, ent, doc.documentoTipo, doc.documentoId, o[0].origen_tipo, o[0].origen_id, nat, o[0].base, o[0].iva, o[0].total, o[0].regla_id, o[0].version, o[0].tasa, o[0].redondeo, usuarioId]);
  return true;
}

/** ¿La nota (efecto original) tiene desglose bajo regla? Decide si su reversión exige autorización de contenido. */
export async function notaTieneDesgloseTx(c: PoolConnection, e: number, ent: number, documentoTipo: string, documentoId: number): Promise<boolean> {
  try { const [r] = await c.query<RowDataPacket[]>("SELECT id FROM cont_nota_iva_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? AND naturaleza IN ('ACREDITA','DEBITA')", [e, ent, documentoTipo, documentoId]); return !!r[0]; }
  catch (x) { if (sinTabla(x)) return false; throw x; }
}

export const huellaReversoNota = (efectoId: number, notaId: number, facturaId: number, efecto: string, monto: string) => huellaContenido("NOTA_FISCAL_REVERSO", [efectoId, notaId, facturaId, efecto, monto]);

/** Huella que debe firmar la segunda persona para reversar el efecto (lectura con B1 de gestión). */
export async function huellaReversoNotaParaAutorizar(empresaId: number, ambito: AmbitoContable, efectoId: number): Promise<string> {
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const [r] = await c.query<RowDataPacket[]>("SELECT id, nota_id, factura_id, efecto, CAST(monto AS CHAR) monto FROM fact_notas_efectos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, efectoId]);
    if (!r[0]) throw new AccesoContable("Efecto no encontrado en esta entidad.", 404);
    if (!String(r[0].efecto).startsWith("REVERTIR_")) throw new AccesoContable("Solo se autoriza la reversión de un efecto de reversa.", 409);
    return huellaReversoNota(Number(r[0].id), Number(r[0].nota_id), Number(r[0].factura_id), String(r[0].efecto), new Decimal(String(r[0].monto)).toFixed(2));
  });
}

export { consumirAutorizacionTx };

export async function listarDesglosesNotaLab(empresaId: number, ambito: AmbitoContable, origenTipo: string, origenId: number) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new AccesoContable("El usuario no tiene autorización fiscal vigente para esta entidad.", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, documento_tipo, documento_id, naturaleza, CAST(base AS CHAR) base, CAST(iva AS CHAR) iva, CAST(total AS CHAR) total, regla_id, version, tasa FROM cont_nota_iva_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? ORDER BY id", [empresaId, ambito.entidadId, origenTipo, origenId]);
    return r.map(x => ({ id: Number(x.id), documentoTipo: String(x.documento_tipo), documentoId: Number(x.documento_id), naturaleza: String(x.naturaleza), base: String(x.base), iva: String(x.iva), total: String(x.total), reglaId: Number(x.regla_id), version: Number(x.version), tasa: Number(x.tasa).toFixed(6) }));
  });
}
