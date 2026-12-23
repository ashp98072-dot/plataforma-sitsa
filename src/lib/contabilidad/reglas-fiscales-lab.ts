/**
 * MIL-CONSOL-13 (A10/D13, SOLO laboratorio): configuración fiscal EXPLÍCITA y VERSIONADA por entidad.
 * Las tasas y bases que se capturan son SINTÉTICAS: este módulo no trae ni infiere tasas legales y no habilita impuestos ni retenciones reales.
 *  - Una regla se crea en BORRADOR (gestión B1) y solo pasa a VIGENTE con la autorización de una SEGUNDA persona ligada a su contenido (A15, un solo uso).
 *  - Una regla no se edita: un cambio es una versión nueva (la anterior se cierra con vigente_hasta al autorizar la nueva; el historial se conserva).
 *  - Si la entidad declara un tipo como OBLIGATORIO y no hay regla aplicable a la fecha del documento, el documento se bloquea.
 *  - Cada documento conserva la versión que se le aplicó (congelada): cambiar la configuración después no altera documentos ya registrados.
 *  - MIL-CONSOL-20 P0-C: PROTECCIÓN DE VIGENCIAS. Una versión (al crearse y otra vez al autorizarse) que alcance fechas con documentos YA registrados bajo una versión
 *    que sustituiría, o fechas dentro de un período CERRADO, se rechaza entera (EFECTO_RETROACTIVO_BLOQUEADO): no se recorta ni se reinterpreta lo histórico y no hay
 *    recálculo. La excepción de negocio (permitir esos casos) NO existe todavía: queda bloqueada hasta que Contabilidad la defina y la autorice. Se evalúa con lecturas
 *    bloqueantes (lectura actual), de modo que un documento que se confirma a la vez que la autorización se serializa con ella.
 */
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorReglaFiscal extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const TIPOS_REGLA = ["IVA_VENTAS", "IVA_COMPRAS", "RETENCION_IVA", "RETENCION_ISR", "ISR_PROVEEDOR"] as const;
export type TipoRegla = (typeof TIPOS_REGLA)[number];
export const REDONDEOS = ["HALF_UP", "HALF_EVEN", "DOWN", "UP"] as const;
export type Redondeo = (typeof REDONDEOS)[number];
const MODO: Record<Redondeo, Decimal.Rounding> = { HALF_UP: Decimal.ROUND_HALF_UP, HALF_EVEN: Decimal.ROUND_HALF_EVEN, DOWN: Decimal.ROUND_DOWN, UP: Decimal.ROUND_UP };
export type ReglaFiscal = { id: number; tipo: TipoRegla; version: number; tasa: string; redondeo: Redondeo; cuentaRol: string; cuentaId: number; vigenteDesde: string; vigenteHasta: string | null; estado: string; creadoPor: number; autorizadoPor: number | null; motivo: string | null };

