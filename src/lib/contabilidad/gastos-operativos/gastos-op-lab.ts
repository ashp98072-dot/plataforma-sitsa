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
import { normalizarFacturaCompra } from "@/lib/compras/factura-compra";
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
const OP_COLS = "id, config_id, config_version, origen_tipo, origen_id, tipo_evento, origen_ref, descripcion, CAST(monto AS CHAR) monto, estado, DATE_FORMAT(fecha_evento,'%Y-%m-%d') fecha_evento, solicitado_por, autorizado_por, evento_confirmado_por, factura_cxp_id, evento_id, asiento_id, reverso_evento_id, asociacion_id";
const mapaOp = (x: RowDataPacket) => ({ id: Number(x.id), configId: Number(x.config_id), configVersion: Number(x.config_version), origenTipo: String(x.origen_tipo), origenId: x.origen_id == null ? null : Number(x.origen_id), tipoEvento: String(x.tipo_evento), origenRef: String(x.origen_ref), descripcion: String(x.descripcion), monto: String(x.monto), estado: String(x.estado), fechaEvento: x.fecha_evento ?? null, solicitadoPor: Number(x.solicitado_por), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por), eventoConfirmadoPor: x.evento_confirmado_por == null ? null : Number(x.evento_confirmado_por), facturaCxpId: x.factura_cxp_id == null ? null : Number(x.factura_cxp_id), eventoId: x.evento_id == null ? null : Number(x.evento_id), asientoId: x.asiento_id == null ? null : Number(x.asiento_id), reversoEventoId: x.reverso_evento_id == null ? null : Number(x.reverso_evento_id), asociacionId: x.asociacion_id == null ? null : Number(x.asociacion_id) });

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
    // P0-A (CIERRE-05): el documento de origen debe PERTENECER a la entidad fiscal: asociación explícita, autorizada y persistida (los módulos operativos no registran entidad fiscal).
    const asoc = origen ? await exigirAsociacionTx(c, empresaId, ambito.entidadId, origenTipo, origenId!, origen.monto) : null;
    const monto = asoc ? asoc.monto : importe2(x.monto, "Monto");
    if (asoc && x.monto != null && x.monto !== "" && importe2(x.monto, "Monto") !== asoc.monto) throw err(`El monto indicado no coincide con el asignado a esta entidad (${asoc.monto}).`, "MONTO_NO_COINCIDE");
    const h = huella({ configId, origenTipo, origenId, ref, desc, monto, cxp, asociacion: asoc?.id ?? null });
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { operacionId: Number(pv[0].id), repetido: true }; }
    if (cfg.estado !== "HABILITADA") throw err("La configuración está deshabilitada: la operación no se acepta.", "CONFIG_DESHABILITADA");
    if (cxp != null) { const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, cxp]); if (!f[0]) throw err("La factura CxP declarada no existe en esta entidad.", "FACTURA_CXP_NO_ENCONTRADA", 404); }
    try {
      const [r] = await c.execute("INSERT INTO cont_gop_operacion_lab (empresa_id, entidad_id, config_id, config_version, origen_tipo, origen_id, origen_clave, tipo_evento, origen_ref, descripcion, monto, factura_cxp_id, solicitado_por, clave, huella, asociacion_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, configId, cfg.version, origenTipo, origenId, (asoc?.parcial ? `${origenTipo}:${origenId}@E${ambito.entidadId}` : `${origenTipo}:${origenId ?? ref}`).slice(0, 90), cfg.tipoEvento, ref, desc, monto, cxp, ambito.usuarioId, cl, h, asoc?.id ?? null]);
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
  // Vínculo NO declarado: un requerimiento de Compras ya contabilizado como gasto cuyas líneas coinciden con esta factura (proveedor + serie + número) bloquea la obligación.
  const [ops] = await c.query<RowDataPacket[]>("SELECT id, origen_id FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo='COMPRAS_REQ' AND estado='CONTABILIZADA' LOCK IN SHARE MODE", [empresaId, entidadId])
    .catch(e => { if (["ER_NO_SUCH_TABLE"].includes((e as { code?: string }).code ?? "")) return [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]; throw e; });
  for (const r of ops) if ((await facturasCxpCoincidentesTx(c, empresaId, entidadId, Number(r.origen_id))).includes(facturaId)) throw err(`La factura coincide con el requerimiento de compras ${r.origen_id} ya contabilizado como gasto operativo (vínculo no declarado): contabilizar la obligación duplicaría el reconocimiento.`, "DUPLICA_GASTO_OPERATIVO");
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
    await exigirEvidenciaEjecucionTx(c, empresaId, ambito.entidadId, op, cfg.momento);   // autorizado ≠ devengado: fondos y requerimientos exigen evidencia de ejecución/liquidación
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
      const asoc = await exigirAsociacionTx(c, empresaId, ambito.entidadId, op.origenTipo, op.origenId!, o!.monto);   // la asociación sigue autorizada y la distribución sigue siendo coherente
      if (!o || asoc.id !== op.asociacionId || asoc.monto !== op.monto) throw err("El documento de origen o su asociación a la entidad cambió desde que se registró la operación.", "ORIGEN_CAMBIO");
    }
    // Doble reconocimiento con CxP: una factura que coincide con el documento de origen y NO fue declarada bloquea (pendiente de vínculo explícito); si no es inequívoca también.
    if (op.origenTipo === "COMPRAS_REQ") {
      const cand = await facturasCxpCoincidentesTx(c, empresaId, ambito.entidadId, op.origenId!);
      if (cand.length && (op.facturaCxpId == null || cand.some(f => f !== op.facturaCxpId))) throw err(cand.length > 1 ? "El requerimiento coincide con varias facturas CxP: el vínculo no es inequívoco, la operación queda pendiente hasta declararlo." : `El requerimiento coincide con la factura CxP ${cand[0]} que no fue declarada: declárala o anula una de las dos (un solo reconocimiento).`, cand.length > 1 ? "VINCULO_CXP_AMBIGUO" : "FACTURA_CXP_NO_DECLARADA");
    }
    if (op.origenTipo === "TMS_FONDO" && op.origenId != null) await exigirSinFondoLiquidacionTx(c, empresaId, ambito.entidadId, op.origenId);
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
    const [asocs] = await c.query<RowDataPacket[]>("SELECT id, entidad_id, origen_tipo, origen_id, CAST(monto_asignado AS CHAR) monto_asignado, estado, propuesto_por, autorizado_por FROM cont_gop_origen_entidad_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 100", [empresaId, ambito.entidadId]);
    const asociaciones = asocs.map(x => ({ ...mapaAsoc(x), origenTipo: String(x.origen_tipo), origenId: Number(x.origen_id) }));
    return { entidadId: ambito.entidadId, aviso: "Laboratorio: configuraciones y operaciones SINTÉTICAS. No determina qué gastos reales se contabilizan ni reemplaza la política de Contabilidad.", configuraciones: g.map(mapaConfig), asociaciones, operaciones: o.map(mapaOp), paginacion: { page, pageSize, total: Number(cnt[0].n) },
      historial: h.map(x => ({ refTipo: String(x.ref_tipo), refId: Number(x.ref_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), detalle: x.detalle == null ? null : String(x.detalle), creadoEn: String(x.creado_en) })),
      conciliacion: { contabilizado: String(t[0].contab), mayorDebe: String(m[0].debe), coincide: Number(t[0].contab) === Number(m[0].debe) } };
  });
}


