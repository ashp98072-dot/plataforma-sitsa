import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { definirReglaTx, MotorContableError } from "@/lib/contabilidad/motor";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { ROLES_CONTROL_TERCEROS } from "@/lib/contabilidad/control-terceros";
import { ambitoC, contabilizarIngreso, reversarHecho, type ResultadoContTes } from "./contabilizacion";
import { centavos } from "./desembolsos";

/**
 * MIL-CONSOL-03 G06/G08 — MOVIMIENTOS BANCARIOS CONFIGURABLES (laboratorio): ingresos varios, egresos varios, comisiones, intereses, notas bancarias y ajustes autorizados.
 * NO hay cuentas definitivas ni mecanismo paralelo: la contabilización reutiliza el escritor existente (contabilizarIngreso → motor → asiento) con una regla que una persona autorizada
 * CONFIGURA explícitamente (SINTÉTICA, de laboratorio) por tipo y sentido: evento TES_MOV_<TIPO>_<ENTRADA|SALIDA>, origen TES_MOVIMIENTO#id. SIN regla vigente la contabilización se RECHAZA
 * (el movimiento queda AUTORIZADO, sin asiento). Exige motivo (≥10), evidencia (≥5; se guarda su huella), autorización de OTRA persona (CHECK en BD), idempotencia (clave + huella) y reverso vinculado
 * (reversarHecho; se rechaza mientras la línea del extracto siga conciliada). La contrapartida usa un rol YA existente del motor; la política contable definitiva sigue PENDIENTE de Contabilidad.
 * Bloqueos: empresa → entidad → cuenta bancaria → línea → movimiento → motor → bitácora.
 */
export const TIPOS_MOVIMIENTO = ["INGRESO_VARIO", "EGRESO_VARIO", "COMISION", "INTERES", "NOTA_BANCARIA", "AJUSTE"] as const;
export type TipoMovimiento = (typeof TIPOS_MOVIMIENTO)[number];
const SENTIDO_FIJO: Partial<Record<TipoMovimiento, "ENTRADA" | "SALIDA">> = { INGRESO_VARIO: "ENTRADA", INTERES: "ENTRADA", EGRESO_VARIO: "SALIDA", COMISION: "SALIDA" };
export const ROLES_CONTRA_MOVIMIENTO = ["GASTOS_OPERATIVOS", "OBLIGACIONES_OPERATIVAS", "VENTAS_SERVICIOS"] as const;
export const tipoEventoMovimiento = (t: string, s: string) => `TES_MOV_${t}_${s}`;
export type Movimiento = { id: number; cuentaBancariaId: number; tipo: TipoMovimiento; sentido: "ENTRADA" | "SALIDA"; monto: string; moneda: string; fecha: string; motivo: string; evidencia: string; estado: "SOLICITADO" | "AUTORIZADO" | "CONTABILIZADO" | "REVERTIDO" | "RECHAZADO";
  solicitadoPor: number; autorizadoPor: number | null; asientoId: number | null; lineaId: number | null; motivoCierre: string | null; version: number };
