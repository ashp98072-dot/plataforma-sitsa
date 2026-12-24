/**
 * MIL-ACEL-CIERRE-03 P0-C (J06/Q02) y P1-B (Q06) — SOLO laboratorio: vínculo CONFIGURABLE de gastos operativos de TMS, Flota, Compras, Reciclaje y Tarimas con Contabilidad.
 *  - Configuración por entidad fiscal: tipo de operación, categoría, momento del evento económico, roles contables (debe/haber), centro de costo, requisito de autorización, habilitación, vigencia e historial.
 *  - Una operación (solicitud/vale/requerimiento sintético) NO genera partida. Solo se contabiliza tras: autorización independiente (si la configuración la exige) → evento económico CONFIRMADO → contabilizar.
 *  - REUTILIZA el motor existente (`postearHechoTx`/`reversarEventoTx`): un hecho = un evento = un asiento; reversión con contra-asiento exacto; idempotente por clave+huella.
 *  - Control de duplicidad con Compras/CxP: si la operación declara su factura CxP y esa factura ya tiene obligación contabilizada vigente, se rechaza (y viceversa queda bloqueada la factura declarada).
 *  - Toda configuración inicia DESHABILITADA; habilitar exige aprobación B1 y roles configurados (configuración acreditada). No determina qué gastos reales deben contabilizarse.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ROLES_SNAPSHOT } from "@/lib/contabilidad/evento-snapshot";
import { MONEDA_LIBRO, definirReglaTx, esLaboratorioTx, reversarEventoTx } from "@/lib/contabilidad/motor";
import { importe2, postearHechoTx } from "@/lib/contabilidad/operaciones/operaciones";
import Decimal from "decimal.js";
import { ErrorOrigen, resolverOrigenTx } from "./origenes";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { exigirPoliticaTx } from "@/lib/contabilidad/politicas-autorizacion-lab";

export class ErrorGop extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorGop(m, c, s);
export const MODULOS_GOP = ["TMS", "FLOTA", "COMPRAS", "RECICLAJE", "TARIMAS", "SINTETICO"] as const;
export const MOMENTOS_GOP = ["ENTREGA", "EJECUCION", "LIQUIDACION", "RECEPCION"] as const;
export const ORIGEN_GOP = "GASTO_OP_LAB";
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const fecha = (v: unknown, campo: string, obligatoria = false) => { if (v == null || v === "") { if (obligatoria) throw err(`${campo} obligatoria.`, "CAMPO_INVALIDO", 400); return null; } const s = String(v); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return s; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const s = String(v ?? "").trim(); if (s.length < min || s.length > max) throw err(`${campo}: entre ${min} y ${max} caracteres.`, "CAMPO_INVALIDO", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400); return s; };
const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, empresaId: number, a: AmbitoContable) => { const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId, entidadId: a.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const hist = (c: PoolConnection, e: number, ent: number, tipo: string, id: number, accion: string, u: number, detalle: unknown) => c.execute("INSERT INTO cont_gop_hist_lab (empresa_id, entidad_id, ref_tipo, ref_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?,?)", [e, ent, tipo, id, accion, u, detalle == null ? null : JSON.stringify(detalle).slice(0, 1500)]);
const rol = (v: unknown, campo: string) => { const s = String(v ?? ""); if (!(ROLES_SNAPSHOT as readonly string[]).includes(s)) throw err(`${campo}: rol contable desconocido.`, "ROL_INVALIDO", 400); return s; };

const COLS = "id, codigo, modulo, categoria, momento, rol_debe, rol_haber, centro_id, requiere_autorizacion, estado, DATE_FORMAT(vigente_desde,'%Y-%m-%d') vigente_desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') vigente_hasta, tipo_evento, version";
const mapaConfig = (x: RowDataPacket) => ({ id: Number(x.id), codigo: String(x.codigo), modulo: String(x.modulo), categoria: String(x.categoria), momento: String(x.momento), rolDebe: String(x.rol_debe), rolHaber: String(x.rol_haber), centroId: x.centro_id == null ? null : Number(x.centro_id), requiereAutorizacion: Number(x.requiere_autorizacion) === 1, estado: String(x.estado), vigenteDesde: x.vigente_desde ?? null, vigenteHasta: x.vigente_hasta ?? null, tipoEvento: String(x.tipo_evento), version: Number(x.version) });
const OP_COLS = "id, config_id, config_version, origen_tipo, origen_id, tipo_evento, origen_ref, descripcion, CAST(monto AS CHAR) monto, estado, DATE_FORMAT(fecha_evento,'%Y-%m-%d') fecha_evento, solicitado_por, autorizado_por, evento_confirmado_por, factura_cxp_id, evento_id, asiento_id, reverso_evento_id";
const mapaOp = (x: RowDataPacket) => ({ id: Number(x.id), configId: Number(x.config_id), configVersion: Number(x.config_version), origenTipo: String(x.origen_tipo), origenId: x.origen_id == null ? null : Number(x.origen_id), tipoEvento: String(x.tipo_evento), origenRef: String(x.origen_ref), descripcion: String(x.descripcion), monto: String(x.monto), estado: String(x.estado), fechaEvento: x.fecha_evento ?? null, solicitadoPor: Number(x.solicitado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), eventoConfirmadoPor: x.evento_confirmado_por == null ? null : Number(x.evento_confirmado_por), facturaCxpId: x.factura_cxp_id == null ? null : Number(x.factura_cxp_id), eventoId: x.evento_id == null ? null : Number(x.evento_id), asientoId: x.asiento_id == null ? null : Number(x.asiento_id), reversoEventoId: x.reverso_evento_id == null ? null : Number(x.reverso_evento_id) });

function camposConfig(x: Record<string, unknown>) {
  const codigo = texto(x.codigo, "Código", 30, 2).toUpperCase(); if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(codigo)) throw err("Código: letras mayúsculas, dígitos y guion bajo (empieza con letra).", "CAMPO_INVALIDO", 400);
  const modulo = String(x.modulo ?? ""); if (!(MODULOS_GOP as readonly string[]).includes(modulo)) throw err("Módulo inválido.", "CAMPO_INVALIDO", 400);
  const momento = String(x.momento ?? ""); if (!(MOMENTOS_GOP as readonly string[]).includes(momento)) throw err("Momento del evento económico inválido.", "CAMPO_INVALIDO", 400);
  const rd = rol(x.rolDebe, "Rol al debe"), rh = rol(x.rolHaber, "Rol al haber"); if (rd === rh) throw err("Los roles al debe y al haber deben ser distintos.", "ROL_INVALIDO", 400);
  const desde = fecha(x.vigenteDesde, "Vigencia desde"), hasta = fecha(x.vigenteHasta, "Vigencia hasta"); if (desde && hasta && desde > hasta) throw err("La vigencia termina antes de empezar.", "VIGENCIA_INVALIDA", 400);
  return { codigo, modulo, categoria: texto(x.categoria, "Categoría", 40), momento, rd, rh, centroId: x.centroId == null || x.centroId === "" ? null : entero(x.centroId, "centroId"), req: x.requiereAutorizacion === false ? 0 : 1, desde, hasta };
}
async function validarCentro(c: PoolConnection, e: number, ent: number, id: number | null) {
  if (id == null) return;
  const [r] = await c.query<RowDataPacket[]>("SELECT activo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
  if (!r[0]) throw err("Centro de costo no encontrado en esta entidad.", "CENTRO_NO_ENCONTRADO", 404); if (Number(r[0].activo) !== 1) throw err("El centro de costo está inactivo.", "CENTRO_INACTIVO");
}

export async function crearConfigGopLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const k = camposConfig(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c); await validarCentro(c, empresaId, ambito.entidadId, k.centroId);
    try {
      const [r] = await c.execute("INSERT INTO cont_gop_config_lab (empresa_id, entidad_id, codigo, modulo, categoria, momento, rol_debe, rol_haber, centro_id, requiere_autorizacion, vigente_desde, vigente_hasta, tipo_evento, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, k.codigo, k.modulo, k.categoria, k.momento, k.rd, k.rh, k.centroId, k.req, k.desde, k.hasta, `GOP_${k.codigo}`.slice(0, 40), ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "CREAR", ambito.usuarioId, { ...k, estado: "DESHABILITADA" });
      return { id, codigo: k.codigo, estado: "DESHABILITADA", version: 1 };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe una configuración con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; }
  });
}

export async function editarConfigGopLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.configId, "configId"), version = entero(x.version, "version"), k = camposConfig(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!a[0]) throw err("Configuración no encontrada.", "CONFIG_NO_ENCONTRADA", 404);
    if (Number(a[0].version) !== version) throw err("La configuración cambió: recarga.", "VERSION_DESACTUALIZADA");
    if (String(a[0].codigo) !== k.codigo) throw err("El código no se modifica.", "CODIGO_INMUTABLE");
    if (a[0].estado === "HABILITADA") throw err("Deshabilita la configuración antes de editarla (se vuelve a acreditar al habilitar).", "CONFIG_HABILITADA");
    await validarCentro(c, empresaId, ambito.entidadId, k.centroId);
    await c.execute("UPDATE cont_gop_config_lab SET modulo=?, categoria=?, momento=?, rol_debe=?, rol_haber=?, centro_id=?, requiere_autorizacion=?, vigente_desde=?, vigente_hasta=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [k.modulo, k.categoria, k.momento, k.rd, k.rh, k.centroId, k.req, k.desde, k.hasta, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "EDITAR", ambito.usuarioId, { antes: mapaConfig(a[0]), despues: k });
    return { id, version: version + 1 };
  });
}

/** Habilitar = ACREDITAR la configuración: aprobación B1, cuentas de ambos roles configuradas en la entidad y regla SINTÉTICA del motor para el tipo de evento. Deshabilitar bloquea nuevas operaciones. */
export async function cambiarEstadoConfigGopLab(empresaId: number, ambito: AmbitoContable, x: { configId?: unknown; accion?: unknown; version?: unknown; motivo?: unknown }) {
  const id = entero(x.configId, "configId"), version = entero(x.version, "version"), accion = String(x.accion ?? "");
  if (accion !== "HABILITAR" && accion !== "DESHABILITAR") throw err("Acción inválida (HABILITAR o DESHABILITAR).", "CAMPO_INVALIDO", 400);
  const motivo = accion === "DESHABILITAR" ? texto(x.motivo, "Motivo", 300, 5) : null;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!a[0]) throw err("Configuración no encontrada.", "CONFIG_NO_ENCONTRADA", 404);
    if (Number(a[0].version) !== version) throw err("La configuración cambió: recarga.", "VERSION_DESACTUALIZADA");
    const cfg = mapaConfig(a[0]); let nuevoTipo = cfg.tipoEvento;
    if (accion === "HABILITAR") {
      if (cfg.estado === "HABILITADA") return { id, estado: "HABILITADA", repetido: true };
      for (const r of [cfg.rolDebe, cfg.rolHaber]) { const [cr] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=?", [empresaId, ambito.entidadId, r]); if (!cr[0]) throw err(`El rol ${r} no tiene cuenta configurada en esta entidad: la configuración no está acreditada.`, "ROL_SIN_CUENTA"); }
      // La regla contable queda ligada a la VERSIÓN autorizada: cada habilitación define su propio tipo de evento (…_V<n>) y apaga el de la versión anterior.
      const nueva = version + 1, suf = `_V${nueva}`; nuevoTipo = `GOP_${cfg.codigo}`.slice(0, 40 - suf.length) + suf;
      const [rg] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, nuevoTipo]);
      if (!rg[0]) await definirReglaTx(c, empresaId, ambito, { tipo: nuevoTipo, moneda: MONEDA_LIBRO, estado: "SINTETICA", lineas: [{ rol: cfg.rolDebe, lado: "DEBE", concepto: "MONTO" }, { rol: cfg.rolHaber, lado: "HABER", concepto: "MONTO" }] as never });
      await c.query("INSERT INTO cont_op_habilitadas (empresa_id, entidad_id, tipo_evento, habilitada, actualizado_por) VALUES (?,?,?,1,?) ON DUPLICATE KEY UPDATE habilitada=1, actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, nuevoTipo, ambito.usuarioId]);
      if (nuevoTipo !== cfg.tipoEvento) await c.query("UPDATE cont_op_habilitadas SET habilitada=0, actualizado_por=? WHERE empresa_id=? AND entidad_id=? AND tipo_evento=?", [ambito.usuarioId, empresaId, ambito.entidadId, cfg.tipoEvento]);
    } else {
      await c.query("INSERT INTO cont_op_habilitadas (empresa_id, entidad_id, tipo_evento, habilitada, actualizado_por) VALUES (?,?,?,0,?) ON DUPLICATE KEY UPDATE habilitada=0, actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, cfg.tipoEvento, ambito.usuarioId]);
    }
    await c.execute("UPDATE cont_gop_config_lab SET estado=?, tipo_evento=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [accion === "HABILITAR" ? "HABILITADA" : "DESHABILITADA", nuevoTipo, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", id, accion, ambito.usuarioId, { motivo, tipoEvento: nuevoTipo, version: version + 1 });
    return { id, estado: accion === "HABILITAR" ? "HABILITADA" : "DESHABILITADA", version: version + 1, repetido: false };
  });
}