// ───────────────────────── MIL-ACEL-CIERRE-05 P0-A: pertenencia a la entidad fiscal, evidencia de ejecución y vínculo CxP no declarado ─────────────────────────
const MODULO_DE_ORIGEN: Record<string, string> = { TMS_GASTO: "TMS", TMS_FONDO: "TMS", FLOTA_SERVICIO: "FLOTA", COMPRAS_REQ: "COMPRAS", RECICLAJE_LOTE: "RECICLAJE", TARIMAS_ORDEN: "TARIMAS" };
/** Orígenes cuya sola AUTORIZACIÓN no es un hecho económico devengado: exigen evidencia de ejecución/liquidación. */
export const ORIGENES_AUTORIZACION_SOLA = ["TMS_FONDO", "COMPRAS_REQ"] as const;

async function resolverAsociacionesTx(c: PoolConnection, empresaId: number, origenTipo: string, origenId: number) {
  const [a] = await c.query<RowDataPacket[]>("SELECT id, entidad_id, CAST(monto_asignado AS CHAR) monto_asignado, estado, propuesto_por FROM cont_gop_origen_entidad_lab WHERE empresa_id=? AND origen_tipo=? AND origen_id=? ORDER BY id FOR UPDATE", [empresaId, origenTipo, origenId]);
  return a;
}
const mapaAsoc = (x: RowDataPacket) => ({ id: Number(x.id), entidadId: Number(x.entidad_id), montoAsignado: x.monto_asignado == null ? null : String(x.monto_asignado), estado: String(x.estado), propuestoPor: Number(x.propuesto_por) });

