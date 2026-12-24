/**
 * MIL-CONSOL-15 P0-C (A14/A15/R03, SOLO laboratorio): configuración VERSIONADA de políticas SINTÉTICAS de autorización por empresa, entidad, operación y rango de importes.
 * - Una política exige N (2 o 3) autorizaciones de personas DISTINTAS entre sí, de quien prepara y de los demás participantes; solo AÑADE requisitos: el mínimo A15 (una autorización
 *   independiente ligada al contenido, B1 de aprobación) sigue siempre vigente y la política no concede ningún permiso.
 * - Se crea en BORRADOR, la activa OTRA persona con una autorización A15 sobre su contenido (A14_POLITICA_AUTORIZAR); se revoca con motivo; cada cambio queda en un historial inmutable.
 * - Se VALIDA AL EJECUTAR (exigirPoliticaTx), dentro de la transacción de la operación; si no hay autorizadores suficientes, el diagnóstico lo informa.
 * Identificada como propuesta de laboratorio, pendiente de ratificación empresarial (`ratificada` es siempre 0).
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { consumirAutorizacionTx, type OperacionAut } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorPolitica extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorPolitica(m, c, s);
/** Operaciones con importe sobre las que una política puede exigir más autorizaciones (la validación está cableada en su escritor). */
export const OPERACIONES_CON_IMPORTE = ["B14_AJUSTE", "F06_PAGO_AUTORIZAR", "C02_OC_AUTORIZAR", "GOP_CONTABILIZAR", "GOP_REVERSO", "FDL_ENTREGA", "FDL_REINTEGRO", "FDL_REVERSO", "RETC_REVERSO", "TES_DESEMBOLSO_AUTORIZAR", "TES_DESEMBOLSO_ANULAR", "NOTA_FISCAL_REVERSO"] as const;
/** CIERRE-07 P1-A: operaciones SIN importe: la política se define por TIPO de operación (criterio 'OPERACION'), sin simular un importe Q0. NOTA_FISCAL_REVERSO admite ambos criterios (con importe acreditado y por tipo). */
export const OPERACIONES_SIN_IMPORTE = ["CIERRE_CONTABLE", "REAPERTURA_CONTABLE", "NOTA_FISCAL_REVERSO", "A09_REVOCACION"] as const;
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const imp = (v: unknown, campo: string, nulo = false) => { if (nulo && (v == null || v === "")) return null; const t = String(v ?? "").trim(); if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw err(`${campo} debe ser un importe con hasta 2 decimales.`, "IMPORTE_INVALIDO", 400); return new Decimal(t); };
/** Compatibilidad EXCLUSIVA de perfiles de prueba restringidos identificados explícitamente (nunca una instalación consolidada). */
export const perfilRestringidoSinPoliticas = () => process.env.MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS === "SI";
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403); };
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, motivo: string | null, huella: string | null) => c.execute("INSERT INTO cont_politica_aut_hist_lab (politica_id, empresa_id, entidad_id, accion, usuario_id, motivo, huella) VALUES (?,?,?,?,?,?,?)", [id, e, ent, accion, u, motivo, huella]);
type Pol = { id: number; operacion: string; criterio?: "IMPORTE" | "OPERACION"; desde: string | null; hasta: string | null; requeridas: number; version: number; estado: string; creadoPor: number; autorizadoPor: number | null; ratificada: false; nota: string | null };
const COLS = "id, operacion, criterio, monto_desde, monto_hasta, autorizaciones_requeridas, version, estado, creado_por, autorizado_por, nota";
const mapa = (x: RowDataPacket): Pol => ({ id: Number(x.id), operacion: String(x.operacion), criterio: x.criterio === "OPERACION" ? "OPERACION" : "IMPORTE", desde: x.monto_desde == null ? null : new Decimal(String(x.monto_desde)).toFixed(2), hasta: x.monto_hasta == null ? null : new Decimal(String(x.monto_hasta)).toFixed(2), requeridas: Number(x.autorizaciones_requeridas), version: Number(x.version), estado: String(x.estado), creadoPor: Number(x.creado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), ratificada: false, nota: x.nota ?? null });
export const huellaPolitica = (e: number, ent: number, p: Pol) => createHash("sha256").update(JSON.stringify(p.criterio === "OPERACION" ? ["A14_POLITICA_AUTORIZAR", e, ent, p.id, p.operacion, "OPERACION", p.requeridas, p.version] : ["A14_POLITICA_AUTORIZAR", e, ent, p.id, p.operacion, p.desde, p.hasta, p.requeridas, p.version])).digest("hex");
const traslapa = (a: { desde: string | null; hasta: string | null }, b: { desde: string | null; hasta: string | null }) => a.desde !== null && b.desde !== null && new Decimal(a.desde).lt(b.hasta ?? "1e15") && new Decimal(b.desde).lt(a.hasta ?? "1e15");

