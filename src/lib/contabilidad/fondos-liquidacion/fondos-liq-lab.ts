/**
 * MIL-ACEL-CIERRE-05 P0-B (J02 fondos / J03 viáticos y liquidaciones) — SOLO laboratorio. NO reconstruye los módulos existentes: parte de la solicitud de fondos AUTORIZADA de TMS
 * (`tms_solicitudes_fondo`, cuya entidad requirente acredita la pertenencia a la entidad fiscal) y la integra con Tesorería y Contabilidad:
 *   solicitud autorizada → ENTREGA por Tesorería (desembolso con origen FDL_ENTREGA_*, escritor propietario) → anticipo pendiente de liquidar → respaldos (insert-only)
 *   → liquidación (comprobado) → devolución del sobrante (con referencia) / reintegro por diferencia (autorización independiente) → Mayor.
 * Un fondo = una entrega: UNIQUE por solicitud + vínculo único de Tesorería por origen ⇒ nunca dos desembolsos ni gasto duplicado. Cada hecho = un evento del motor (idempotente, reversible).
 * ALTERNATIVAS de contabilización SINTÉTICAS (pendientes de aprobación de Contabilidad, deshabilitadas por defecto):
 *   ANTICIPO       entrega Dr FONDOS_POR_LIQUIDAR / Cr TRÁNSITO · liquidación Dr GASTOS / Cr FONDOS · sobrante Dr BANCOS / Cr FONDOS · reintegro Dr GASTOS / Cr OBLIGACIONES_OPERATIVAS
 *   GASTO_DIRECTO  entrega Dr GASTOS / Cr TRÁNSITO · liquidación sin asiento propio · sobrante Dr BANCOS / Cr GASTOS · reintegro Dr GASTOS / Cr OBLIGACIONES_OPERATIVAS
 * LIMITACIÓN: la devolución del sobrante se registra por el motor (referencia del depósito); su ingreso bancario por Tesorería no tiene puerto de origen todavía.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { exigirPoliticaContenidoTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, enConexion, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { MONEDA_LIBRO, definirReglaTx, esLaboratorioTx, reversarEventoTx } from "@/lib/contabilidad/motor";
import { importe2, postearHechoTx } from "@/lib/contabilidad/operaciones/operaciones";
import { ORIGENES_INGRESO_FONDOS_LAB } from "@/lib/tesoreria/ingresos-origenes";
import { registrarIngresoTx, reversarIngresoTx } from "@/lib/tesoreria/ingresos";
import { ErrorTes } from "@/lib/tesoreria/errores";
import { ORIGENES_DESEMBOLSO_FONDOS_LAB } from "@/lib/tesoreria/desembolsos-origenes";
import { autorizarDesembolsoOrigenTx, emitirDesembolsoOrigenTx, prepararDesembolsoOrigenTx } from "@/lib/tesoreria/desembolsos-origen";

export class ErrorFdl extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorFdl(m, c, s);
export const ALTERNATIVAS_FDL = ["ANTICIPO", "GASTO_DIRECTO"] as const;
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const s = String(v ?? "").trim(); if (s.length < min || s.length > max) throw err(`${campo}: entre ${min} y ${max} caracteres.`, "CAMPO_INVALIDO", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400); return s; };
const fecha = (v: unknown, campo: string) => { const s = String(v ?? ""); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(new Date(`${s}T00:00:00Z`).getTime())) throw err(`${campo} inválida.`, "CAMPO_INVALIDO", 400); return s; };
const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, e: number, a: AmbitoContable) => { const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene acceso a esta entidad.", "SIN_ACCESO", 403); };
const hist = (c: PoolConnection, e: number, ent: number, tipo: string, id: number, accion: string, u: number, d: unknown) => c.execute("INSERT INTO cont_fdl_hist_lab (empresa_id, entidad_id, ref_tipo, ref_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?,?)", [e, ent, tipo, id, accion, u, JSON.stringify(d ?? {}).slice(0, 1500)]);

/** Huella del contenido que se autoriza (A15): ligada a entidad, fondo, importe y acción; si el contenido cambia, la autorización no sirve. */
export const huellaFdl = (e: number, ent: number, f: { id: number; montoEntregado: string; comprobado: string | null; reintegro: string | null }, accion: "FDL_ENTREGA" | "FDL_REINTEGRO" | "FDL_REVERSO") => huellaContenido(accion, [e, ent, f.id, f.montoEntregado, f.comprobado ?? null, f.reintegro ?? null]);
const importePolitica = (f: { montoEntregado: string; reintegro: string | null }, accion: "FDL_ENTREGA" | "FDL_REINTEGRO" | "FDL_REVERSO") => new Decimal(accion === "FDL_REINTEGRO" ? f.reintegro ?? "0" : f.montoEntregado);
export async function huellaFdlParaAutorizar(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; accion?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), accion = String(x.accion ?? ""); if (accion !== "FDL_ENTREGA" && accion !== "FDL_REINTEGRO" && accion !== "FDL_REVERSO") throw err("Acción a autorizar inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => { await consultaTx(c, empresaId, ambito); await labTx(c); const f = await fdlTx(c, empresaId, ambito.entidadId, id); return { huella: huellaFdl(empresaId, ambito.entidadId, f, accion), importe: importePolitica(f, accion).toFixed(2), operacion: accion }; });
}

