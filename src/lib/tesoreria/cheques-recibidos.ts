import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { ErrorTes } from "./errores";
import { bloquear, conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-06 C — CHEQUES RECIBIDOS Y POSFECHADOS (E11/H13), propiedad de Tesorería. Laboratorio.
 * Separado de los cheques EMITIDOS (`tes_cheques`). Ciclo: REGISTRADO → EN_CUSTODIA → POR_CONSIGNAR (solicitud) → CONSIGNADO (confirma OTRA persona) → ACREDITADO (evidencia bancaria,
 * otra persona distinta de quien solicitó); RECHAZADO (motivo + evidencia) desde POR_CONSIGNAR/CONSIGNADO; CANCELADO antes de consignar. Bitácora en `tes_cheques_recibidos_eventos_lab`.
 *
 * NO HACE (a propósito, hasta que Contabilidad apruebe la política y exista evidencia):
 *   - ningún asiento, ninguna entrada en el libro de bancos, ningún efecto en la disponibilidad bancaria ni en el saldo del Mayor;
 *   - ninguna cancelación de cartera. CxC (Codex) la hace con SU escritor y, para ello, consume el CONTRATO de abajo.
 *
 * CONTRATO TRANSACCIONAL PARA CODEX (todo en la conexión del llamador; Tesorería no abre ni confirma nada si se le pasa `existente`):
 *   chequeRecibidoParaCobroTx(c, a, id)            → bloquea la fila FOR UPDATE y devuelve { aplicable, motivoBloqueo }. `aplicable` solo es true con estado ACREDITADO (evidencia bancaria
 *                                                    acreditada por otra persona) y sin vínculo previo. Posfechado no vencido, EN_CUSTODIA, CONSIGNADO, RECHAZADO o CANCELADO → no aplicable.
 *   vincularChequeRecibidoACobroTx(c, a, actor, id, cobroRef) → marca el cheque como aplicado a UN cobro (único; el mismo cobroRef es idempotente; otro → CHEQUE_YA_APLICADO).
 *   liberarChequeRecibidoDeCobroTx(c, a, actor, id, cobroRef, motivo) → deshace el vínculo cuando CxC anula el cobro.
 *   Orden de bloqueos: empresa → entidad (conTxTes) → cuenta bancaria → cheque recibido → bitácora. El llamador toma antes los documentos de CxC.
 * La vigencia (días desde la fecha del cheque) es una política CONFIGURABLE por entidad; sin configurar no se calcula vencimiento (no se inventa un plazo).
 */
export type EstadoChequeRecibido = "REGISTRADO" | "EN_CUSTODIA" | "POR_CONSIGNAR" | "CONSIGNADO" | "ACREDITADO" | "RECHAZADO" | "CANCELADO";
export type ChequeRecibido = { id: number; terceroNombre: string; terceroRef: string | null; bancoEmisor: string; numeroCheque: string; cuentaEmisora: string; monto: string; moneda: string; fechaRecepcion: string; fechaCheque: string; fechaVence: string | null; posfechado: boolean;
  estado: EstadoChequeRecibido; custodio: string | null; ubicacion: string | null; cuentaBancariaId: number | null; fechaConsignacion: string | null; boleta: string | null; evidenciaAcreditacion: string | null; motivoRechazo: string | null; evidenciaRechazo: string | null; motivoCancelacion: string | null;
  cobroRef: string | null; version: number; creadoPor: number; solicitadoPor: number | null; confirmadoPor: number | null; acreditadoPor: number | null; rechazadoPor: number | null };
const SEL = "id, tercero_nombre, tercero_ref, banco_emisor, numero_cheque, cuenta_emisora, monto, moneda, DATE_FORMAT(fecha_recepcion,'%Y-%m-%d') fr, DATE_FORMAT(fecha_cheque,'%Y-%m-%d') fc, DATE_FORMAT(fecha_vence,'%Y-%m-%d') fv, posfechado, estado, custodio, ubicacion, cuenta_bancaria_id, DATE_FORMAT(fecha_consignacion,'%Y-%m-%d') fcons, boleta, evidencia_acreditacion, motivo_rechazo, evidencia_rechazo, motivo_cancelacion, cobro_ref, version, creado_por, solicitado_por, confirmado_por, acreditado_por, rechazado_por";
const n = (v: unknown) => (v == null ? null : Number(v));
const fila = (x: RowDataPacket): ChequeRecibido => ({ id: Number(x.id), terceroNombre: x.tercero_nombre, terceroRef: x.tercero_ref ?? null, bancoEmisor: x.banco_emisor, numeroCheque: x.numero_cheque, cuentaEmisora: x.cuenta_emisora, monto: new Decimal(String(x.monto)).toFixed(2), moneda: x.moneda, fechaRecepcion: x.fr, fechaCheque: x.fc, fechaVence: x.fv ?? null, posfechado: Number(x.posfechado) === 1,
  estado: x.estado, custodio: x.custodio ?? null, ubicacion: x.ubicacion ?? null, cuentaBancariaId: n(x.cuenta_bancaria_id), fechaConsignacion: x.fcons ?? null, boleta: x.boleta ?? null, evidenciaAcreditacion: x.evidencia_acreditacion ?? null, motivoRechazo: x.motivo_rechazo ?? null, evidenciaRechazo: x.evidencia_rechazo ?? null, motivoCancelacion: x.motivo_cancelacion ?? null,
  cobroRef: x.cobro_ref ?? null, version: Number(x.version), creadoPor: Number(x.creado_por), solicitadoPor: n(x.solicitado_por), confirmadoPor: n(x.confirmado_por), acreditadoPor: n(x.acreditado_por), rechazadoPor: n(x.rechazado_por) });
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const fechaIso = (v: unknown, campo: string) => { const s = typeof v === "string" ? v.trim() : ""; const d = /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : null; if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new ErrorTes(`${campo}: fecha inválida (AAAA-MM-DD).`, 400, "CAMPO_INVALIDO"); return s; };
const importe = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorTes("Monto inválido: mayor que cero con máximo dos decimales.", 400, "CAMPO_INVALIDO"); return new Decimal(s).toFixed(2); };
const sumarDias = (f: string, dias: number) => { const d = new Date(`${f}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const evento = (c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number, accion: string, ant: string | null, nuevo: string | null, motivo?: string | null, detalle?: Record<string, unknown>) =>
  c.query("INSERT INTO tes_cheques_recibidos_eventos_lab (empresa_id, entidad_id, cheque_id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, detalle) VALUES (?,?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, id, accion, ant, nuevo, actor.id, motivo ?? null, detalle ? JSON.stringify(detalle) : null]);
async function cargar(c: PoolConnection, a: AmbitoTes, id: number): Promise<ChequeRecibido> {
  const r = await bloquear(c, `SELECT ${SEL} FROM tes_cheques_recibidos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, entero(id, "Cheque recibido")]);
  if (!r.length) throw new ErrorTes("El cheque recibido no existe en esta entidad.", 404, "CHEQUE_RECIBIDO_NO_ENCONTRADO");
  return fila(r[0]);
}
const exigirVersion = (ch: ChequeRecibido, v: unknown) => { if (entero(v, "Versión") !== ch.version) throw new ErrorTes("El cheque cambió; recarga e inténtalo de nuevo.", 409, "VERSION_OBSOLETA"); };
const estadoInvalido = (ch: ChequeRecibido, accion: string) => new ErrorTes(`No se puede ${accion} un cheque recibido en estado ${ch.estado}.`, 409, "CHEQUE_RECIBIDO_ESTADO_INVALIDO");
const fin = async (c: PoolConnection, a: AmbitoTes, id: number) => cargar(c, a, id);
const aplicar = (c: PoolConnection, a: AmbitoTes, id: number, sets: string, params: unknown[]) => c.query(`UPDATE tes_cheques_recibidos_lab SET ${sets}, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?`, [...params, a.empresaId, a.entidadId, id]);

