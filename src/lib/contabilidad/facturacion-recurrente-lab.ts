/**
 * MIL-CONSOL-13 (D04, SOLO laboratorio): facturación PERIÓDICA por cliente.
 * El escritor existente de facturas (crearFactura) solo crea BORRADORES a partir de viajes cerrados; una recurrencia define el cliente, la entidad, la periodicidad,
 * la vigencia y el tratamiento de IVA elegido EXPLÍCITAMENTE (no se infiere), calcula el período y, a petición de una persona, crea el borrador de ese período con los viajes
 * pendientes. Nunca emite, certifica, contabiliza ni cobra automáticamente; no hay planificador. Un período genera como máximo un borrador (UNIQUE) y se puede pausar o cancelar.
 */
import type { RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { crearFactura, listarViajesPendientesFiscal } from "@/lib/facturacion/facturas";
import { getPool, query } from "@/lib/db";

export class ErrorRecurrente extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const PERIODICIDADES = ["SEMANAL", "QUINCENAL", "MENSUAL"] as const;
type Periodicidad = (typeof PERIODICIDADES)[number];
const err = (m: string, c: string, s = 409) => new ErrorRecurrente(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
function fecha(v: unknown, campo: string): string;
function fecha(v: unknown, campo: string, opc: true): string | null;
function fecha(v: unknown, campo: string, opc = false): string | null { if (opc && (v == null || v === "")) return null; const t = String(v ?? ""); const d = new Date(`${t}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return t; }
const suma = (f: string, dias: number) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const finDeMes = (f: string, meses: number) => { const d = new Date(`${f}T00:00:00Z`); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + meses + 1, 0)).toISOString().slice(0, 10); };
/** Fin del período que SIGUE al que termina en `hasta`. */
const siguienteFin = (hasta: string, p: Periodicidad) => p === "SEMANAL" ? suma(hasta, 7) : p === "QUINCENAL" ? suma(hasta, 14) : finDeMes(hasta, 1);
const hoyGt = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);   // America/Guatemala (UTC-6, sin horario de verano)
const labTx = async (c: import("mysql2/promise").PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const hist = (c: import("mysql2/promise").PoolConnection, e: number, ent: number, id: number, accion: string, u: number, motivo: string | null) => c.execute("INSERT INTO cont_recurrente_hist_lab (def_id, empresa_id, entidad_id, accion, usuario_id, motivo) VALUES (?,?,?,?,?,?)", [id, e, ent, accion, u, motivo]);
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), clienteId: Number(x.cliente_id), nombre: String(x.nombre), periodicidad: String(x.periodicidad) as Periodicidad, precioIncluyeIva: Number(x.precio_incluye_iva) === 1, vigenteDesde: String(x.desde), vigenteHasta: x.hasta == null ? null : String(x.hasta), proximoDesde: String(x.pdesde), proximoHasta: String(x.phasta), estado: String(x.estado), version: Number(x.version) });
const COLS = "id, cliente_id, nombre, periodicidad, precio_incluye_iva, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta, DATE_FORMAT(proximo_desde,'%Y-%m-%d') pdesde, DATE_FORMAT(proximo_hasta,'%Y-%m-%d') phasta, estado, version";

export async function crearRecurrenciaLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const nombre = String(x.nombre ?? "").trim(); if (!nombre || nombre.length > 120) throw err("Indica el nombre (1 a 120 caracteres).", "CAMPO_INVALIDO", 400);
  const per = String(x.periodicidad ?? ""); if (!(PERIODICIDADES as readonly string[]).includes(per)) throw err("Periodicidad desconocida.", "CAMPO_INVALIDO", 400);
  if (typeof x.precioIncluyeIva !== "boolean") throw err("Indica explícitamente si el precio de los viajes incluye IVA (no se infiere).", "IVA_EXPLICITO_REQUERIDO", 400);
  const desde = fecha(x.vigenteDesde, "vigenteDesde"), hasta = fecha(x.vigenteHasta, "vigenteHasta", true), clienteId = entero(x.clienteId, "clienteId");
  const primerFin = x.primerCorte == null || x.primerCorte === "" ? (per === "MENSUAL" ? finDeMes(desde, 0) : siguienteFin(suma(desde, -1), per as Periodicidad)) : fecha(x.primerCorte, "primerCorte");
  if (primerFin < desde || (hasta && hasta < desde)) throw err("Las fechas no son coherentes.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [cl] = await c.query<RowDataPacket[]>("SELECT id FROM clientes WHERE empresa_id=? AND id=?", [empresaId, clienteId]); if (!cl[0]) throw err("Cliente no encontrado en la empresa.", "CLIENTE_NO_ENCONTRADO", 404);
    const [r] = await c.execute("INSERT INTO cont_recurrente_def_lab (empresa_id, entidad_id, cliente_id, nombre, periodicidad, precio_incluye_iva, vigente_desde, vigente_hasta, proximo_desde, proximo_hasta, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, clienteId, nombre, per, x.precioIncluyeIva ? 1 : 0, desde, hasta, desde, primerFin, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, Number(r.insertId), "CREAR", ambito.usuarioId, null);
    return { recurrenciaId: Number(r.insertId), proximoPeriodo: { desde, hasta: primerFin } };
  });
}

async function cargarTx(c: import("mysql2/promise").PoolConnection, e: number, ent: number, id: number, bloquear: boolean) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_recurrente_def_lab WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, ent, id]);
  if (!r[0]) throw err("Recurrencia no encontrada en esta entidad.", "RECURRENCIA_NO_ENCONTRADA", 404); return mapa(r[0]);
}
const viajesDe = async (empresaId: number, ambito: AmbitoContable, d: ReturnType<typeof mapa>) => (await listarViajesPendientesFiscal({ empresaId, usuarioId: ambito.usuarioId, entidadId: ambito.entidadId }, { clienteId: d.clienteId, fechaDesde: d.proximoDesde, fechaHasta: d.proximoHasta, page: 1, pageSize: 200 })).items.filter(v => v.entidadId === ambito.entidadId && v.clienteId === d.clienteId);

/** Vista previa (solo lectura): período, viajes que entrarían y si ya se generó. No crea nada. */
export async function previsualizarPeriodoLab(empresaId: number, ambito: AmbitoContable, x: { recurrenciaId: unknown }) {
  const id = entero(x.recurrenciaId, "recurrenciaId");
  const d = await conTx(async c => { const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); return cargarTx(c, empresaId, ambito.entidadId, id, false); });
  const viajes = await viajesDe(empresaId, ambito, d), [p] = await query<RowDataPacket[]>("SELECT estado, factura_id FROM cont_recurrente_periodo_lab WHERE def_id=? AND periodo_desde=? AND periodo_hasta=?", [id, d.proximoDesde, d.proximoHasta]);
  const total = viajes.reduce((a, v) => a + Number(v.tarifaComercial ?? 0), 0);
  return { recurrencia: d, periodo: { desde: d.proximoDesde, hasta: d.proximoHasta, cerrado: d.proximoHasta < hoyGt() || d.proximoHasta === hoyGt() }, viajes: viajes.map(v => ({ planId: v.planId, codigo: v.codigo, fecha: v.fechaPlan, tarifa: v.tarifaComercial, moneda: v.moneda })), totalTarifas: total.toFixed(2), yaGenerado: p ? { estado: String(p.estado), facturaId: p.factura_id == null ? null : Number(p.factura_id) } : null, aviso: "Solo se crea un BORRADOR: no se emite, certifica, contabiliza ni cobra automáticamente." };
}

/** Crea el BORRADOR del período con el escritor existente. Un período genera como máximo uno (reserva UNIQUE antes de escribir). */
/** Avanza el puntero de la recurrencia al período siguiente si todavía apunta al período ya generado (idempotente; autorreparación tras una interrupción). */
async function avanzarTx(c: import("mysql2/promise").PoolConnection, empresaId: number, ambito: AmbitoContable, d: { id?: number; proximoDesde: string; proximoHasta: string; periodicidad: Periodicidad }, facturaId: number, accion: string) {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, DATE_FORMAT(proximo_desde,'%Y-%m-%d') pd, DATE_FORMAT(proximo_hasta,'%Y-%m-%d') ph FROM cont_recurrente_def_lab WHERE empresa_id=? AND entidad_id=? AND DATE_FORMAT(proximo_desde,'%Y-%m-%d')=? AND DATE_FORMAT(proximo_hasta,'%Y-%m-%d')=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, d.proximoDesde, d.proximoHasta, d.id ?? 0]);
  if (!r[0]) return;
  await c.execute("UPDATE cont_recurrente_def_lab SET proximo_desde=?, proximo_hasta=?, version=version+1 WHERE id=?", [suma(d.proximoHasta, 1), siguienteFin(d.proximoHasta, d.periodicidad), Number(r[0].id)]);
  await hist(c, empresaId, ambito.entidadId, Number(r[0].id), accion, ambito.usuarioId, `Borrador #${facturaId} del período ${d.proximoDesde}..${d.proximoHasta} (recuperado tras una interrupción)`);
}

export async function generarBorradorPeriodoLab(empresaId: number, ambito: AmbitoContable, usuario: string, x: { recurrenciaId: unknown }) {
  const id = entero(x.recurrenciaId, "recurrenciaId");
  let yaGenerado: number | null = null;   // la recuperación se CONFIRMA (commit) y el error se lanza después: lanzar dentro de la transacción deshacía la reparación
  const reserva = await conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const d = await cargarTx(c, empresaId, ambito.entidadId, id, true);
    if (d.estado !== "ACTIVA") throw err(`La recurrencia está ${d.estado}: no genera borradores.`, "RECURRENCIA_NO_ACTIVA");
    if (d.proximoDesde < d.vigenteDesde || (d.vigenteHasta && d.proximoHasta > d.vigenteHasta)) throw err("El período queda fuera de la vigencia de la recurrencia.", "FUERA_DE_VIGENCIA");
    if (d.proximoHasta > hoyGt()) throw err("El período todavía no termina: no se genera su borrador.", "PERIODO_NO_CERRADO");
    const [p] = await c.query<RowDataPacket[]>("SELECT id, estado, factura_id FROM cont_recurrente_periodo_lab WHERE def_id=? AND periodo_desde=? AND periodo_hasta=? FOR UPDATE", [id, d.proximoDesde, d.proximoHasta]);
    if (p[0] && p[0].estado === "GENERADO") { if (p[0].factura_id != null) await avanzarTx(c, empresaId, ambito, d, Number(p[0].factura_id), "RECUPERAR"); yaGenerado = Number(p[0].factura_id); return d; }
    if (p[0] && p[0].estado === "EN_CURSO") {
      const [f] = await c.query<RowDataPacket[]>("SELECT id FROM fact_facturas WHERE empresa_id=? AND observaciones=?", [empresaId, `Recurrencia #${id} ${d.proximoDesde}..${d.proximoHasta}`]);
      if (f[0]) { await c.execute("UPDATE cont_recurrente_periodo_lab SET estado='GENERADO', factura_id=? WHERE id=?", [f[0].id, p[0].id]); await avanzarTx(c, empresaId, ambito, d, Number(f[0].id), "RECUPERAR"); yaGenerado = Number(f[0].id); return d; }
      throw err("Hay una generación en curso para este período.", "GENERACION_EN_CURSO");
    }
    if (p[0]) await c.execute("UPDATE cont_recurrente_periodo_lab SET estado='EN_CURSO', detalle=NULL, generado_por=? WHERE id=?", [ambito.usuarioId, p[0].id]);
    else await c.execute("INSERT INTO cont_recurrente_periodo_lab (def_id, empresa_id, entidad_id, periodo_desde, periodo_hasta, generado_por) VALUES (?,?,?,?,?,?)", [id, empresaId, ambito.entidadId, d.proximoDesde, d.proximoHasta, ambito.usuarioId]);
    return d;
  });
  if (yaGenerado !== null) throw err(`El período ya generó el borrador #${yaGenerado}: no se duplica.`, "PERIODO_YA_GENERADO");
  const marcar = (estado: string, factura: number | null, viajes: number, detalle: string | null) => query("UPDATE cont_recurrente_periodo_lab SET estado=?, factura_id=?, viajes=?, detalle=? WHERE def_id=? AND periodo_desde=? AND periodo_hasta=?", [estado, factura, viajes, detalle, id, reserva.proximoDesde, reserva.proximoHasta]);
  try {
    const viajes = await viajesDe(empresaId, ambito, reserva);
    if (!viajes.length) { await marcar("FALLIDO", null, 0, "SIN_VIAJES"); throw err("No hay viajes pendientes de facturar de este cliente en el período.", "SIN_VIAJES"); }
    const r = await crearFactura({ empresaId, usuarioId: ambito.usuarioId, usuario }, { clienteId: reserva.clienteId, entidadId: ambito.entidadId, condicionPago: "CREDITO", planes: viajes.map(v => ({ planId: v.planId, precioIncluyeIva: reserva.precioIncluyeIva })), observaciones: `Recurrencia #${id} ${reserva.proximoDesde}..${reserva.proximoHasta}` });
    if (!r.ok) { await marcar("FALLIDO", null, viajes.length, r.error.slice(0, 300)); throw err(`El escritor de facturas rechazó el borrador: ${r.error}`, "BORRADOR_RECHAZADO", r.status >= 400 && r.status < 500 ? r.status : 409); }
    await conTx(async c => {
      await marcar("GENERADO", r.facturaId, viajes.length, null);
      const sig = siguienteFin(reserva.proximoHasta, reserva.periodicidad);
      await c.execute("UPDATE cont_recurrente_def_lab SET proximo_desde=?, proximo_hasta=?, version=version+1 WHERE id=?", [suma(reserva.proximoHasta, 1), sig, id]);
      await hist(c, empresaId, ambito.entidadId, id, "GENERAR", ambito.usuarioId, `Borrador #${r.facturaId} del período ${reserva.proximoDesde}..${reserva.proximoHasta}`);
      await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "recurrente_generar_borrador", detalle: JSON.stringify({ entidadId: ambito.entidadId, recurrenciaId: id, facturaId: r.facturaId, viajes: viajes.length }) });
    });
    return { facturaId: r.facturaId, viajes: viajes.length, periodo: { desde: reserva.proximoDesde, hasta: reserva.proximoHasta } };
  } catch (e) { if (e instanceof ErrorRecurrente) throw e; await marcar("FALLIDO", null, 0, "ERROR_INESPERADO").catch(() => undefined); throw e; }
}