type Etapa = "LIQ" | "REINT";
const ETAPAS: Record<string, Etapa[]> = { ANTICIPO: ["LIQ", "REINT"], GASTO_DIRECTO: ["REINT"] };
const LINEAS: Record<string, Record<string, [string, string]>> = {
  ANTICIPO: { LIQ: ["GASTOS_OPERATIVOS", "FONDOS_POR_LIQUIDAR"], REINT: ["GASTOS_OPERATIVOS", "OBLIGACIONES_OPERATIVAS"] },
  GASTO_DIRECTO: { REINT: ["GASTOS_OPERATIVOS", "OBLIGACIONES_OPERATIVAS"] },
};
const tipoEvento = (alt: string, e: Etapa, version: number) => `FDL_${alt === "ANTICIPO" ? "ANT" : "GD"}_${e}_V${version}`;
const origenIngresoDev = (alt: string) => alt === "ANTICIPO" ? "FDL_DEVOLUCION_ANTICIPO" : "FDL_DEVOLUCION_GASTO";
const origenTes = (alt: string) => alt === "ANTICIPO" ? "FDL_ENTREGA_ANTICIPO" : "FDL_ENTREGA_GASTO";

async function configTx(c: PoolConnection, e: number, ent: number, bloqueo = false) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT id, alternativa, estado, version FROM cont_fdl_config_lab WHERE empresa_id=? AND entidad_id=?${bloqueo ? " FOR UPDATE" : ""}`, [e, ent]);
  return r[0] ? { id: Number(r[0].id), alternativa: String(r[0].alternativa), estado: String(r[0].estado), version: Number(r[0].version) } : null;
}

/** Habilitar = ACREDITAR la alternativa: aprobación B1, roles configurados y reglas SINTÉTICAS versionadas (incluida la regla de entrega de Tesorería). Deshabilitar bloquea nuevas entregas. */
export async function configurarFdlLab(empresaId: number, ambito: AmbitoContable, x: { accion?: unknown; alternativa?: unknown; version?: unknown; motivo?: unknown }) {
  const accion = String(x.accion ?? ""); if (accion !== "HABILITAR" && accion !== "DESHABILITAR") throw err("Acción inválida (HABILITAR o DESHABILITAR).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    let cfg = await configTx(c, empresaId, ambito.entidadId, true);
    if (accion === "DESHABILITAR") {
      texto(x.motivo, "Motivo", 300, 5); if (!cfg) throw err("No hay configuración.", "CONFIG_NO_ENCONTRADA", 404);
      if (Number(x.version) !== cfg.version) throw err("La configuración cambió: recarga.", "VERSION_DESACTUALIZADA");
      await c.execute("UPDATE cont_fdl_config_lab SET estado='DESHABILITADA', version=version+1 WHERE id=?", [cfg.id]); await hist(c, empresaId, ambito.entidadId, "CONFIG", cfg.id, "DESHABILITAR", ambito.usuarioId, { motivo: x.motivo });
      return { estado: "DESHABILITADA", version: cfg.version + 1 };
    }
    const alt = String(x.alternativa ?? ""); if (!(ALTERNATIVAS_FDL as readonly string[]).includes(alt)) throw err("Alternativa inválida (ANTICIPO o GASTO_DIRECTO).", "CAMPO_INVALIDO", 400);
    if (cfg && cfg.estado === "HABILITADA") { if (cfg.alternativa === alt) return { estado: "HABILITADA", version: cfg.version, repetido: true }; throw err("Deshabilita la alternativa vigente antes de cambiarla.", "CONFIG_HABILITADA"); }
    if (cfg && Number(x.version) !== cfg.version) throw err("La configuración cambió: recarga.", "VERSION_DESACTUALIZADA");
    if (cfg) { const [pend] = await c.query<RowDataPacket[]>("SELECT id FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? AND estado IN ('ENTREGA_SOLICITADA','ENTREGADO','LIQUIDADO_PENDIENTE_REINTEGRO','LIQUIDACION_REVERSADA') LIMIT 1", [empresaId, ambito.entidadId]); if (pend[0] && cfg.alternativa !== alt) throw err("Hay fondos en curso bajo otra alternativa: ciérralos antes de cambiarla.", "FONDOS_EN_CURSO"); }
    const roles = ["GASTOS_OPERATIVOS", "OBLIGACIONES_OPERATIVAS", "BANCOS", "TRANSITO_BANCARIO", ...(alt === "ANTICIPO" ? ["FONDOS_POR_LIQUIDAR"] : [])];
    for (const r of roles) { const [cr] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=?", [empresaId, ambito.entidadId, r]); if (!cr[0]) throw err(`El rol ${r} no tiene cuenta configurada en la entidad.`, "ROL_SIN_CUENTA"); }
    const version = (cfg?.version ?? 0) + 1;
    if (!cfg) { await c.execute("INSERT INTO cont_fdl_config_lab (empresa_id, entidad_id, alternativa, estado, version, habilitado_por) VALUES (?,?,?,'HABILITADA',?,?)", [empresaId, ambito.entidadId, alt, version, ambito.usuarioId]); cfg = (await configTx(c, empresaId, ambito.entidadId, true))!; }
    else await c.execute("UPDATE cont_fdl_config_lab SET alternativa=?, estado='HABILITADA', version=?, habilitado_por=? WHERE id=?", [alt, version, ambito.usuarioId, cfg.id]);
    const defRegla = async (tipo: string, l: [string, string]) => {
      const [rg] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, tipo]);
      if (!rg[0]) await definirReglaTx(c, empresaId, ambito, { tipo, moneda: MONEDA_LIBRO, estado: "SINTETICA", lineas: [{ rol: l[0], lado: "DEBE", concepto: "MONTO" }, { rol: l[1], lado: "HABER", concepto: "MONTO" }] as never });
      await c.query("INSERT INTO cont_op_habilitadas (empresa_id, entidad_id, tipo_evento, habilitada, actualizado_por) VALUES (?,?,?,1,?) ON DUPLICATE KEY UPDATE habilitada=1, actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, tipo, ambito.usuarioId]);
    };
    for (const et of ETAPAS[alt]) await defRegla(tipoEvento(alt, et, version), LINEAS[alt][et]);
    const o = ORIGENES_DESEMBOLSO_FONDOS_LAB[origenTes(alt)]; const [rg2] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, o.tipoEvento]);
    if (!rg2[0]) await definirReglaTx(c, empresaId, ambito, { tipo: o.tipoEvento, moneda: MONEDA_LIBRO, estado: "SINTETICA", lineas: o.regla as never });
    const oi = ORIGENES_INGRESO_FONDOS_LAB[origenIngresoDev(alt)]; const [rg3] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, oi.tipoEvento]);
    if (!rg3[0]) await definirReglaTx(c, empresaId, ambito, { tipo: oi.tipoEvento, moneda: MONEDA_LIBRO, estado: "SINTETICA", lineas: oi.regla as never });   // CIERRE-06: la devolución es un ingreso de Tesorería
    await hist(c, empresaId, ambito.entidadId, "CONFIG", cfg.id, "HABILITAR", ambito.usuarioId, { alternativa: alt, version });
    return { estado: "HABILITADA", alternativa: alt, version, repetido: false };
  });
}

const FDL_COLS = "id, solicitud_id, alternativa, config_version, CAST(monto_entregado AS CHAR) monto_entregado, estado, origen_tes, cuenta_bancaria_id, referencia, CAST(comprobado AS CHAR) comprobado, CAST(devuelto AS CHAR) devuelto, CAST(reintegro AS CHAR) reintegro, devolucion_ref, reint_desembolso_id, reint_pago_asiento_id, reint_pago_solicitado_por, dev_ingreso_id, dev_cuenta_bancaria_id, entrega_asiento_id, liq_evento_id, dev_evento_id, reint_evento_id, reint_autorizado_por, solicitado_por, entrega_autorizada_por, liquidado_por";
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), solicitudId: Number(x.solicitud_id), alternativa: String(x.alternativa), configVersion: Number(x.config_version), montoEntregado: String(x.monto_entregado), estado: String(x.estado), origenTes: String(x.origen_tes), cuentaBancariaId: Number(x.cuenta_bancaria_id), referencia: String(x.referencia),
  comprobado: x.comprobado == null ? null : String(x.comprobado), devuelto: x.devuelto == null ? null : String(x.devuelto), reintegro: x.reintegro == null ? null : String(x.reintegro), devolucionRef: x.devolucion_ref ?? null, reintDesembolsoId: x.reint_desembolso_id == null ? null : Number(x.reint_desembolso_id), reintPagoAsientoId: x.reint_pago_asiento_id == null ? null : Number(x.reint_pago_asiento_id), reintPagoSolicitadoPor: x.reint_pago_solicitado_por == null ? null : Number(x.reint_pago_solicitado_por), devIngresoId: x.dev_ingreso_id == null ? null : Number(x.dev_ingreso_id), devCuentaBancariaId: x.dev_cuenta_bancaria_id == null ? null : Number(x.dev_cuenta_bancaria_id),
  entregaAsientoId: x.entrega_asiento_id == null ? null : Number(x.entrega_asiento_id), liqEventoId: x.liq_evento_id == null ? null : Number(x.liq_evento_id), devEventoId: x.dev_evento_id == null ? null : Number(x.dev_evento_id), reintEventoId: x.reint_evento_id == null ? null : Number(x.reint_evento_id),
  reintAutorizadoPor: x.reint_autorizado_por == null ? null : Number(x.reint_autorizado_por), solicitadoPor: Number(x.solicitado_por), entregaAutorizadaPor: x.entrega_autorizada_por == null ? null : Number(x.entrega_autorizada_por), liquidadoPor: x.liquidado_por == null ? null : Number(x.liquidado_por) });
async function fdlTx(c: PoolConnection, e: number, ent: number, id: number) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${FDL_COLS} FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [e, ent, id]);
  if (!r[0]) throw err("Fondo no encontrado en esta entidad.", "FONDO_NO_ENCONTRADO", 404);
  return mapa(r[0]);
}

/** Solicita la ENTREGA del fondo por Tesorería (desembolso preparado). La solicitud de fondos debe estar AUTORIZADA y su entidad requirente ser esta entidad fiscal; un fondo = una entrega. */
export async function solicitarEntregaFdlLab(empresaId: number, ambito: AmbitoContable, x: { solicitudId?: unknown; cuentaBancariaId?: unknown; fecha?: unknown; referencia?: unknown; clave?: unknown }) {
  const solicitudId = entero(x.solicitudId, "solicitudId"), cuentaId = entero(x.cuentaBancariaId, "cuentaBancariaId"), f = fecha(x.fecha, "Fecha"), ref = texto(x.referencia, "Referencia de la entrega", 120, 3), cl = clave(x.clave);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const cfg = await configTx(c, empresaId, ambito.entidadId, true); if (!cfg || cfg.estado !== "HABILITADA") throw err("La integración de fondos está deshabilitada (alternativa pendiente de acreditar).", "CONFIG_DESHABILITADA");
    const [s] = await c.query<RowDataPacket[]>("SELECT id, codigo, CAST(total AS CHAR) total, estado, entidad_requirente_id, requirente_empleado_id, requirente_nombre FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=? FOR UPDATE", [empresaId, solicitudId]);
    if (!s[0]) throw err("La solicitud de fondos no existe en esta empresa.", "SOLICITUD_NO_ENCONTRADA", 404);
    if (Number(s[0].entidad_requirente_id) !== ambito.entidadId) throw err("La solicitud de fondos pertenece a otra entidad fiscal.", "SOLICITUD_OTRA_ENTIDAD", 403);
    if (String(s[0].estado) !== "Autorizada") throw err(`La solicitud está ${s[0].estado}: solo una solicitud AUTORIZADA se entrega.`, "SOLICITUD_NO_AUTORIZADA");
    const [gp] = await c.query<RowDataPacket[]>("SELECT id FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='TMS_FONDO' AND origen_id=? AND estado IN ('EVENTO_CONFIRMADO','CONTABILIZADA') LIMIT 1 LOCK IN SHARE MODE", [empresaId, ambito.entidadId, solicitudId]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
    if (gp.length) throw err(`La solicitud ya está reconocida como gasto operativo (#${gp[0].id}): entregarla por el módulo de fondos duplicaría el registro.`, "DUPLICA_GASTO_OPERATIVO");
    const monto = importe2(s[0].total, "Total de la solicitud"); if (new Decimal(monto).lte(0)) throw err("La solicitud no tiene total.", "SOLICITUD_SIN_TOTAL");
    const h = huella({ solicitudId, cuentaId, f, ref, monto, alt: cfg.alternativa });
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_fdl_lab WHERE empresa_id=? AND (solicitud_id=? OR (entidad_id=? AND clave=?)) FOR UPDATE", [empresaId, solicitudId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La solicitud ya tiene una entrega con otro contenido (un fondo = una entrega).", "FONDO_YA_ENTREGADO"); return { fondoId: Number(pv[0].id), repetido: true }; }
    const [r] = await c.execute("INSERT INTO cont_fdl_lab (empresa_id, entidad_id, solicitud_id, alternativa, config_version, monto_entregado, origen_tes, cuenta_bancaria_id, referencia, solicitado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, solicitudId, cfg.alternativa, cfg.version, monto, origenTes(cfg.alternativa), cuentaId, ref, ambito.usuarioId, cl, h]);
    const id = Number((r as { insertId: number }).insertId);
    const t = await prepararDesembolsoOrigenTx(c, { empresaId, entidadId: ambito.entidadId }, { id: ambito.usuarioId }, { origenTipo: origenTes(cfg.alternativa), origenId: id, cuentaBancariaId: cuentaId, fecha: f, monto, moneda: "GTQ", referencia: ref,
      beneficiarioRef: s[0].requirente_empleado_id != null ? Number(s[0].requirente_empleado_id) : solicitudId, beneficiarioNombre: String(s[0].requirente_nombre ?? `Solicitud ${s[0].codigo}`).slice(0, 200), concepto: `Entrega de fondos ${s[0].codigo}` });
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "SOLICITAR_ENTREGA", ambito.usuarioId, { solicitudId, monto, alt: cfg.alternativa, desembolsoId: t.desembolsoId });
    return { fondoId: id, repetido: false, estado: "ENTREGA_SOLICITADA", monto, desembolsoId: t.desembolsoId };
  });
}

