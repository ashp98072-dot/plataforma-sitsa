import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { anularCheque } from "./cheques";
import { ErrorTes } from "./errores";
import { bloquear, conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-07 D — CHEQUES POSFECHADOS EMITIDOS (H13), propiedad de Tesorería. Laboratorio. Separado de los cheques RECIBIDOS (cheques-recibidos.ts).
 * Superpone un registro sobre el cheque emitido (`tes_cheques`, escritor propietario `emitirCheque`) sin duplicar su ciclo EMITIDO→ENTREGADO→COBRADO/ANULADO:
 *   DECLARAR (fecha del cheque posterior a la emisión, dentro del máximo configurado) → AUTORIZAR (otra persona, si la política lo exige) → [ENTREGAR con el escritor de cheques, que lo exige]
 *   → RECHAZAR (rechazo bancario: motivo + evidencia, cheque ENTREGADO y fecha cumplida) → REPONER (el rechazado debe estar ANULADO con el escritor de cheques; se vincula el cheque sustituto del mismo monto y cuenta).
 *   CANCELAR (antes de la fecha) delega en `anularCheque` (reversa el asiento de emisión y libera el número) en la MISMA transacción.
 * POLÍTICA CONFIGURABLE por entidad (`configurarPoliticaPosfechados`): máximo de días (sin configurar NO se permite posfechar), autorización requerida, cobro anticipado permitido o no (guarda en la conciliación),
 * y regla de disponibilidad: hoy SOLO DESDE_EMISION (conservadora: el cheque resta de la disponibilidad desde que se emite, como ya hace G13). DESDE_FECHA queda PENDIENTE de una decisión de Tesorería y no se acepta para no dejar configuración sin efecto.
 * NO contabiliza por sí mismo ni cancela cartera; el rechazo bancario NO reversa asientos (requiere política de Contabilidad y evidencia): solo deja el cheque sin cobrar y habilita la reposición.
 * Orden de bloqueos: empresa → entidad (conTxTes) → cheque → posfechado → bitácora.
 */
export type PoliticaPosfechados = { maxDiasPosfecha: number | null; requiereAutorizacion: boolean; disponibilidad: "DESDE_EMISION"; permitirCobroAnticipado: boolean };
export type Posfechado = { id: number; chequeId: number; fechaCheque: string; estado: string; declaradoPor: number; autorizadoPor: number | null; rechazadoPor: number | null; motivoRechazo: string | null; evidenciaRechazo: string | null; motivoCancelacion: string | null; reponeAId: number | null; repuestoPorId: number | null; version: number };
const SEL = "id, cheque_id, DATE_FORMAT(fecha_cheque,'%Y-%m-%d') fc, estado, declarado_por, autorizado_por, rechazado_por, motivo_rechazo, evidencia_rechazo, motivo_cancelacion, repone_a_id, repuesto_por_id, version";
const n = (v: unknown) => (v == null ? null : Number(v));
const fila = (x: RowDataPacket): Posfechado => ({ id: Number(x.id), chequeId: Number(x.cheque_id), fechaCheque: x.fc, estado: x.estado, declaradoPor: Number(x.declarado_por), autorizadoPor: n(x.autorizado_por), rechazadoPor: n(x.rechazado_por), motivoRechazo: x.motivo_rechazo ?? null, evidenciaRechazo: x.evidencia_rechazo ?? null, motivoCancelacion: x.motivo_cancelacion ?? null, reponeAId: n(x.repone_a_id), repuestoPorId: n(x.repuesto_por_id), version: Number(x.version) });
const textoMin = (v: unknown, campo: string, min: number) => { const t = texto(v, campo, 300) ?? ""; if (t.length < min) throw new ErrorTes(`${campo}: mínimo ${min} caracteres.`, 400, "CAMPO_INVALIDO"); return t; };
const hoyIso = (v: unknown) => { const s = v == null ? new Date().toISOString().slice(0, 10) : String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ErrorTes("Fecha inválida (AAAA-MM-DD).", 400, "CAMPO_INVALIDO"); return s; };
const dias = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000);
const ev = (c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number, accion: string, ant: string | null, nuevo: string | null, motivo?: string | null) =>
  c.query("INSERT INTO tes_cheque_posfechado_eventos_lab (empresa_id, entidad_id, posfechado_id, accion, estado_anterior, estado_nuevo, usuario_id, motivo) VALUES (?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, id, accion, ant, nuevo, actor.id, motivo ?? null]);
async function politicaTx(c: PoolConnection, a: AmbitoTes): Promise<PoliticaPosfechados> {
  const [r] = await c.query<RowDataPacket[]>("SELECT max_dias_posfecha, requiere_autorizacion, disponibilidad, permitir_cobro_anticipado FROM tes_posfechado_politica_lab WHERE empresa_id=? AND entidad_id=?", [a.empresaId, a.entidadId]);
  return r.length ? { maxDiasPosfecha: n(r[0].max_dias_posfecha), requiereAutorizacion: Number(r[0].requiere_autorizacion) === 1, disponibilidad: r[0].disponibilidad, permitirCobroAnticipado: Number(r[0].permitir_cobro_anticipado) === 1 } : { maxDiasPosfecha: null, requiereAutorizacion: true, disponibilidad: "DESDE_EMISION", permitirCobroAnticipado: false };
}
const cargar = async (c: PoolConnection, a: AmbitoTes, id: number) => { const r = await bloquear(c, `SELECT ${SEL} FROM tes_cheque_posfechado_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, entero(id, "Posfechado")]); if (!r.length) throw new ErrorTes("El posfechado no existe en esta entidad.", 404, "POSFECHADO_NO_ENCONTRADO"); return fila(r[0]); };
const chequeDe = async (c: PoolConnection, a: AmbitoTes, id: number) => { const r = await bloquear(c, "SELECT k.id, k.estado, k.cuenta_bancaria_id, d.monto, DATE_FORMAT(k.fecha_cheque,'%Y-%m-%d') fc, DATE_FORMAT(k.emitido_en,'%Y-%m-%d') emitido, k.version FROM tes_cheques k JOIN tes_desembolsos d ON d.empresa_id=k.empresa_id AND d.entidad_id=k.entidad_id AND d.id=k.desembolso_id WHERE k.empresa_id=? AND k.entidad_id=? AND k.id=? FOR UPDATE", [a.empresaId, a.entidadId, entero(id, "Cheque")]); if (!r.length) throw new ErrorTes("El cheque no existe en esta entidad.", 404, "CHEQUE_NO_ENCONTRADO"); return r[0]; };
const exigirVersion = (p: Posfechado, v: unknown) => { if (entero(v, "Versión") !== p.version) throw new ErrorTes("El posfechado cambió; recarga e inténtalo de nuevo.", 409, "VERSION_OBSOLETA"); };
const invalido = (p: Posfechado, accion: string) => new ErrorTes(`No se puede ${accion} un posfechado en estado ${p.estado}.`, 409, "POSFECHADO_ESTADO_INVALIDO");

export async function configurarPoliticaPosfechados(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>) {
  const max = d.maxDiasPosfecha == null || d.maxDiasPosfecha === "" ? null : entero(d.maxDiasPosfecha, "Máximo de días", 365);
  const disp = String(d.disponibilidad ?? "DESDE_EMISION"); if (disp !== "DESDE_EMISION") throw new ErrorTes("Regla de disponibilidad inválida.", 400, "CAMPO_INVALIDO");
  const req = d.requiereAutorizacion === false || d.requiereAutorizacion === 0 ? 0 : 1, ant = d.permitirCobroAnticipado === true || d.permitirCobroAnticipado === 1 ? 1 : 0;
  return conTxTes(a, actor, async c => { await c.query("INSERT INTO tes_posfechado_politica_lab (empresa_id, entidad_id, max_dias_posfecha, requiere_autorizacion, disponibilidad, permitir_cobro_anticipado, actualizado_por) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE max_dias_posfecha=VALUES(max_dias_posfecha), requiere_autorizacion=VALUES(requiere_autorizacion), disponibilidad=VALUES(disponibilidad), permitir_cobro_anticipado=VALUES(permitir_cobro_anticipado), actualizado_por=VALUES(actualizado_por)", [a.empresaId, a.entidadId, max, req, disp, ant, actor.id]); return politicaTx(c, a); });
}
export const obtenerPoliticaPosfechados = async (a: AmbitoTes) => { const c = await getPool().getConnection(); try { return await politicaTx(c, a); } finally { c.release(); } };

export async function declararPosfechado(a: AmbitoTes, actor: ActorTes, chequeId: number) {
  return conTxTes(a, actor, async c => {
    const k = await chequeDe(c, a, chequeId), pol = await politicaTx(c, a);
    if (k.estado !== "EMITIDO") throw new ErrorTes("Solo se posfecha un cheque EMITIDO que aún no se entregó.", 409, "CHEQUE_ESTADO_INVALIDO");
    if (pol.maxDiasPosfecha == null) throw new ErrorTes("La política de posfechados no está configurada: no se permite posfechar.", 409, "POSFECHADO_SIN_POLITICA");
    const dd = dias(k.emitido, k.fc);
    if (dd < 1) throw new ErrorTes("La fecha del cheque no es posterior a la de emisión.", 409, "NO_ES_POSFECHADO");
    if (dd > pol.maxDiasPosfecha) throw new ErrorTes(`La fecha del cheque excede el máximo de ${pol.maxDiasPosfecha} días de posfecha.`, 409, "POSFECHADO_EXCEDE_MAXIMO");
    const [dup] = await c.query<RowDataPacket[]>("SELECT id FROM tes_cheque_posfechado_lab WHERE empresa_id=? AND entidad_id=? AND cheque_id=? FOR UPDATE", [a.empresaId, a.entidadId, k.id]);
    if (dup.length) throw new ErrorTes("El cheque ya está declarado como posfechado.", 409, "POSFECHADO_DUPLICADO");
    const estado = pol.requiereAutorizacion ? "PROGRAMADO" : "AUTORIZADO";
    const [r] = await c.query<ResultSetHeader>("INSERT INTO tes_cheque_posfechado_lab (empresa_id, entidad_id, cheque_id, fecha_cheque, estado, declarado_por) VALUES (?,?,?,?,?,?)", [a.empresaId, a.entidadId, k.id, k.fc, estado, actor.id]);
    await ev(c, a, actor, Number(r.insertId), "DECLARAR", null, estado);
    return cargar(c, a, Number(r.insertId));
  });
}
export async function autorizarPosfechado(a: AmbitoTes, actor: ActorTes, id: number, version: unknown) {
  return conTxTes(a, actor, async c => {
    const p = await cargar(c, a, id); exigirVersion(p, version);
    if (p.estado !== "PROGRAMADO") throw invalido(p, "autorizar");
    if (p.declaradoPor === actor.id) throw new ErrorTes("El posfechado lo autoriza otra persona distinta de quien lo declaró.", 403, "AUTORIZACION_INDEPENDIENTE");
    await c.query("UPDATE tes_cheque_posfechado_lab SET estado='AUTORIZADO', autorizado_por=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, p.id]);
    await ev(c, a, actor, p.id, "AUTORIZAR", "PROGRAMADO", "AUTORIZADO");
    return cargar(c, a, p.id);
  });
}
/** Cancelación antes de la fecha: anula el cheque con su escritor propietario (reversa la emisión y libera el número) en la misma transacción. */
export async function cancelarPosfechado(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = textoMin(d.motivo, "Motivo", 5), hoy = hoyIso(d.hoy);
  return conTxTes(a, actor, async c => {
    const p = await cargar(c, a, id); exigirVersion(p, d.version);
    if (!["PROGRAMADO", "AUTORIZADO"].includes(p.estado)) throw invalido(p, "cancelar");
    if (p.fechaCheque <= hoy) throw new ErrorTes("La fecha del cheque ya se cumplió: no se cancela como posfechado; anúlalo con el procedimiento de cheques.", 409, "POSFECHADO_FECHA_CUMPLIDA");
    const k = await chequeDe(c, a, p.chequeId);
    await anularCheque(a, actor, p.chequeId, { version: Number(k.version), motivo }, c);
    await c.query("UPDATE tes_cheque_posfechado_lab SET estado='CANCELADO', motivo_cancelacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [motivo, a.empresaId, a.entidadId, p.id]);
    await ev(c, a, actor, p.id, "CANCELAR", p.estado, "CANCELADO", motivo);
    return cargar(c, a, p.id);
  });
}
export async function rechazarPosfechado(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = textoMin(d.motivo, "Motivo del rechazo", 5), evidencia = textoMin(d.evidencia, "Evidencia del rechazo", 5), hoy = hoyIso(d.hoy);
  return conTxTes(a, actor, async c => {
    const p = await cargar(c, a, id); exigirVersion(p, d.version);
    if (p.estado !== "AUTORIZADO") throw invalido(p, "rechazar");
    if (p.fechaCheque > hoy) throw new ErrorTes("El banco no puede rechazar un cheque cuya fecha aún no se cumple.", 409, "POSFECHADO_ANTES_DE_FECHA");
    const k = await chequeDe(c, a, p.chequeId);
    if (k.estado !== "ENTREGADO") throw new ErrorTes("Solo se rechaza un cheque ENTREGADO y sin cobrar.", 409, "CHEQUE_ESTADO_INVALIDO");
    await c.query("UPDATE tes_cheque_posfechado_lab SET estado='RECHAZADO', rechazado_por=?, motivo_rechazo=?, evidencia_rechazo=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, evidencia, a.empresaId, a.entidadId, p.id]);
    await ev(c, a, actor, p.id, "RECHAZAR", "AUTORIZADO", "RECHAZADO", motivo);
    return cargar(c, a, p.id);
  });
}
/** Reposición: el cheque rechazado ya fue ANULADO con el escritor de cheques; se vincula el cheque sustituto (otra emisión) del mismo monto y cuenta. No crea cheques ni asientos. */
export async function reponerPosfechado(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const sustitutoId = entero(d.chequeSustitutoId, "Cheque sustituto");
  return conTxTes(a, actor, async c => {
    const p = await cargar(c, a, id); exigirVersion(p, d.version);
    if (p.estado !== "RECHAZADO") throw invalido(p, "reponer");
    const viejo = await chequeDe(c, a, p.chequeId);
    if (viejo.estado !== "ANULADO") throw new ErrorTes("Antes de reponer, el cheque rechazado debe anularse con el procedimiento de cheques (evita duplicar la obligación).", 409, "REPOSICION_REQUIERE_ANULACION");
    const nuevo = await chequeDe(c, a, sustitutoId);
    if (nuevo.id === viejo.id) throw new ErrorTes("El sustituto no puede ser el mismo cheque.", 409, "CAMPO_INVALIDO");
    if (nuevo.estado !== "EMITIDO") throw new ErrorTes("El cheque sustituto debe estar EMITIDO y sin entregar.", 409, "CHEQUE_ESTADO_INVALIDO");
    if (Number(nuevo.cuenta_bancaria_id) !== Number(viejo.cuenta_bancaria_id) || !new Decimal(String(nuevo.monto)).eq(String(viejo.monto))) throw new ErrorTes("El sustituto debe ser de la misma cuenta y por el mismo monto.", 409, "REPOSICION_NO_COINCIDE");
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM tes_cheque_posfechado_lab WHERE empresa_id=? AND entidad_id=? AND (cheque_id=? OR repone_a_id=?) FOR UPDATE", [a.empresaId, a.entidadId, nuevo.id, p.id]);
    if (ya.length) throw new ErrorTes("El sustituto ya está vinculado.", 409, "POSFECHADO_DUPLICADO");
    const pol = await politicaTx(c, a), fc = String(nuevo.fc), dd = dias(String(nuevo.emitido), fc);
    // El sustituto es un posfechado más: mismas reglas de fecha y autorización
    if (dd >= 1 && (pol.maxDiasPosfecha == null || dd > pol.maxDiasPosfecha)) throw new ErrorTes("La fecha del cheque sustituto no cumple la política de posfechados.", 409, "POSFECHADO_EXCEDE_MAXIMO");
    const estado = pol.requiereAutorizacion ? "PROGRAMADO" : "AUTORIZADO";
    const [r] = await c.query<ResultSetHeader>("INSERT INTO tes_cheque_posfechado_lab (empresa_id, entidad_id, cheque_id, fecha_cheque, estado, declarado_por, repone_a_id) VALUES (?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, nuevo.id, fc, estado, actor.id, p.id]);
    await c.query("UPDATE tes_cheque_posfechado_lab SET estado='REPUESTO', repuesto_por_id=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [Number(r.insertId), a.empresaId, a.entidadId, p.id]);
    await ev(c, a, actor, p.id, "REPONER", "RECHAZADO", "REPUESTO"); await ev(c, a, actor, Number(r.insertId), "DECLARAR_REPOSICION", null, estado);
    return { original: await cargar(c, a, p.id), sustituto: await cargar(c, a, Number(r.insertId)) };
  });
}
export async function listarPosfechados(a: AmbitoTes, f: { estado?: string } = {}) {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_cheque_posfechado_lab WHERE empresa_id=? AND entidad_id=? ${f.estado ? "AND estado=?" : ""} ORDER BY id DESC LIMIT 500`, f.estado ? [a.empresaId, a.entidadId, f.estado] : [a.empresaId, a.entidadId]);
  return r.map(fila);
}
export async function historialPosfechado(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_cheque_posfechado_eventos_lab WHERE empresa_id=? AND entidad_id=? AND posfechado_id=? ORDER BY id", [a.empresaId, a.entidadId, entero(id, "Posfechado")]);
  const nombres = await nombresUsuarios(getPool(), r.map(z => Number(z.usuario_id)));
  return r.map(e => ({ id: Number(e.id), accion: e.accion, anterior: e.estado_anterior ?? null, nuevo: e.estado_nuevo ?? null, usuarioId: Number(e.usuario_id), usuario: nombres.get(Number(e.usuario_id)) ?? null, motivo: e.motivo ?? null, en: e.en }));
}
/** Guardas llamadas por los escritores propietarios de cheques y conciliación (en su transacción). Toleran bases sin la tabla. */
export async function exigirPosfechadoEntregableTx(c: PoolConnection, a: AmbitoTes, chequeId: number) {
  const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM tes_cheque_posfechado_lab WHERE empresa_id=? AND entidad_id=? AND cheque_id=? FOR UPDATE", [a.empresaId, a.entidadId, chequeId]).catch(() => [[] as RowDataPacket[]]);
  if (r.length && r[0].estado !== "AUTORIZADO") throw new ErrorTes(`El cheque posfechado no puede entregarse en estado ${r[0].estado}: requiere autorización independiente.`, 409, "POSFECHADO_SIN_AUTORIZACION");
}
export async function exigirCobroNoAnticipadoTx(c: PoolConnection, a: AmbitoTes, chequeId: number, fechaLinea: string) {
  const [r] = await c.query<RowDataPacket[]>("SELECT DATE_FORMAT(p.fecha_cheque,'%Y-%m-%d') fc, COALESCE(q.permitir_cobro_anticipado,0) ant FROM tes_cheque_posfechado_lab p LEFT JOIN tes_posfechado_politica_lab q ON q.empresa_id=p.empresa_id AND q.entidad_id=p.entidad_id WHERE p.empresa_id=? AND p.entidad_id=? AND p.cheque_id=?", [a.empresaId, a.entidadId, chequeId]).catch(() => [[] as RowDataPacket[]]);
  if (r.length && Number(r[0].ant) !== 1 && fechaLinea < String(r[0].fc)) throw new ErrorTes(`El cheque posfechado se cobró en el banco el ${fechaLinea}, antes de su fecha ${r[0].fc}: requiere revisión (cobro anticipado no permitido por la política).`, 409, "POSFECHADO_COBRO_ANTICIPADO");
}