export async function crearPoliticaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const operacion = String(x.operacion ?? "");
  if (x.criterio === "OPERACION") return crearPoliticaOperacionLab(e, ambito, operacion, x);
  if (x.criterio != null && x.criterio !== "IMPORTE") throw err("Criterio de política desconocido (IMPORTE u OPERACION).", "CAMPO_INVALIDO", 400);
  if (!(OPERACIONES_CON_IMPORTE as readonly string[]).includes(operacion)) throw err(`Operación sin validación de importe (${OPERACIONES_CON_IMPORTE.join(", ")}).`, "OPERACION_NO_SOPORTADA", 400);
  const desde = imp(x.montoDesde, "montoDesde")!, hasta = imp(x.montoHasta, "montoHasta", true), n = Number(x.autorizacionesRequeridas);
  if (!Number.isInteger(n) || n < 2 || n > 3) throw err("La política exige 2 o 3 autorizaciones: una sola es el mínimo existente y no se reduce.", "NIVELES_INVALIDOS", 400);
  if (hasta && hasta.lte(desde)) throw err("El rango de importes no es coherente.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [v] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0)+1 n FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND monto_desde=? FOR UPDATE", [e, ambito.entidadId, operacion, desde.toFixed(2)]);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_politica_aut_lab (empresa_id, entidad_id, operacion, monto_desde, monto_hasta, autorizaciones_requeridas, version, nota, creado_por) VALUES (?,?,?,?,?,?,?,?,?)", [e, ambito.entidadId, operacion, desde.toFixed(2), hasta ? hasta.toFixed(2) : null, n, Number(v[0].n), "Propuesta de laboratorio, pendiente de ratificación empresarial", ambito.usuarioId]);
    await hist(c, e, ambito.entidadId, Number(r.insertId), "CREAR", ambito.usuarioId, null, null);
    return { id: Number(r.insertId), version: Number(v[0].n), estado: "BORRADOR" as const };
  });
}

/** CIERRE-07 P1-A: política por TIPO de operación (sin importe). Mismas garantías: BORRADOR → activación por otra persona con A15, N de 2 a 3, historial inmutable; nunca reduce el mínimo ni concede permisos. */
async function crearPoliticaOperacionLab(e: number, ambito: AmbitoContable, operacion: string, x: Record<string, unknown>) {
  if (!(OPERACIONES_SIN_IMPORTE as readonly string[]).includes(operacion)) throw err(`Operación sin criterio por tipo (${OPERACIONES_SIN_IMPORTE.join(", ")}).`, "OPERACION_NO_SOPORTADA", 400);
  if (x.montoDesde != null && x.montoDesde !== "" || x.montoHasta != null && x.montoHasta !== "") throw err("Una política por tipo de operación no admite rangos de importe (no se simula un importe).", "CAMPO_INVALIDO", 400);
  const n = Number(x.autorizacionesRequeridas);
  if (!Number.isInteger(n) || n < 2 || n > 3) throw err("La política exige 2 o 3 autorizaciones: una sola es el mínimo existente y no se reduce.", "NIVELES_INVALIDOS", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [v] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0)+1 n FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND criterio='OPERACION' FOR UPDATE", [e, ambito.entidadId, operacion]);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_politica_aut_lab (empresa_id, entidad_id, operacion, criterio, monto_desde, monto_hasta, autorizaciones_requeridas, version, nota, creado_por) VALUES (?,?,?,'OPERACION',NULL,NULL,?,?,?,?)", [e, ambito.entidadId, operacion, n, Number(v[0].n), x.nota == null ? null : String(x.nota).slice(0, 200), ambito.usuarioId]);
    await hist(c, e, ambito.entidadId, Number(r.insertId), "CREAR", ambito.usuarioId, null, null);
    return { id: Number(r.insertId), version: Number(v[0].n), estado: "BORRADOR" as const, criterio: "OPERACION" as const };
  });
}

