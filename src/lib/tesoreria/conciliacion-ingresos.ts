import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { centavos } from "./desembolsos";
import { cuentaDeExtractoTx } from "./conciliacion";

/**
 * MIL-ACEL-13 §2 — Conciliación bancaria de INGRESOS (créditos del extracto contra ingresos de Tesorería), LABORATORIO, formato de extracto SINTÉTICO.
 * Espejo de la conciliación de desembolsos (débitos), con el mismo historial: una conciliación deshecha se conserva (activa NULL).
 * La conciliación SOLO cambia estado operativo (línea PENDIENTE→CONCILIADA e ingreso PENDIENTE→CONCILIADO): NO genera asiento ni movimiento, porque el ingreso ya se contabilizó
 * al registrarse (registrarIngresoDevolucionTx). Mientras esté CONCILIADO, el ingreso no se puede revertir (guarda INGRESO_CONCILIADO en reversarIngresoDevolucionTx).
 * Regla automática provisional REGLA_INGRESO_MONTO_REFERENCIA: crédito + mismo monto + misma referencia (normalizada) + moneda del ingreso = moneda de la cuenta, con UN solo ingreso candidato
 * y UNA sola línea para ese ingreso. Lo ambiguo, sin referencia o sin coincidencia queda pendiente para la conciliación manual. No hay política de tolerancia de diferencias: el monto debe ser exacto.
 * Orden de bloqueos: empresa → entidad → cuenta bancaria → línea → (conciliación) → ingreso → eventos (coherente con el registro del ingreso: cuenta → ingreso).
 */
export const REGLA_INGRESO = "REGLA_INGRESO_MONTO_REFERENCIA";
const normal = (s: unknown) => String(s ?? "").trim().toUpperCase();
const firmado = (m: string) => (m.startsWith("-") ? -centavos(m.slice(1)) : centavos(m));

export type IngresoLista = { id: number; origenTipo: string; origenId: number; cuentaBancariaId: number; fecha: string; monto: string; moneda: string; referencia: string | null; estado: "REGISTRADO" | "REVERTIDO"; conciliacion: "PENDIENTE" | "CONCILIADO" };
export type ConciliacionIngreso = { id: number; lineaId: number; ingresoId: number; tipo: "AUTOMATICA" | "MANUAL"; regla: string | null; activa: boolean; conciliadoPor: number; conciliadoEn: string; motivo: string | null; deshechoPor: number | null; deshechoEn: string | null; motivoDeshacer: string | null };
export type ResultadoAutoIngresos = { revisadas: number; conciliadas: number; ambiguas: { lineaId: number; ingresos: number[] }[]; sinCoincidencia: number };

export async function listarIngresos(a: AmbitoTes, f: { cuentaBancariaId?: number; conciliacion?: string; estado?: string } = {}): Promise<IngresoLista[]> {
  if (f.conciliacion && f.conciliacion !== "PENDIENTE" && f.conciliacion !== "CONCILIADO") throw new ErrorTes("Estado de conciliación inválido.", 400, "CAMPO_INVALIDO");
  if (f.estado && f.estado !== "REGISTRADO" && f.estado !== "REVERTIDO") throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO");
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.cuentaBancariaId) { w.push("cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  if (f.conciliacion) { w.push("conciliacion=?"); p.push(f.conciliacion); }
  if (f.estado) { w.push("estado=?"); p.push(f.estado); }
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT id, origen_tipo, origen_id, cuenta_bancaria_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, monto, moneda, referencia, estado, conciliacion FROM tes_ingresos_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT 500`, p);
  return r.map(x => ({ id: Number(x.id), origenTipo: x.origen_tipo, origenId: Number(x.origen_id), cuentaBancariaId: Number(x.cuenta_bancaria_id), fecha: x.fecha, monto: String(x.monto), moneda: x.moneda, referencia: x.referencia ?? null, estado: x.estado, conciliacion: x.conciliacion }));
}

/** Historial completo (vigentes y deshechas) de las conciliaciones de ingresos, de un ingreso, de una línea o de toda la entidad. */
export async function historialConciliacionesIngreso(a: AmbitoTes, f: { ingresoId?: number; lineaId?: number } = {}): Promise<ConciliacionIngreso[]> {
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.ingresoId) { w.push("ingreso_id=?"); p.push(f.ingresoId); }
  if (f.lineaId) { w.push("linea_id=?"); p.push(f.lineaId); }
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT id, linea_id, ingreso_id, tipo, regla, activa, conciliado_por, conciliado_en, motivo, deshecho_por, deshecho_en, motivo_deshacer FROM tes_conciliaciones_ingreso_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT 500`, p);
  return r.map(x => ({ id: Number(x.id), lineaId: Number(x.linea_id), ingresoId: Number(x.ingreso_id), tipo: x.tipo, regla: x.regla ?? null, activa: x.activa === 1, conciliadoPor: Number(x.conciliado_por), conciliadoEn: String(x.conciliado_en), motivo: x.motivo ?? null,
    deshechoPor: x.deshecho_por == null ? null : Number(x.deshecho_por), deshechoEn: x.deshecho_en == null ? null : String(x.deshecho_en), motivoDeshacer: x.motivo_deshacer ?? null }));
}