/**
 * MIL-CONSOL-14 P0-D (D04): ejecución periódica CONTROLADA. Recorre las recurrencias ACTIVAS de la entidad y genera, con el escritor de borradores existente, los períodos ya cerrados (máx. N por recurrencia).
 * Idempotente (UNIQUE por período + puntero), segura ante interrupciones (EN_CURSO se recupera por la observación del borrador) y concurrente (el período se reserva con la fila de la recurrencia bloqueada).
 * No emite, no certifica, no contabiliza ni cobra. Lo que no puede generar (sin viajes, fuera de vigencia, rechazo del escritor, generación en curso) se informa y NO se reintenta en la misma ejecución.
 */
export async function ejecutarRecurrenciasLab(empresaId: number, ambito: AmbitoContable, usuario: string, x: { maxPeriodos?: unknown } = {}) {
  const max = x.maxPeriodos == null || x.maxPeriodos === "" ? 3 : Number(x.maxPeriodos);
  if (!Number.isSafeInteger(max) || max < 1 || max > 12) throw err("El máximo de períodos por recurrencia debe estar entre 1 y 12.", "CAMPO_INVALIDO", 400);
  const ids = await conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT id FROM cont_recurrente_def_lab WHERE empresa_id=? AND entidad_id=? AND estado='ACTIVA' ORDER BY id", [empresaId, ambito.entidadId]);
    return r.map(f => Number(f.id));
  });
  const generados: { recurrenciaId: number; facturaId: number; desde: string; hasta: string; viajes: number }[] = [], omitidas: { recurrenciaId: number; codigo: string; mensaje: string }[] = [];
  // Una sola ejecución a la vez por empresa y entidad (cerrojo con nombre de la base): dos ejecuciones simultáneas competirían por los mismos períodos y por los cerrojos de empresa/entidad que usa el escritor de facturas.
  const cerrojo = await getPool().getConnection(), nombre = `d04-ejecucion-${empresaId}-${ambito.entidadId}`; let tomado = false;
  try {
    const [t] = await cerrojo.query<RowDataPacket[]>("SELECT GET_LOCK(?, 0) ok", [nombre]); tomado = Number(t[0]?.ok) === 1;
    if (!tomado) throw err("Ya hay una ejecución periódica en curso para esta entidad.", "EJECUCION_EN_CURSO");
  for (const id of ids) {
    for (let n = 0; n < max; n++) {
      try { const g = await generarBorradorPeriodoLab(empresaId, ambito, usuario, { recurrenciaId: id }); generados.push({ recurrenciaId: id, facturaId: g.facturaId, desde: g.periodo.desde, hasta: g.periodo.hasta, viajes: g.viajes }); }
      catch (e) {
        if (!(e instanceof ErrorRecurrente)) throw e;
        if (e.codigo === "PERIODO_YA_GENERADO") continue;   // el puntero ya se autorrepara: se sigue con el período siguiente
        if (e.codigo !== "PERIODO_NO_CERRADO") omitidas.push({ recurrenciaId: id, codigo: e.codigo, mensaje: e.message });
        break;
      }
    }
  }
  } finally { if (tomado) await cerrojo.query("SELECT RELEASE_LOCK(?)", [nombre]).catch(() => undefined); cerrojo.release(); }
  await conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "recurrente_ejecucion", detalle: JSON.stringify({ entidadId: ambito.entidadId, recurrencias: ids.length, generados: generados.length, omitidas: omitidas.length }) }); });
  return { recurrencias: ids.length, generados, omitidas };
}

