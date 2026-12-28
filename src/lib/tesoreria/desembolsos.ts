import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { obtenerPoliticaTx } from "./politica";
import { huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { exigirPoliticaContenidoTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

/**
 * T2 — Desembolsos y vouchers (LABORATORIO).
 * Estados: BORRADOR → SOLICITADO → AUTORIZADO → EMITIDO (→ LIQUIDADO lo fija la conciliación, T4) ; ANULADO desde cualquiera salvo LIQUIDADO.
 * Orden de bloqueos: empresa → entidad → cuenta bancaria → desembolso → chequera → números → eventos.
 * Reglas configurables (política de la entidad, provisional): segregación de funciones (ESTRICTA: quien prepara no autoriza), segunda firma desde un monto,
 * prefijo de voucher (NULL = no configurado → autorizar falla cerrado). Nada de esto es una política contable definitiva.
 */
export type EstadoDesembolso = "BORRADOR" | "SOLICITADO" | "AUTORIZADO" | "EMITIDO" | "LIQUIDADO" | "ANULADO";
export type Desembolso = {
  id: number; cuentaBancariaId: number; instrumento: "CHEQUE" | "TRANSFERENCIA"; numeroVoucher: string | null; moneda: string; monto: string; fechaDocumento: string;
  beneficiarioTipo: "PROVEEDOR" | "EMPLEADO" | "OTRO"; beneficiarioRef: number | null; beneficiarioNombre: string; concepto: string; estado: EstadoDesembolso;
  referenciaPago: string | null; version: number; preparadoPor: number; autorizadoPor: number | null; firmas: number; firmasRequeridas: number | null; motivoAnulacion: string | null;
};
import { reversarVinculosTx } from "./puertos-vinculos";
import { contabilizarDesembolso, reversarHecho } from "./contabilizacion";
import { tipoEmisionDeDesembolso } from "./desembolsos-origenes";
import { prebloquearCadenaDevolucionTx, sincronizarDevolucionDeDesembolsoTx } from "./propagacion-origen-devolucion";
const COLS = `d.id, d.cuenta_bancaria_id, d.instrumento, d.numero_voucher, d.moneda, d.monto, DATE_FORMAT(d.fecha_documento,'%Y-%m-%d') AS fecha_documento, d.beneficiario_tipo, d.beneficiario_ref,
  d.beneficiario_nombre, d.concepto, d.estado, d.referencia_pago, d.version, d.preparado_por, d.autorizado_por, d.motivo_anulacion, d.huella, d.clave_idempotencia,
  (SELECT COUNT(*) FROM tes_desembolso_firmas f WHERE f.desembolso_id = d.id) AS firmas`;
const des = (r: RowDataPacket, requeridas: number | null = null): Desembolso => ({
  id: Number(r.id), cuentaBancariaId: Number(r.cuenta_bancaria_id), instrumento: r.instrumento, numeroVoucher: r.numero_voucher ?? null, moneda: r.moneda, monto: String(r.monto), fechaDocumento: r.fecha_documento,
  beneficiarioTipo: r.beneficiario_tipo, beneficiarioRef: r.beneficiario_ref == null ? null : Number(r.beneficiario_ref), beneficiarioNombre: r.beneficiario_nombre, concepto: r.concepto, estado: r.estado,
  referenciaPago: r.referencia_pago ?? null, version: Number(r.version), preparadoPor: Number(r.preparado_por), autorizadoPor: r.autorizado_por == null ? null : Number(r.autorizado_por),
  firmas: Number(r.firmas ?? 0), firmasRequeridas: requeridas, motivoAnulacion: r.motivo_anulacion ?? null,
});
export const centavos = (m: string): bigint => { const [e, f = ""] = m.split("."); return BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); };
const versionEsperada = (v: unknown) => entero(v, "Versión");
const fechaOk = (v: unknown, campo: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorTes(`${campo} inválida (AAAA-MM-DD).`, 400, "CAMPO_INVALIDO");
  return v;
};
const BLOQUEO = "FOR UPDATE";

export async function cargarBloqueado(c: PoolConnection, a: AmbitoTes, id: number) {
  const r = await bloquear(c, `SELECT ${COLS} FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.id=? ${BLOQUEO}`, [a.empresaId, a.entidadId, id]);
  if (!r.length) throw ErroresTes.noEncontrado("Desembolso");
  return r[0];
}
/** Cuenta primero (orden de bloqueos) y luego el desembolso: así dos operaciones sobre la misma cuenta se serializan igual que la numeración. */
export async function cargarConCuenta(c: PoolConnection, a: AmbitoTes, id: number) {
  const pre = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, id]);
  if (!pre.length) throw ErroresTes.noEncontrado("Desembolso");
  await bloquear(c, `SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? ${BLOQUEO}`, [a.empresaId, a.entidadId, pre[0].cuenta_bancaria_id]);
  return cargarBloqueado(c, a, id);
}
export const exigirVersion = (r: RowDataPacket, v: number) => { if (Number(r.version) !== v) throw ErroresTes.version(); };
export const transicionInvalida = (r: RowDataPacket, accion: string) => new ErrorTes(`No se puede ${accion} un desembolso en estado ${r.estado}.`, 409, "TRANSICION_INVALIDA");