const err = (m: string, c: string, s = 409) => new ErrorReglaFiscal(m, c, s);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const fechaOk = (v: unknown, campo: string) => { const t = String(v ?? ""); const d = new Date(`${t}T00:00:00Z`); if (!FECHA.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return t; };
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const motivoOk = (v: unknown) => { const t = String(v ?? "").trim(); if (t.length < 5 || t.length > 300) throw err("Indica el motivo (5 a 300 caracteres).", "CAMPO_INVALIDO", 400); return t; };
const diaAntes = (f: string) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
export const tasaTexto = (v: unknown) => { let d: Decimal; try { d = new Decimal(String(v)); } catch { throw err("La tasa no es un número válido.", "CAMPO_INVALIDO", 400); } if (!d.isFinite() || d.isNegative() || d.gt(100) || d.decimalPlaces() > 6) throw err("La tasa debe estar entre 0 y 100 con hasta 6 decimales.", "CAMPO_INVALIDO", 400); return d.toFixed(6); };

const mapa = (x: RowDataPacket): ReglaFiscal => ({ id: Number(x.id), tipo: x.tipo, version: Number(x.version), tasa: Number(x.tasa).toFixed(6), redondeo: x.redondeo, cuentaRol: String(x.cuenta_rol), cuentaId: Number(x.cuenta_id), vigenteDesde: String(x.desde), vigenteHasta: x.hasta == null ? null : String(x.hasta), estado: String(x.estado), creadoPor: Number(x.creado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), motivo: x.motivo == null ? null : String(x.motivo) });
const COLS = "id, tipo, version, tasa, redondeo, cuenta_rol, cuenta_id, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta, estado, creado_por, autorizado_por, motivo";
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const hist = (c: PoolConnection, e: number, ent: number, regla: number, accion: string, usuario: number, motivo: string | null, huella: string | null) => c.execute("INSERT INTO cont_regla_fiscal_hist_lab (regla_id, empresa_id, entidad_id, accion, usuario_id, motivo, huella) VALUES (?,?,?,?,?,?,?)", [regla, e, ent, accion, usuario, motivo, huella]);

/** Cálculo del impuesto con la regla (importe a 2 decimales con SU método de redondeo). */
export const calcularConRegla = (base: string | number, r: Pick<ReglaFiscal, "tasa" | "redondeo">) => new Decimal(String(base)).mul(new Decimal(r.tasa)).div(100).toDecimalPlaces(2, MODO[r.redondeo]).toFixed(2);
export const huellaRegla = (r: Pick<ReglaFiscal, "id" | "tipo" | "version" | "tasa" | "redondeo" | "cuentaRol" | "cuentaId" | "vigenteDesde" | "vigenteHasta">) => huellaContenido("A10_REGLA_AUTORIZAR", [r.id, r.tipo, r.version, r.tasa, r.redondeo, r.cuentaRol, r.cuentaId, r.vigenteDesde, r.vigenteHasta]);

/**
 * Evidencia de que una versión [desde, hasta] alteraría la interpretación histórica: documentos ya aplicados (con su fecha) bajo las versiones VIGENTES que traslapa,
 * y períodos CERRADOS dentro del rango. Lecturas bloqueantes (lectura actual) para serializarse con la confirmación de documentos. Nunca escribe.
 */
export async function evidenciaEfectoRetroactivoTx(c: PoolConnection, e: number, ent: number, tipo: TipoRegla, desde: string, hasta: string | null, idPropia: number | null) {
  const fin = hasta ?? "9999-12-31";
  const [sol] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND estado='VIGENTE' AND vigente_desde<=? AND COALESCE(vigente_hasta,'9999-12-31')>=? AND id<>? FOR UPDATE`, [e, ent, tipo, fin, desde, idPropia ?? 0]);
  const ids = sol.map(x => Number(x.id));
  let documentos = 0;
  if (ids.length) {
    const [d] = await c.query<RowDataPacket[]>(
      `SELECT COUNT(*) n FROM cont_regla_fiscal_aplicacion_lab a
         LEFT JOIN fact_facturas ff ON a.documento_tipo='FACT_FACTURA' AND ff.empresa_id=a.empresa_id AND ff.id=a.documento_id
         LEFT JOIN cxp_facturas cf ON a.documento_tipo='CXP_FACTURA' AND cf.empresa_id=a.empresa_id AND cf.id=a.documento_id
        WHERE a.empresa_id=? AND a.entidad_id=? AND a.tipo=? AND a.regla_id IN (${ids.map(() => "?").join(",")})
          AND COALESCE(ff.fecha_emision, cf.fecha_documento, DATE(a.creado_en)) BETWEEN ? AND ? LOCK IN SHARE MODE`, [e, ent, tipo, ...ids, desde, fin]);
    documentos = Number(d[0].n);
  }
  let periodosCerrados = 0;
  try {
    const [p] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND estado='CERRADO' AND fecha_inicio<=? AND fecha_fin>=? LOCK IN SHARE MODE", [e, ent, fin, desde]);
    periodosCerrados = Number(p[0].n);
  } catch (x) { if (!sinTabla(x)) throw x; }
  return { solapadas: sol.map(mapa), documentos, periodosCerrados };
}
async function exigirSinEfectoRetroactivoTx(c: PoolConnection, e: number, ent: number, tipo: TipoRegla, desde: string, hasta: string | null, idPropia: number | null) {
  const ev = await evidenciaEfectoRetroactivoTx(c, e, ent, tipo, desde, hasta, idPropia);
  if (ev.documentos > 0 || ev.periodosCerrados > 0)
    throw err(`La vigencia alteraría lo ya registrado (${ev.documentos} documento(s) con la versión que sustituye, ${ev.periodosCerrados} período(s) cerrado(s)): se rechaza. Los documentos conservan su versión; una excepción requiere una definición de Contabilidad que todavía no existe.`, "EFECTO_RETROACTIVO_BLOQUEADO", 409);
  return ev;
}

export async function crearReglaFiscalLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  return reintentandoBloqueos(() => crearReglaUnaVez(empresaId, ambito, x));
}
async function crearReglaUnaVez(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const tipo = String(x.tipo ?? ""); if (!(TIPOS_REGLA as readonly string[]).includes(tipo)) throw err("Tipo de impuesto desconocido.", "CAMPO_INVALIDO", 400);
  const redondeo = String(x.redondeo ?? ""); if (!(REDONDEOS as readonly string[]).includes(redondeo)) throw err("Método de redondeo desconocido.", "CAMPO_INVALIDO", 400);
  const tasa = tasaTexto(x.tasa), desde = fechaOk(x.vigenteDesde, "vigenteDesde"), hasta = x.vigenteHasta == null || x.vigenteHasta === "" ? null : fechaOk(x.vigenteHasta, "vigenteHasta");
  if (hasta && hasta < desde) throw err("La vigencia termina antes de empezar.", "CAMPO_INVALIDO", 400);
  const cuentaRol = String(x.cuentaRol ?? "").trim(); if (!/^[A-Za-z0-9_.-]{2,30}$/.test(cuentaRol)) throw err("Indica el rol de la cuenta (2 a 30 caracteres).", "CAMPO_INVALIDO", 400);
  const cuentaId = entero(x.cuentaId, "cuentaId"), motivo = motivoOk(x.motivo);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [cu] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, cuentaId]);
    if (!cu[0]) throw err("La cuenta no existe en la entidad.", "CUENTA_NO_ENCONTRADA", 404);
    const [m] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0) v FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? FOR UPDATE", [empresaId, ambito.entidadId, tipo]);
    await exigirSinEfectoRetroactivoTx(c, empresaId, ambito.entidadId, tipo as TipoRegla, desde, hasta, null);
    const version = Number(m[0].v) + 1;
    const [r] = await c.execute("INSERT INTO cont_regla_fiscal_lab (empresa_id, entidad_id, tipo, version, tasa, redondeo, cuenta_rol, cuenta_id, vigente_desde, vigente_hasta, motivo, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, version, tasa, redondeo, cuentaRol, cuentaId, desde, hasta, motivo, ambito.usuarioId]) as unknown as [{ insertId: number }];
    await hist(c, empresaId, ambito.entidadId, Number(r.insertId), "CREAR", ambito.usuarioId, motivo, null);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "regla_fiscal_crear", detalle: JSON.stringify({ entidadId: ambito.entidadId, reglaId: Number(r.insertId), tipo, version, sintetica: true }) });
    return { reglaId: Number(r.insertId), version, estado: "BORRADOR" as const };
  });
}

async function leerReglaTx(c: PoolConnection, e: number, ent: number, id: number, bloquear = true) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, ent, id]);
  if (!r[0]) throw err("Regla fiscal no encontrada en esta entidad.", "REGLA_NO_ENCONTRADA", 404);
  return mapa(r[0]);
}
/** Huella que la segunda persona autoriza: la regla en BORRADOR tal como está (el contenido completo). */
export async function huellaReglaParaAutorizar(empresaId: number, ambito: AmbitoContable, reglaId: number) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "aprobacion" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal de aprobación vigente.", "SIN_AUTORIZACION_FISCAL", 403);
    const r = await leerReglaTx(c, empresaId, ambito.entidadId, entero(reglaId, "reglaId"), false);
    if (r.estado !== "BORRADOR") throw err("Solo una regla en BORRADOR se autoriza.", "TRANSICION_INVALIDA");
    return huellaRegla(r);
  });
}

/** Un interbloqueo (1213), la espera de bloqueo agotada (1205) o el conflicto de instantánea de MariaDB 11.8 (1020 "Record has changed since last read", innodb_snapshot_isolation) deshacen la transacción ENTERA (también el consumo de la autorización): se reintenta desde cero, nunca a medias. */
async function reintentandoBloqueos<T>(op: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await op(); }
    catch (e) { const x = e as { errno?: number; code?: string }; if (i < 25 && (x.errno === 1213 || x.errno === 1205 || x.errno === 1020 || x.code === "ER_LOCK_DEADLOCK" || x.code === "ER_LOCK_WAIT_TIMEOUT" || x.code === "ER_CHECKREAD")) { await new Promise(r => setTimeout(r, Math.min(20 * (i + 1), 300) + Math.floor(Math.random() * 40))); continue; } throw e; }
  }
}
export async function autorizarReglaFiscalLab(empresaId: number, ambito: AmbitoContable, x: { reglaId: unknown; autorizacionId: unknown }) {
  const id = entero(x.reglaId, "reglaId"), aut = entero(x.autorizacionId, "autorizacionId");
  return reintentandoBloqueos(() => autorizarUnaVez(empresaId, ambito, id, aut));
}
async function autorizarUnaVez(empresaId: number, ambito: AmbitoContable, id: number, aut: number) {
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const r = await leerReglaTx(c, empresaId, ambito.entidadId, id);
    if (r.estado !== "BORRADOR") throw err("Solo una regla en BORRADOR se autoriza.", "TRANSICION_INVALIDA");
    const autorizador = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, aut, "A10_REGLA_AUTORIZAR", huellaRegla(r), ambito.usuarioId);
    if (autorizador === r.creadoPor) throw err("Quien prepara la regla no puede autorizarla.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
    const [otras] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND estado='VIGENTE' FOR UPDATE`, [empresaId, ambito.entidadId, r.tipo]);
    await exigirSinEfectoRetroactivoTx(c, empresaId, ambito.entidadId, r.tipo, r.vigenteDesde, r.vigenteHasta, r.id);
    for (const o of otras.map(mapa)) {
      const finO = o.vigenteHasta ?? "9999-12-31", finN = r.vigenteHasta ?? "9999-12-31";
      if (o.vigenteDesde > finN || r.vigenteDesde > finO) continue;   // no se solapan
      if (r.vigenteHasta == null && o.vigenteDesde < r.vigenteDesde) { await c.execute("UPDATE cont_regla_fiscal_lab SET vigente_hasta=? WHERE id=?", [diaAntes(r.vigenteDesde), o.id]); await hist(c, empresaId, ambito.entidadId, o.id, "CERRAR", ambito.usuarioId, `Reemplazada por la versión ${r.version}`, null); continue; }
      throw err(`La vigencia se solapa con la versión ${o.version} ya vigente.`, "VIGENCIA_SOLAPADA");
    }
    await c.execute("UPDATE cont_regla_fiscal_lab SET estado='VIGENTE', autorizado_por=?, autorizado_en=NOW(3) WHERE id=?", [autorizador, id]);
    await hist(c, empresaId, ambito.entidadId, id, "AUTORIZAR", ambito.usuarioId, null, huellaRegla(r));
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "regla_fiscal_autorizar", detalle: JSON.stringify({ entidadId: ambito.entidadId, reglaId: id, tipo: r.tipo, version: r.version, autorizadoPor: autorizador }) });
    return { reglaId: id, estado: "VIGENTE" as const, autorizadoPor: autorizador };
  });
}