async function leerTx(c: PoolConnection, e: number, ent: number, id: number, bloquear = true) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, ent, id]);
  if (!r[0]) throw err("Política no encontrada en esta entidad.", "POLITICA_NO_ENCONTRADA", 404);
  return mapa(r[0]);
}
export async function huellaPoliticaParaAutorizar(e: number, ambito: AmbitoContable, politicaId: unknown) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId: e, entidadId: ambito.entidadId, accion: "aprobacion" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal de aprobación vigente.", "SIN_AUTORIZACION_FISCAL", 403);
    const p = await leerTx(c, e, ambito.entidadId, entero(politicaId, "politicaId"), false);
    if (p.estado !== "BORRADOR") throw err("Solo una política en BORRADOR se autoriza.", "TRANSICION_INVALIDA");
    return huellaPolitica(e, ambito.entidadId, p);
  });
}

export async function activarPoliticaLab(e: number, ambito: AmbitoContable, x: { politicaId: unknown; autorizacionId: unknown }) {
  const id = entero(x.politicaId, "politicaId"), aut = entero(x.autorizacionId, "autorizacionId");
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const p = await leerTx(c, e, ambito.entidadId, id);
    if (p.estado !== "BORRADOR") throw err("Solo una política en BORRADOR se activa.", "TRANSICION_INVALIDA");
    const por = await consumirAutorizacionTx(c, e, ambito.entidadId, aut, "A14_POLITICA_AUTORIZAR", huellaPolitica(e, ambito.entidadId, p), ambito.usuarioId);
    if (por === p.creadoPor) throw err("Quien propone la política no puede activarla.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
    const [vig] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND estado='VIGENTE' FOR UPDATE`, [e, ambito.entidadId, p.operacion]);
    for (const o of vig.map(mapa)) {
      if (o.criterio !== p.criterio) continue;   // los criterios por importe y por tipo coexisten: se aplica el más exigente
      if (p.criterio === "OPERACION") { await c.execute("UPDATE cont_politica_aut_lab SET estado='REVOCADA' WHERE id=?", [o.id]); await hist(c, e, ambito.entidadId, o.id, "REEMPLAZAR", ambito.usuarioId, `Reemplazada por la versión ${p.version}`, null); continue; }
      if (!traslapa(o, p)) continue;
      if (o.desde === p.desde) { await c.execute("UPDATE cont_politica_aut_lab SET estado='REVOCADA' WHERE id=?", [o.id]); await hist(c, e, ambito.entidadId, o.id, "REEMPLAZAR", ambito.usuarioId, `Reemplazada por la versión ${p.version}`, null); continue; }
      throw err(`El rango se solapa con la política #${o.id} vigente.`, "RANGO_SOLAPADO");
    }
    await c.execute("UPDATE cont_politica_aut_lab SET estado='VIGENTE', autorizado_por=?, autorizado_en=NOW(3) WHERE id=?", [por, id]);
    await hist(c, e, ambito.entidadId, id, "ACTIVAR", ambito.usuarioId, null, huellaPolitica(e, ambito.entidadId, p));
    await registrarAuditoriaTx(c, { empresaId: e, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "politica_autorizacion_activar", detalle: JSON.stringify({ entidadId: ambito.entidadId, politicaId: id, operacion: p.operacion, autorizadoPor: por }) });
    return { politicaId: id, estado: "VIGENTE" as const, autorizadoPor: por };
  });
}