/** Líneas de un extracto con su conciliación de ingreso vigente (para que la pantalla muestre qué ingreso respalda cada crédito). */
export async function conciliacionesIngresoDeExtracto(a: AmbitoTes, extractoId: number): Promise<Record<number, { ingresoId: number; conciliacionId: number }>> {
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT k.linea_id, k.ingreso_id, k.id FROM tes_conciliaciones_ingreso_lab k JOIN tes_extracto_lineas l ON l.id=k.linea_id
     WHERE k.empresa_id=? AND k.entidad_id=? AND k.activa=1 AND l.extracto_id=?`, [a.empresaId, a.entidadId, extractoId]);
  return Object.fromEntries(r.map(x => [Number(x.linea_id), { ingresoId: Number(x.ingreso_id), conciliacionId: Number(x.id) }]));
}

async function aplicarTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, linea: RowDataPacket, ing: RowDataPacket, tipo: "AUTOMATICA" | "MANUAL", regla: string | null, motivo: string | null) {
  const [ins] = await c.query<ResultSetHeader>("INSERT INTO tes_conciliaciones_ingreso_lab (empresa_id, entidad_id, linea_id, ingreso_id, tipo, regla, motivo, conciliado_por) VALUES (?,?,?,?,?,?,?,?)",
    [a.empresaId, a.entidadId, linea.id, ing.id, tipo, regla, motivo, actor.id]);
  await c.query("UPDATE tes_extracto_lineas SET estado='CONCILIADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, linea.id]);
  await c.query("UPDATE tes_ingresos_lab SET conciliacion='CONCILIADO' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, ing.id]);
  await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(ing.id), accion: tipo === "AUTOMATICA" ? "CONCILIAR_AUTO" : "CONCILIAR", anterior: "PENDIENTE", nuevo: "CONCILIADO", motivo,
    detalle: { conciliacionId: Number(ins.insertId), lineaId: Number(linea.id), regla, monto: String(linea.monto) } });
  return Number(ins.insertId);
}

export async function conciliarIngresosAutomatico(a: AmbitoTes, actor: ActorTes, extractoId: number): Promise<ResultadoAutoIngresos> {
  const eid = entero(extractoId, "Extracto");
  return conTxTes(a, actor, async c => {
    const cuentaId = await cuentaDeExtractoTx(c, a, eid);
    const lineas = await bloquear(c, "SELECT * FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND extracto_id=? AND estado='PENDIENTE' AND monto>0 ORDER BY linea_no FOR UPDATE", [a.empresaId, a.entidadId, eid]);
    const cands = await bloquear(c, "SELECT id, monto, moneda, referencia FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='REGISTRADO' AND conciliacion='PENDIENTE' ORDER BY id FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    const monedaCuenta = String((await bloquear(c, "SELECT moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cuentaId]))[0].moneda);
    const coincide = (l: RowDataPacket, i: RowDataPacket) => i.moneda === monedaCuenta && centavos(String(i.monto)) === firmado(String(l.monto)) && !!l.referencia && !!i.referencia && normal(i.referencia) === normal(l.referencia);
    const porLinea = new Map<number, number[]>(), porIng = new Map<number, number[]>();
    for (const l of lineas) for (const i of cands) if (coincide(l, i)) {
      porLinea.set(Number(l.id), [...(porLinea.get(Number(l.id)) ?? []), Number(i.id)]);
      porIng.set(Number(i.id), [...(porIng.get(Number(i.id)) ?? []), Number(l.id)]);
    }
    const res: ResultadoAutoIngresos = { revisadas: lineas.length, conciliadas: 0, ambiguas: [], sinCoincidencia: 0 };
    for (const l of lineas) {
      const is = porLinea.get(Number(l.id)) ?? [];
      if (!is.length) { res.sinCoincidencia++; continue; }
      if (is.length > 1 || (porIng.get(is[0]) ?? []).length > 1) { res.ambiguas.push({ lineaId: Number(l.id), ingresos: is }); continue; }
      await aplicarTx(c, a, actor, l, cands.find(i => Number(i.id) === is[0])!, "AUTOMATICA", REGLA_INGRESO, null);
      res.conciliadas++;
    }
    return res;
  });
}

/** Conciliación manual: autorizada por el permiso tes_conciliacion/editar de la entidad (aplicado en la capa HTTP). Acepta cualquier referencia, pero monto, cuenta y moneda deben coincidir exactos. */
export async function conciliarIngresoManual(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ conciliacionId: number }> {
  const lid = entero(d.lineaId, "Línea"), iid = entero(d.ingresoId, "Ingreso"), motivo = texto(d.motivo, "Motivo", 500, false);
  return conTxTes(a, actor, async c => {
    const pre = await bloquear(c, "SELECT cuenta_bancaria_id FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lid]);
    if (!pre.length) throw ErroresTes.noEncontrado("Línea de extracto");
    const cuenta = (await bloquear(c, "SELECT id, moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, pre[0].cuenta_bancaria_id]))[0];
    const linea = (await bloquear(c, "SELECT * FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, lid]))[0];
    if (linea.estado !== "PENDIENTE") throw new ErrorTes("La línea ya está conciliada.", 409, "LINEA_YA_CONCILIADA");
    if (firmado(String(linea.monto)) <= BigInt(0)) throw new ErrorTes("Solo una línea de crédito puede conciliarse con un ingreso.", 409, "LINEA_NO_ES_CREDITO");
    const is = await bloquear(c, "SELECT id, cuenta_bancaria_id, monto, moneda, estado, conciliacion FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, iid]);
    if (!is.length) throw ErroresTes.noEncontrado("Ingreso");
    const ing = is[0];
    if (Number(ing.cuenta_bancaria_id) !== Number(linea.cuenta_bancaria_id)) throw new ErrorTes("El ingreso es de otra cuenta bancaria.", 409, "CUENTA_DISTINTA");
    if (ing.estado !== "REGISTRADO") throw new ErrorTes(`Solo un ingreso REGISTRADO puede conciliarse (hoy: ${ing.estado}).`, 409, "TRANSICION_INVALIDA");
    if (ing.conciliacion === "CONCILIADO") throw new ErrorTes("El ingreso ya está conciliado.", 409, "INGRESO_YA_CONCILIADO");
    if (ing.moneda !== cuenta.moneda) throw new ErrorTes("La moneda del ingreso no coincide con la de la cuenta bancaria.", 409, "MONEDA_DISTINTA");
    if (centavos(String(ing.monto)) !== firmado(String(linea.monto))) throw new ErrorTes("El monto de la línea no coincide con el del ingreso (las diferencias requieren una política de tolerancia aún no definida).", 409, "MONTO_DISTINTO");
    return { conciliacionId: await aplicarTx(c, a, actor, linea, ing, "MANUAL", null, motivo) };
  });
}

/** Desconciliación controlada: exige motivo, conserva la fila en el historial (activa NULL) y libera línea e ingreso. No toca asientos. */
export async function deshacerConciliacionIngreso(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<void> {
  const cid = entero(id, "Conciliación"), motivo = texto(d.motivo, "Motivo", 500)!;
  await conTxTes(a, actor, async c => {
    const pre = await bloquear(c, "SELECT l.cuenta_bancaria_id FROM tes_conciliaciones_ingreso_lab k JOIN tes_extracto_lineas l ON l.id=k.linea_id WHERE k.empresa_id=? AND k.entidad_id=? AND k.id=?", [a.empresaId, a.entidadId, cid]);
    if (!pre.length) throw ErroresTes.noEncontrado("Conciliación");
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, pre[0].cuenta_bancaria_id]);
    const k = (await bloquear(c, "SELECT * FROM tes_conciliaciones_ingreso_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cid]))[0];
    if (k.activa !== 1) throw new ErrorTes("La conciliación ya fue deshecha.", 409, "TRANSICION_INVALIDA");
    await bloquear(c, "SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, k.ingreso_id]);
    await c.query("UPDATE tes_conciliaciones_ingreso_lab SET activa=NULL, deshecho_por=?, deshecho_en=CURRENT_TIMESTAMP, motivo_deshacer=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, cid]);
    await c.query("UPDATE tes_extracto_lineas SET estado='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, k.linea_id]);
    await c.query("UPDATE tes_ingresos_lab SET conciliacion='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, k.ingreso_id]);
    await registrarEvento(c, a, actor, { objeto: "INGRESO", objetoId: Number(k.ingreso_id), accion: "DESCONCILIAR", anterior: "CONCILIADO", nuevo: "PENDIENTE", motivo, detalle: { conciliacionId: cid, lineaId: Number(k.linea_id) } });
  });
}