export async function cambiarEstadoRecurrenciaLab(empresaId: number, ambito: AmbitoContable, x: { recurrenciaId: unknown; accion: unknown; motivo?: unknown }) {
  const id = entero(x.recurrenciaId, "recurrenciaId"), accion = String(x.accion ?? ""), motivo = String(x.motivo ?? "").trim();
  const T: Record<string, { de: string[]; a: string; motivo: boolean }> = { pausar: { de: ["ACTIVA"], a: "PAUSADA", motivo: true }, reanudar: { de: ["PAUSADA"], a: "ACTIVA", motivo: false }, cancelar: { de: ["ACTIVA", "PAUSADA"], a: "CANCELADA", motivo: true } };
  const t = T[accion]; if (!t) throw err("Acción desconocida.", "CAMPO_INVALIDO", 400); if (t.motivo && (motivo.length < 5 || motivo.length > 300)) throw err("Indica el motivo (5 a 300 caracteres).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const d = await cargarTx(c, empresaId, ambito.entidadId, id, true); if (!t.de.includes(d.estado)) throw err(`No se puede ${accion} una recurrencia ${d.estado}.`, "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_recurrente_def_lab SET estado=?, motivo=?, version=version+1 WHERE id=?", [t.a, motivo || null, id]); await hist(c, empresaId, ambito.entidadId, id, accion.toUpperCase(), ambito.usuarioId, motivo || null);
    return { recurrenciaId: id, estado: t.a };
  });
}

