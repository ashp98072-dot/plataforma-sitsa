import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { reversarVinculosTx } from "./puertos-vinculos";
import { exigirPosfechadoEntregableTx } from "./cheques-posfechados";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { obtenerPoliticaTx } from "./politica";
import { tomarNumeroTx } from "./chequeras";
import { cargarConCuenta, exigirVersion, transicionInvalida } from "./desembolsos";
import { FORMATO_SINTETICO, generarChequePdf, generarChequePdfConFormato, huellaCheque, type DatosCheque } from "./cheque-pdf";
import { formatoAprobadoTx } from "./formatos-cheque";

/**
 * T3 — Cheques (LABORATORIO): emisión con numeración (política AL_EMITIR), impresión con formato sintético, entrega y anulación.
 * Estados: EMITIDO → ENTREGADO → COBRADO (lo fija la conciliación, T4) ; ANULADO desde EMITIDO/ENTREGADO.
 * Un número consumido jamás se reutiliza: anular el cheque anula su número. Decisión PROVISIONAL: anular el cheque anula también el desembolso
 * (para volver a pagar se prepara otro desembolso). Orden de bloqueos: empresa → entidad → cuenta → desembolso → chequera → números → cheque → eventos.
 */
export type EstadoCheque = "EMITIDO" | "ENTREGADO" | "COBRADO" | "ANULADO";
export type Cheque = {
  id: number; desembolsoId: number; cuentaBancariaId: number; chequeraId: number; serie: string; numero: number; estado: EstadoCheque; fechaCheque: string; fechaVence: string | null;
  impresiones: number; recibidoPorNombre: string | null; entregadoEn: string | null; motivoAnulacion: string | null; version: number;
  voucher: string | null; beneficiario: string; moneda: string; monto: string; concepto: string;
};
const COLS = `k.id, k.desembolso_id, k.cuenta_bancaria_id, k.chequera_id, k.serie, k.numero, k.estado, DATE_FORMAT(k.fecha_cheque,'%Y-%m-%d') AS fecha_cheque, DATE_FORMAT(k.fecha_vence,'%Y-%m-%d') AS fecha_vence,
  k.impresiones, k.recibido_por_nombre, DATE_FORMAT(k.entregado_en,'%Y-%m-%d %H:%i:%s') AS entregado_en, k.motivo_anulacion, k.version, k.numero_id,
  d.numero_voucher, d.beneficiario_nombre, d.moneda, d.monto, d.concepto`;
const FROM = "FROM tes_cheques k JOIN tes_desembolsos d ON d.empresa_id=k.empresa_id AND d.entidad_id=k.entidad_id AND d.id=k.desembolso_id";
const chk = (r: RowDataPacket): Cheque => ({
  id: Number(r.id), desembolsoId: Number(r.desembolso_id), cuentaBancariaId: Number(r.cuenta_bancaria_id), chequeraId: Number(r.chequera_id), serie: r.serie, numero: Number(r.numero), estado: r.estado,
  fechaCheque: r.fecha_cheque, fechaVence: r.fecha_vence ?? null, impresiones: Number(r.impresiones), recibidoPorNombre: r.recibido_por_nombre ?? null, entregadoEn: r.entregado_en ?? null,
  motivoAnulacion: r.motivo_anulacion ?? null, version: Number(r.version), voucher: r.numero_voucher ?? null, beneficiario: r.beneficiario_nombre, moneda: r.moneda, monto: String(r.monto), concepto: r.concepto,
});
const versionEsperada = (v: unknown) => entero(v, "Versión");

