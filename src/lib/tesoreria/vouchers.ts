import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { ErrorTes } from "./errores";
import { bloquear, conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-07 C — SERIES Y VOUCHERS/COMPROBANTES CONFIGURABLES (I04), propiedad de Tesorería. Laboratorio, numeración SINTÉTICA (CHECK en base).
 * Series por tipo (EGRESO|INGRESO|TRASLADO|AJUSTE): se crean en BORRADOR (política `tes_politica`), las activa OTRA persona (`tes_autorizar`); el número es consecutivo SIN HUECOS por serie
 * (se asigna bajo bloqueo de la serie). Voucher: GENERADO → AUTORIZADO (otra persona) → ANULADO (motivo; el número se CONSERVA y no se reutiliza; el origen puede recibir otro voucher).
 * Un origen (DESEMBOLSO/INGRESO/MOVIMIENTO, validado en la entidad; o MANUAL) tiene como máximo un voucher vigente por tipo. Reimpresión contada y registrada; historial completo.
 * No contabiliza ni toca disponibilidad. No sustituye el voucher que T2 asigna al autorizar un desembolso. Ninguna numeración oficial: eso es una decisión de Contabilidad (D-04).
 * Orden de bloqueos: empresa → entidad (conTxTes) → serie → origen → voucher → bitácora.
 */
export type Serie = { id: number; tipo: string; codigo: string; prefijo: string; ancho: number; siguiente: number; estado: string; creadoPor: number; aprobadoPor: number | null };
export type Voucher = { id: number; serieId: number; tipo: string; numero: number; codigo: string; origenTipo: string; origenId: number; concepto: string; monto: string | null; estado: string; reimpresiones: number; generadoPor: number; autorizadoPor: number | null; anuladoPor: number | null; motivoAnulacion: string | null; version: number };
const TIPOS = ["EGRESO", "INGRESO", "TRASLADO", "AJUSTE"], ORIGENES: Record<string, string | null> = { DESEMBOLSO: "tes_desembolsos", INGRESO: "tes_ingresos_lab", MOVIMIENTO: "tes_movimientos_lab", MANUAL: null };
const serie = (x: RowDataPacket): Serie => ({ id: Number(x.id), tipo: x.tipo, codigo: x.codigo, prefijo: x.prefijo, ancho: Number(x.ancho), siguiente: Number(x.siguiente), estado: x.estado, creadoPor: Number(x.creado_por), aprobadoPor: x.aprobado_por == null ? null : Number(x.aprobado_por) });
const SEL = "id, serie_id, tipo, numero, codigo, origen_tipo, origen_id, concepto, monto, estado, reimpresiones, generado_por, autorizado_por, anulado_por, motivo_anulacion, version";
const vou = (x: RowDataPacket): Voucher => ({ id: Number(x.id), serieId: Number(x.serie_id), tipo: x.tipo, numero: Number(x.numero), codigo: x.codigo, origenTipo: x.origen_tipo, origenId: Number(x.origen_id), concepto: x.concepto, monto: x.monto == null ? null : new Decimal(String(x.monto)).toFixed(2), estado: x.estado, reimpresiones: Number(x.reimpresiones), generadoPor: Number(x.generado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), anuladoPor: x.anulado_por == null ? null : Number(x.anulado_por), motivoAnulacion: x.motivo_anulacion ?? null, version: Number(x.version) });
const textoMin = (v: unknown, campo: string, min: number) => { const t = texto(v, campo, 300) ?? ""; if (t.length < min) throw new ErrorTes(`${campo}: mínimo ${min} caracteres.`, 400, "CAMPO_INVALIDO"); return t; };
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const claveValida = (x: unknown) => { if (typeof x !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(x)) throw new ErrorTes("Clave de idempotencia inválida (16 a 80 caracteres).", 400, "CLAVE_INVALIDA"); return x; };
const ev = (c: PoolConnection, a: AmbitoTes, actor: ActorTes, voucherId: number | null, serieId: number | null, accion: string, ant: string | null, nuevo: string | null, motivo?: string | null, detalle?: Record<string, unknown>) =>
  c.query("INSERT INTO tes_vouchers_eventos_lab (empresa_id, entidad_id, voucher_id, serie_id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, detalle) VALUES (?,?,?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, voucherId, serieId, accion, ant, nuevo, actor.id, motivo ?? null, detalle ? JSON.stringify(detalle) : null]);
const cargarSerie = async (c: PoolConnection, a: AmbitoTes, id: number) => { const r = await bloquear(c, "SELECT * FROM tes_voucher_series_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, entero(id, "Serie")]); if (!r.length) throw new ErrorTes("La serie no existe en esta entidad.", 404, "SERIE_NO_ENCONTRADA"); return serie(r[0]); };
const cargarVoucher = async (c: PoolConnection, a: AmbitoTes, id: number) => { const r = await bloquear(c, `SELECT ${SEL} FROM tes_vouchers_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, entero(id, "Voucher")]); if (!r.length) throw new ErrorTes("El voucher no existe en esta entidad.", 404, "VOUCHER_NO_ENCONTRADO"); return vou(r[0]); };
const codigoDe = (s: Serie, n: number) => `${s.prefijo}-${String(n).padStart(s.ancho, "0")}`;

export async function crearSerie(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>) {
  const tipo = String(d.tipo ?? ""), codigo = String(d.codigo ?? "").trim().toUpperCase(), prefijo = String(d.prefijo ?? "").trim().toUpperCase(), ancho = d.ancho == null || d.ancho === "" ? 6 : entero(d.ancho, "Ancho", 9), inicio = d.inicio == null || d.inicio === "" ? 1 : entero(d.inicio, "Número inicial", 999999999);
  if (!TIPOS.includes(tipo)) throw new ErrorTes("Tipo de serie inválido.", 400, "CAMPO_INVALIDO");
  if (!/^[A-Z0-9]{1,10}$/.test(codigo) || !/^[A-Z0-9-]{1,12}$/.test(prefijo)) throw new ErrorTes("Código (A-Z 0-9, hasta 10) o prefijo (A-Z 0-9 guion, hasta 12) inválido.", 400, "CAMPO_INVALIDO");
  if (ancho < 3 || ancho > 9) throw new ErrorTes("El ancho del número va de 3 a 9.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const [dup] = await c.query<RowDataPacket[]>("SELECT id FROM tes_voucher_series_lab WHERE empresa_id=? AND entidad_id=? AND ((tipo=? AND codigo=?) OR prefijo=?) FOR UPDATE", [a.empresaId, a.entidadId, tipo, codigo, prefijo]);
    if (dup.length) throw new ErrorTes("Ya existe una serie con ese código o prefijo en la entidad.", 409, "SERIE_DUPLICADA");
    const [r] = await c.query<ResultSetHeader>("INSERT INTO tes_voucher_series_lab (empresa_id, entidad_id, tipo, codigo, prefijo, ancho, siguiente, creado_por) VALUES (?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, tipo, codigo, prefijo, ancho, inicio, actor.id]);
    await ev(c, a, actor, null, Number(r.insertId), "CREAR_SERIE", null, "BORRADOR", null, { tipo, codigo, prefijo, ancho, inicio });
    return serie((await bloquear(c, "SELECT * FROM tes_voucher_series_lab WHERE id=?", [r.insertId]))[0]);
  });
}
export async function activarSerie(a: AmbitoTes, actor: ActorTes, id: number) {
  return conTxTes(a, actor, async c => {
    const s = await cargarSerie(c, a, id);
    if (s.estado === "ACTIVA") return s;
    if (s.creadoPor === actor.id) throw new ErrorTes("La serie la activa otra persona distinta de quien la creó.", 403, "AUTORIZACION_INDEPENDIENTE");
    await c.query("UPDATE tes_voucher_series_lab SET estado='ACTIVA', aprobado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, s.id]);
    await ev(c, a, actor, null, s.id, "ACTIVAR_SERIE", s.estado, "ACTIVA");
    return cargarSerie(c, a, s.id);
  });
}
export async function desactivarSerie(a: AmbitoTes, actor: ActorTes, id: number, motivo: unknown) {
  const m = textoMin(motivo, "Motivo", 3);
  return conTxTes(a, actor, async c => {
    const s = await cargarSerie(c, a, id);
    if (s.estado !== "ACTIVA") throw new ErrorTes("Solo se desactiva una serie ACTIVA.", 409, "SERIE_ESTADO_INVALIDO");
    await c.query("UPDATE tes_voucher_series_lab SET estado='INACTIVA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, s.id]);
    await ev(c, a, actor, null, s.id, "DESACTIVAR_SERIE", "ACTIVA", "INACTIVA", m);
    return cargarSerie(c, a, s.id);
  });
}
/** Genera un voucher con el siguiente número consecutivo de la serie. Idempotente por clave; un origen tiene un solo voucher vigente por tipo. También utilizable por otros módulos con `existente`. */
export async function generarVoucher(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>, existente?: PoolConnection): Promise<{ voucher: Voucher; reutilizado: boolean }> {
  const serieId = entero(d.serieId, "Serie"), origenTipo = String(d.origenTipo ?? ""), origenId = entero(d.origenId, "Origen"), concepto = textoMin(d.concepto, "Concepto", 3), clave = claveValida(d.clave);
  if (!(origenTipo in ORIGENES)) throw new ErrorTes("Origen inválido.", 400, "CAMPO_INVALIDO");
  let monto: string | null = null; if (d.monto != null && d.monto !== "") { const s = String(d.monto); if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorTes("Monto inválido.", 400, "CAMPO_INVALIDO"); monto = new Decimal(s).toFixed(2); }
  const huella = hash([serieId, origenTipo, origenId, concepto, monto]);
  return conTxTes(a, actor, async c => {
    const s = await cargarSerie(c, a, serieId);
    const [previo] = await c.query<RowDataPacket[]>(`SELECT ${SEL}, huella FROM tes_vouchers_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE`, [a.empresaId, a.entidadId, clave]);
    if (previo.length) { if (previo[0].huella !== huella) throw new ErrorTes("La clave ya se usó con otro contenido.", 409, "CLAVE_REUTILIZADA"); return { voucher: vou(previo[0]), reutilizado: true }; }
    if (s.estado !== "ACTIVA") throw new ErrorTes("La serie no está activa (la activa otra persona).", 409, "SERIE_NO_ACTIVA");
    if (s.tipo === "EGRESO" && origenTipo === "INGRESO" || s.tipo === "INGRESO" && origenTipo === "DESEMBOLSO") throw new ErrorTes("El origen no corresponde al tipo de la serie.", 409, "ORIGEN_INCOMPATIBLE");
    const tabla = ORIGENES[origenTipo];
    if (tabla) { const [o] = await c.query<RowDataPacket[]>(`SELECT id FROM ${tabla} WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, origenId]); if (!o.length) throw new ErrorTes("El documento de origen no existe en esta entidad.", 404, "ORIGEN_NO_ENCONTRADO"); }
    const [vig] = await c.query<RowDataPacket[]>("SELECT id FROM tes_vouchers_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND origen_tipo=? AND origen_id=? AND estado<>'ANULADO' FOR UPDATE", [a.empresaId, a.entidadId, s.tipo, origenTipo, origenId]);
    if (vig.length) throw new ErrorTes("El origen ya tiene un voucher vigente de este tipo; anúlalo antes de generar otro.", 409, "ORIGEN_CON_VOUCHER");
    const numero = s.siguiente, codigo = codigoDe(s, numero);
    if (codigo.length > 30) throw new ErrorTes("El código excede 30 caracteres.", 409, "CODIGO_LARGO");
    await c.query("UPDATE tes_voucher_series_lab SET siguiente=siguiente+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, s.id]);
    const [r] = await c.query<ResultSetHeader>("INSERT INTO tes_vouchers_lab (empresa_id, entidad_id, serie_id, tipo, numero, codigo, origen_tipo, origen_id, concepto, monto, generado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, s.id, s.tipo, numero, codigo, origenTipo, origenId, concepto, monto, actor.id, clave, huella]);
    await ev(c, a, actor, Number(r.insertId), s.id, "GENERAR", null, "GENERADO", null, { codigo, origenTipo, origenId, monto });
    return { voucher: await cargarVoucher(c, a, Number(r.insertId)), reutilizado: false };
  }, existente);
}
export async function autorizarVoucher(a: AmbitoTes, actor: ActorTes, id: number, version: unknown) {
  return conTxTes(a, actor, async c => {
    const v = await cargarVoucher(c, a, id);
    if (entero(version, "Versión") !== v.version) throw new ErrorTes("El voucher cambió; recarga.", 409, "VERSION_OBSOLETA");
    if (v.estado !== "GENERADO") throw new ErrorTes(`No se puede autorizar un voucher ${v.estado}.`, 409, "VOUCHER_ESTADO_INVALIDO");
    if (v.generadoPor === actor.id) throw new ErrorTes("El voucher lo autoriza otra persona distinta de quien lo generó.", 403, "AUTORIZACION_INDEPENDIENTE");
    await c.query("UPDATE tes_vouchers_lab SET estado='AUTORIZADO', autorizado_por=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, v.id]);
    await ev(c, a, actor, v.id, v.serieId, "AUTORIZAR", "GENERADO", "AUTORIZADO");
    return cargarVoucher(c, a, v.id);
  });
}
export async function anularVoucher(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = textoMin(d.motivo, "Motivo", 5);
  return conTxTes(a, actor, async c => {
    const v = await cargarVoucher(c, a, id);
    if (entero(d.version, "Versión") !== v.version) throw new ErrorTes("El voucher cambió; recarga.", 409, "VERSION_OBSOLETA");
    if (v.estado === "ANULADO") throw new ErrorTes("El voucher ya está anulado.", 409, "VOUCHER_ESTADO_INVALIDO");
    await c.query("UPDATE tes_vouchers_lab SET estado='ANULADO', anulado_por=?, motivo_anulacion=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, v.id]);
    await ev(c, a, actor, v.id, v.serieId, "ANULAR", v.estado, "ANULADO", motivo, { numeroConservado: v.codigo });
    return cargarVoucher(c, a, v.id);
  });
}
export async function reimprimirVoucher(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>) {
  const motivo = textoMin(d.motivo, "Motivo de reimpresión", 3);
  return conTxTes(a, actor, async c => {
    const v = await cargarVoucher(c, a, id);
    if (v.estado === "ANULADO") throw new ErrorTes("No se reimprime un voucher anulado.", 409, "VOUCHER_ESTADO_INVALIDO");
    await c.query("UPDATE tes_vouchers_lab SET reimpresiones=reimpresiones+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, v.id]);
    await ev(c, a, actor, v.id, v.serieId, "REIMPRIMIR", v.estado, v.estado, motivo, { copia: v.reimpresiones + 1 });
    const n = await cargarVoucher(c, a, v.id);
    return { voucher: n, leyenda: `${n.codigo} — COPIA ${n.reimpresiones} — NUMERACIÓN SINTÉTICA DE LABORATORIO` };
  });
}
export async function listarSeries(a: AmbitoTes) { const [r] = await getPool().query<RowDataPacket[]>("SELECT * FROM tes_voucher_series_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [a.empresaId, a.entidadId]); return r.map(serie); }
export async function listarVouchers(a: AmbitoTes, f: { estado?: string; serieId?: number } = {}) {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_vouchers_lab WHERE empresa_id=? AND entidad_id=? ${f.estado ? "AND estado=?" : ""} ${f.serieId ? "AND serie_id=?" : ""} ORDER BY id DESC LIMIT 500`, [a.empresaId, a.entidadId, ...(f.estado ? [f.estado] : []), ...(f.serieId ? [f.serieId] : [])]);
  return r.map(vou);
}
export async function historialVoucher(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_vouchers_eventos_lab WHERE empresa_id=? AND entidad_id=? AND voucher_id=? ORDER BY id", [a.empresaId, a.entidadId, entero(id, "Voucher")]);
  const nombres = await nombresUsuarios(getPool(), r.map(z => Number(z.usuario_id)));
  return r.map(e => ({ id: Number(e.id), accion: e.accion, anterior: e.estado_anterior ?? null, nuevo: e.estado_nuevo ?? null, usuarioId: Number(e.usuario_id), usuario: nombres.get(Number(e.usuario_id)) ?? null, motivo: e.motivo ?? null, en: e.en }));
}
/** Huecos de numeración: el voucher anulado conserva su número; no debe haber números ausentes dentro de la serie. */
export async function auditarNumeracion(a: AmbitoTes, serieId: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT numero, estado FROM tes_vouchers_lab WHERE empresa_id=? AND entidad_id=? AND serie_id=? ORDER BY numero", [a.empresaId, a.entidadId, entero(serieId, "Serie")]);
  const huecos: number[] = []; for (let i = 1; i < r.length; i++) for (let n = Number(r[i - 1].numero) + 1; n < Number(r[i].numero); n++) huecos.push(n);
  return { total: r.length, anulados: r.filter(x => x.estado === "ANULADO").length, huecos };
}
export const csvVouchers = (vs: Voucher[]) => ["codigo,tipo,origen,origen_id,monto,estado,reimpresiones", ...vs.map(v => [v.codigo, v.tipo, v.origenTipo, v.origenId, v.monto ?? "", v.estado, v.reimpresiones].map(x => `"${String(x).replace(/"/g, '""')}"`).join(","))].join("\n");