export async function configurarVigenciaChequeRecibido(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>) {
  const dias = d.vigenciaDias == null || d.vigenciaDias === "" ? null : entero(d.vigenciaDias, "Vigencia (días)", 365);
  return conTxTes(a, actor, async c => { await c.query("INSERT INTO tes_cheque_recibido_politica_lab (empresa_id, entidad_id, vigencia_dias, actualizado_por) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE vigencia_dias=VALUES(vigencia_dias), actualizado_por=VALUES(actualizado_por)", [a.empresaId, a.entidadId, dias, actor.id]); return { vigenciaDias: dias }; });
}
export async function registrarChequeRecibido(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>, existente?: PoolConnection): Promise<{ cheque: ChequeRecibido; reutilizado: boolean }> {
  const tercero = norm(texto(d.terceroNombre, "Tercero", 200)!), terceroRef = d.terceroRef == null || d.terceroRef === "" ? null : norm(texto(d.terceroRef, "Referencia del tercero", 60)!);
  const banco = norm(texto(d.bancoEmisor, "Banco emisor", 120)!), numero = norm(texto(d.numeroCheque, "Número de cheque", 40)!), cuentaE = norm(texto(d.cuentaEmisora, "Cuenta emisora", 60)!);
  if (tercero.length < 3 || banco.length < 2) throw new ErrorTes("Identifica al tercero y al banco emisor.", 400, "CAMPO_INVALIDO");
  const monto = importe(d.monto), fr = fechaIso(d.fechaRecepcion, "Fecha de recepción"), fc = fechaIso(d.fechaCheque, "Fecha del cheque");
  if (String(d.moneda ?? "GTQ") !== "GTQ") throw new ErrorTes("Solo GTQ: no hay política de conversión aprobada.", 409, "MONEDA_NO_SOPORTADA");
  const clave = String(d.clave ?? ""); if (!/^[A-Za-z0-9_-]{16,80}$/.test(clave)) throw new ErrorTes("Clave de idempotencia inválida.", 400, "CLAVE_INVALIDA");
  const huella = hash([a.empresaId, a.entidadId, tercero, terceroRef, banco, numero, cuentaE, monto, fr, fc]);
  return conTxTes(a, actor, async c => {
    const prev = await bloquear(c, `SELECT ${SEL}, huella FROM tes_cheques_recibidos_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE`, [a.empresaId, a.entidadId, clave]);
    if (prev.length) { if (prev[0].huella !== huella) throw new ErrorTes("La clave ya se usó con otro contenido.", 409, "CLAVE_REUTILIZADA"); return { cheque: fila(prev[0]), reutilizado: true }; }
    const dup = await bloquear(c, "SELECT id FROM tes_cheques_recibidos_lab WHERE empresa_id=? AND entidad_id=? AND banco_emisor=? AND numero_cheque=? AND cuenta_emisora=? FOR UPDATE", [a.empresaId, a.entidadId, banco, numero, cuentaE]);
    if (dup.length) throw new ErrorTes("Ese cheque ya fue registrado (mismo banco, cuenta y número).", 409, "CHEQUE_DUPLICADO");
    if (fc < sumarDias(fr, -365)) throw new ErrorTes("El cheque tiene más de un año de antigüedad respecto a su recepción.", 409, "CHEQUE_VENCIDO");
    const [pol] = await c.query<RowDataPacket[]>("SELECT vigencia_dias FROM tes_cheque_recibido_politica_lab WHERE empresa_id=? AND entidad_id=?", [a.empresaId, a.entidadId]);
    const dias = pol.length && pol[0].vigencia_dias != null ? Number(pol[0].vigencia_dias) : null, vence = dias == null ? null : sumarDias(fc, dias);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_cheques_recibidos_lab (empresa_id, entidad_id, tercero_nombre, tercero_ref, banco_emisor, numero_cheque, cuenta_emisora, monto, fecha_recepcion, fecha_cheque, fecha_vence, posfechado, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, tercero, terceroRef, banco, numero, cuentaE, monto, fr, fc, vence, fc > fr ? 1 : 0, clave, huella, actor.id]);
    await evento(c, a, actor, Number(r.insertId), "REGISTRAR", null, "REGISTRADO", null, { monto, fechaCheque: fc, posfechado: fc > fr, fechaVence: vence });
    return { cheque: await fin(c, a, Number(r.insertId)), reutilizado: false };
  }, existente);
}
export async function custodiarChequeRecibido(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const custodio = norm(texto(d.custodio, "Custodio", 120)!), ubicacion = norm(texto(d.ubicacion, "Ubicación", 120)!);
  return conTxTes(a, actor, async c => { const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (ch.estado !== "REGISTRADO" && ch.estado !== "EN_CUSTODIA") throw estadoInvalido(ch, "poner en custodia");
    await aplicar(c, a, id, "estado='EN_CUSTODIA', custodio=?, ubicacion=?", [custodio, ubicacion]); await evento(c, a, actor, id, "CUSTODIAR", ch.estado, "EN_CUSTODIA", null, { custodio, ubicacion }); return fin(c, a, id); });
}
export async function solicitarConsignacion(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const cuenta = entero(d.cuentaBancariaId, "Cuenta bancaria"), fecha = fechaIso(d.fechaConsignacion, "Fecha de consignación"), boleta = norm(texto(d.boleta, "Boleta de depósito", 40)!);
  return conTxTes(a, actor, async c => {
    const [cb] = await c.query<RowDataPacket[]>("SELECT id, moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? AND activa=1 FOR UPDATE", [a.empresaId, a.entidadId, cuenta]);
    if (!cb.length) throw new ErrorTes("La cuenta bancaria no existe o no está activa en esta entidad.", 404, "CUENTA_NO_DISPONIBLE");
    if (cb[0].moneda !== "GTQ") throw new ErrorTes("La cuenta destino debe ser GTQ.", 409, "MONEDA_NO_SOPORTADA");
    const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (ch.estado !== "EN_CUSTODIA") throw estadoInvalido(ch, "consignar");
    if (fecha < ch.fechaRecepcion) throw new ErrorTes("La consignación no puede preceder a la recepción.", 409, "FECHA_INVALIDA");
    if (fecha < ch.fechaCheque) throw new ErrorTes(`Cheque posfechado: no puede consignarse antes de ${ch.fechaCheque}.`, 409, "POSFECHADO_NO_VENCIDO");
    if (ch.fechaVence && fecha > ch.fechaVence) throw new ErrorTes(`El cheque venció el ${ch.fechaVence} (vigencia configurada).`, 409, "CHEQUE_VENCIDO");
    await aplicar(c, a, id, "estado='POR_CONSIGNAR', cuenta_bancaria_id=?, fecha_consignacion=?, boleta=?, solicitado_por=?", [cuenta, fecha, boleta, actor.id]);
    await evento(c, a, actor, id, "SOLICITAR_CONSIGNACION", "EN_CUSTODIA", "POR_CONSIGNAR", null, { cuenta, fecha, boleta }); return fin(c, a, id);
  });
}
export async function confirmarConsignacion(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  return conTxTes(a, actor, async c => { const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (ch.estado !== "POR_CONSIGNAR") throw estadoInvalido(ch, "confirmar la consignación de");
    if (ch.solicitadoPor === actor.id) throw new ErrorTes("La consignación la confirma otra persona distinta de quien la solicitó.", 403, "AUTORIZACION_INDEPENDIENTE");
    await aplicar(c, a, id, "estado='CONSIGNADO', confirmado_por=?", [actor.id]); await evento(c, a, actor, id, "CONFIRMAR_CONSIGNACION", "POR_CONSIGNAR", "CONSIGNADO"); return fin(c, a, id); });
}
export async function acreditarChequeRecibido(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const evid = norm(texto(d.evidencia, "Evidencia bancaria (referencia del extracto o boleta acreditada)", 200)!);
  if (evid.length < 5) throw new ErrorTes("La evidencia bancaria debe tener al menos 5 caracteres.", 400, "EVIDENCIA_REQUERIDA");
  return conTxTes(a, actor, async c => { const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (ch.estado !== "CONSIGNADO") throw estadoInvalido(ch, "acreditar");
    if (ch.solicitadoPor === actor.id) throw new ErrorTes("La acreditación la registra otra persona distinta de quien solicitó la consignación.", 403, "AUTORIZACION_INDEPENDIENTE");
    await aplicar(c, a, id, "estado='ACREDITADO', evidencia_acreditacion=?, acreditado_por=?", [evid, actor.id]); await evento(c, a, actor, id, "ACREDITAR", "CONSIGNADO", "ACREDITADO", null, { evidencia: evid }); return fin(c, a, id); });
}
export async function rechazarChequeRecibido(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = norm(texto(d.motivo, "Motivo del rechazo", 300)!), evid = norm(texto(d.evidencia, "Evidencia del rechazo (nota o devolución del banco)", 200)!);
  if (motivo.length < 5 || evid.length < 5) throw new ErrorTes("Motivo y evidencia del rechazo: mínimo 5 caracteres.", 400, "EVIDENCIA_REQUERIDA");
  return conTxTes(a, actor, async c => { const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (ch.estado !== "POR_CONSIGNAR" && ch.estado !== "CONSIGNADO") throw estadoInvalido(ch, "rechazar");
    await aplicar(c, a, id, "estado='RECHAZADO', motivo_rechazo=?, evidencia_rechazo=?, rechazado_por=?", [motivo, evid, actor.id]); await evento(c, a, actor, id, "RECHAZAR", ch.estado, "RECHAZADO", motivo, { evidencia: evid }); return fin(c, a, id); });
}
export async function cancelarChequeRecibido(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = norm(texto(d.motivo, "Motivo de la cancelación", 300)!); if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "MOTIVO_REQUERIDO");
  return conTxTes(a, actor, async c => { const ch = await cargar(c, a, id); exigirVersion(ch, d.version);
    if (!["REGISTRADO", "EN_CUSTODIA", "POR_CONSIGNAR"].includes(ch.estado)) throw estadoInvalido(ch, "cancelar");
    await aplicar(c, a, id, "estado='CANCELADO', motivo_cancelacion=?", [motivo]); await evento(c, a, actor, id, "CANCELAR", ch.estado, "CANCELADO", motivo); return fin(c, a, id); });
}
export async function listarChequesRecibidos(a: AmbitoTes, f: { estado?: string; hoy?: string } = {}) {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_cheques_recibidos_lab WHERE empresa_id=? AND entidad_id=? ${f.estado ? "AND estado=?" : ""} ORDER BY id DESC LIMIT 500`, f.estado ? [a.empresaId, a.entidadId, f.estado] : [a.empresaId, a.entidadId]);
  const hoy = f.hoy ?? new Date().toISOString().slice(0, 10);
  return r.map(x => { const ch = fila(x); return { ...ch, vencido: !!ch.fechaVence && ch.fechaVence < hoy && ["REGISTRADO", "EN_CUSTODIA", "POR_CONSIGNAR"].includes(ch.estado), consignableDesde: ch.fechaCheque }; });
}
export async function historialChequeRecibido(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_cheques_recibidos_eventos_lab WHERE empresa_id=? AND entidad_id=? AND cheque_id=? ORDER BY id", [a.empresaId, a.entidadId, entero(id, "Cheque recibido")]);
  const nombres = await nombresUsuarios(getPool(), r.map(z => Number(z.usuario_id)));
  return r.map(e => ({ id: Number(e.id), accion: e.accion, anterior: e.estado_anterior ?? null, nuevo: e.estado_nuevo ?? null, usuarioId: Number(e.usuario_id), usuario: nombres.get(Number(e.usuario_id)) ?? null, motivo: e.motivo ?? null, en: e.en }));
}
export const csvChequesRecibidos = (fs: Awaited<ReturnType<typeof listarChequesRecibidos>>) => ["id,tercero,banco,numero,monto,fecha_cheque,posfechado,estado", ...fs.map(x => [x.id, x.terceroNombre, x.bancoEmisor, x.numeroCheque, x.monto, x.fechaCheque, x.posfechado ? "SI" : "NO", x.estado].map(v => { const t = String(v); return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; }).map(t => /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t).join(","))].join("\n");

// ── Contrato para CxC (Codex): la conexión y la transacción son del llamador ──
export async function chequeRecibidoParaCobroTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number): Promise<{ cheque: ChequeRecibido; aplicable: boolean; motivoBloqueo: string | null }> {
  return conTxTes(a, actor, async cc => {
    const ch = await cargar(cc, a, id);
    const motivo = ch.estado !== "ACREDITADO" ? `El cheque está ${ch.estado}: solo un cheque ACREDITADO con evidencia bancaria puede aplicarse a cartera.` : ch.cobroRef ? `El cheque ya está aplicado al cobro ${ch.cobroRef}.` : null;
    return { cheque: ch, aplicable: motivo === null, motivoBloqueo: motivo };
  }, c);
}
export async function vincularChequeRecibidoACobroTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number, cobroRef: unknown) {
  const ref = norm(texto(cobroRef, "Referencia del cobro", 120)!);
  return conTxTes(a, actor, async cc => {
    const ch = await cargar(cc, a, id);
    if (ch.cobroRef === ref) return { cheque: ch, repetido: true };
    if (ch.cobroRef) throw new ErrorTes(`El cheque ya está aplicado al cobro ${ch.cobroRef}.`, 409, "CHEQUE_YA_APLICADO");
    if (ch.estado !== "ACREDITADO") throw new ErrorTes(`El cheque está ${ch.estado}: no puede aplicarse a cartera sin acreditación bancaria.`, 409, "CHEQUE_NO_ACREDITADO");
    await aplicar(cc, a, id, "cobro_ref=?", [ref]); await evento(cc, a, actor, id, "VINCULAR_COBRO", "ACREDITADO", "ACREDITADO", null, { cobroRef: ref });
    return { cheque: await fin(cc, a, id), repetido: false };
  }, c);
}
export async function liberarChequeRecibidoDeCobroTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number, cobroRef: unknown, motivo: unknown) {
  const ref = norm(texto(cobroRef, "Referencia del cobro", 120)!), m = norm(texto(motivo, "Motivo", 300)!);
  return conTxTes(a, actor, async cc => {
    const ch = await cargar(cc, a, id);
    if (ch.cobroRef !== ref) throw new ErrorTes("El cheque no está aplicado a ese cobro.", 409, "VINCULO_NO_COINCIDE");
    await aplicar(cc, a, id, "cobro_ref=NULL", []); await evento(cc, a, actor, id, "LIBERAR_COBRO", "ACREDITADO", "ACREDITADO", m, { cobroRef: ref });
    return fin(cc, a, id);
  }, c);
}