/** La asociación AUTORIZADA de ESTA entidad con el documento: monto completo (única) o parte acreditada de una distribución. Bloquea las filas del origen (lectura consistente). */
export async function exigirAsociacionTx(c: PoolConnection, empresaId: number, entidadId: number, origenTipo: string, origenId: number, montoOrigen: string) {
  const todas = (await resolverAsociacionesTx(c, empresaId, origenTipo, origenId)).map(mapaAsoc), aut = todas.filter(a => a.estado === "AUTORIZADA"), mia = aut.find(a => a.entidadId === entidadId);
  if (!mia) throw err("El documento de origen no está asociado a esta entidad fiscal: se exige una asociación explícita y autorizada (los módulos operativos no registran entidad fiscal).", "ORIGEN_SIN_ASOCIACION_ENTIDAD");
  if (mia.montoAsignado == null) { if (aut.length !== 1) throw err("El documento tiene varias asociaciones autorizadas sin distribución acreditada.", "ORIGEN_EN_VARIAS_ENTIDADES"); return { id: mia.id, monto: montoOrigen, parcial: false }; }
  const suma = aut.reduce((t, a) => t.plus(a.montoAsignado ?? 0), new Decimal(0));
  if (aut.some(a => a.montoAsignado == null) || suma.gt(montoOrigen)) throw err("La distribución acreditada del documento excede su importe o mezcla partes con el total.", "DISTRIBUCION_INCOHERENTE");
  return { id: mia.id, monto: new Decimal(mia.montoAsignado).toFixed(2), parcial: true };
}