export async function revocarPoliticaLab(e: number, ambito: AmbitoContable, x: { politicaId: unknown; motivo: unknown }) {
  const id = entero(x.politicaId, "politicaId"), motivo = String(x.motivo ?? "").trim(); if (motivo.length < 5 || motivo.length > 200) throw err("Indica el motivo (5 a 200 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "aprobacion"); await labTx(c);
    const p = await leerTx(c, e, ambito.entidadId, id);
    if (p.estado !== "VIGENTE" && p.estado !== "BORRADOR") throw err("Solo una política VIGENTE se revoca (o en BORRADOR se anula).", "TRANSICION_INVALIDA");
    const nuevo = p.estado === "VIGENTE" ? "REVOCADA" : "ANULADA";
    await c.execute("UPDATE cont_politica_aut_lab SET estado=? WHERE id=?", [nuevo, id]); await hist(c, e, ambito.entidadId, id, nuevo === "REVOCADA" ? "REVOCAR" : "ANULAR", ambito.usuarioId, motivo, null);
    return { politicaId: id, estado: nuevo };
  });
}

/**
 * VALIDACIÓN AL EJECUTAR (dentro de la transacción de la operación). `primario` es el autorizador ya consumido; `huella` la del contenido; `extras` las autorizaciones adicionales
 * (de personas distintas entre sí, del autorizador primario y de quien prepara). Sin política vigente para el importe, no añade nada (el mínimo A15 ya se cumplió).
 */
export async function exigirPoliticaTx(c: PoolConnection, e: number, ent: number, operacion: OperacionAut, importe: Decimal, ctx: { primario: number | null; preparadorId: number; huella: string; extras: unknown; participantes?: number[] }) {
  // FALLA SEGURA: sin la tabla de políticas (errno 1146) solo un perfil de pruebas RESTRINGIDO explícito (MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS=SI) conserva el mínimo anterior; cualquier otra instalación (consolidada) rechaza la operación.
  const [rows] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND estado='VIGENTE' AND monto_desde<=? AND (monto_hasta IS NULL OR ?<monto_hasta) ORDER BY monto_desde DESC LIMIT 1 LOCK IN SHARE MODE`, [e, ent, operacion, importe.toFixed(2), importe.toFixed(2)]).catch((x: { errno?: number }) => { if (x?.errno === 1146) { if (perfilRestringidoSinPoliticas()) return [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]; throw err("El esquema está incompleto: falta la tabla de políticas de autorización. La operación se rechaza por seguridad (sin consumir autorizaciones).", "ESQUEMA_POLITICAS_INCOMPLETO", 500); } throw x; });
  if (!rows[0]) return { aplicada: false as const };
  return aplicarPoliticaTx(c, e, ent, operacion, mapa(rows[0]), ctx);
}

/** CIERRE-07 P1-A: política por TIPO de operación (criterio 'OPERACION'); mismo contrato que `exigirPoliticaTx` pero sin importe. Falla segura idéntica ante tabla/columna ausentes. */
export async function exigirPoliticaOperacionTx(c: PoolConnection, e: number, ent: number, operacion: OperacionAut, ctx: { primario: number | null; preparadorId: number; huella: string; extras: unknown; participantes?: number[] }) {
  const [rows] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND criterio='OPERACION' AND estado='VIGENTE' ORDER BY version DESC LIMIT 1 LOCK IN SHARE MODE`, [e, ent, operacion])
    .catch((x: { errno?: number }) => { if (x?.errno === 1146 || x?.errno === 1054) { if (perfilRestringidoSinPoliticas()) return [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]; throw err("El esquema está incompleto: falta la tabla/columna de políticas de autorización. La operación se rechaza por seguridad (sin consumir autorizaciones).", "ESQUEMA_POLITICAS_INCOMPLETO", 500); } throw x; });
  if (!rows[0]) return { aplicada: false as const };
  return aplicarPoliticaTx(c, e, ent, operacion, mapa(rows[0]), ctx);
}
/** Variante con autorización ligada al contenido (como `exigirPoliticaContenidoTx`): consume la primaria y las adicionales en la misma transacción. */
export async function exigirPoliticaOperacionContenidoTx(c: PoolConnection, e: number, ent: number, usuarioId: number, operacion: OperacionAut, huella: string, x: { autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const ctx = (primario: number | null) => ({ primario, preparadorId: usuarioId, huella, extras: x.autorizacionesAdicionales });
  try { return await exigirPoliticaOperacionTx(c, e, ent, operacion, ctx(null)); }
  catch (er) {
    if ((er as { codigo?: string }).codigo !== "POLITICA_REQUIERE_AUTORIZACION_CONTENIDO") throw er;
    const id = Number(x.autorizacionId); if (!Number.isSafeInteger(id) || id < 1) throw er;
    const por = await consumirAutorizacionTx(c, e, ent, id, operacion, huella, usuarioId);
    return exigirPoliticaOperacionTx(c, e, ent, operacion, ctx(por));
  }
}

/**
 * CIERRE-07 P1-A: operaciones con importe Y por tipo a la vez (NOTA_FISCAL_REVERSO): se aplica la política MÁS EXIGENTE de las vigentes (por importe y por tipo) UNA sola vez,
 * de modo que las autorizaciones adicionales se consumen una vez. `importe` null = solo criterio por tipo.
 */
export async function exigirPoliticaCombinadaTx(c: PoolConnection, e: number, ent: number, operacion: OperacionAut, importe: Decimal | null, ctx: { primario: number | null; preparadorId: number; huella: string; extras: unknown; participantes?: number[] }) {
  const falla = (x: { errno?: number }) => { if (x?.errno === 1146 || x?.errno === 1054) { if (perfilRestringidoSinPoliticas()) return [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]; throw err("El esquema está incompleto: falta la tabla/columna de políticas de autorización. La operación se rechaza por seguridad (sin consumir autorizaciones).", "ESQUEMA_POLITICAS_INCOMPLETO", 500); } throw x; };
  const candidatas: Pol[] = [];
  if (importe) { const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND criterio='IMPORTE' AND estado='VIGENTE' AND monto_desde<=? AND (monto_hasta IS NULL OR ?<monto_hasta) ORDER BY monto_desde DESC LIMIT 1 LOCK IN SHARE MODE`, [e, ent, operacion, importe.toFixed(2), importe.toFixed(2)]).catch(falla); if (r[0]) candidatas.push(mapa(r[0])); }
  { const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? AND operacion=? AND criterio='OPERACION' AND estado='VIGENTE' ORDER BY version DESC LIMIT 1 LOCK IN SHARE MODE`, [e, ent, operacion]).catch(falla); if (r[0]) candidatas.push(mapa(r[0])); }
  if (!candidatas.length) return { aplicada: false as const };
  const pol = candidatas.reduce((a, b) => (b.requeridas > a.requeridas ? b : a));
  return aplicarPoliticaTx(c, e, ent, operacion, pol, ctx);
}