export async function anularReglaFiscalLab(empresaId: number, ambito: AmbitoContable, x: { reglaId: unknown; motivo: unknown }) {
  const id = entero(x.reglaId, "reglaId"), motivo = motivoOk(x.motivo);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const r = await leerReglaTx(c, empresaId, ambito.entidadId, id);
    if (r.estado !== "BORRADOR") throw err("Solo una regla en BORRADOR se anula; una vigente se revoca.", "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_regla_fiscal_lab SET estado='ANULADA' WHERE id=?", [id]); await hist(c, empresaId, ambito.entidadId, id, "ANULAR", ambito.usuarioId, motivo, null);
    return { reglaId: id, estado: "ANULADA" as const };
  });
}

export async function revocarReglaFiscalLab(empresaId: number, ambito: AmbitoContable, x: { reglaId: unknown; motivo: unknown }) {
  const id = entero(x.reglaId, "reglaId"), motivo = motivoOk(x.motivo);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const r = await leerReglaTx(c, empresaId, ambito.entidadId, id);
    if (r.estado !== "VIGENTE") throw err("Solo una regla VIGENTE se revoca.", "TRANSICION_INVALIDA");
    await c.execute("UPDATE cont_regla_fiscal_lab SET estado='REVOCADA' WHERE id=?", [id]); await hist(c, empresaId, ambito.entidadId, id, "REVOCAR", ambito.usuarioId, motivo, null);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "regla_fiscal_revocar", detalle: JSON.stringify({ entidadId: ambito.entidadId, reglaId: id, tipo: r.tipo, version: r.version }) });
    return { reglaId: id, estado: "REVOCADA" as const };
  });
}