const SEL = "id, cuenta_bancaria_id, tipo, sentido, monto, moneda, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, motivo, evidencia, estado, solicitado_por, autorizado_por, asiento_id, linea_id, motivo_cierre, version";
const fila = (x: RowDataPacket): Movimiento => ({ id: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), tipo: x.tipo, sentido: x.sentido, monto: String(x.monto), moneda: x.moneda, fecha: x.fecha, motivo: x.motivo, evidencia: x.evidencia, estado: x.estado,
  solicitadoPor: Number(x.solicitado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), asientoId: x.asiento_id == null ? null : Number(x.asiento_id), lineaId: x.linea_id == null ? null : Number(x.linea_id), motivoCierre: x.motivo_cierre ?? null, version: Number(x.version) });
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const invalido = (m: Movimiento, accion: string) => new ErrorTes(`No se puede ${accion} un movimiento en estado ${m.estado}.`, 409, "MOVIMIENTO_ESTADO_INVALIDO");
const leer = async (c: PoolConnection, a: AmbitoTes, id: number) => { const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_movimientos_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [a.empresaId, a.entidadId, id]); if (!r.length) throw ErroresTes.noEncontrado("Movimiento"); return fila(r[0]); };
const cargar = async (c: PoolConnection, a: AmbitoTes, id: number) => { const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_movimientos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]); if (!r.length) throw ErroresTes.noEncontrado("Movimiento"); return fila(r[0]); };
const bloquearCuenta = async (c: PoolConnection, a: AmbitoTes, id: number) => { const r = await bloquear(c, "SELECT id, moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, id]);
  if (!r.length) throw new ErrorTes("La cuenta bancaria no existe en esta entidad.", 404, "CUENTA_NO_DISPONIBLE"); if (Number(r[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA"); if (r[0].moneda !== "GTQ") throw new ErrorTes("Solo cuentas en GTQ (sin multimoneda).", 409, "MONEDA_NO_SOPORTADA"); };

/** Configuración EXPLÍCITA de la regla (versión nueva SINTÉTICA): ENTRADA = Dr BANCOS / Cr contrapartida; SALIDA = Dr contrapartida / Cr BANCOS. El motor exige autorización fiscal de gestión vigente (B1). */
export async function configurarReglaMovimiento(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>) {
  const tipo = String(d.tipo ?? "") as TipoMovimiento, sentido = String(d.sentido ?? SENTIDO_FIJO[tipo] ?? "") as "ENTRADA" | "SALIDA", rol = String(d.rolContra ?? "");
  if (!TIPOS_MOVIMIENTO.includes(tipo)) throw new ErrorTes("Tipo de movimiento inválido.", 400, "CAMPO_INVALIDO");
  if (sentido !== "ENTRADA" && sentido !== "SALIDA") throw new ErrorTes("Sentido inválido.", 400, "CAMPO_INVALIDO");
  if (SENTIDO_FIJO[tipo] && SENTIDO_FIJO[tipo] !== sentido) throw new ErrorTes(`El tipo ${tipo} solo admite sentido ${SENTIDO_FIJO[tipo]}.`, 400, "SENTIDO_INVALIDO");
  if ((ROLES_CONTROL_TERCEROS as readonly string[]).includes(rol)) throw new ErrorTes(`El rol ${rol} es una cuenta de control de terceros: un movimiento bancario directo no puede moverla porque no mantiene su auxiliar.`, 409, "CUENTA_DE_CONTROL_PROTEGIDA");
  if (!(ROLES_CONTRA_MOVIMIENTO as readonly string[]).includes(rol)) throw new ErrorTes("Rol de contrapartida no permitido (solo roles existentes del motor).", 400, "ROL_NO_PERMITIDO");
  return conTxTes(a, actor, async c => {
    let r; try { r = await definirReglaTx(c, a.empresaId, ambitoC(a, actor), { tipo: tipoEventoMovimiento(tipo, sentido), moneda: "GTQ", estado: "SINTETICA", lineas: sentido === "ENTRADA"
      ? [{ rol: "BANCOS", lado: "DEBE", concepto: "MONTO" }, { rol, lado: "HABER", concepto: "MONTO" }] : [{ rol, lado: "DEBE", concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER", concepto: "MONTO" }] }); }
    catch (e) { if (e instanceof MotorContableError) throw new ErrorTes(`Regla: ${e.message}`, e.status === 400 || e.status === 403 ? e.status : 409, `CONTAB_${e.codigo}`); throw e; }
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: 0, accion: "CONFIGURAR_REGLA", anterior: null, nuevo: "SINTETICA", detalle: { tipo, sentido, rolContra: rol, reglaId: r.reglaId, version: r.version } });
    return r;
  });
}

export async function solicitarMovimiento(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ movimiento: Movimiento; reutilizado: boolean }> {
  const tipo = String(d.tipo ?? "") as TipoMovimiento; if (!TIPOS_MOVIMIENTO.includes(tipo)) throw new ErrorTes("Tipo de movimiento inválido.", 400, "CAMPO_INVALIDO");
  const sentido = SENTIDO_FIJO[tipo] ?? String(d.sentido ?? ""); if (sentido !== "ENTRADA" && sentido !== "SALIDA") throw new ErrorTes("Indica el sentido (ENTRADA o SALIDA).", 400, "CAMPO_INVALIDO");
  if (SENTIDO_FIJO[tipo] && d.sentido != null && d.sentido !== "" && d.sentido !== sentido) throw new ErrorTes(`El tipo ${tipo} solo admite sentido ${sentido}.`, 400, "SENTIDO_INVALIDO");
  const cuenta = entero(d.cuentaBancariaId, "Cuenta bancaria"), fecha = String(d.fecha ?? ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  const monto = String(d.monto ?? ""); if (!/^\d{1,12}\.\d{2}$/.test(monto) || centavos(monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  if (String(d.moneda ?? "") !== "GTQ") throw new ErrorTes("Solo GTQ: no hay reglas de multimoneda.", 400, "MONEDA_NO_SOPORTADA");
  const motivo = norm(texto(d.motivo, "Motivo", 300)!), evidencia = norm(texto(d.evidencia, "Evidencia", 200)!);
  if (motivo.length < 10) throw new ErrorTes("El motivo debe tener al menos 10 caracteres.", 400, "MOTIVO_REQUERIDO"); if (evidencia.length < 5) throw new ErrorTes("La evidencia (documento o referencia verificable) es obligatoria.", 400, "EVIDENCIA_REQUERIDA");
  const clave = texto(d.claveIdempotencia, "Clave de idempotencia", 64)!; if (!/^[A-Za-z0-9._:-]{8,64}$/.test(clave)) throw new ErrorTes("Clave de idempotencia inválida.", 400, "CAMPO_INVALIDO");
  const huella = hash([a.empresaId, a.entidadId, tipo, sentido, cuenta, fecha, monto, motivo, evidencia]);
  return conTxTes(a, actor, async c => {
    await bloquearCuenta(c, a, cuenta);
    const [prev] = await c.query<RowDataPacket[]>("SELECT id, huella FROM tes_movimientos_lab WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia=? FOR UPDATE", [a.empresaId, a.entidadId, clave]);
    if (prev.length) { if (prev[0].huella !== huella) throw new ErrorTes("La clave de idempotencia ya se usó con otro contenido.", 409, "CLAVE_REUTILIZADA"); return { movimiento: await leer(c, a, Number(prev[0].id)), reutilizado: true }; }
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_movimientos_lab (empresa_id,entidad_id,cuenta_bancaria_id,tipo,sentido,monto,moneda,fecha,motivo,evidencia,evidencia_huella,clave_idempotencia,huella,solicitado_por) VALUES (?,?,?,?,?,?,'GTQ',?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, cuenta, tipo, sentido, monto, fecha, motivo, evidencia, hash(evidencia), clave, huella, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: Number(r.insertId), accion: "SOLICITAR", anterior: null, nuevo: "SOLICITADO", motivo, detalle: { tipo, sentido, monto, evidenciaHuella: hash(evidencia).slice(0, 16) } });
    return { movimiento: await leer(c, a, Number(r.insertId)), reutilizado: false };
  });
}
export async function autorizarMovimiento(a: AmbitoTes, actor: ActorTes, id: number): Promise<Movimiento> {
  const mid = entero(id, "Movimiento");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId); const m = await cargar(c, a, mid);
    if (m.estado !== "SOLICITADO") throw invalido(m, "autorizar"); if (m.solicitadoPor === actor.id) throw new ErrorTes("Quien solicita el movimiento no puede autorizarlo.", 403, "SEGREGACION");
    await c.execute("UPDATE tes_movimientos_lab SET estado='AUTORIZADO', autorizado_por=?, autorizado_en=NOW(), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, mid]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "AUTORIZAR", anterior: "SOLICITADO", nuevo: "AUTORIZADO" });
    return leer(c, a, mid);
  });
}
export async function rechazarMovimiento(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Movimiento> {
  const mid = entero(id, "Movimiento"), motivo = norm(texto(d.motivo, "Motivo", 300)!); if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId); const m = await cargar(c, a, mid);
    if (m.estado !== "SOLICITADO" && m.estado !== "AUTORIZADO") throw invalido(m, "rechazar");
    await c.execute("UPDATE tes_movimientos_lab SET estado='RECHAZADO', motivo_cierre=?, cerrado_por=?, cerrado_en=NOW(), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [motivo, actor.id, a.empresaId, a.entidadId, mid]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "RECHAZAR", anterior: m.estado, nuevo: "RECHAZADO", motivo });
    return leer(c, a, mid);
  });
}
/** Contabiliza reutilizando el escritor existente. Sin política habilitada o sin regla vigente: se RECHAZA y el movimiento sigue AUTORIZADO (nada se escribe). */
export async function contabilizarMovimiento(a: AmbitoTes, actor: ActorTes, id: number): Promise<{ movimiento: Movimiento; contabilizacion: ResultadoContTes; reutilizado: boolean }> {
  const mid = entero(id, "Movimiento");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId); const m = await cargar(c, a, mid);
    if (m.estado === "CONTABILIZADO") return { movimiento: m, contabilizacion: null, reutilizado: true };
    if (m.estado !== "AUTORIZADO") throw invalido(m, "contabilizar");
    const cont = await contabilizarIngreso(c, a, actor, { tipoEvento: tipoEventoMovimiento(m.tipo, m.sentido), origenTipo: "TES_MOVIMIENTO", origenId: mid, fecha: m.fecha, moneda: m.moneda, monto: m.monto });
    if (!cont) throw new ErrorTes("La contabilización no está habilitada en la política de la entidad: el movimiento no se contabiliza.", 409, "CONTABILIZACION_NO_HABILITADA");
    await c.execute("UPDATE tes_movimientos_lab SET estado='CONTABILIZADO', contabilizado_por=?, contabilizado_en=NOW(), evento_id=?, asiento_id=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, cont.eventoId, cont.asientoId, a.empresaId, a.entidadId, mid]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "CONTABILIZAR", anterior: "AUTORIZADO", nuevo: "CONTABILIZADO", detalle: { eventoId: cont.eventoId, asientoId: cont.asientoId } });
    return { movimiento: await leer(c, a, mid), contabilizacion: cont, reutilizado: false };
  });
}
export async function conciliarMovimiento(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Movimiento> {
  const mid = entero(id, "Movimiento"), lineaId = entero(d.lineaId, "Línea del extracto");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId);
    const lin = await bloquear(c, "SELECT id, cuenta_bancaria_id, monto, estado FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, lineaId]); const m = await cargar(c, a, mid);
    if (m.estado !== "CONTABILIZADO") throw invalido(m, "conciliar"); if (m.lineaId === lineaId) return m; if (m.lineaId != null) throw new ErrorTes("El movimiento ya está conciliado con otra línea.", 409, "MOVIMIENTO_YA_CONCILIADO");
    if (!lin.length || Number(lin[0].cuenta_bancaria_id) !== m.cuentaBancariaId) throw new ErrorTes("La línea no pertenece a la cuenta bancaria del movimiento.", 404, "LINEA_NO_DISPONIBLE");
    if (lin[0].estado !== "PENDIENTE") throw new ErrorTes("La línea del extracto ya está conciliada.", 409, "LINEA_CONCILIADA");
    if (centavos(String(lin[0].monto)) !== (m.sentido === "ENTRADA" ? centavos(m.monto) : -centavos(m.monto))) throw new ErrorTes("La línea debe coincidir exactamente en importe y sentido.", 409, "MONTO_DISTINTO");
    await c.execute("UPDATE tes_extracto_lineas SET estado='CONCILIADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lineaId]);
    await c.execute("UPDATE tes_movimientos_lab SET linea_id=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [lineaId, a.empresaId, a.entidadId, mid]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "CONCILIAR", anterior: "CONTABILIZADO", nuevo: "CONTABILIZADO", detalle: { lineaId } });
    return leer(c, a, mid);
  });
}
export async function desconciliarMovimiento(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Movimiento> {
  const mid = entero(id, "Movimiento"), motivo = norm(texto(d.motivo, "Motivo", 300)!); if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId); if (p.lineaId) await bloquear(c, "SELECT id FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, p.lineaId]);
    const m = await cargar(c, a, mid); if (m.lineaId == null) throw new ErrorTes("El movimiento no está conciliado.", 409, "MOVIMIENTO_SIN_CONCILIAR");
    await c.execute("UPDATE tes_movimientos_lab SET linea_id=NULL, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, mid]);
    await c.execute("UPDATE tes_extracto_lineas SET estado='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, m.lineaId]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "DESCONCILIAR", anterior: "CONTABILIZADO", nuevo: "CONTABILIZADO", detalle: { lineaId: m.lineaId }, motivo });
    return leer(c, a, mid);
  });
}
/** Reverso vinculado del asiento (reversarHecho): el movimiento pasa a REVERTIDO. Rechazado si la línea sigue conciliada. */
export async function revertirMovimiento(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Movimiento> {
  const mid = entero(id, "Movimiento"), motivo = norm(texto(d.motivo, "Motivo", 300)!); if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const p = await leer(c, a, mid); await bloquearCuenta(c, a, p.cuentaBancariaId); const m = await cargar(c, a, mid);
    if (m.estado !== "CONTABILIZADO") throw invalido(m, "revertir"); if (m.lineaId != null) throw new ErrorTes("La línea del extracto sigue conciliada: desconcilia primero.", 409, "MOVIMIENTO_CONCILIADO");
    const rev = await reversarHecho(c, a, actor, { tipo: tipoEventoMovimiento(m.tipo, m.sentido), origen: { tipo: "TES_MOVIMIENTO", id: mid }, motivo });
    if (!rev) throw new ErrorTes("No se encontró el evento contable a revertir.", 409, "EVENTO_NO_ENCONTRADO");
    await c.execute("UPDATE tes_movimientos_lab SET estado='REVERTIDO', evento_reverso_id=?, motivo_cierre=?, cerrado_por=?, cerrado_en=NOW(), version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [rev.eventoId, motivo, actor.id, a.empresaId, a.entidadId, mid]);
    await registrarEvento(c, a, actor, { objeto: "MOVIMIENTO", objetoId: mid, accion: "REVERTIR", anterior: "CONTABILIZADO", nuevo: "REVERTIDO", motivo, detalle: { eventoReversoId: rev.eventoId } });
    return leer(c, a, mid);
  });
}
export async function listarMovimientos(a: AmbitoTes, f: { estado?: string; tipo?: string; cuentaBancariaId?: number } = {}): Promise<Movimiento[]> {
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { if (!["SOLICITADO", "AUTORIZADO", "CONTABILIZADO", "REVERTIDO", "RECHAZADO"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO"); w.push("estado=?"); p.push(f.estado); }
  if (f.tipo) { if (!(TIPOS_MOVIMIENTO as readonly string[]).includes(f.tipo)) throw new ErrorTes("Tipo inválido.", 400, "CAMPO_INVALIDO"); w.push("tipo=?"); p.push(f.tipo); }
  if (f.cuentaBancariaId) { w.push("cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_movimientos_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT 500`, p); return r.map(fila);
}
export async function historialMovimiento(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_eventos WHERE empresa_id=? AND entidad_id=? AND objeto='MOVIMIENTO' AND objeto_id=? ORDER BY id", [a.empresaId, a.entidadId, entero(id, "Movimiento")]);
  const nombres = await nombresUsuarios(getPool(), r.map(x => Number(x.usuario_id)));
  return r.map(x => ({ id: Number(x.id), accion: String(x.accion), anterior: x.estado_anterior ?? null, nuevo: x.estado_nuevo ?? null, usuarioId: Number(x.usuario_id), usuario: nombres.get(Number(x.usuario_id)) ?? null, motivo: x.motivo ?? null, en: String(x.en) }));
}
const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvMovimientos = (f: Movimiento[]) => ["# Movimientos bancarios configurables (laboratorio)", "id,fecha,cuenta,tipo,sentido,monto,moneda,estado,motivo,evidencia,asiento,linea_extracto",
  ...f.map(x => [x.id, x.fecha, x.cuentaBancariaId, x.tipo, x.sentido, x.monto, x.moneda, x.estado, x.motivo, x.evidencia, x.asientoId ?? "", x.lineaId ?? ""].map(v => celda(String(v))).join(","))].join("\n");