export async function crearDesembolso(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>, existente?: PoolConnection): Promise<Desembolso & { repetido: boolean }> {
  const cuentaId = entero(d.cuentaBancariaId, "Cuenta bancaria");
  const instrumento = d.instrumento;
  if (instrumento !== "CHEQUE" && instrumento !== "TRANSFERENCIA") throw new ErrorTes("Instrumento inválido.", 400, "CAMPO_INVALIDO");
  const monto = typeof d.monto === "string" ? d.monto : typeof d.monto === "number" ? String(d.monto) : "";
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(monto) || centavos(monto) <= BigInt(0)) throw new ErrorTes("Monto inválido.", 400, "CAMPO_INVALIDO");
  const montoN = (Number(centavos(monto)) / 100).toFixed(2);
  const fecha = fechaOk(d.fechaDocumento, "Fecha del documento");
  const tipo = d.beneficiarioTipo;
  if (tipo !== "PROVEEDOR" && tipo !== "EMPLEADO" && tipo !== "OTRO") throw new ErrorTes("Tipo de beneficiario inválido.", 400, "CAMPO_INVALIDO");
  const ref = d.beneficiarioRef == null || d.beneficiarioRef === "" ? null : entero(d.beneficiarioRef, "Referencia del beneficiario");
  const nombre = texto(d.beneficiarioNombre, "Beneficiario", 200)!, concepto = texto(d.concepto, "Concepto", 500)!;
  const clave = texto(d.claveIdempotencia, "Clave de idempotencia", 64)!;
  if (!/^[A-Za-z0-9._:-]{8,64}$/.test(clave)) throw new ErrorTes("Clave de idempotencia inválida.", 400, "CAMPO_INVALIDO");
  const moneda = typeof d.moneda === "string" ? d.moneda.toUpperCase() : "";
  if (moneda !== "GTQ" && moneda !== "USD") throw new ErrorTes("Moneda inválida.", 400, "CAMPO_INVALIDO");
  const huella = createHash("sha256").update(JSON.stringify([cuentaId, instrumento, moneda, montoN, fecha, tipo, ref, nombre, concepto])).digest("hex");
  return conTxTes(a, actor, async c => {
    const cuenta = await bloquear(c, `SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? ${BLOQUEO}`, [a.empresaId, a.entidadId, cuentaId]);
    if (!cuenta.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
    const previo = await bloquear(c, `SELECT ${COLS} FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.clave_idempotencia=?`, [a.empresaId, a.entidadId, clave]);
    if (previo.length) {
      if (previo[0].huella !== huella) throw new ErrorTes("La clave ya se usó con otra solicitud.", 409, "IDEMPOTENCIA_CONFLICTO");
      return { ...des(previo[0]), repetido: true };
    }
    if (Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA");
    if (cuenta[0].moneda !== moneda) throw new ErrorTes("La moneda del desembolso no coincide con la de la cuenta bancaria.", 409, "MONEDA_DISTINTA");
    const [r] = await c.query<ResultSetHeader>(
      `INSERT INTO tes_desembolsos (empresa_id, entidad_id, cuenta_bancaria_id, instrumento, moneda, monto, fecha_documento, beneficiario_tipo, beneficiario_ref, beneficiario_nombre, concepto, clave_idempotencia, huella, preparado_por)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [a.empresaId, a.entidadId, cuentaId, instrumento, moneda, montoN, fecha, tipo, ref, nombre, concepto, clave, huella, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: r.insertId, accion: "CREAR", nuevo: "BORRADOR", detalle: { instrumento, moneda, monto: montoN } });
    return { ...des(await cargarBloqueado(c, a, r.insertId)), repetido: false };
  }, existente);
}

export async function solicitarDesembolso(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>, existente?: PoolConnection): Promise<Desembolso> {
  const v = versionEsperada(d.version), did = entero(id, "Desembolso");
  return conTxTes(a, actor, async c => {
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.estado !== "BORRADOR") throw transicionInvalida(r, "solicitar");
    await c.query("UPDATE tes_desembolsos SET estado='SOLICITADO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, did]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "SOLICITAR", anterior: "BORRADOR", nuevo: "SOLICITADO" });
    return des(await cargarBloqueado(c, a, did));
  }, existente);
}

/** Devuelve a BORRADOR (rechazo del autorizador o corrección del preparador). Las firmas parciales se invalidan: cambió el estado del documento. */
export async function devolverDesembolso(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Desembolso> {
  const v = versionEsperada(d.version), did = entero(id, "Desembolso"), motivo = texto(d.motivo, "Motivo", 500)!;
  return conTxTes(a, actor, async c => {
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.estado !== "SOLICITADO") throw transicionInvalida(r, "devolver");
    await c.query("DELETE FROM tes_desembolso_firmas WHERE empresa_id=? AND entidad_id=? AND desembolso_id=?", [a.empresaId, a.entidadId, did]);
    await c.query("UPDATE tes_desembolsos SET estado='BORRADOR', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, did]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "DEVOLVER", anterior: "SOLICITADO", nuevo: "BORRADOR", motivo, detalle: { firmasInvalidadas: Number(r.firmas) } });
    return des(await cargarBloqueado(c, a, did));
  });
}

/**
 * CIERRE-06 P1-B (A14/R03): huella del CONTENIDO de un desembolso para autorizarlo o anularlo (id, monto, moneda, cuenta, instrumento y, al anular, el motivo). Si el contenido cambia, la autorización no sirve.
 */
export const huellaDesembolsoAut = (a: AmbitoTes, r: { id: number; monto: string; moneda: string; cuentaBancariaId: number; instrumento: string }, accion: "TES_DESEMBOLSO_AUTORIZAR" | "TES_DESEMBOLSO_ANULAR", motivo?: string) => huellaContenido(accion, [a.empresaId, a.entidadId, r.id, r.monto, r.moneda, r.cuentaBancariaId, r.instrumento, accion === "TES_DESEMBOLSO_ANULAR" ? (motivo ?? "") : null]);
export async function huellaDesembolsoParaAutorizar(a: AmbitoTes, id: number, accion: string, motivo?: unknown) {
  const acc = accion === "TES_DESEMBOLSO_ANULAR" ? "TES_DESEMBOLSO_ANULAR" : accion === "TES_DESEMBOLSO_AUTORIZAR" ? "TES_DESEMBOLSO_AUTORIZAR" : null; if (!acc) throw new ErrorTes("Acción a autorizar inválida.", 400, "CAMPO_INVALIDO");
  const d = await obtenerDesembolso(a, entero(id, "Desembolso"));
  return { huella: huellaDesembolsoAut(a, d, acc, acc === "TES_DESEMBOLSO_ANULAR" ? texto(motivo, "Motivo", 500)! : undefined) };
}
/** Política configurable por importe: solo AÑADE requisitos y solo en laboratorio; sin política vigente no cambia nada. La consume la vía de autorización directa de Tesorería (cada módulo de origen conserva la suya). */
async function politicaDesembolsoTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, r: { id: number; monto: string; moneda: string; cuenta_bancaria_id: number; instrumento: string }, accion: "TES_DESEMBOLSO_AUTORIZAR" | "TES_DESEMBOLSO_ANULAR", d: Record<string, unknown>, motivo?: string) {
  if (!(await esLaboratorioTx(c))) return;   // CIERRE-08 P0-C: sin parámetro de omisión
  const huella = huellaDesembolsoAut(a, { id: Number(r.id), monto: String(r.monto), moneda: String(r.moneda), cuentaBancariaId: Number(r.cuenta_bancaria_id), instrumento: String(r.instrumento) }, accion, motivo);
  await exigirPoliticaContenidoTx(c, a.empresaId, a.entidadId, actor.id, accion, new Decimal(String(r.monto)), huella, { autorizacionId: d.autorizacionId, autorizacionesAdicionales: d.autorizacionesAdicionales });
}
export async function autorizarDesembolso(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>, existente?: PoolConnection): Promise<Desembolso> {
  const v = versionEsperada(d.version), did = entero(id, "Desembolso");
  return conTxTes(a, actor, async c => {
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.estado !== "SOLICITADO") throw transicionInvalida(r, "autorizar");
    const politica = await obtenerPoliticaTx(c, a);
    if (politica.segregacionModo === "ESTRICTA" && Number(r.preparado_por) === actor.id) throw new ErrorTes("Segregación de funciones: quien preparó el desembolso no puede autorizarlo.", 403, "SEGREGACION_FUNCIONES");
    const requeridas = politica.segundaFirmaDesde !== null && centavos(String(r.monto)) >= centavos(politica.segundaFirmaDesde) ? 2 : 1;
    const firmas = Number(r.firmas);
    const completa = firmas + 1 >= requeridas;
    if (completa && !politica.voucherPrefijo) throw ErroresTes.politica();
    if (completa) await politicaDesembolsoTx(c, a, actor, r as never, "TES_DESEMBOLSO_AUTORIZAR", d);   // CIERRE-06 P1-B: la política se consume solo con la firma que completa la autorización
    const ya = await bloquear(c, "SELECT 1 FROM tes_desembolso_firmas WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? AND usuario_id=?", [a.empresaId, a.entidadId, did, actor.id]);
    if (ya.length) throw new ErrorTes("Ya firmaste este desembolso; la segunda firma debe ser de otra persona.", 409, "FIRMA_DUPLICADA");
    await c.query("INSERT INTO tes_desembolso_firmas (empresa_id, entidad_id, desembolso_id, orden, usuario_id) VALUES (?,?,?,?,?)", [a.empresaId, a.entidadId, did, firmas + 1, actor.id]);
    if (!completa) {
      await c.query("UPDATE tes_desembolsos SET version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, did]);
      await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "FIRMAR", anterior: "SOLICITADO", nuevo: "SOLICITADO", detalle: { firma: firmas + 1, requeridas } });
    } else {
      const sec = await bloquear(c, "SELECT voucher_siguiente FROM tes_politica_entidad WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [a.empresaId, a.entidadId]);
      const n = Number(sec[0].voucher_siguiente);
      const voucher = `${politica.voucherPrefijo}-${String(n).padStart(6, "0")}`;
      await c.query("UPDATE tes_politica_entidad SET voucher_siguiente=voucher_siguiente+1 WHERE empresa_id=? AND entidad_id=?", [a.empresaId, a.entidadId]);
      await c.query("UPDATE tes_desembolsos SET estado='AUTORIZADO', numero_voucher=?, autorizado_por=?, autorizado_en=CURRENT_TIMESTAMP, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [voucher, actor.id, a.empresaId, a.entidadId, did]);
      await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "AUTORIZAR", anterior: "SOLICITADO", nuevo: "AUTORIZADO", detalle: { voucher, firmas: firmas + 1, requeridas } });
    }
    return des(await cargarBloqueado(c, a, did), requeridas);
  }, existente);
}

export async function anularDesembolso(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>, existente?: PoolConnection): Promise<Desembolso> {
  const v = versionEsperada(d.version), did = entero(id, "Desembolso"), motivo = texto(d.motivo, "Motivo", 500)!;
  return conTxTes(a, actor, async c => {
    await prebloquearCadenaDevolucionTx(c, a, [did]);   // orden canónico: anticipo → devolución → cuenta → desembolso
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.estado === "ANULADO") throw new ErrorTes("El desembolso ya está anulado.", 409, "TRANSICION_INVALIDA");
    if (r.estado === "LIQUIDADO") throw new ErrorTes("Un desembolso liquidado no se anula: requiere un reverso contable (pendiente de contrato).", 409, "TRANSICION_INVALIDA");
    if (r.estado === "EMITIDO" && r.instrumento === "CHEQUE") throw new ErrorTes("Para anular un desembolso con cheque emitido, anula el cheque.", 409, "ANULAR_CHEQUE");
    if (r.estado === "AUTORIZADO" || r.estado === "EMITIDO") await politicaDesembolsoTx(c, a, actor, r as never, "TES_DESEMBOLSO_ANULAR", d, motivo);   // CIERRE-06 P1-B
    await c.query("UPDATE tes_desembolsos SET estado='ANULADO', anulado_por=?, anulado_en=CURRENT_TIMESTAMP, motivo_anulacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, did]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "ANULAR", anterior: r.estado, nuevo: "ANULADO", motivo, detalle: { voucher: r.numero_voucher ?? null } });
    if (r.estado === "EMITIDO") await reversarHecho(c, a, actor, { tipo: await tipoEmisionDeDesembolso(c, a, did), origen: { tipo: "TES_DESEMBOLSO", id: did }, motivo, fecha: typeof d.fechaReverso === "string" ? d.fechaReverso : null });
    await reversarVinculosTx(c, a, actor.id, did, motivo);   // MIL-ACEL-11: el pago de CxP aplicado se reversa en el mismo acto
    await sincronizarDevolucionDeDesembolsoTx(c, a, actor.id, did, "anulación del desembolso", motivo);
    return des(await cargarBloqueado(c, a, did));
  }, existente);
}

/** Transferencia: AUTORIZADO → EMITIDO con referencia bancaria. (El cheque se emite en cheques.ts, que reutiliza tomarNumeroTx.) */
export async function emitirTransferencia(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>, existente?: PoolConnection): Promise<Desembolso> {
  const v = versionEsperada(d.version), did = entero(id, "Desembolso"), ref = texto(d.referenciaPago, "Referencia de la transferencia", 120)!;
  return conTxTes(a, actor, async c => {
    await prebloquearCadenaDevolucionTx(c, a, [did]);   // orden canónico: anticipo → devolución → cuenta → desembolso
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.instrumento !== "TRANSFERENCIA") throw new ErrorTes("El desembolso es con cheque: emítelo desde Cheques.", 409, "INSTRUMENTO_INCORRECTO");
    if (r.estado !== "AUTORIZADO") throw transicionInvalida(r, "emitir");
    const cuenta = await bloquear(c, "SELECT activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, r.cuenta_bancaria_id]);
    if (!cuenta.length || Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA");
    await c.query("UPDATE tes_desembolsos SET estado='EMITIDO', referencia_pago=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [ref, a.empresaId, a.entidadId, did]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "EMITIR", anterior: "AUTORIZADO", nuevo: "EMITIDO", detalle: { referencia: ref } });
    await contabilizarDesembolso(c, a, actor, { tipo: await tipoEmisionDeDesembolso(c, a, did), origen: { tipo: "TES_DESEMBOLSO", id: did }, fecha: r.fecha_documento, moneda: r.moneda, monto: r.monto });
    await sincronizarDevolucionDeDesembolsoTx(c, a, actor.id, did, "emisión del desembolso");
    return des(await cargarBloqueado(c, a, did));
  }, existente);
}

export async function obtenerDesembolso(a: AmbitoTes, id: number): Promise<Desembolso> {
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.id=?`, [a.empresaId, a.entidadId, entero(id, "Desembolso")]);
  if (!rows.length) throw ErroresTes.noEncontrado("Desembolso");
  return des(rows[0]);
}
export async function listarDesembolsos(a: AmbitoTes, f: { estado?: string; cuentaBancariaId?: number; limite?: number } = {}): Promise<Desembolso[]> {
  const cond = ["d.empresa_id=?", "d.entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { if (!["BORRADOR", "SOLICITADO", "AUTORIZADO", "EMITIDO", "LIQUIDADO", "ANULADO"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO"); cond.push("d.estado=?"); p.push(f.estado); }
  if (f.cuentaBancariaId) { cond.push("d.cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  p.push(Math.min(Math.max(1, f.limite ?? 200), 500));
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_desembolsos d WHERE ${cond.join(" AND ")} ORDER BY d.id DESC LIMIT ?`, p);
  return rows.map(r => des(r));
}