/** Registra la operación (solicitud/vale/requerimiento): SOLO el registro; no hay evento ni asiento. Idempotente por clave+contenido; un origen no se repite en la misma configuración. */
export async function solicitarOperacionGopLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const configId = entero(x.configId, "configId"), cl = clave(x.clave), origenTipo = x.origenTipo == null || x.origenTipo === "" ? "SINTETICO" : String(x.origenTipo);
  const origenId = origenTipo === "SINTETICO" ? null : entero(x.origenId, "origenId"), cxp = x.facturaCxpId == null || x.facturaCxpId === "" ? null : entero(x.facturaCxpId, "facturaCxpId");
  if (origenTipo === "SINTETICO" && x.origenRef == null) throw err("La referencia del origen sintético es obligatoria.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [g] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, configId]);
    if (!g[0]) throw err("Configuración no encontrada en esta entidad.", "CONFIG_NO_ENCONTRADA", 404);
    const cfg = mapaConfig(g[0]);
    // El origen se valida contra el módulo operativo existente: el documento, su estado y su IMPORTE salen de él (el monto escrito solo puede coincidir).
    let origen; try { origen = await resolverOrigenTx(c, empresaId, cfg.modulo, origenTipo, origenId); } catch (e) { if (e instanceof ErrorOrigen) throw err(e.message, e.codigo, e.status); throw e; }
    const ref = origen ? origen.referencia : texto(x.origenRef, "Referencia de origen", 60);
    const desc = x.descripcion != null && String(x.descripcion).trim() ? texto(x.descripcion, "Descripción", 200) : origen ? origen.descripcion : texto(x.descripcion, "Descripción", 200);
    if (origen && x.monto != null && x.monto !== "" && importe2(x.monto, "Monto") !== origen.monto) throw err(`El monto indicado no coincide con el del documento de origen (${origen.monto}).`, "MONTO_NO_COINCIDE");
    const monto = origen ? origen.monto : importe2(x.monto, "Monto"), h = huella({ configId, origenTipo, origenId, ref, desc, monto, cxp });
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { operacionId: Number(pv[0].id), repetido: true }; }
    if (cfg.estado !== "HABILITADA") throw err("La configuración está deshabilitada: la operación no se acepta.", "CONFIG_DESHABILITADA");
    if (cxp != null) { const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, cxp]); if (!f[0]) throw err("La factura CxP declarada no existe en esta entidad.", "FACTURA_CXP_NO_ENCONTRADA", 404); }
    try {
      const [r] = await c.execute("INSERT INTO cont_gop_operacion_lab (empresa_id, entidad_id, config_id, config_version, origen_tipo, origen_id, origen_clave, tipo_evento, origen_ref, descripcion, monto, factura_cxp_id, solicitado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, configId, cfg.version, origenTipo, origenId, `${origenTipo}:${origenId ?? ref}`.slice(0, 90), cfg.tipoEvento, ref, desc, monto, cxp, ambito.usuarioId, cl, h]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "OPERACION", id, "SOLICITAR", ambito.usuarioId, { configId, origenTipo, origenId, ref, monto, cxp, tipoEvento: cfg.tipoEvento });
      return { operacionId: id, repetido: false, estado: "SOLICITADA", monto };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ese documento de origen ya está registrado como gasto operativo (en esta u otra configuración o versión).", "ORIGEN_DUPLICADO"); throw e; }
  });
}