/** Propone asociar el documento de origen a la entidad fiscal activa (total o una parte de una distribución). No habilita nada hasta que otra persona la autorice. */
export async function proponerAsociacionOrigenGopLab(empresaId: number, ambito: AmbitoContable, x: { origenTipo?: unknown; origenId?: unknown; montoAsignado?: unknown }) {
  const tipo = String(x.origenTipo ?? ""), modulo = MODULO_DE_ORIGEN[tipo]; if (!modulo) throw err("Tipo de origen inválido.", "CAMPO_INVALIDO", 400);
  const origenId = entero(x.origenId, "origenId"), parte = x.montoAsignado == null || x.montoAsignado === "" ? null : importe2(x.montoAsignado, "Monto asignado");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    let o; try { o = await resolverOrigenTx(c, empresaId, modulo, tipo, origenId); } catch (e) { if (e instanceof ErrorOrigen) throw err(e.message, e.codigo, e.status); throw e; }
    if (parte != null && new Decimal(parte).gt(o!.monto)) throw err("El monto asignado excede el importe del documento.", "DISTRIBUCION_INCOHERENTE");
    const [ex] = await c.query<RowDataPacket[]>("SELECT id, estado FROM cont_gop_origen_entidad_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [empresaId, ambito.entidadId, tipo, origenId]);
    if (ex[0]) {   // una asociación rechazada o revocada puede proponerse de nuevo (queda en el historial); una vigente o propuesta no
      if (!["RECHAZADA", "REVOCADA"].includes(String(ex[0].estado))) throw err("Ya existe una asociación de este documento con esta entidad.", "ASOCIACION_DUPLICADA");
      await c.execute("UPDATE cont_gop_origen_entidad_lab SET estado='PROPUESTA', monto_asignado=?, propuesto_por=?, autorizado_por=NULL, autorizado_en=NULL, motivo=NULL WHERE id=?", [parte, ambito.usuarioId, ex[0].id]);
      await hist(c, empresaId, ambito.entidadId, "ORIGEN", Number(ex[0].id), "PROPONER", ambito.usuarioId, { tipo, origenId, parte, reproposicion: true });
      return { asociacionId: Number(ex[0].id), estado: "PROPUESTA" };
    }
    try {
      const [r] = await c.execute("INSERT INTO cont_gop_origen_entidad_lab (empresa_id, entidad_id, origen_tipo, origen_id, monto_asignado, propuesto_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, origenId, parte, ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "ORIGEN", id, "PROPONER", ambito.usuarioId, { tipo, origenId, parte });
      return { asociacionId: id, estado: "PROPUESTA" };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe una asociación de este documento con esta entidad.", "ASOCIACION_DUPLICADA"); throw e; }
  });
}

/** Autorización INDEPENDIENTE de la asociación (B1 de aprobación; quien la propuso no la autoriza). Impide que el mismo documento pertenezca a dos entidades sin distribución acreditada. */
export async function resolverAsociacionOrigenGopLab(empresaId: number, ambito: AmbitoContable, x: { asociacionId?: unknown; decision?: unknown; motivo?: unknown }) {
  const id = entero(x.asociacionId, "asociacionId"), decision = x.decision === "RECHAZAR" ? "RECHAZAR" : x.decision === "AUTORIZAR" ? "AUTORIZAR" : x.decision === "REVOCAR" ? "REVOCAR" : null; if (!decision) throw err("Decisión inválida (AUTORIZAR, RECHAZAR o REVOCAR).", "CAMPO_INVALIDO", 400);
  const motivo = decision === "AUTORIZAR" ? null : texto(x.motivo, "Motivo", 300, 5);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [p] = await c.query<RowDataPacket[]>("SELECT origen_tipo, origen_id FROM cont_gop_origen_entidad_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (!p[0]) throw err("Asociación no encontrada en esta entidad.", "ASOCIACION_NO_ENCONTRADA", 404);
    const tipo = String(p[0].origen_tipo), origenId = Number(p[0].origen_id);
    const todas = (await resolverAsociacionesTx(c, empresaId, tipo, origenId)).map(mapaAsoc), esta = todas.find(a => a.id === id)!;
    if (decision === "REVOCAR") {
      if (esta.estado !== "AUTORIZADA") throw err(`La asociación está ${esta.estado}.`, "ESTADO_INVALIDO");
      const [u] = await c.query<RowDataPacket[]>("SELECT id FROM cont_gop_operacion_lab WHERE empresa_id=? AND entidad_id=? AND asociacion_id=? AND estado NOT IN ('RECHAZADA','REVERSADA') LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, id]);
      if (u[0]) throw err("Hay operaciones vigentes que usan la asociación: recházalas o reviértelas antes de revocarla.", "ASOCIACION_EN_USO");
    } else {
      if (esta.estado !== "PROPUESTA") throw err(`La asociación está ${esta.estado}.`, "ESTADO_INVALIDO");
      if (esta.propuestoPor === ambito.usuarioId) throw err("Quien propone la asociación no la autoriza (segregación).", "SEGREGACION_FUNCIONES", 403);
      if (decision === "AUTORIZAR") {
        let o; try { o = await resolverOrigenTx(c, empresaId, MODULO_DE_ORIGEN[tipo], tipo, origenId); } catch (e) { if (e instanceof ErrorOrigen) throw err(e.message, e.codigo, e.status); throw e; }
        const otras = todas.filter(a => a.estado === "AUTORIZADA" && a.id !== id);
        if (esta.montoAsignado == null) { if (otras.length) throw err("El documento ya está asociado a otra entidad: pertenecer a dos entidades exige una distribución acreditada con importes.", "ORIGEN_EN_OTRA_ENTIDAD"); }
        else {
          if (otras.some(a => a.montoAsignado == null)) throw err("El documento ya está asociado por completo a otra entidad.", "ORIGEN_EN_OTRA_ENTIDAD");
          const suma = otras.reduce((t, a) => t.plus(a.montoAsignado ?? 0), new Decimal(esta.montoAsignado));
          if (suma.gt(o!.monto)) throw err("La distribución excede el importe del documento de origen.", "DISTRIBUCION_INCOHERENTE");
        }
      }
    }
    const nuevo = decision === "AUTORIZAR" ? "AUTORIZADA" : decision === "RECHAZAR" ? "RECHAZADA" : "REVOCADA";
    await c.execute("UPDATE cont_gop_origen_entidad_lab SET estado=?, autorizado_por=?, autorizado_en=NOW(3), motivo=? WHERE empresa_id=? AND entidad_id=? AND id=?", [nuevo, ambito.usuarioId, motivo, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "ORIGEN", id, decision, ambito.usuarioId, { motivo, tipo, origenId });
    return { asociacionId: id, estado: nuevo };
  });
}

export async function listarAsociacionesOrigenGopLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, entidad_id, origen_tipo, origen_id, CAST(monto_asignado AS CHAR) monto_asignado, estado, propuesto_por, autorizado_por FROM cont_gop_origen_entidad_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return { asociaciones: r.map(x => ({ ...mapaAsoc(x), origenTipo: String(x.origen_tipo), origenId: Number(x.origen_id), autorizadoPor: x.autorizado_por == null ? null : Number(x.autorizado_por) })) };
  });
}