/** Autoriza y EMITE la entrega por Tesorería (otra persona distinta de quien la solicitó): Mayor según la alternativa (Dr FONDOS o GASTOS / Cr TRÁNSITO). */
export async function autorizarEntregaFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = entero(x.fondoId, "fondoId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.estado === "ENTREGADO" || f.estado.startsWith("LIQUIDADO")) return { fondoId: id, estado: f.estado, repetido: true };
    if (f.solicitadoPor === ambito.usuarioId) throw err("Quien solicita la entrega no la autoriza (segregación).", "SEGREGACION_FUNCIONES", 403);
    await exigirPoliticaContenidoTx(c, empresaId, ambito.entidadId, ambito.usuarioId, "FDL_ENTREGA", importePolitica(f, "FDL_ENTREGA"), huellaFdl(empresaId, ambito.entidadId, f, "FDL_ENTREGA"), x);
    const a = { empresaId, entidadId: ambito.entidadId }, actor = { id: ambito.usuarioId };
    const t0 = await autorizarDesembolsoOrigenTx(c, a, actor, { origenTipo: f.origenTes, origenId: id, version: await versionDesembolso(c, empresaId, ambito.entidadId, f.origenTes, id) });
    const t1 = await emitirDesembolsoOrigenTx(c, a, actor, { origenTipo: f.origenTes, origenId: id, version: t0.version });
    if (!t1.emision) throw err("Tesorería no generó el asiento de la entrega.", "ENTREGA_SIN_ASIENTO", 500);
    await c.execute("UPDATE cont_fdl_lab SET estado='ENTREGADO', entrega_asiento_id=?, entrega_autorizada_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [t1.emision.asientoId, ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "ENTREGAR", ambito.usuarioId, { desembolsoId: t1.desembolsoId, asientoId: t1.emision.asientoId });
    return { fondoId: id, estado: "ENTREGADO", repetido: false, desembolsoId: t1.desembolsoId, asientoId: t1.emision.asientoId };
  });
}
async function versionDesembolso(c: PoolConnection, e: number, ent: number, tipo: string, origenId: number) {
  const [r] = await c.query<RowDataPacket[]>("SELECT d.version FROM tes_desembolso_origen_lab o JOIN tes_desembolsos d ON d.empresa_id=o.empresa_id AND d.entidad_id=o.entidad_id AND d.id=o.desembolso_id WHERE o.empresa_id=? AND o.entidad_id=? AND o.origen_tipo=? AND o.origen_id=?", [e, ent, tipo, origenId]);
  return Number(r[0].version);
}

