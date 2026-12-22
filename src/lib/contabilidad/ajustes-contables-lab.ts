/**
 * B14 (MIL-CONSOL-10B, SOLO laboratorio): ajustes contables identificables. REUTILIZA el escritor de asientos existente (`registrarAsientoTx`): período abierto, cuentas activas del ámbito
 * y cuentas de CONTROL de terceros protegidas (un ajuste manual nunca mueve Clientes/Proveedores/Anticipos: eso lo hacen sus escritores con auxiliar). Además exige:
 *  - tipo del ajuste, motivo, documento de respaldo (referencia y, opcional, SHA-256), cuentas imputables, partida cuadrada;
 *  - autorización INDEPENDIENTE (otra persona con B1 de aprobación) al registrar y al revertir; idempotencia por clave+huella;
 *  - reverso = contra-asiento exacto (debe↔haber) en un período abierto, una sola vez, con trazabilidad al ajuste original.
 * Los tipos son una lista cerrada SINTÉTICA de laboratorio; el catálogo definitivo de tipos de partida es decisión de Contabilidad.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AsientoInvalido, registrarAsientoTx } from "@/lib/contabilidad/asientos";
import { CuentaDeControlProtegida } from "@/lib/contabilidad/control-terceros";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { cuentaImputableTx } from "@/lib/contabilidad/cuentas-rol-control-lab";
import { exigirPoliticaTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";

export const TIPOS_AJUSTE = ["RECLASIFICACION", "CORRECCION_ERROR", "PROVISION", "REGULARIZACION"] as const;
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };
const iso = (v: unknown) => typeof v === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00.000Z`).toISOString().slice(0, 10) === v ? v : (() => { throw new ErrorOperaciones("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); })();
const clv = (v: unknown) => { const s = txt(v, "Clave de operación", 8, 80); if (!/^[A-Za-z0-9_-]{8,80}$/.test(s)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400); return s; };
const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const m2 = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) throw new ErrorOperaciones("Importe inválido (máximo 2 decimales).", "CAMPO_INVALIDO", 400); return new Decimal(s); };

/** Los rechazos del escritor de asientos (cuenta de control protegida, asiento inválido) son errores de negocio con 4xx, nunca 500; el rollback del ajuste completo se conserva. */
async function asientoMapeado<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) {
    if (e instanceof CuentaDeControlProtegida) throw new ErrorOperaciones(e.message, e.codigo, 409);
    if (e instanceof AsientoInvalido) throw new ErrorOperaciones(e.message, "ASIENTO_INVALIDO", 400);
    throw e;
  }
}

async function autorizadorTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, autorizadoPor: number) {
  if (autorizadoPor === ambito.usuarioId) throw new ErrorOperaciones("El ajuste lo autoriza otra persona distinta de quien lo prepara.", "AUTORIZACION_INDEPENDIENTE", 403);
  const b = await autorizarFiscalB1Tx(c, { usuarioId: autorizadoPor, empresaId, entidadId: ambito.entidadId, accion: "aprobacion" });
  if (!b.permitido) throw new ErrorOperaciones("Quien autoriza no tiene autorización fiscal vigente.", "AUTORIZADOR_SIN_B1", 403);
}
async function inicioTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable) {
  await bloquearAmbito(c, empresaId, ambito, true);
  await exigirGestionTx(c, empresaId, ambito, "gestion");
  if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
}

export type EntradaAjuste = { tipo: unknown; fecha: unknown; motivo: unknown; respaldoRef: unknown; respaldoSha256?: unknown; lineas: unknown; autorizadoPor?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown; clave: unknown };

/** Huella del CONTENIDO del ajuste (sin autorizador): liga la autorización de la segunda persona. Normaliza igual que registrarAjusteLab. */
export function huellaContenidoAjuste(d: EntradaAjuste) {
  const sha = d.respaldoSha256 == null || d.respaldoSha256 === "" ? null : String(d.respaldoSha256).toLowerCase();
  const lineas = Array.isArray(d.lineas) ? (d.lineas as { cuentaId: unknown; debe?: unknown; haber?: unknown }[]).map(l => [idv(l.cuentaId, "Cuenta"), m2(l.debe ?? 0).toFixed(2), m2(l.haber ?? 0).toFixed(2)]) : [];
  return huellaContenido("B14_AJUSTE", [String(d.tipo), iso(d.fecha), txt(d.motivo, "Motivo", 10, 500), txt(d.respaldoRef, "Documento de respaldo", 3, 120), sha, lineas]);
}
export const huellaContenidoReverso = (d: { ajusteId: unknown; fecha: unknown; motivo: unknown }) => huellaContenido("B14_REVERSO", [idv(d.ajusteId, "Ajuste"), iso(d.fecha), txt(d.motivo, "Motivo del reverso", 10, 500)]);