async function aplicarPoliticaTx(c: PoolConnection, e: number, ent: number, operacion: OperacionAut, pol: Pol, ctx: { primario: number | null; preparadorId: number; huella: string; extras: unknown; participantes?: number[] }) {
  const faltan = pol.requeridas - 1;
  if (ctx.primario === null) throw err(`La política #${pol.id} exige autorizaciones ligadas al contenido (A15) para este importe: la vía sin autorización por contenido no cumple.`, "POLITICA_REQUIERE_AUTORIZACION_CONTENIDO", 409);
  const ids = ctx.extras == null ? [] : Array.isArray(ctx.extras) ? ctx.extras : [ctx.extras];
  if (ids.length !== faltan) throw err(`La política #${pol.id} (v${pol.version}) exige ${pol.requeridas} autorizaciones distintas ${pol.criterio === "OPERACION" ? "para esta operación" : `para importes desde Q${pol.desde}${pol.hasta ? ` hasta Q${pol.hasta}` : ""}`}: faltan ${Math.max(0, faltan - ids.length)} (se enviaron ${ids.length}, se esperaban ${faltan} adicionales).`, "POLITICA_REQUIERE_AUTORIZACIONES", 409);
  const vistos = new Set<number>([ctx.primario, ...(ctx.participantes ?? [])]);
  for (const raw of ids) {
    const por = await consumirAutorizacionTx(c, e, ent, entero(raw, "autorización adicional"), operacion, ctx.huella, ctx.preparadorId);
    if (vistos.has(por)) throw err("Las autorizaciones adicionales deben ser de personas distintas del autorizador, de quien preparó/revisó y entre sí.", "POLITICA_AUTORIZADORES_NO_INDEPENDIENTES", 403);
    vistos.add(por);
  }
  return { aplicada: true as const, politicaId: pol.id, version: pol.version, requeridas: pol.requeridas };
}