/** Respaldo (comprobante) del gasto del fondo: insert-only, solo con el fondo ENTREGADO. */
export async function registrarRespaldoFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; referencia?: unknown; descripcion?: unknown; monto?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), ref = texto(x.referencia, "Referencia del comprobante", 80, 3), desc = texto(x.descripcion, "Descripción", 200, 3), monto = importe2(x.monto, "Monto");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.estado !== "ENTREGADO") throw err(`El fondo está ${f.estado}: solo uno ENTREGADO admite respaldos.`, "ESTADO_INVALIDO");
    if (new Decimal(monto).lte(0)) throw err("Monto inválido.", "CAMPO_INVALIDO", 400);
    try { await c.execute("INSERT INTO cont_fdl_respaldo_lab (empresa_id, entidad_id, fdl_id, referencia, descripcion, monto, registrado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, id, ref, desc, monto, ambito.usuarioId]); }
    catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ese comprobante ya está registrado en el fondo.", "RESPALDO_DUPLICADO"); throw e; }
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "RESPALDO", ambito.usuarioId, { ref, monto });
    return { fondoId: id, referencia: ref, monto };
  });
}

async function postear(c: PoolConnection, e: number, ambito: AmbitoContable, f: ReturnType<typeof mapa>, et: Etapa, monto: string, fch: string) {
  return postearHechoTx(c, e, ambito, { tipoEvento: tipoEvento(f.alternativa, et, f.configVersion), origenTipo: `FDL_${et}`, origenId: f.id, hecho: { fecha: fch, importes: { MONTO: monto }, entidadFuente: ambito.entidadId, referencia: `FONDO ${f.solicitudId} ${et}` } });
}