export async function registrarAjusteLab(empresaId: number, usuario: string, ambito: AmbitoContable, d: EntradaAjuste) {
  const tipo = String(d.tipo); if (!(TIPOS_AJUSTE as readonly string[]).includes(tipo)) throw new ErrorOperaciones("Tipo de ajuste desconocido.", "TIPO_AJUSTE_DESCONOCIDO", 400);
  const fecha = iso(d.fecha), motivo = txt(d.motivo, "Motivo", 10, 500), respaldoRef = txt(d.respaldoRef, "Documento de respaldo", 3, 120);
  const sha = d.respaldoSha256 == null || d.respaldoSha256 === "" ? null : String(d.respaldoSha256).toLowerCase(); if (sha !== null && !/^[0-9a-f]{64}$/.test(sha)) throw new ErrorOperaciones("SHA-256 del respaldo inválido.", "CAMPO_INVALIDO", 400);
  const autorizacionId = d.autorizacionId == null ? null : idv(d.autorizacionId, "Autorización");
  let autorizadoPor = autorizacionId !== null ? 0 : idv(d.autorizadoPor, "Autorizador"); const clave = clv(d.clave);
  if (!Array.isArray(d.lineas) || d.lineas.length < 2 || d.lineas.length > 100) throw new ErrorOperaciones("El ajuste necesita entre 2 y 100 líneas.", "CAMPO_INVALIDO", 400);
  const lineas = (d.lineas as { cuentaId: unknown; debe?: unknown; haber?: unknown }[]).map(l => ({ cuentaId: idv(l.cuentaId, "Cuenta"), debe: m2(l.debe ?? 0), haber: m2(l.haber ?? 0) }));
  if (lineas.some(l => (l.debe.gt(0) ? 1 : 0) + (l.haber.gt(0) ? 1 : 0) !== 1)) throw new ErrorOperaciones("Cada línea debe tener un solo lado positivo.", "CAMPO_INVALIDO", 400);
  if (!lineas.reduce((a, l) => a.plus(l.debe), new Decimal(0)).eq(lineas.reduce((a, l) => a.plus(l.haber), new Decimal(0)))) throw new ErrorOperaciones("El ajuste no cuadra (debe ≠ haber).", "AJUSTE_DESCUADRADO", 400);
  const huella = createHash("sha256").update(JSON.stringify([tipo, fecha, motivo, respaldoRef, sha, autorizacionId !== null ? `aut:${autorizacionId}` : autorizadoPor, lineas.map(l => [l.cuentaId, l.debe.toFixed(2), l.haber.toFixed(2)])])).digest("hex");
  return conTx(async c => {
    await inicioTx(c, empresaId, ambito);
    const [prev] = await c.query<RowDataPacket[]>("SELECT id, huella, asiento_id FROM cont_ajustes_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
    if (prev.length) { if (prev[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { ajusteId: Number(prev[0].id), asientoId: Number(prev[0].asiento_id), repetido: true }; }
    if (autorizacionId !== null) autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, autorizacionId, "B14_AJUSTE", huellaContenidoAjuste(d), ambito.usuarioId);
    await exigirPoliticaTx(c, empresaId, ambito.entidadId, "B14_AJUSTE", lineas.reduce((a, l) => a.plus(l.debe), new Decimal(0)), { primario: autorizacionId !== null ? autorizadoPor : null, preparadorId: ambito.usuarioId, huella: huellaContenidoAjuste(d), extras: d.autorizacionesAdicionales });   // MIL-CONSOL-15: política configurable (solo añade requisitos)
    await autorizadorTx(c, empresaId, ambito, autorizadoPor);
    for (const id of [...new Set(lineas.map(l => l.cuentaId))].sort((a, b) => a - b)) await cuentaImputableTx(c, empresaId, ambito.entidadId, id);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_ajustes_lab (empresa_id, entidad_id, tipo, fecha, motivo, respaldo_ref, respaldo_sha256, creado_por, autorizado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, tipo, fecha, motivo, respaldoRef, sha, ambito.usuarioId, autorizadoPor, clave, huella]);
    const ajusteId = Number(r.insertId);
    // El escritor existente valida período abierto, cuentas activas y protege las cuentas de control (rechazo = rollback del ajuste completo).
    const asientoId = await asientoMapeado(() => registrarAsientoTx(c, empresaId, usuario, { numero: `AJ-${ajusteId}`, fecha, glosa: `Ajuste ${tipo}: ${motivo}`.slice(0, 500), lineas: lineas.map(l => ({ cuentaId: l.cuentaId, debe: l.debe.toNumber(), haber: l.haber.toNumber() })) }, ambito));
    await c.execute("UPDATE cont_ajustes_lab SET asiento_id=? WHERE id=?", [asientoId, ajusteId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "ajuste_contable", detalle: JSON.stringify({ entidadId: ambito.entidadId, ajusteId, tipo, asientoId, respaldoRef, autorizadoPor }) });
    return { ajusteId, asientoId, repetido: false };
  });
}

export async function revertirAjusteLab(empresaId: number, usuario: string, ambito: AmbitoContable, d: { ajusteId: unknown; fecha: unknown; motivo: unknown; autorizadoPor?: unknown; autorizacionId?: unknown }) {
  const ajusteId = idv(d.ajusteId, "Ajuste"), fecha = iso(d.fecha), motivo = txt(d.motivo, "Motivo del reverso", 10, 500);
  const autorizacionId = d.autorizacionId == null ? null : idv(d.autorizacionId, "Autorización"); let autorizadoPor = autorizacionId !== null ? 0 : idv(d.autorizadoPor, "Autorizador");
  return conTx(async c => {
    await inicioTx(c, empresaId, ambito);
    const [a] = await c.query<RowDataPacket[]>("SELECT id, estado, asiento_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM cont_ajustes_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, ajusteId]);
    if (!a[0]) throw new ErrorOperaciones("Ajuste no encontrado en esta entidad.", "AJUSTE_NO_ENCONTRADO", 404);
    if (a[0].estado !== "VIGENTE") throw new ErrorOperaciones("El ajuste ya fue revertido.", "AJUSTE_YA_REVERTIDO");
    if (fecha < String(a[0].fecha)) throw new ErrorOperaciones("El reverso no puede ser anterior al ajuste.", "REVERSO_FECHA_ANTERIOR");
    if (autorizacionId !== null) autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, autorizacionId, "B14_REVERSO", huellaContenidoReverso({ ajusteId, fecha, motivo }), ambito.usuarioId);
    await autorizadorTx(c, empresaId, ambito, autorizadoPor);
    const [det] = await c.query<RowDataPacket[]>("SELECT cuenta_id, debe, haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, a[0].asiento_id]);
    if (!det.length) throw new ErrorOperaciones("El asiento del ajuste no tiene detalle.", "AJUSTE_SIN_DETALLE");
    const asientoId = await asientoMapeado(() => registrarAsientoTx(c, empresaId, usuario, { numero: `AJ-${ajusteId}-REV`, fecha, glosa: `Reverso del ajuste ${ajusteId}: ${motivo}`.slice(0, 500), lineas: det.map(l => ({ cuentaId: Number(l.cuenta_id), debe: new Decimal(String(l.haber)).toNumber(), haber: new Decimal(String(l.debe)).toNumber() })) }, ambito));
    await c.execute("UPDATE cont_ajustes_lab SET estado='REVERTIDO', reverso_asiento_id=?, reverso_fecha=?, reverso_motivo=?, reverso_por=?, reverso_autorizado_por=?, reverso_en=NOW(3) WHERE id=?", [asientoId, fecha, motivo, ambito.usuarioId, autorizadoPor, ajusteId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "ajuste_contable_reverso", detalle: JSON.stringify({ entidadId: ambito.entidadId, ajusteId, asientoId, autorizadoPor }) });
    return { ajusteId, reversoAsientoId: asientoId };
  });
}

export async function listarAjustesLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, tipo, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, motivo, respaldo_ref, respaldo_sha256, asiento_id, estado, reverso_asiento_id, creado_por, autorizado_por FROM cont_ajustes_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return r.map(x => ({ id: Number(x.id), tipo: String(x.tipo), fecha: String(x.fecha), motivo: String(x.motivo), respaldoRef: String(x.respaldo_ref), respaldoSha256: x.respaldo_sha256 == null ? null : String(x.respaldo_sha256), asientoId: x.asiento_id == null ? null : Number(x.asiento_id), estado: String(x.estado), reversoAsientoId: x.reverso_asiento_id == null ? null : Number(x.reverso_asiento_id), creadoPor: Number(x.creado_por), autorizadoPor: Number(x.autorizado_por) }));
  });
}