export const DOCUMENTOS_EVIDENCIA = ["OC_RECIBIDA", "TMS_FONDO", "FDL_FONDO"] as const;
type DocEvid = { tipo: string; id: number };
const d2 = (v: unknown) => new Decimal(String(v ?? "0")).toDecimalPlaces(2).toFixed(2);

/** Documento económico verificable que ya existe en NOVALVION para el origen y el momento configurados (null si no hay uno acreditable). */
async function candidatoEvidenciaTx(c: PoolConnection, empresaId: number, entidadId: number, op: { origenTipo: string; origenId: number | null }, momento: string): Promise<DocEvid | null> {
  if (op.origenId == null) return null;
  if (op.origenTipo === "COMPRAS_REQ" && momento === "RECEPCION") {
    const [o] = await c.query<RowDataPacket[]>("SELECT id FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND requerimiento_id=? AND estado IN ('PARCIAL','RECIBIDA') ORDER BY id LIMIT 1", [empresaId, entidadId, op.origenId]);
    return o[0] ? { tipo: "OC_RECIBIDA", id: Number(o[0].id) } : null;
  }
  if (op.origenTipo === "TMS_FONDO" && (momento === "LIQUIDACION" || momento === "ENTREGA")) {
    const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? AND solicitud_id=? AND estado IN ('ENTREGADO','LIQUIDADO','LIQUIDADO_PENDIENTE_REINTEGRO') ORDER BY id LIMIT 1", [empresaId, entidadId, op.origenId]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
    if (f[0] && momento === "ENTREGA") return { tipo: "FDL_FONDO", id: Number(f[0].id) };
    if (momento === "LIQUIDACION") return { tipo: "TMS_FONDO", id: op.origenId };
  }
  return null;
}