/** Cuenta → desembolso → cheque, siempre en ese orden. */
async function cargarCheque(c: PoolConnection, a: AmbitoTes, id: number) {
  const pre = await bloquear(c, "SELECT cuenta_bancaria_id, desembolso_id FROM tes_cheques WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, id]);
  if (!pre.length) throw ErroresTes.noEncontrado("Cheque");
  const des = await cargarConCuenta(c, a, Number(pre[0].desembolso_id));
  const r = await bloquear(c, `SELECT ${COLS} ${FROM} WHERE k.empresa_id=? AND k.entidad_id=? AND k.id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]);
  return { fila: r[0], des };
}
const leerCheque = async (c: PoolConnection, a: AmbitoTes, id: number) => chk((await bloquear(c, `SELECT ${COLS} ${FROM} WHERE k.empresa_id=? AND k.entidad_id=? AND k.id=?`, [a.empresaId, a.entidadId, id]))[0]);

import { contabilizarDesembolso, reversarHecho, TIPO_EMITIDO } from "./contabilizacion";
export async function emitirCheque(a: AmbitoTes, actor: ActorTes, desembolsoId: number, d: Record<string, unknown>): Promise<Cheque> {
  const v = versionEsperada(d.version), did = entero(desembolsoId, "Desembolso"), chequeraId = entero(d.chequeraId, "Chequera");
  return conTxTes(a, actor, async c => {
    const r = await cargarConCuenta(c, a, did); exigirVersion(r, v);
    if (r.instrumento !== "CHEQUE") throw new ErrorTes("El desembolso es una transferencia: no lleva cheque.", 409, "INSTRUMENTO_INCORRECTO");
    if (r.estado !== "AUTORIZADO") throw transicionInvalida(r, "emitir el cheque de");
    const ch = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, chequeraId]);
    if (!ch.length) throw ErroresTes.noEncontrado("Chequera");
    if (Number(ch[0].cuenta_bancaria_id) !== Number(r.cuenta_bancaria_id)) throw new ErrorTes("La chequera no pertenece a la cuenta bancaria del desembolso.", 409, "CHEQUERA_OTRA_CUENTA");
    const fecha = d.fechaCheque == null ? r.fecha_documento : d.fechaCheque;
    if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new ErrorTes("Fecha del cheque inválida (AAAA-MM-DD).", 400, "CAMPO_INVALIDO");
    // Orden: chequera (dentro de tomarNumeroTx) ANTES que la política, igual que consumirNumero; invertirlo permitiría un interbloqueo.
    const tomado = await tomarNumeroTx(c, a, actor, chequeraId, "CONSUMIDO", `des-${did}-emitir`, `DES-${did}`, null);
    const politica = await obtenerPoliticaTx(c, a);
    const n = tomado.numero;
    const [ins] = await c.query<ResultSetHeader>(
      `INSERT INTO tes_cheques (empresa_id, entidad_id, desembolso_id, cuenta_bancaria_id, chequera_id, numero_id, serie, numero, fecha_cheque, fecha_vence, emitido_por)
       VALUES (?,?,?,?,?,?,?,?,?, ${politica.vigenciaChequeDias == null ? "NULL" : "DATE_ADD(?, INTERVAL ? DAY)"}, ?)`,
      [a.empresaId, a.entidadId, did, r.cuenta_bancaria_id, chequeraId, n.id, n.serie, n.numero, fecha, ...(politica.vigenciaChequeDias == null ? [] : [fecha, politica.vigenciaChequeDias]), actor.id]);
    await c.query("UPDATE tes_desembolsos SET estado='EMITIDO', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, did]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: did, accion: "EMITIR", anterior: "AUTORIZADO", nuevo: "EMITIDO", detalle: { chequeId: ins.insertId, serie: n.serie, numero: n.numero } });
    await registrarEvento(c, a, actor, { objeto: "CHEQUE", objetoId: ins.insertId, accion: "EMITIR", nuevo: "EMITIDO", detalle: { desembolsoId: did, serie: n.serie, numero: n.numero } });
    await contabilizarDesembolso(c, a, actor, { tipo: TIPO_EMITIDO, origen: { tipo: "TES_DESEMBOLSO", id: did }, fecha, moneda: r.moneda, monto: r.monto });
    return leerCheque(c, a, ins.insertId);
  });
}

export async function imprimirCheque(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<{ pdf: Buffer; cheque: Cheque; secuencia: number; reimpresion: boolean; huella: string }> {
  const cid = entero(id, "Cheque"), v = versionEsperada(d.version), motivoIn = texto(d.motivo, "Motivo", 500, false);
  const r = await conTxTes(a, actor, async c => {
    const { fila, des } = await cargarCheque(c, a, cid); exigirVersion(fila, v);
    if (fila.estado !== "EMITIDO" && fila.estado !== "ENTREGADO") throw transicionInvalida(fila, "imprimir");
    if (des.estado !== "EMITIDO") throw transicionInvalida(des, "imprimir el cheque de");
    const reimpresion = Number(fila.impresiones) > 0;
    if (reimpresion && !motivoIn) throw new ErrorTes("La reimpresión requiere un motivo.", 400, "MOTIVO_REQUERIDO");
    const cuenta = (await bloquear(c, "SELECT banco, alias FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, fila.cuenta_bancaria_id]))[0];
    const datos: Omit<DatosCheque, "reimpresion"> = { banco: cuenta.banco, alias: cuenta.alias, serie: fila.serie, numero: Number(fila.numero), fechaCheque: fila.fecha_cheque, beneficiario: fila.beneficiario_nombre, moneda: fila.moneda, monto: String(fila.monto), concepto: fila.concepto, voucher: fila.numero_voucher ?? null };
    const formatoAp = await formatoAprobadoTx(c, a, Number(fila.cuenta_bancaria_id)), etiquetaFormato = formatoAp ? `BANCO-${formatoAp.id}-v${formatoAp.version}` : FORMATO_SINTETICO;
    const huella = huellaCheque(datos, etiquetaFormato), secuencia = Number(fila.impresiones) + 1;
    await c.query("INSERT INTO tes_impresiones (empresa_id, entidad_id, cheque_id, secuencia, formato, huella, reimpresion, motivo, usuario_id) VALUES (?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, cid, secuencia, etiquetaFormato, huella, reimpresion ? 1 : 0, reimpresion ? motivoIn : null, actor.id]);
    await c.query("UPDATE tes_cheques SET impresiones=impresiones+1, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cid]);
    await registrarEvento(c, a, actor, { objeto: "CHEQUE", objetoId: cid, accion: reimpresion ? "REIMPRIMIR" : "IMPRIMIR", anterior: fila.estado, nuevo: fila.estado, motivo: reimpresion ? motivoIn : null, detalle: { secuencia, formato: etiquetaFormato, huella } });
    return { datos, reimpresion, huella, secuencia, formatoAp, etiquetaFormato, cheque: await leerCheque(c, a, cid) };
  });
  return { pdf: r.formatoAp ? await generarChequePdfConFormato({ ...r.datos, reimpresion: r.reimpresion }, r.formatoAp.layout, r.etiquetaFormato) : await generarChequePdf({ ...r.datos, reimpresion: r.reimpresion }), cheque: r.cheque, secuencia: r.secuencia, reimpresion: r.reimpresion, huella: r.huella };
}

export async function entregarCheque(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Cheque> {
  const cid = entero(id, "Cheque"), v = versionEsperada(d.version), quien = texto(d.recibidoPorNombre, "Nombre de quien recibe", 200)!;
  return conTxTes(a, actor, async c => {
    const { fila } = await cargarCheque(c, a, cid); exigirVersion(fila, v);
    if (fila.estado !== "EMITIDO") throw transicionInvalida(fila, "entregar");
    await exigirPosfechadoEntregableTx(c, a, cid);   // MIL-CONSOL-07 D (H13): un posfechado sin autorización no se entrega
    await c.query("UPDATE tes_cheques SET estado='ENTREGADO', entregado_por=?, entregado_en=CURRENT_TIMESTAMP, recibido_por_nombre=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, quien, a.empresaId, a.entidadId, cid]);
    await registrarEvento(c, a, actor, { objeto: "CHEQUE", objetoId: cid, accion: "ENTREGAR", anterior: "EMITIDO", nuevo: "ENTREGADO", detalle: { recibidoPor: quien } });
    return leerCheque(c, a, cid);
  });
}

export async function anularCheque(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>, existente?: PoolConnection): Promise<Cheque> {
  const cid = entero(id, "Cheque"), v = versionEsperada(d.version), motivo = texto(d.motivo, "Motivo", 500)!;
  return conTxTes(a, actor, async c => {
    const { fila, des } = await cargarCheque(c, a, cid); exigirVersion(fila, v);
    if (fila.estado === "ANULADO") throw new ErrorTes("El cheque ya está anulado.", 409, "TRANSICION_INVALIDA");
    if (fila.estado === "COBRADO") throw new ErrorTes("Un cheque cobrado no se anula: requiere un reverso (pendiente de contrato).", 409, "TRANSICION_INVALIDA");
    await bloquear(c, "SELECT id FROM tes_cheque_numeros WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, fila.numero_id]);
    await c.query("UPDATE tes_cheque_numeros SET estado='ANULADO', motivo=?, anulado_por=?, anulado_en=CURRENT_TIMESTAMP(3) WHERE empresa_id=? AND entidad_id=? AND id=?", [motivo, actor.id, a.empresaId, a.entidadId, fila.numero_id]);
    await c.query("UPDATE tes_cheques SET estado='ANULADO', anulado_por=?, anulado_en=CURRENT_TIMESTAMP, motivo_anulacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, cid]);
    await c.query("UPDATE tes_desembolsos SET estado='ANULADO', anulado_por=?, anulado_en=CURRENT_TIMESTAMP, motivo_anulacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, des.id]);
    await registrarEvento(c, a, actor, { objeto: "NUMERO", objetoId: Number(fila.numero_id), accion: "ANULAR", anterior: "CONSUMIDO", nuevo: "ANULADO", motivo });
    await registrarEvento(c, a, actor, { objeto: "CHEQUE", objetoId: cid, accion: "ANULAR", anterior: fila.estado, nuevo: "ANULADO", motivo });
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: Number(des.id), accion: "ANULAR", anterior: "EMITIDO", nuevo: "ANULADO", motivo, detalle: { porAnulacionDeCheque: cid } });
    await reversarHecho(c, a, actor, { tipo: TIPO_EMITIDO, origen: { tipo: "TES_DESEMBOLSO", id: Number(des.id) }, motivo, fecha: typeof d.fechaReverso === "string" ? d.fechaReverso : null });
    await reversarVinculosTx(c, a, actor.id, Number(des.id), motivo);   // MIL-ACEL-11
    return leerCheque(c, a, cid);
  }, existente);
}

export async function listarCheques(a: AmbitoTes, f: { estado?: string; cuentaBancariaId?: number; limite?: number } = {}): Promise<Cheque[]> {
  const cond = ["k.empresa_id=?", "k.entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { if (!["EMITIDO", "ENTREGADO", "COBRADO", "ANULADO"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO"); cond.push("k.estado=?"); p.push(f.estado); }
  if (f.cuentaBancariaId) { cond.push("k.cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  p.push(Math.min(Math.max(1, f.limite ?? 200), 500));
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} ${FROM} WHERE ${cond.join(" AND ")} ORDER BY k.id DESC LIMIT ?`, p);
  return rows.map(chk);
}
