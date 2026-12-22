/**
 * MIL-CONSOL-14 P1 (B05, SOLO laboratorio): partidas contables RECURRENTES.
 * La plantilla (líneas balanceadas, vigencia) genera BORRADORES por período (UNIQUE por plantilla y período: sin duplicados). Generar NUNCA asienta.
 * Aprobar exige a una persona distinta de quien preparó el borrador, con B1 de aprobación; recién entonces se registra el asiento con el escritor existente
 * (registrarAsientoTx: período abierto, cuentas activas, cuadre) y se enlaza al borrador en la MISMA transacción. El contenido del borrador es una copia: editar la plantilla no lo altera.
 */
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { registrarAsientoTx } from "@/lib/contabilidad/asientos";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorPartidaRec extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorPartidaRec(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const t = String(v ?? "").trim(); if (t.length < min || t.length > max) throw err(`${campo} inválido (${min} a ${max} caracteres).`, "CAMPO_INVALIDO", 400); return t; };
const fecha = (v: unknown, campo: string) => { const t = String(v ?? ""); const d = new Date(`${t}T00:00:00Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw err(`${campo} inválida.`, "CAMPO_INVALIDO", 400); return t; };
const imp = (v: unknown, campo: string) => { const t = String(v ?? "0").trim(); if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw err(`${campo} debe ser un importe con hasta 2 decimales.`, "IMPORTE_INVALIDO", 400); return new Decimal(t); };
const hoyGt = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
const finMes = (p: string) => { const [y, m] = p.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 403); };
type Linea = { cuentaId: number; debe: string; haber: string };

export async function crearPartidaRecurrenteLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const nombre = texto(x.nombre, "nombre", 120), glosa = texto(x.glosa, "glosa", 300), desde = fecha(x.vigenteDesde, "vigenteDesde"), hasta = x.vigenteHasta == null || x.vigenteHasta === "" ? null : fecha(x.vigenteHasta, "vigenteHasta");
  if (hasta && hasta < desde) throw err("Las fechas no son coherentes.", "CAMPO_INVALIDO", 400);
  const ls = Array.isArray(x.lineas) ? x.lineas : []; if (ls.length < 2 || ls.length > 50) throw err("Indica de 2 a 50 líneas.", "CAMPO_INVALIDO", 400);
  const lineas: Linea[] = ls.map((l, i) => { const o = (l ?? {}) as Record<string, unknown>, d = imp(o.debe, `lineas[${i}].debe`), h = imp(o.haber, `lineas[${i}].haber`); if ((d.gt(0) ? 1 : 0) + (h.gt(0) ? 1 : 0) !== 1) throw err("Cada línea debe tener un solo lado positivo.", "LINEA_INVALIDA", 400); return { cuentaId: entero(o.cuentaId, `lineas[${i}].cuentaId`), debe: d.toFixed(2), haber: h.toFixed(2) }; });
  if (!lineas.reduce((t, l) => t.plus(l.debe), new Decimal(0)).eq(lineas.reduce((t, l) => t.plus(l.haber), new Decimal(0)))) throw err("La plantilla no cuadra (debe ≠ haber).", "PLANTILLA_NO_CUADRA", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const ids = [...new Set(lineas.map(l => l.cuentaId))].sort((a, b) => a - b);
    const [cs] = await c.query<RowDataPacket[]>(`SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND activa=1 AND id IN (${ids.map(() => "?").join(",")})`, [e, ambito.entidadId, ...ids]);
    if (cs.length !== ids.length) throw err("Alguna cuenta no existe, está inactiva o es de otra entidad.", "CUENTA_INVALIDA", 400);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_partida_rec_lab (empresa_id, entidad_id, nombre, glosa, vigente_desde, vigente_hasta, creado_por) VALUES (?,?,?,?,?,?,?)", [e, ambito.entidadId, nombre, glosa, desde, hasta, ambito.usuarioId]);
    const id = Number(r.insertId);
    for (const [i, l] of lineas.entries()) await c.execute("INSERT INTO cont_partida_rec_linea_lab (plantilla_id, n, cuenta_id, debe, haber) VALUES (?,?,?,?,?)", [id, i + 1, l.cuentaId, l.debe, l.haber]);
    return { id };
  });
}

export async function cambiarEstadoPartidaRecurrenteLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.plantillaId, "plantillaId"), accion = String(x.accion ?? ""); if (!["pausar", "reanudar", "cancelar"].includes(accion)) throw err("Acción desconocida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [p] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_partida_rec_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!p[0]) throw err("Plantilla no encontrada.", "PLANTILLA_NO_ENCONTRADA", 404);
    const est = String(p[0].estado), nuevo = accion === "pausar" ? "PAUSADA" : accion === "reanudar" ? "ACTIVA" : "CANCELADA";
    if (est === "CANCELADA" || (accion === "pausar" && est !== "ACTIVA") || (accion === "reanudar" && est !== "PAUSADA")) throw err(`La plantilla está ${est}: transición no permitida.`, "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_partida_rec_lab SET estado=? WHERE id=?", [nuevo, id]);
    return { id, estado: nuevo };
  });
}

/** Genera el BORRADOR del período (YYYY-MM). No asienta. Un período, un borrador. */
export async function generarBorradorPartidaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.plantillaId, "plantillaId"), periodo = String(x.periodo ?? ""); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) throw err("Período inválido (AAAA-MM).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [p] = await c.query<RowDataPacket[]>("SELECT nombre, glosa, estado, DATE_FORMAT(vigente_desde,'%Y-%m-%d') d, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') h FROM cont_partida_rec_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!p[0]) throw err("Plantilla no encontrada.", "PLANTILLA_NO_ENCONTRADA", 404);
    if (p[0].estado !== "ACTIVA") throw err(`La plantilla está ${p[0].estado}: no genera borradores.`, "PLANTILLA_NO_ACTIVA");
    const fin = finMes(periodo);
    if (fin < String(p[0].d) || (p[0].h && `${periodo}-01` > String(p[0].h))) throw err("El período queda fuera de la vigencia.", "FUERA_DE_VIGENCIA");
    if (fin > hoyGt()) throw err("El período todavía no termina: no se genera su borrador.", "PERIODO_NO_CERRADO");
    const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM cont_partida_rec_borrador_lab WHERE plantilla_id=? AND periodo=? FOR UPDATE", [id, periodo]);
    if (ya[0]) throw err("Ese período ya tiene borrador.", "PERIODO_YA_GENERADO");
    const [ls] = await c.query<RowDataPacket[]>("SELECT cuenta_id, debe, haber FROM cont_partida_rec_linea_lab WHERE plantilla_id=? ORDER BY n", [id]);
    const contenido = { numero: `REC-${id}-${periodo}`, fecha: fin, glosa: `${p[0].glosa} (${periodo})`, lineas: ls.map(l => ({ cuentaId: Number(l.cuenta_id), debe: String(new Decimal(String(l.debe)).toFixed(2)), haber: String(new Decimal(String(l.haber)).toFixed(2)) })) };
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_partida_rec_borrador_lab (plantilla_id, empresa_id, entidad_id, periodo, fecha, contenido_json, preparado_por) VALUES (?,?,?,?,?,?,?)", [id, e, ambito.entidadId, periodo, fin, JSON.stringify(contenido), ambito.usuarioId]);
    return { borradorId: Number(r.insertId), periodo, fecha: fin };
  });
}

/** Aprueba y registra: otra persona, B1 de aprobación, escritor de asientos existente, misma transacción. */
export async function aprobarBorradorPartidaLab(e: number, ambito: AmbitoContable, usuario: string, x: Record<string, unknown>) {
  const id = entero(x.borradorId, "borradorId");
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "aprobacion"); await labTx(c);
    const [b] = await c.query<RowDataPacket[]>("SELECT id, estado, contenido_json, preparado_por FROM cont_partida_rec_borrador_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!b[0]) throw err("Borrador no encontrado.", "BORRADOR_NO_ENCONTRADO", 404);
    if (b[0].estado !== "BORRADOR") throw err(`El borrador está ${b[0].estado}.`, "BORRADOR_NO_PENDIENTE");
    if (Number(b[0].preparado_por) === ambito.usuarioId) throw err("Quien preparó el borrador no puede aprobarlo.", "SEGREGACION_FUNCIONES", 403);
    const contenido = JSON.parse(String(b[0].contenido_json)) as { numero: string; fecha: string; glosa: string; lineas: Linea[] };
    const asientoId = await registrarAsientoTx(c, e, usuario, { ...contenido, lineas: contenido.lineas.map(l => ({ cuentaId: l.cuentaId, debe: Number(l.debe), haber: Number(l.haber) })) }, ambito);
    await c.execute("UPDATE cont_partida_rec_borrador_lab SET estado='APROBADO', asiento_id=?, resuelto_por=?, resuelto_en=NOW(3) WHERE id=? AND estado='BORRADOR'", [Number(asientoId), ambito.usuarioId, id]);
    await registrarAuditoriaTx(c, { empresaId: e, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "partida_recurrente_aprobar", detalle: JSON.stringify({ entidadId: ambito.entidadId, borradorId: id, asientoId: Number(asientoId) }) });
    return { borradorId: id, asientoId: Number(asientoId) };
  });
}

export async function descartarBorradorPartidaLab(e: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.borradorId, "borradorId"), motivo = texto(x.motivo, "motivo", 200, 5);
  return conTx(async c => {
    await exigirGestionTx(c, e, ambito, "gestion"); await labTx(c);
    const [b] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_partida_rec_borrador_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [e, ambito.entidadId, id]);
    if (!b[0]) throw err("Borrador no encontrado.", "BORRADOR_NO_ENCONTRADO", 404);
    if (b[0].estado !== "BORRADOR") throw err(`El borrador está ${b[0].estado}.`, "BORRADOR_NO_PENDIENTE");
    await c.execute("UPDATE cont_partida_rec_borrador_lab SET estado='DESCARTADO', resuelto_por=?, resuelto_en=NOW(3), motivo=? WHERE id=?", [ambito.usuarioId, motivo, id]);
    return { borradorId: id, estado: "DESCARTADO" };
  });
}

export async function listarPartidasRecurrentesLab(e: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId: e, entidadId: ambito.entidadId, accion: "consulta" }); if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [p] = await c.query<RowDataPacket[]>("SELECT id, nombre, glosa, estado, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta FROM cont_partida_rec_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [e, ambito.entidadId]);
    const [bs] = await c.query<RowDataPacket[]>("SELECT id, plantilla_id, periodo, estado, asiento_id, preparado_por, resuelto_por FROM cont_partida_rec_borrador_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [e, ambito.entidadId]);
    return { plantillas: p.map(r => ({ id: Number(r.id), nombre: String(r.nombre), glosa: String(r.glosa), estado: String(r.estado), desde: String(r.desde), hasta: r.hasta ? String(r.hasta) : null })),
      borradores: bs.map(r => ({ id: Number(r.id), plantillaId: Number(r.plantilla_id), periodo: String(r.periodo), estado: String(r.estado), asientoId: r.asiento_id == null ? null : Number(r.asiento_id), preparadoPor: Number(r.preparado_por) })),
      aviso: "Generar un borrador NO asienta. Un borrador se aprueba por otra persona y solo entonces se registra el asiento." };
  });
}