/** Liquida el fondo con sus respaldos: sobrante → devolución con referencia; faltante → reintegro pendiente de autorización independiente. Todo o nada (una transacción). */
export async function liquidarFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; fecha?: unknown; devolucionReferencia?: unknown; devolucionCuentaBancariaId?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), fch = fecha(x.fecha, "Fecha de liquidación");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.estado.startsWith("LIQUIDADO")) return { fondoId: id, estado: f.estado, comprobado: f.comprobado!, devuelto: f.devuelto!, reintegro: f.reintegro!, repetido: true };
    if (f.estado !== "ENTREGADO") throw err(`El fondo está ${f.estado}: se liquida solo después de entregarse.`, "ESTADO_INVALIDO");
    const [t] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(monto),0) AS CHAR) s, COUNT(*) n FROM cont_fdl_respaldo_lab WHERE empresa_id=? AND entidad_id=? AND fdl_id=? LOCK IN SHARE MODE", [empresaId, ambito.entidadId, id]);
    if (!Number(t[0].n)) throw err("La liquidación exige al menos un comprobante de respaldo.", "SIN_RESPALDO");
    const E = new Decimal(f.montoEntregado), C = new Decimal(String(t[0].s)), sobrante = Decimal.max(E.minus(C), 0), faltante = Decimal.max(C.minus(E), 0);
    const devRef = x.devolucionReferencia == null || x.devolucionReferencia === "" ? null : texto(x.devolucionReferencia, "Referencia de la devolución", 120, 3);
    if (sobrante.gt(0) && !devRef) throw err(`Sobran Q${sobrante.toFixed(2)}: la liquidación exige la referencia de la devolución del sobrante.`, "SOBRANTE_SIN_DEVOLUCION");
    if (sobrante.isZero() && devRef) throw err("No hay sobrante que devolver.", "SIN_SOBRANTE");
    if (sobrante.isZero() && x.devolucionCuentaBancariaId != null && x.devolucionCuentaBancariaId !== "") throw err("No hay sobrante que devolver: no se indica cuenta bancaria de devolución.", "SIN_SOBRANTE");
    const cuentaDev = sobrante.gt(0) ? entero(x.devolucionCuentaBancariaId, "devolucionCuentaBancariaId (cuenta bancaria acreditada con la devolución)") : null;
    let liqEv: number | null = null, devEv: number | null = null;
    if (f.alternativa === "ANTICIPO") liqEv = (await postear(c, empresaId, ambito, f, "LIQ", Decimal.min(C, E).toFixed(2), fch)).eventoId;
    let ingresoId: number | null = null;
    if (sobrante.gt(0)) {   // la devolución del sobrante es un INGRESO de Tesorería (puerto propietario): cuenta acreditada, referencia bancaria, contabilización única y conciliable
      const ing = await registrarIngresoTx(c, { empresaId, entidadId: ambito.entidadId }, { id: ambito.usuarioId }, { origenTipo: origenIngresoDev(f.alternativa), origenId: f.id, cuentaBancariaId: cuentaDev!, fecha: fch, moneda: "GTQ", monto: sobrante.toFixed(2), referencia: devRef });
      ingresoId = ing.ingresoId; devEv = ing.contabilizacion?.eventoId ?? null;
      if (devEv == null) throw err("La política de contabilización de Tesorería no genera asiento para el ingreso de la devolución: no se registra la liquidación.", "TESORERIA_SIN_CONTABILIZACION");
    }
    const estado = faltante.gt(0) ? "LIQUIDADO_PENDIENTE_REINTEGRO" : "LIQUIDADO";
    await c.execute("UPDATE cont_fdl_lab SET estado=?, comprobado=?, devuelto=?, reintegro=?, devolucion_ref=?, liq_evento_id=?, dev_evento_id=?, dev_ingreso_id=?, dev_cuenta_bancaria_id=?, liquidado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [estado, C.toFixed(2), sobrante.toFixed(2), faltante.toFixed(2), devRef, liqEv, devEv, ingresoId, cuentaDev, ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "LIQUIDAR", ambito.usuarioId, { comprobado: C.toFixed(2), sobrante: sobrante.toFixed(2), faltante: faltante.toFixed(2), devRef });
    return { fondoId: id, estado, comprobado: C.toFixed(2), devuelto: sobrante.toFixed(2), reintegro: faltante.toFixed(2), repetido: false };
  });
}