/** Guarda para el escritor de CxP: una factura declarada por un gasto operativo ya contabilizado (vigente) NO genera obligación (un solo reconocimiento económico). Lee con bloqueo bajo el candado de la factura. */
export async function exigirSinGastoOperativoTx(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number) {
  const [o] = await c.query<RowDataPacket[]>("SELECT id FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND factura_cxp_id=? AND estado='CONTABILIZADA' LIMIT 1 LOCK IN SHARE MODE", [empresaId, entidadId, facturaId])
    .catch(e => { if (["ER_NO_SUCH_TABLE"].includes((e as { code?: string }).code ?? "")) return [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]; throw e; });
  if (o.length) throw err("La factura está declarada por un gasto operativo ya contabilizado: contabilizar la obligación duplicaría el reconocimiento.", "DUPLICA_GASTO_OPERATIVO");
}

async function operacionBloqueada(c: PoolConnection, e: number, ent: number, id: number) {
  const [o] = await c.query<RowDataPacket[]>(`SELECT ${OP_COLS} FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [e, ent, id]);
  if (!o[0]) throw err("Operación no encontrada en esta entidad.", "OPERACION_NO_ENCONTRADA", 404);
  const [g] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_config_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [e, ent, o[0].config_id]);
  return { op: mapaOp(o[0]), cfg: mapaConfig(g[0]) };
}

/**
 * MIL-ACEL-CIERRE-04 P1-C (A14/R03): contabilizar y reversar un gasto operativo admiten políticas configurables de autorización por importe (A15 ligada al contenido).
 * La política SOLO añade requisitos al mínimo vigente (gestión / aprobación B1): sin política vigente para el importe nada cambia; no concede permisos ni reduce segregaciones.
 */
export const huellaGopAutorizar = (e: number, ent: number, op: { id: number; tipoEvento: string; monto: string; origenTipo: string; origenId: number | null }, accion: "GOP_CONTABILIZAR" | "GOP_REVERSO") => huellaContenido(accion, [e, ent, op.id, op.tipoEvento, op.monto, op.origenTipo, op.origenId]);
async function politicaGopTx(c: PoolConnection, e: number, ambito: AmbitoContable, op: { id: number; tipoEvento: string; monto: string; origenTipo: string; origenId: number | null }, accion: "GOP_CONTABILIZAR" | "GOP_REVERSO", x: { autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const huella = huellaGopAutorizar(e, ambito.entidadId, op, accion), importe = new Decimal(op.monto);
  const ctx = (primario: number | null) => ({ primario, preparadorId: ambito.usuarioId, huella, extras: x.autorizacionesAdicionales });
  try { return await exigirPoliticaTx(c, e, ambito.entidadId, accion, importe, ctx(null)); }
  catch (er) {
    if ((er as { codigo?: string }).codigo !== "POLITICA_REQUIERE_AUTORIZACION_CONTENIDO") throw er;
    const id = Number(x.autorizacionId); if (!Number.isSafeInteger(id) || id < 1) throw er;
    const por = await consumirAutorizacionTx(c, e, ambito.entidadId, id, accion, huella, ambito.usuarioId);
    return exigirPoliticaTx(c, e, ambito.entidadId, accion, importe, ctx(por));
  }
}
export async function huellaGopParaAutorizar(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; accion?: unknown }) {
  const id = entero(x.operacionId, "operacionId"), accion = x.accion === "GOP_REVERSO" ? "GOP_REVERSO" : x.accion === "GOP_CONTABILIZAR" ? "GOP_CONTABILIZAR" : null; if (!accion) throw err("Acción a autorizar inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c); const { op } = await operacionBloqueada(c, empresaId, ambito.entidadId, id); return { huella: huellaGopAutorizar(empresaId, ambito.entidadId, op, accion) }; });
}

/** Autorización INDEPENDIENTE: quien solicitó no autoriza (B1 de aprobación). Rechazar es terminal. */
export async function autorizarOperacionGopLab(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; decision?: unknown; motivo?: unknown }) {
  const id = entero(x.operacionId, "operacionId"), decision = x.decision === "RECHAZAR" ? "RECHAZAR" : x.decision === "AUTORIZAR" ? "AUTORIZAR" : null; if (!decision) throw err("Decisión inválida (AUTORIZAR o RECHAZAR).", "CAMPO_INVALIDO", 400);
  const motivo = decision === "RECHAZAR" ? texto(x.motivo, "Motivo", 300, 5) : null;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const { op } = await operacionBloqueada(c, empresaId, ambito.entidadId, id);
    if (decision === "AUTORIZAR" ? op.estado !== "SOLICITADA" : !["SOLICITADA", "AUTORIZADA", "EVENTO_CONFIRMADO"].includes(op.estado)) throw err(`La operación está ${op.estado}.`, "ESTADO_INVALIDO");
    if (op.solicitadoPor === ambito.usuarioId) throw err("Quien solicita no autoriza (segregación).", "SEGREGACION_FUNCIONES", 403);
    // Rechazar libera el documento de origen para volver a solicitarse (p. ej. tras un cambio de versión); lo contabilizado o reversado nunca se libera.
    await c.execute("UPDATE cont_gop_operacion_lab SET estado=?, autorizado_por=?, autorizado_en=NOW(3), origen_clave=IF(?='RECHAZAR', NULL, origen_clave) WHERE empresa_id=? AND entidad_id=? AND id=?", [decision === "AUTORIZAR" ? "AUTORIZADA" : "RECHAZADA", ambito.usuarioId, decision, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "OPERACION", id, decision, ambito.usuarioId, { motivo });
    return { operacionId: id, estado: decision === "AUTORIZAR" ? "AUTORIZADA" : "RECHAZADA" };
  });
}

/** El usuario CONFIRMA que el evento económico (momento configurado) ocurrió y su fecha. No se presume por la solicitud. */
export async function confirmarEventoGopLab(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; fechaEvento?: unknown }) {
  const id = entero(x.operacionId, "operacionId"), f = fecha(x.fechaEvento, "Fecha del evento", true)!;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const { op, cfg } = await operacionBloqueada(c, empresaId, ambito.entidadId, id);
    if (op.estado === "EVENTO_CONFIRMADO" && op.fechaEvento === f) return { operacionId: id, estado: op.estado, repetido: true };
    if (cfg.requiereAutorizacion ? op.estado !== "AUTORIZADA" : !["SOLICITADA", "AUTORIZADA"].includes(op.estado)) throw err(cfg.requiereAutorizacion && op.estado === "SOLICITADA" ? "La operación requiere autorización antes de confirmar el evento económico." : `La operación está ${op.estado}.`, "ESTADO_INVALIDO");
    if (cfg.estado !== "HABILITADA") throw err("La configuración está deshabilitada.", "CONFIG_DESHABILITADA");
    if ((cfg.vigenteDesde && f < cfg.vigenteDesde) || (cfg.vigenteHasta && f > cfg.vigenteHasta)) throw err("La fecha del evento está fuera de la vigencia de la configuración.", "FUERA_DE_VIGENCIA");
    await c.execute("UPDATE cont_gop_operacion_lab SET estado='EVENTO_CONFIRMADO', fecha_evento=?, evento_confirmado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [f, ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "OPERACION", id, "CONFIRMAR_EVENTO", ambito.usuarioId, { fecha: f, momento: cfg.momento });
    return { operacionId: id, estado: "EVENTO_CONFIRMADO", repetido: false };
  });
}

export async function contabilizarOperacionGopLab(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = entero(x.operacionId, "operacionId");
  return conTx(async c => {
    await labTx(c);
    // Orden de bloqueos común con CxP: factura → operación → ámbito (evita interbloqueos entre ambos escritores).
    const [pre] = await c.query<RowDataPacket[]>("SELECT factura_cxp_id FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (pre[0]?.factura_cxp_id != null) await c.query("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, Number(pre[0].factura_cxp_id)]);
    const { op, cfg } = await operacionBloqueada(c, empresaId, ambito.entidadId, id);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (op.estado === "CONTABILIZADA") return { operacionId: id, eventoId: op.eventoId!, asientoId: op.asientoId!, reutilizado: true };
    if (op.estado !== "EVENTO_CONFIRMADO" || !op.fechaEvento) throw err(`Solo un evento económico CONFIRMADO se contabiliza (estado: ${op.estado}).`, "NO_ES_HECHO_ECONOMICO");
    if (cfg.estado !== "HABILITADA") throw err("La configuración está deshabilitada.", "CONFIG_DESHABILITADA");
    // Regla ↔ versión: la operación se contabiliza SOLO con la regla de la versión autorizada con que fue aceptada y que sigue vigente.
    const [hb] = await c.query<RowDataPacket[]>("SELECT habilitada FROM cont_op_habilitadas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=?", [empresaId, ambito.entidadId, op.tipoEvento]);
    if (op.tipoEvento !== cfg.tipoEvento || !hb[0] || Number(hb[0].habilitada) !== 1) throw err("La configuración cambió de versión desde que se aceptó la operación: registra la operación de nuevo bajo la versión vigente.", "CONFIG_VERSION_OBSOLETA");
    if (op.origenTipo !== "SINTETICO") {   // el documento de origen debe seguir vigente y con el mismo importe
      let o; try { o = await resolverOrigenTx(c, empresaId, cfg.modulo, op.origenTipo, op.origenId); } catch (e) { if (e instanceof ErrorOrigen) throw err(e.message, e.codigo, e.status); throw e; }
      if (!o || o.monto !== op.monto) throw err("El documento de origen cambió de importe desde que se registró la operación.", "ORIGEN_CAMBIO");
    }
    if (op.facturaCxpId != null) {   // control de duplicidad con Compras/CxP: la factura declarada ya tiene obligación vigente → este gasto ya está reconocido
      const [ev] = await c.query<RowDataPacket[]>("SELECT e.id FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='CXP_FACTURA' AND e.origen_id=? AND e.tipo_evento LIKE 'CXP_OBLIGACION%' AND e.reverso_de_id IS NULL AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id) LIMIT 1 LOCK IN SHARE MODE", [empresaId, ambito.entidadId, op.facturaCxpId]);   // lectura con bloqueo: ve lo ya confirmado por CxP aunque la transacción tenga instantánea previa
      if (ev[0]) throw err("La factura CxP declarada ya está contabilizada: contabilizar este gasto duplicaría el reconocimiento.", "DUPLICA_COMPRAS_CXP");
    }
    await politicaGopTx(c, empresaId, ambito, op, "GOP_CONTABILIZAR", x);   // política de autorización configurable: solo añade requisitos
    const r = await postearHechoTx(c, empresaId, ambito, { tipoEvento: op.tipoEvento, origenTipo: ORIGEN_GOP, origenId: op.id, hecho: { fecha: op.fechaEvento, importes: { MONTO: op.monto }, entidadFuente: ambito.entidadId, referencia: `${cfg.codigo} v${op.configVersion} ${op.origenRef}` }, centroId: cfg.centroId });
    await c.execute("UPDATE cont_gop_operacion_lab SET estado='CONTABILIZADA', evento_id=?, asiento_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [r.eventoId, r.asientoId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "OPERACION", id, "CONTABILIZAR", ambito.usuarioId, { eventoId: r.eventoId, asientoId: r.asientoId });
    return { operacionId: id, eventoId: r.eventoId, asientoId: r.asientoId, reutilizado: r.reutilizado };
  });
}

export async function reversarOperacionGopLab(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; fecha?: unknown; motivo?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = entero(x.operacionId, "operacionId"), f = fecha(x.fecha, "Fecha del reverso", true)!, motivo = texto(x.motivo, "Motivo", 300, 5);
  return conTx(async c => {
    await labTx(c);
    const { op } = await operacionBloqueada(c, empresaId, ambito.entidadId, id);
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    if (op.estado === "REVERSADA") return { operacionId: id, reversoEventoId: op.reversoEventoId!, repetido: true };
    if (op.estado !== "CONTABILIZADA" || op.eventoId == null) throw err("Solo una operación contabilizada se reversa.", "OPERACION_NO_CONTABILIZADA");
    await politicaGopTx(c, empresaId, ambito, op, "GOP_REVERSO", x);
    const r = await reversarEventoTx(c, empresaId, `u${ambito.usuarioId}`, ambito, { eventoId: op.eventoId, fecha: f, motivo });
    const [lo] = await c.query<RowDataPacket[]>("SELECT id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, op.asientoId]);
    const [lr] = await c.query<RowDataPacket[]>("SELECT id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, r.asientoId]);
    for (let i = 0; i < lo.length && i < lr.length; i++) { const [as] = await c.query<RowDataPacket[]>("SELECT centro_id, monto FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id=?", [empresaId, ambito.entidadId, lo[i].id]); for (const a of as) await c.query("INSERT INTO cont_cc_asignaciones (empresa_id, entidad_id, detalle_id, centro_id, monto, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, lr[i].id, a.centro_id, a.monto, ambito.usuarioId]); }
    await c.execute("UPDATE cont_gop_operacion_lab SET estado='REVERSADA', reverso_evento_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [r.eventoId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "OPERACION", id, "REVERSAR", ambito.usuarioId, { motivo, fecha: f });
    return { operacionId: id, reversoEventoId: r.eventoId, repetido: false };
  });
}

/** Listado con conciliación contra el Mayor: Σ de operaciones CONTABILIZADAS (vigentes) = Σ del asiento de cada evento. */
export async function listarGopLab(empresaId: number, ambito: AmbitoContable, filtro: { estado?: string; configId?: number; page?: number; pageSize?: number } = {}) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [g] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_gop_config_lab WHERE empresa_id=? AND entidad_id=? ORDER BY codigo`, [empresaId, ambito.entidadId]);
    const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [empresaId, ambito.entidadId];
    if (filtro.estado) { w.push("estado=?"); p.push(filtro.estado); } if (filtro.configId) { w.push("config_id=?"); p.push(filtro.configId); }
    // R08: paginación con total exacto (tamaño acotado); los totales de conciliación NO dependen de la página.
    const pageSize = Math.min(Math.max(1, Number(filtro.pageSize) || 100), 500), page = Math.max(1, Number(filtro.page) || 1);
    const [cnt] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM cont_gop_operacion_lab WHERE ${w.join(" AND ")}`, p);
    const [o] = await c.query<RowDataPacket[]>(`SELECT ${OP_COLS} FROM cont_gop_operacion_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT ? OFFSET ?`, [...p, pageSize, (page - 1) * pageSize]);
    const [h] = await c.query<RowDataPacket[]>("SELECT ref_tipo, ref_id, accion, usuario_id, detalle, creado_en FROM cont_gop_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 300", [empresaId, ambito.entidadId]);
    const [t] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(CASE WHEN estado='CONTABILIZADA' THEN monto END),0) AS CHAR) contab, CAST(COALESCE(SUM(CASE WHEN estado='REVERSADA' THEN monto END),0) AS CHAR) revers FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const [m] = await c.query<RowDataPacket[]>(`SELECT CAST(COALESCE(SUM(d.debe),0) AS CHAR) debe FROM cont_gop_operacion_lab o JOIN cont_eventos e ON e.empresa_id=o.empresa_id AND e.entidad_id=o.entidad_id AND e.id=o.evento_id
      JOIN cont_asiento_detalle d ON d.empresa_id=e.empresa_id AND d.entidad_id=e.entidad_id AND d.asiento_id=e.asiento_id WHERE o.empresa_id=? AND o.entidad_id=? AND o.estado='CONTABILIZADA'`, [empresaId, ambito.entidadId]);
    return { entidadId: ambito.entidadId, aviso: "Laboratorio: configuraciones y operaciones SINTÉTICAS. No determina qué gastos reales se contabilizan ni reemplaza la política de Contabilidad.", configuraciones: g.map(mapaConfig), operaciones: o.map(mapaOp), paginacion: { page, pageSize, total: Number(cnt[0].n) },
      historial: h.map(x => ({ refTipo: String(x.ref_tipo), refId: Number(x.ref_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), detalle: x.detalle == null ? null : String(x.detalle), creadoEn: String(x.creado_en) })),
      conciliacion: { contabilizado: String(t[0].contab), mayorDebe: String(m[0].debe), coincide: Number(t[0].contab) === Number(m[0].debe) } };
  });
}