/** Valida el documento de evidencia: identificador, estado, importe y pertenencia (empresa/entidad fiscal). Devuelve el importe acreditado por el documento. */
async function verificarDocumentoEvidenciaTx(c: PoolConnection, empresaId: number, entidadId: number, op: { origenTipo: string; origenId: number | null; monto: string }, momento: string, d: DocEvid, lock = "LOCK IN SHARE MODE"): Promise<string> {
  const malo = (m: string, k = "EVIDENCIA_DOCUMENTO_INVALIDO") => err(m, k);
  if (d.tipo === "OC_RECIBIDA") {
    if (op.origenTipo !== "COMPRAS_REQ" || momento !== "RECEPCION") throw malo("La recepción de compras solo evidencia un requerimiento de Compras en el momento RECEPCION.");
    const [o] = await c.query<RowDataPacket[]>("SELECT id, estado, requerimiento_id FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=? "+lock, [empresaId, entidadId, d.id]);
    if (!o[0]) throw err("La orden de compra no existe en esta entidad fiscal.", "EVIDENCIA_DOCUMENTO_NO_ENCONTRADO", 404);
    if (Number(o[0].requerimiento_id) !== op.origenId) throw malo("La orden de compra no pertenece al requerimiento de origen.");
    if (!["PARCIAL", "RECIBIDA"].includes(String(o[0].estado))) throw malo(`La orden está ${o[0].estado}: sin recepción no hay evidencia de ejecución.`);
    const [r] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(l.recibido*l.precio_unitario),0) AS CHAR) v, (SELECT COUNT(*) FROM cont_oc_recepcion_lab x WHERE x.oc_id=? AND x.empresa_id=? AND x.entidad_id=?) n FROM cont_oc_linea_lab l WHERE l.oc_id=? AND l.empresa_id=? AND l.entidad_id=? "+lock, [d.id, empresaId, entidadId, d.id, empresaId, entidadId]);
    if (!Number(r[0].n)) throw malo("La orden no tiene recepciones registradas.");
    const v = d2(r[0].v); if (new Decimal(v).lt(op.monto)) throw malo(`El importe recibido (${v}) no cubre el de la operación (${op.monto}).`, "EVIDENCIA_IMPORTE_INSUFICIENTE");
    return v;
  }
  if (d.tipo === "TMS_FONDO") {
    if (op.origenTipo !== "TMS_FONDO" || momento !== "LIQUIDACION" || d.id !== op.origenId) throw malo("El fondo de evidencia debe ser el propio fondo de origen en el momento LIQUIDACION.");
    const [f] = await c.query<RowDataPacket[]>("SELECT estado, liquidado_en, entidad_requirente_id, CAST(total AS CHAR) total FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=? "+lock, [empresaId, d.id]);
    if (!f[0]) throw err("El fondo no existe en esta empresa.", "EVIDENCIA_DOCUMENTO_NO_ENCONTRADO", 404);
    if (String(f[0].estado) !== "Liquidada" || !f[0].liquidado_en) throw err("El fondo no está liquidado: su autorización no es un gasto devengado.", "EVIDENCIA_EJECUCION_REQUERIDA");
    if (f[0].entidad_requirente_id != null && Number(f[0].entidad_requirente_id) !== entidadId) throw malo("El fondo pertenece a otra entidad fiscal.", "EVIDENCIA_OTRA_ENTIDAD");
    const v = d2(f[0].total); if (new Decimal(v).lt(op.monto)) throw malo(`El importe del fondo (${v}) no cubre el de la operación (${op.monto}).`, "EVIDENCIA_IMPORTE_INSUFICIENTE");
    return v;
  }
  if (d.tipo === "FDL_FONDO") {
    if (op.origenTipo !== "TMS_FONDO" || !["ENTREGA", "LIQUIDACION"].includes(momento)) throw malo("El fondo de Tesorería solo evidencia un fondo TMS en los momentos ENTREGA o LIQUIDACION.");
    const [f] = await c.query<RowDataPacket[]>("SELECT estado, solicitud_id, CAST(monto_entregado AS CHAR) ent, CAST(comprobado AS CHAR) comp FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? AND id=? "+lock, [empresaId, entidadId, d.id]);
    if (!f[0]) throw err("El fondo no existe en esta entidad fiscal.", "EVIDENCIA_DOCUMENTO_NO_ENCONTRADO", 404);
    if (Number(f[0].solicitud_id) !== op.origenId) throw malo("El fondo de Tesorería no corresponde a la solicitud de origen.");
    const ok = momento === "ENTREGA" ? ["ENTREGADO", "LIQUIDADO", "LIQUIDADO_PENDIENTE_REINTEGRO"] : ["LIQUIDADO", "LIQUIDADO_PENDIENTE_REINTEGRO"];
    if (!ok.includes(String(f[0].estado))) throw malo(`El fondo está ${f[0].estado}: no acredita ${momento.toLowerCase()}.`);
    const v = d2(momento === "ENTREGA" ? f[0].ent : f[0].comp); if (new Decimal(v).lt(op.monto)) throw malo(`El importe acreditado (${v}) no cubre el de la operación (${op.monto}).`, "EVIDENCIA_IMPORTE_INSUFICIENTE");
    return v;
  }
  throw malo("Tipo de documento de evidencia no soportado.", "CAMPO_INVALIDO");
}

/**
 * Registra la EVIDENCIA de ejecución/entrega/recepción/liquidación (insert-only). CIERRE-06: la evidencia es un DOCUMENTO ECONÓMICO VERIFICABLE de NOVALVION (documentoTipo + documentoId: recepción de Compras, fondo TMS liquidado
 * o fondo de Tesorería); se valida identificador, estado, importe y pertenencia fiscal. Una referencia textual NO sustituye al documento: si existe un documento acreditable se exige; si no puede acreditarse la operación queda PENDIENTE.
 */