/** Declara que un tipo es OBLIGATORIO (o deja de serlo) para la entidad. Es un control: exige aprobación fiscal B1. */
export async function fijarExigenciaReglaLab(empresaId: number, ambito: AmbitoContable, x: { tipo: unknown; activa: unknown }) {
  const tipo = String(x.tipo ?? ""); if (!(TIPOS_REGLA as readonly string[]).includes(tipo)) throw err("Tipo de impuesto desconocido.", "CAMPO_INVALIDO", 400);
  if (typeof x.activa !== "boolean") throw err("activa debe ser verdadero o falso.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    await c.execute("INSERT INTO cont_regla_fiscal_exigencia_lab (empresa_id, entidad_id, tipo, activa, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE activa=VALUES(activa), actualizado_por=VALUES(actualizado_por), actualizado_en=NOW(3)", [empresaId, ambito.entidadId, tipo, x.activa ? 1 : 0, ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "regla_fiscal_exigencia", detalle: JSON.stringify({ entidadId: ambito.entidadId, tipo, activa: x.activa }) });
    return { tipo, activa: x.activa };
  });
}

/** Regla aplicable a la fecha del documento (VIGENTE y dentro de su vigencia). `bloquear` toma un candado compartido: la regla no cambia a mitad del documento. */
export async function resolverReglaTx(c: PoolConnection, e: number, ent: number, tipo: TipoRegla, fecha: string, bloquear = false): Promise<ReglaFiscal | null> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND estado='VIGENTE' AND vigente_desde<=? AND (vigente_hasta IS NULL OR vigente_hasta>=?) ORDER BY version DESC LIMIT 1${bloquear ? " LOCK IN SHARE MODE" : ""}`, [e, ent, tipo, fecha, fecha]);
  return r[0] ? mapa(r[0]) : null;
}
const sinTabla = (x: unknown) => (x as { errno?: number })?.errno === 1146 || (x as { code?: string })?.code === "ER_NO_SUCH_TABLE";
/**
 * Gancho de los escritores de documentos (compras, ventas): si la entidad declaró el tipo como OBLIGATORIO exige regla aplicable (bloquea sin ella);
 * si no, no hay exigencia (devuelve null) y el documento sigue su camino habitual. En bases sin el esquema de laboratorio no hace nada.
 */
export async function reglaParaDocumentoTx(c: PoolConnection, e: number, ent: number, tipo: TipoRegla, fecha: string): Promise<ReglaFiscal | null> {
  try {
    const [x] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND activa=1 LOCK IN SHARE MODE", [e, ent, tipo]);
    if (!x[0]) return null;
    const r = await resolverReglaTx(c, e, ent, tipo, fecha, true);
    if (!r) throw err(`Falta la regla fiscal ${tipo} vigente a la fecha ${fecha}: el documento se bloquea hasta configurarla.`, "FALTA_REGLA_FISCAL", 409);
    return r;
  } catch (x) { if (sinTabla(x)) return null; throw x; }
}
export async function registrarAplicacionReglaTx(c: PoolConnection, e: number, ent: number, documentoTipo: string, documentoId: number, r: ReglaFiscal) {
  await c.execute("INSERT IGNORE INTO cont_regla_fiscal_aplicacion_lab (empresa_id, entidad_id, documento_tipo, documento_id, tipo, regla_id, version, tasa, redondeo) VALUES (?,?,?,?,?,?,?,?,?)", [e, ent, documentoTipo, documentoId, r.tipo, r.id, r.version, r.tasa, r.redondeo]);
}

/** Prevalidación (solo lectura): ¿hay regla aplicable a la fecha para cada tipo pedido? Nunca crea nada. */
export async function prevalidarReglasLab(empresaId: number, ambito: AmbitoContable, x: { tipos: unknown; fecha: unknown }) {
  const fecha = fechaOk(x.fecha, "fecha"); const tipos = Array.isArray(x.tipos) ? x.tipos.map(String) : [];
  if (!tipos.length || tipos.length > TIPOS_REGLA.length || tipos.some(t => !(TIPOS_REGLA as readonly string[]).includes(t))) throw err("Indica los tipos a validar.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const out = [];
    for (const t of [...new Set(tipos)] as TipoRegla[]) {
      const [ex] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=? AND entidad_id=? AND tipo=?", [empresaId, ambito.entidadId, t]);
      const obligatoria = Boolean(ex[0] && Number(ex[0].activa) === 1); const r = await resolverReglaTx(c, empresaId, ambito.entidadId, t, fecha);
      out.push({ tipo: t, obligatoria, regla: r, resultado: r ? "OK" : obligatoria ? "BLOQUEADO_FALTA_REGLA" : "SIN_REGLA_NO_OBLIGATORIA" });
    }
    return { fecha, tipos: out, bloqueado: out.some(o => o.resultado === "BLOQUEADO_FALTA_REGLA") };
  });
}

export async function listarReglasFiscalesLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [rs] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_regla_fiscal_lab WHERE empresa_id=? AND entidad_id=? ORDER BY tipo, version DESC LIMIT 300`, [empresaId, ambito.entidadId]);
    const [hs] = await c.query<RowDataPacket[]>("SELECT regla_id, accion, usuario_id, motivo, creado_en FROM cont_regla_fiscal_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 500", [empresaId, ambito.entidadId]);
    const [ex] = await c.query<RowDataPacket[]>("SELECT tipo, activa FROM cont_regla_fiscal_exigencia_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    return { reglas: rs.map(mapa), historial: hs.map(h => ({ reglaId: Number(h.regla_id), accion: String(h.accion), usuarioId: Number(h.usuario_id), motivo: h.motivo == null ? null : String(h.motivo), en: String(h.creado_en) })), exigencias: ex.map(x => ({ tipo: String(x.tipo), activa: Number(x.activa) === 1 })) };
  });
}
export async function aplicacionesDocumentoLab(empresaId: number, ambito: AmbitoContable, documentoTipo: string, documentoId: number) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT tipo, regla_id, version, tasa, redondeo FROM cont_regla_fiscal_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND documento_tipo=? AND documento_id=? ORDER BY id", [empresaId, ambito.entidadId, documentoTipo, entero(documentoId, "documentoId")]);
    return { aplicaciones: r.map(x => ({ tipo: String(x.tipo), reglaId: Number(x.regla_id), version: Number(x.version), tasa: Number(x.tasa).toFixed(6), redondeo: String(x.redondeo) })) };
  });
}