/** Reintegro por diferencia (gasto comprobado > entregado): autorización INDEPENDIENTE (quien liquidó no autoriza); genera la obligación con el empleado, sin pago. */
export async function autorizarReintegroFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; fecha?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), fch = fecha(x.fecha, "Fecha del reintegro");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.estado === "LIQUIDADO" && f.reintEventoId != null) return { fondoId: id, estado: f.estado, eventoId: f.reintEventoId, repetido: true };
    if (f.estado !== "LIQUIDADO_PENDIENTE_REINTEGRO") throw err(`El fondo está ${f.estado}: no hay reintegro pendiente.`, "SIN_REINTEGRO_PENDIENTE");
    if (f.liquidadoPor === ambito.usuarioId || f.solicitadoPor === ambito.usuarioId) throw err("Quien solicitó o liquidó el fondo no autoriza el reintegro (segregación).", "SEGREGACION_FUNCIONES", 403);
    await exigirPoliticaContenidoTx(c, empresaId, ambito.entidadId, ambito.usuarioId, "FDL_REINTEGRO", importePolitica(f, "FDL_REINTEGRO"), huellaFdl(empresaId, ambito.entidadId, f, "FDL_REINTEGRO"), x);
    const r = await postear(c, empresaId, ambito, f, "REINT", f.reintegro!, fch);
    await c.execute("UPDATE cont_fdl_lab SET estado='LIQUIDADO', reint_evento_id=?, reint_autorizado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [r.eventoId, ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "AUTORIZAR_REINTEGRO", ambito.usuarioId, { monto: f.reintegro, eventoId: r.eventoId });
    return { fondoId: id, estado: "LIQUIDADO", eventoId: r.eventoId, repetido: false };
  });
}