export async function registrarEvidenciaGopLab(empresaId: number, ambito: AmbitoContable, x: { operacionId?: unknown; tipo?: unknown; referencia?: unknown; documentoTipo?: unknown; documentoId?: unknown }) {
  const id = entero(x.operacionId, "operacionId"), nota = x.referencia == null || x.referencia === "" ? null : texto(x.referencia, "Nota de la evidencia", 120, 3);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const { op, cfg } = await operacionBloqueada(c, empresaId, ambito.entidadId, id);
    const tipo = String(x.tipo ?? cfg.momento); if (tipo !== cfg.momento) throw err(`La evidencia debe corresponder al momento configurado (${cfg.momento}).`, "EVIDENCIA_NO_CORRESPONDE", 400);
    if (!["SOLICITADA", "AUTORIZADA", "EVENTO_CONFIRMADO"].includes(op.estado)) throw err(`La operación está ${op.estado}: no admite evidencia nueva.`, "ESTADO_INVALIDO");
    const dt = x.documentoTipo == null || x.documentoTipo === "" ? null : String(x.documentoTipo);
    if (dt == null) {
      const cand = await candidatoEvidenciaTx(c, empresaId, ambito.entidadId, op, tipo);
      if (cand) throw err(`Existe un documento verificable (${cand.tipo} #${cand.id}): la referencia textual no lo sustituye. Indica documentoTipo y documentoId.`, "EVIDENCIA_DOCUMENTO_VERIFICABLE_EXISTE");
      throw err("No hay un documento económico acreditable para este origen y momento: la operación queda PENDIENTE (no se acepta evidencia escrita a mano).", "EVIDENCIA_NO_ACREDITABLE");
    }
    if (!(DOCUMENTOS_EVIDENCIA as readonly string[]).includes(dt)) throw err("Tipo de documento de evidencia no soportado.", "CAMPO_INVALIDO", 400);
    const did = entero(x.documentoId, "documentoId");
    const [e] = await c.query<RowDataPacket[]>("SELECT doc_tipo, doc_id FROM cont_gop_evidencia_lab WHERE empresa_id=? AND entidad_id=? AND operacion_id=? AND tipo=? FOR UPDATE", [empresaId, ambito.entidadId, id, tipo]);
    if (e[0]) { if (e[0].doc_tipo === dt && Number(e[0].doc_id) === did) return { operacionId: id, tipo, repetido: true }; throw err("La operación ya tiene una evidencia distinta de este tipo (es inmutable).", "EVIDENCIA_EXISTENTE"); }
    const importe = await verificarDocumentoEvidenciaTx(c, empresaId, ambito.entidadId, op, tipo, { tipo: dt, id: did }, "FOR UPDATE");
    const [uso] = await c.query<RowDataPacket[]>("SELECT v.operacion_id FROM cont_gop_evidencia_lab v JOIN cont_gop_operacion_lab o ON o.id=v.operacion_id AND o.empresa_id=v.empresa_id WHERE v.empresa_id=? AND v.doc_tipo=? AND v.doc_id=? AND o.id<>? AND o.estado NOT IN ('RECHAZADA','REVERSADA') FOR UPDATE", [empresaId, dt, did, id]);
    if (uso[0]) throw err("Ese documento ya evidencia otra operación (un documento no se consume dos veces).", "EVIDENCIA_DOCUMENTO_EN_USO");
    await c.execute("INSERT INTO cont_gop_evidencia_lab (empresa_id, entidad_id, operacion_id, tipo, referencia, doc_tipo, doc_id, doc_importe, registrado_por) VALUES (?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, id, tipo, nota ?? `${dt} #${did}`, dt, did, importe, ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, "OPERACION", id, "EVIDENCIA", ambito.usuarioId, { tipo, documento: { tipo: dt, id: did, importe } });
    return { operacionId: id, tipo, repetido: false, documentoTipo: dt, documentoId: did, importe };
  });
}

