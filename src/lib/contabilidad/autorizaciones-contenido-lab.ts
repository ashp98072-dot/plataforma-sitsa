/**
 * A15 (MIL-CONSOL-11, SOLO laboratorio): autorización de una SEGUNDA PERSONA ligada al contenido completo de la operación.
 * El autorizador la emite desde su propia sesión (B1 de aprobación vigente); quien prepara la operación solo cita el identificador y el servidor
 * toma de aquí al autorizador. Se consume una sola vez, dentro de la transacción de la operación (si ésta falla, la autorización sigue vigente).
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";

export const OPERACIONES_AUT = ["A09_ROL", "A09_REVOCACION", "B14_AJUSTE", "B14_REVERSO", "C06_REVERSO", "F06_PAGO_AUTORIZAR", "A10_REGLA_AUTORIZAR", "C02_OC_AUTORIZAR", "NOTA_FISCAL_REVERSO", "A14_POLITICA_AUTORIZAR", "GOP_CONTABILIZAR", "GOP_REVERSO", "FDL_ENTREGA", "FDL_REINTEGRO", "FDL_REVERSO", "RETC_REVERSO", "TES_DESEMBOLSO_AUTORIZAR", "TES_DESEMBOLSO_ANULAR", "CIERRE_CONTABLE", "REAPERTURA_CONTABLE"] as const;
export type OperacionAut = (typeof OPERACIONES_AUT)[number];
export const huellaContenido = (op: OperacionAut, partes: unknown) => createHash("sha256").update(JSON.stringify([op, partes])).digest("hex");

export async function emitirAutorizacionContenidoLab(empresaId: number, ambito: AmbitoContable, operacion: string, huella: string) {
  if (!(OPERACIONES_AUT as readonly string[]).includes(operacion)) throw new ErrorOperaciones("Operación a autorizar desconocida.", "CAMPO_INVALIDO", 400);
  if (!/^[0-9a-f]{64}$/.test(huella)) throw new ErrorOperaciones("Huella de contenido inválida.", "CAMPO_INVALIDO", 400);
  // MIL-CONSOL-20: una emisión concurrente de documentos puede ganar el interbloqueo (1213), agotar la espera (1205) o producir el conflicto de instantánea de MariaDB 11.8 (1020):
  // la transacción ENTERA se reintenta desde cero (es idempotente por huella: `repetida`), nunca a medias.
  for (let intento = 0; ; intento++) {
    try { return await emitirAutorizacionUnaVez(empresaId, ambito, operacion, huella); }
    catch (e) {
      const x = e as { errno?: number; code?: string };
      if (intento < 25 && (x.errno === 1213 || x.errno === 1205 || x.errno === 1020 || x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_LOCK_WAIT_TIMEOUT" || x.code === "ER_CHECKREAD")) { await new Promise(r => setTimeout(r, Math.min(20 * (intento + 1), 300) + Math.floor(Math.random() * 40))); continue; }
      throw e;
    }
  }
}
async function emitirAutorizacionUnaVez(empresaId: number, ambito: AmbitoContable, operacion: string, huella: string) {
  return conTx(async c => {
    await bloquearAmbito(c, empresaId, ambito, true);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "aprobacion" });
    if (!b.permitido) throw new ErrorOperaciones("Quien autoriza no tiene autorización fiscal de aprobación vigente.", "AUTORIZADOR_SIN_B1", 403);
    const [v] = await c.query<RowDataPacket[]>("SELECT id FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND huella=? AND autorizado_por=? AND estado='VIGENTE' ORDER BY id LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, operacion, huella, ambito.usuarioId]);
    if (v[0]) return { autorizacionId: Number(v[0].id), repetida: true };
    const [r] = await c.execute("INSERT INTO cont_autorizaciones_contenido_lab (empresa_id, entidad_id, operacion, huella, autorizado_por) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, operacion, huella, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "autorizacion_contenido", detalle: JSON.stringify({ entidadId: ambito.entidadId, operacion, huella, autorizacionId: Number(r.insertId) }) });
    return { autorizacionId: Number(r.insertId), repetida: false };
  });
}

export async function revocarAutorizacionContenidoLab(empresaId: number, ambito: AmbitoContable, autorizacionId: number) {
  return conTx(async c => {
    await bloquearAmbito(c, empresaId, ambito, true);
    const [a] = await c.query<RowDataPacket[]>("SELECT autorizado_por, estado FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, autorizacionId]);
    if (!a[0] || Number(a[0].autorizado_por) !== ambito.usuarioId) throw new ErrorOperaciones("Autorización no encontrada.", "AUTORIZACION_NO_ENCONTRADA", 404);
    if (a[0].estado !== "VIGENTE") throw new ErrorOperaciones("La autorización ya no está vigente.", "AUTORIZACION_NO_VIGENTE");
    await c.execute("UPDATE cont_autorizaciones_contenido_lab SET estado='REVOCADA', revocado_en=NOW(3) WHERE id=?", [autorizacionId]);
    return { autorizacionId, estado: "REVOCADA" as const };
  });
}

/** Dentro de la transacción de la operación: valida y consume. Devuelve el autorizador. */
export async function consumirAutorizacionTx(c: PoolConnection, empresaId: number, entidadId: number, autorizacionId: number, operacion: OperacionAut, huella: string, preparadorId: number) {
  const [a] = await c.query<RowDataPacket[]>("SELECT operacion, huella, autorizado_por, estado FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, entidadId, autorizacionId]);
  if (!a[0]) throw new ErrorOperaciones("Autorización no encontrada en esta entidad.", "AUTORIZACION_NO_ENCONTRADA", 404);
  if (a[0].estado !== "VIGENTE") throw new ErrorOperaciones("La autorización ya no está vigente (consumida o revocada).", "AUTORIZACION_NO_VIGENTE", 409);
  if (a[0].operacion !== operacion || a[0].huella !== huella) throw new ErrorOperaciones("La autorización no corresponde al contenido completo de la operación.", "AUTORIZACION_NO_COINCIDE", 409);
  const autorizadoPor = Number(a[0].autorizado_por);
  if (autorizadoPor === preparadorId) throw new ErrorOperaciones("La operación la autoriza otra persona distinta de quien la prepara.", "AUTORIZACION_INDEPENDIENTE", 403);
  const b = await autorizarFiscalB1Tx(c, { usuarioId: autorizadoPor, empresaId, entidadId, accion: "aprobacion" });
  if (!b.permitido) throw new ErrorOperaciones("Quien autoriza no tiene autorización fiscal vigente.", "AUTORIZADOR_SIN_B1", 403);
  await c.execute("UPDATE cont_autorizaciones_contenido_lab SET estado='CONSUMIDA', consumido_por=?, consumido_en=NOW(3) WHERE id=?", [preparadorId, autorizacionId]);
  return autorizadoPor;
}

export async function listarAutorizacionesContenidoLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, operacion, huella, autorizado_por, estado, consumido_por, creado_en FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 100", [empresaId, ambito.entidadId]);
    return r.map(x => ({ id: Number(x.id), operacion: String(x.operacion), huella: String(x.huella), autorizadoPor: Number(x.autorizado_por), estado: String(x.estado), consumidoPor: x.consumido_por == null ? null : Number(x.consumido_por), creadoEn: String(x.creado_en) }));
  });
}