/** Pago del reintegro por diferencia POR TESORERÍA (puerto propietario de desembolsos): la obligación con el empleado (Dr gasto / Cr OBLIGACIONES_OPERATIVAS) se cancela con Dr OBLIGACIONES_OPERATIVAS / Cr TRÁNSITO. Solicita; otra persona autoriza y emite. */
export async function solicitarPagoReintegroFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; cuentaBancariaId?: unknown; fecha?: unknown; referencia?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), cuentaId = entero(x.cuentaBancariaId, "cuentaBancariaId"), fch = fecha(x.fecha, "Fecha del pago"), ref = texto(x.referencia, "Referencia del pago", 120, 3);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.reintDesembolsoId != null) return { fondoId: id, desembolsoId: f.reintDesembolsoId, repetido: true };
    if (f.estado !== "LIQUIDADO" || f.reintEventoId == null || new Decimal(f.reintegro ?? "0").lte(0)) throw err("Solo un reintegro por diferencia ya AUTORIZADO se paga por Tesorería.", "SIN_REINTEGRO_AUTORIZADO");
    const tipo = "FDL_REINTEGRO_PAGO", o = ORIGENES_DESEMBOLSO_FONDOS_LAB[tipo];
    const [rg] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, o.tipoEvento]);
    if (!rg[0]) await definirReglaTx(c, empresaId, ambito, { tipo: o.tipoEvento, moneda: MONEDA_LIBRO, estado: "SINTETICA", lineas: o.regla as never });
    const [s] = await c.query<RowDataPacket[]>("SELECT codigo, requirente_empleado_id, requirente_nombre FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=?", [empresaId, f.solicitudId]);
    const t = await prepararDesembolsoOrigenTx(c, { empresaId, entidadId: ambito.entidadId }, { id: ambito.usuarioId }, { origenTipo: tipo, origenId: id, cuentaBancariaId: cuentaId, fecha: fch, monto: f.reintegro!, moneda: "GTQ", referencia: ref,
      beneficiarioRef: s[0]?.requirente_empleado_id != null ? Number(s[0].requirente_empleado_id) : f.solicitudId, beneficiarioNombre: String(s[0]?.requirente_nombre ?? `Solicitud ${f.solicitudId}`).slice(0, 200), concepto: `Reintegro por diferencia fondo ${f.id}` });
    await c.execute("UPDATE cont_fdl_lab SET reint_desembolso_id=?, reint_pago_solicitado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [t.desembolsoId, ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "SOLICITAR_PAGO_REINTEGRO", ambito.usuarioId, { desembolsoId: t.desembolsoId, monto: f.reintegro });
    return { fondoId: id, desembolsoId: t.desembolsoId, repetido: false };
  });
}
export async function autorizarPagoReintegroFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown }) {
  const id = entero(x.fondoId, "fondoId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.reintPagoAsientoId != null) return { fondoId: id, asientoId: f.reintPagoAsientoId, repetido: true };
    if (f.reintDesembolsoId == null) throw err("El reintegro no tiene pago solicitado por Tesorería.", "SIN_PAGO_SOLICITADO");
    if (f.reintPagoSolicitadoPor === ambito.usuarioId || f.liquidadoPor === ambito.usuarioId) throw err("Quien solicitó el pago o liquidó el fondo no autoriza el pago (segregación).", "SEGREGACION_FUNCIONES", 403);
    const a = { empresaId, entidadId: ambito.entidadId }, actor = { id: ambito.usuarioId }, tipo = "FDL_REINTEGRO_PAGO";
    const t0 = await autorizarDesembolsoOrigenTx(c, a, actor, { origenTipo: tipo, origenId: id, version: await versionDesembolso(c, empresaId, ambito.entidadId, tipo, id) });
    const t1 = await emitirDesembolsoOrigenTx(c, a, actor, { origenTipo: tipo, origenId: id, version: t0.version });
    if (!t1.emision) throw err("Tesorería no generó el asiento del pago.", "PAGO_SIN_ASIENTO", 500);
    await c.execute("UPDATE cont_fdl_lab SET reint_pago_asiento_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [t1.emision.asientoId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "PAGAR_REINTEGRO", ambito.usuarioId, { desembolsoId: t1.desembolsoId, asientoId: t1.emision.asientoId });
    return { fondoId: id, asientoId: t1.emision.asientoId, repetido: false };
  });
}

/** Reversa la liquidación (contra-asientos exactos de liquidación/devolución/reintegro) y deja el fondo en LIQUIDACION_REVERSADA (terminal: el motor admite un solo evento por hecho; la corrección es una nueva solicitud y la entrega se regulariza por Tesorería). Autorización de aprobación. */
export async function reversarLiquidacionFdlLab(empresaId: number, ambito: AmbitoContable, x: { fondoId?: unknown; fecha?: unknown; motivo?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = entero(x.fondoId, "fondoId"), fch = fecha(x.fecha, "Fecha del reverso"), motivo = texto(x.motivo, "Motivo", 300, 5);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const f = await fdlTx(c, empresaId, ambito.entidadId, id);
    if (f.estado !== "LIQUIDADO" && f.estado !== "LIQUIDADO_PENDIENTE_REINTEGRO") throw err(`El fondo está ${f.estado}: no hay liquidación que reversar.`, "ESTADO_INVALIDO");
    await exigirPoliticaContenidoTx(c, empresaId, ambito.entidadId, ambito.usuarioId, "FDL_REVERSO", importePolitica(f, "FDL_REVERSO"), huellaFdl(empresaId, ambito.entidadId, f, "FDL_REVERSO"), x);
    if (f.reintDesembolsoId != null) throw err("El reintegro ya tiene un desembolso de Tesorería: se revierte primero por Tesorería (no se reversa la liquidación con un pago en curso).", "PAGO_REINTEGRO_EN_CURSO");
    const reversos: number[] = [];
    for (const ev of [f.liqEventoId, f.reintEventoId]) if (ev != null) reversos.push((await reversarEventoTx(c, empresaId, `u${ambito.usuarioId}`, ambito, { eventoId: ev, fecha: fch, motivo })).eventoId);
    if (f.devIngresoId != null) {   // el ingreso de Tesorería se revierte por SU escritor: un ingreso CONCILIADO no se revierte sin desconciliación autorizada previa (INGRESO_CONCILIADO)
      const rv = await reversarIngresoTx(c, { empresaId, entidadId: ambito.entidadId }, { id: ambito.usuarioId }, { origenTipo: origenIngresoDev(f.alternativa), origenId: f.id, motivo, fecha: fch }).catch(e => { if (e instanceof ErrorTes) throw err(e.message, e.codigo, e.status); throw e; });   // el error de Tesorería (p. ej. INGRESO_CONCILIADO) se traduce a error de dominio: no debe llegar al cliente como 500
      if (rv.reverso) reversos.push(rv.reverso.eventoId);
    }
    await c.execute("UPDATE cont_fdl_lab SET estado='LIQUIDACION_REVERSADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "FONDO", id, "REVERSAR_LIQUIDACION", ambito.usuarioId, { motivo, reversos });
    return { fondoId: id, estado: "LIQUIDACION_REVERSADA", reversos };
  });
}