async function exigirEvidenciaEjecucionTx(c: PoolConnection, empresaId: number, entidadId: number, op: { id: number; origenTipo: string; origenId: number | null; monto: string }, momento: string) {
  if (!(ORIGENES_AUTORIZACION_SOLA as readonly string[]).includes(op.origenTipo)) return;
  const [e] = await c.query<RowDataPacket[]>("SELECT doc_tipo, doc_id FROM cont_gop_evidencia_lab WHERE empresa_id=? AND entidad_id=? AND operacion_id=? AND tipo=? LIMIT 1 LOCK IN SHARE MODE", [empresaId, entidadId, op.id, momento]);
  if (!e[0] || e[0].doc_tipo == null) throw err(`Un ${op.origenTipo === "TMS_FONDO" ? "fondo autorizado" : "requerimiento autorizado"} no es un gasto devengado por su sola autorización: registra la evidencia documental de ${momento.toLowerCase()}.`, "EVIDENCIA_EJECUCION_REQUERIDA");
  // el documento se VUELVE a verificar al confirmar: si dejó de acreditar (fondo no liquidado, orden sin recepción, importe insuficiente) no hay devengo
  await verificarDocumentoEvidenciaTx(c, empresaId, entidadId, op, momento, { tipo: String(e[0].doc_tipo), id: Number(e[0].doc_id) });
}

/** Facturas CxP (no anuladas) de la entidad que coinciden con las líneas de un requerimiento de Compras por proveedor + serie + número normalizados. */
export async function facturasCxpCoincidentesTx(c: PoolConnection, empresaId: number, entidadId: number, requerimientoId: number): Promise<number[]> {
  const [ls] = await c.query<RowDataPacket[]>("SELECT proveedor_id, serie_factura, numero_factura FROM compras_requerimiento_lineas WHERE empresa_id=? AND requerimiento_id=? AND numero_factura IS NOT NULL AND numero_factura<>'' AND proveedor_id IS NOT NULL", [empresaId, requerimientoId]);
  const ids = new Set<number>();
  for (const l of ls) {
    const n = normalizarFacturaCompra(l.serie_factura == null ? null : String(l.serie_factura), String(l.numero_factura)); if (!n) continue;
    const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND proveedor_id=? AND serie_norm=? AND numero_norm=? AND estado_admin<>'ANULADA' LOCK IN SHARE MODE", [empresaId, entidadId, Number(l.proveedor_id), n.serie, n.numero]);
    for (const r of f) ids.add(Number(r.id));
  }
  // Vínculo INEQUÍVOCO (no por coincidencia de texto): la factura enlazada por la orden de compra del requerimiento (cont_oc_factura_lab) es la misma obligación.
  const [oc] = await c.query<RowDataPacket[]>("SELECT f.factura_id FROM cont_oc_factura_lab f JOIN cont_oc_lab o ON o.id=f.oc_id AND o.empresa_id=f.empresa_id AND o.entidad_id=f.entidad_id JOIN cxp_facturas x ON x.empresa_id=f.empresa_id AND x.entidad_id=f.entidad_id AND x.id=f.factura_id WHERE f.empresa_id=? AND f.entidad_id=? AND o.requerimiento_id=? AND x.estado_admin<>'ANULADA' LOCK IN SHARE MODE", [empresaId, entidadId, requerimientoId])
    .catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
  for (const r of oc) ids.add(Number(r.factura_id));
  return [...ids].sort((a, b) => a - b);
}

/** Duplicidad GOP ↔ fondos (Tesorería): un fondo TMS con entrega/liquidación vigente en el módulo de fondos NO se reconoce también como gasto operativo (y a la inversa en `solicitarEntregaFdlLab`). */
export async function exigirSinFondoLiquidacionTx(c: PoolConnection, empresaId: number, entidadId: number, solicitudId: number) {
  const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cont_fdl_lab WHERE empresa_id=? AND entidad_id=? AND solicitud_id=? AND estado<>'LIQUIDACION_REVERSADA' LIMIT 1 LOCK IN SHARE MODE", [empresaId, entidadId, solicitudId])
    .catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[]] as unknown as [RowDataPacket[]]; throw e; });
  if (f.length) throw err(`El fondo ya tiene un recorrido de entrega/liquidación por Tesorería (#${f[0].id}): reconocerlo también como gasto operativo duplicaría el registro.`, "DUPLICA_FONDO_LIQUIDACION");
}