export async function listarRecurrenciasLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_recurrente_def_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200`, [empresaId, ambito.entidadId]);
    const [p] = await c.query<RowDataPacket[]>("SELECT def_id, DATE_FORMAT(periodo_desde,'%Y-%m-%d') d, DATE_FORMAT(periodo_hasta,'%Y-%m-%d') h, estado, factura_id, viajes, detalle FROM cont_recurrente_periodo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [empresaId, ambito.entidadId]);
    const [h] = await c.query<RowDataPacket[]>("SELECT def_id, accion, usuario_id, motivo, creado_en FROM cont_recurrente_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [empresaId, ambito.entidadId]);
    return { recurrencias: r.map(mapa), periodos: p.map(x => ({ recurrenciaId: Number(x.def_id), desde: String(x.d), hasta: String(x.h), estado: String(x.estado), facturaId: x.factura_id == null ? null : Number(x.factura_id), viajes: Number(x.viajes), detalle: x.detalle == null ? null : String(x.detalle) })), historial: h.map(x => ({ recurrenciaId: Number(x.def_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), motivo: x.motivo == null ? null : String(x.motivo), en: String(x.creado_en) })) };
  });
}

/**
 * MIL-CONSOL-15B E: PLANIFICACIÓN controlada (solo lectura). Por recurrencia: periodicidad, próxima ejecución, períodos pendientes ya cerrados (hasta 24), si el siguiente período
 * ya está reservado (recuperación tras una interrupción) y si hay una ejecución en curso (cerrojo único por empresa y entidad). El planificador automático NO existe: la ejecución
 * es siempre manual, exclusiva de laboratorio, y solo genera BORRADORES (nunca emite, certifica, contabiliza ni cobra).
 */
export async function planificacionRecurrenciasLab(empresaId: number, ambito: AmbitoContable) {
  const lista = await listarRecurrenciasLab(empresaId, ambito), hoy = hoyGt();
  const [lk] = await getPool().query<RowDataPacket[]>("SELECT IS_USED_LOCK(?) u", [`d04-ejecucion-${empresaId}-${ambito.entidadId}`]);
  const plan = [];
  for (const r of lista.recurrencias) {
    let pendientes = 0, desde = r.proximoDesde, hasta = r.proximoHasta;
    if (r.estado === "ACTIVA") while (pendientes < 24 && hasta <= hoy && (!r.vigenteHasta || desde <= r.vigenteHasta)) { pendientes++; desde = suma(hasta, 1); hasta = siguienteFin(hasta, r.periodicidad); }
    const [res] = await getPool().query<RowDataPacket[]>("SELECT estado, factura_id FROM cont_recurrente_periodo_lab WHERE def_id=? AND periodo_desde=? AND periodo_hasta=?", [r.id, r.proximoDesde, r.proximoHasta]);
    plan.push({ recurrenciaId: r.id, nombre: r.nombre, estado: r.estado, periodicidad: r.periodicidad, proximoDesde: r.proximoDesde, proximoHasta: r.proximoHasta, ejecutableDesde: suma(r.proximoHasta, 1),
      pendientesCerrados: pendientes, recuperacion: res[0] ? "PERIODO_RESERVADO_PENDIENTE_DE_AVANZAR" : "NINGUNA", ultimaAccion: lista.historial.find(h => h.recurrenciaId === r.id)?.accion ?? null });
  }
  return { planificadorAutomatico: "DESHABILITADO", ejecucionEnCurso: lk[0]?.u != null, plan,
    aviso: "El planificador automático está deshabilitado por defecto: la ejecución es manual, exclusiva de laboratorio y solo genera borradores (no emite, certifica, contabiliza ni cobra)." };
}