/** Listado con trazabilidad y conciliación: Σ saldo de FONDOS_POR_LIQUIDAR (Mayor) = entregado − liquidado − devuelto de los fondos abiertos (alternativa ANTICIPO). */
export async function listarFdlLab(empresaId: number, ambito: AmbitoContable, conn?: PoolConnection) {
  return enConexion(conn, async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const cfg = await configTx(c, empresaId, ambito.entidadId);
    const [fs] = await c.query<RowDataPacket[]>(`SELECT ${FDL_COLS} FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200`, [empresaId, ambito.entidadId]);
    const [rs] = await c.query<RowDataPacket[]>("SELECT fdl_id, referencia, descripcion, CAST(monto AS CHAR) monto FROM cont_fdl_respaldo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [empresaId, ambito.entidadId]);
    const [h] = await c.query<RowDataPacket[]>("SELECT ref_tipo, ref_id, accion, usuario_id FROM cont_fdl_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 100", [empresaId, ambito.entidadId]);
    const [m] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(d.debe-d.haber),0) AS CHAR) s FROM cont_asiento_detalle d JOIN cont_cuentas_rol r ON r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.rol='FONDOS_POR_LIQUIDAR' WHERE d.empresa_id=? AND d.entidad_id=?", [empresaId, ambito.entidadId]);
    const idsIng = fs.filter(x => x.dev_ingreso_id != null).map(x => Number(x.dev_ingreso_id));
    const ingresos = new Map<number, { estado: string; conciliacion: string; referencia: string | null; cuentaBancariaId: number; asientoId: number | null; reversoAsientoId: number | null }>();
    if (idsIng.length) {
      const [ig] = await c.query<RowDataPacket[]>(`SELECT i.id, i.estado, i.conciliacion, i.referencia, i.cuenta_bancaria_id, e.asiento_id, r.asiento_id reverso_asiento_id FROM tes_ingresos_lab i LEFT JOIN cont_eventos e ON e.empresa_id=i.empresa_id AND e.entidad_id=i.entidad_id AND e.id=i.evento_id LEFT JOIN cont_eventos r ON r.empresa_id=i.empresa_id AND r.entidad_id=i.entidad_id AND r.id=i.evento_reverso_id WHERE i.empresa_id=? AND i.entidad_id=? AND i.id IN (${idsIng.map(() => "?").join(",")})`, [empresaId, ambito.entidadId, ...idsIng]);
      for (const x of ig) ingresos.set(Number(x.id), { estado: String(x.estado), conciliacion: String(x.conciliacion), referencia: x.referencia == null ? null : String(x.referencia), cuentaBancariaId: Number(x.cuenta_bancaria_id), asientoId: x.asiento_id == null ? null : Number(x.asiento_id), reversoAsientoId: x.reverso_asiento_id == null ? null : Number(x.reverso_asiento_id) });
    }
    const abiertos = fs.filter(x => String(x.alternativa) === "ANTICIPO" && ["ENTREGADO", "LIQUIDACION_REVERSADA"].includes(String(x.estado)));
    const esperado = abiertos.reduce((t, x) => t.plus(String(x.estado) === "LIQUIDADO_PENDIENTE_REINTEGRO" ? 0 : String(x.monto_entregado)), new Decimal(0));
    return { entidadId: ambito.entidadId, aviso: "Laboratorio SINTÉTICO: las alternativas de contabilización (ANTICIPO / GASTO_DIRECTO) están pendientes de aprobación de Contabilidad.", configuracion: cfg, fondos: fs.map(x => { const f = mapa(x); const comp = new Decimal(f.comprobado ?? "0"), dev = new Decimal(f.devuelto ?? "0"); return { ...f, pendienteLiquidar: f.alternativa === "ANTICIPO" && ["LIQUIDADO", "LIQUIDADO_PENDIENTE_REINTEGRO"].includes(f.estado) ? Decimal.max(new Decimal(f.montoEntregado).minus(comp).minus(dev), 0).toFixed(2) : null, devolucionIngreso: f.devIngresoId == null ? null : ingresos.get(f.devIngresoId) ?? null }; }),
      respaldos: rs.map(x => ({ fondoId: Number(x.fdl_id), referencia: String(x.referencia), descripcion: String(x.descripcion), monto: String(x.monto) })), historial: h.map(x => ({ refTipo: String(x.ref_tipo), refId: Number(x.ref_id), accion: String(x.accion), usuarioId: Number(x.usuario_id) })),
      conciliacion: { mayorFondosPorLiquidar: String(m[0].s), esperadoAbiertos: esperado.toFixed(2) } };
  });
}