/**
 * CIERRE-05 P1-C: patrón común para operaciones financieras que admiten política por importe. Sin política vigente NO añade requisitos (rige el mínimo propio de la operación);
 * con política exige la autorización ligada al contenido (`autorizacionId`) y las adicionales (`autorizacionesAdicionales`) de personas distintas entre sí y de quien prepara.
 * La autorización se consume en la misma transacción (no se reutiliza) y su huella liga el contenido: si el contenido cambia, no sirve.
 */
export async function exigirPoliticaContenidoTx(c: PoolConnection, e: number, ent: number, usuarioId: number, operacion: OperacionAut, importe: Decimal, huella: string, x: { autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const ctx = (primario: number | null) => ({ primario, preparadorId: usuarioId, huella, extras: x.autorizacionesAdicionales });
  try { return await exigirPoliticaTx(c, e, ent, operacion, importe, ctx(null)); }
  catch (er) {
    if ((er as { codigo?: string }).codigo !== "POLITICA_REQUIERE_AUTORIZACION_CONTENIDO") throw er;
    const id = Number(x.autorizacionId); if (!Number.isSafeInteger(id) || id < 1) throw er;
    const por = await consumirAutorizacionTx(c, e, ent, id, operacion, huella, usuarioId);
    return exigirPoliticaTx(c, e, ent, operacion, importe, ctx(por));
  }
}

/** Diagnóstico por política: ¿hay suficientes autorizadores B1 de aprobación distintos de quienes pueden preparar? Solo lectura. */
export async function listarPoliticasLab(e: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId: e, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [ps] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_politica_aut_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200`, [e, ambito.entidadId]);
    const [as] = await c.query<RowDataPacket[]>("SELECT f.usuario_id, f.puede_gestionar, f.puede_aprobar FROM cont_fiscal_asignaciones f JOIN usuarios u ON u.id=f.usuario_id AND u.activo=1 JOIN usuario_empresa ue ON ue.empresa_id=f.empresa_id AND ue.usuario_id=f.usuario_id WHERE f.empresa_id=? AND f.entidad_id=? AND f.vigente=1", [e, ambito.entidadId]);
    const aprobadores = as.filter(a => Number(a.puede_aprobar) === 1).map(a => Number(a.usuario_id)), gestores = as.filter(a => Number(a.puede_gestionar) === 1).map(a => Number(a.usuario_id));
    const politicas = ps.map(mapa).map(p => {
      const hayPreparadorSinAprobacion = gestores.some(g2 => !aprobadores.includes(g2));   // mejor caso: prepara alguien que no aprueba
      const disponibles = Math.max(0, aprobadores.length - (hayPreparadorSinAprobacion ? 0 : 1));
      return { ...p, autorizadoresDisponibles: disponibles, diagnostico: p.estado === "VIGENTE" && disponibles < p.requeridas ? "AUTORIZADORES_INSUFICIENTES" : "SUFICIENTES" };
    });
    const [h] = await c.query<RowDataPacket[]>("SELECT politica_id, accion, usuario_id, motivo, DATE_FORMAT(en,'%Y-%m-%d %H:%i:%s') en FROM cont_politica_aut_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [e, ambito.entidadId]);
    return { politicas, historial: h.map(x => ({ politicaId: Number(x.politica_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), motivo: x.motivo, en: String(x.en) })), operaciones: [...OPERACIONES_CON_IMPORTE], aprobadoresB1: aprobadores.length,
      aviso: "Propuesta de laboratorio, pendiente de ratificación empresarial. Una política solo añade autorizaciones adicionales: no reduce el mínimo A15 ni concede permisos." };
  });
}
