/**
 * Adaptadores de operaciones empresariales → motor contable (MIL-ACEL-10 §1–§3, laboratorio). REUTILIZA el motor consolidado (`contabilizarTx`/`reversarEventoTx`): no crea otro motor ni asientos propios.
 *  - Los importes y fechas se LEEN del documento en el servidor (nunca del cliente), con el documento bloqueado (FOR UPDATE).
 *  - Un hecho económico = un evento = un asiento (clave tipo+origen); reintento → mismo evento; hecho reversado → no se recontabiliza solo.
 *  - Un documento se atribuye a UNA entidad fiscal (cont_op_atribuciones); si la fuente trae entidad, debe coincidir con el ámbito.
 *  - Bloqueado fuera de laboratorio: sin regla APROBADA el motor rechaza (REGLA_INEXISTENTE); además cada tipo requiere habilitación por entidad.
 * Orden de bloqueos (MIL-ACEL-09): documento → empresa → entidad → autorización fiscal → atribución → reglas/roles → período → cuentas/asiento/evento → centro de costo.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, enConexion, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { MotorContableError, MONEDA_LIBRO, asignarRolMotorTx, contabilizarTx, definirReglaTx, reversarEventoTx, type EstadoRegla } from "@/lib/contabilidad/motor";
import { claveEventoGeneral, ROLES_MOTOR } from "@/lib/contabilidad/evento-snapshot";
import { CATALOGO, SEMILLAS_REGLAS, TIPOS_OPERACION } from "./catalogo";
import { aplicacionesVigentesTx, lineasDeFacturaTx, obligacionDeFacturaTx, ORIGEN_FACTURA_CXP, ORIGEN_NOTA_CREDITO_CXP } from "./vinculos-compra";

export class ErrorOperaciones extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export type Hecho = { fecha: string; importes: Record<string, string>; entidadFuente: number | null; referencia: string };
export type Resultado = { eventoId: number; asientoId: number; reutilizado: boolean; tipoEvento: string; origenTipo: string; origenId: number; centroId: number | null };
const usuarioTxt = (a: AmbitoContable) => `u${a.usuarioId}`;
const idv = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw new ErrorOperaciones(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
export const importe2 = (v: unknown, campo: string): string => {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) throw new ErrorOperaciones(`${campo}: importe inválido.`, "IMPORTE_INVALIDO", 409);
  const dec = m[2] ?? "";
  if (/[1-9]/.test(dec.slice(2))) throw new ErrorOperaciones(`${campo}: tiene más de 2 decimales significativos y no hay política de redondeo aprobada.`, "REDONDEO_NO_DEFINIDO", 409);
  const r = `${m[1]}.${(dec + "00").slice(0, 2)}`;
  if (!/[1-9]/.test(r.replace(".", ""))) throw new ErrorOperaciones(`${campo}: el importe debe ser mayor que cero.`, "IMPORTE_INVALIDO", 409);
  return r;
};
const falta = (msg: string, cod: string, st = 409): never => { throw new ErrorOperaciones(msg, cod, st); };

/** Lectores por tipo de evento: leen el documento CON BLOQUEO y devuelven el hecho económico o rechazan si el estado no lo es. */
type Lector = (c: PoolConnection, empresaId: number, id: number) => Promise<Hecho>;
export const LECTORES: Record<string, Lector> = {
  async OP_FONDO_LIQUIDADO(c, e, id) {
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, total, entidad_requirente_id ent, DATE_FORMAT(liquidado_en,'%Y-%m-%d') f, codigo FROM tms_solicitudes_fondo WHERE empresa_id=? AND id=? FOR UPDATE", [e, id]);
    if (!r.length) falta("Solicitud de fondos no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (r[0].estado !== "Liquidada" || !r[0].f) falta(`La solicitud está ${r[0].estado}: solo una solicitud Liquidada es un hecho económico.`, "NO_ES_HECHO_ECONOMICO");
    return { fecha: String(r[0].f), importes: { MONTO: importe2(String(r[0].total), "Total") }, entidadFuente: r[0].ent == null ? null : Number(r[0].ent), referencia: String(r[0].codigo) };
  },
  async OP_VIATICO_LIQUIDADO(c, e, id) {
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, monto_asignado, DATE_FORMAT(liquidado_en,'%Y-%m-%d') f, plan_id FROM tms_viaticos WHERE empresa_id=? AND id=? FOR UPDATE", [e, id]);
    if (!r.length) falta("Viático no encontrado.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (r[0].estado !== "LIQUIDADO" || !r[0].f) falta(`El viático está ${r[0].estado}: solo LIQUIDADO es un hecho económico (la entrega de efectivo la registra Tesorería).`, "NO_ES_HECHO_ECONOMICO");
    return { fecha: String(r[0].f), importes: { MONTO: importe2(String(r[0].monto_asignado), "Monto") }, entidadFuente: null, referencia: `viático plan ${r[0].plan_id}` };
  },
  async OP_VIATICO_REQ_LIQUIDADO(c, e, id) {
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, total, DATE_FORMAT(liquidado_en,'%Y-%m-%d') f, codigo FROM tms_viatico_requerimientos WHERE empresa_id=? AND id=? FOR UPDATE", [e, id]);
    if (!r.length) falta("Requerimiento de viáticos no encontrado.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (r[0].estado !== "LIQUIDADO" || !r[0].f) falta(`El requerimiento está ${r[0].estado}: solo LIQUIDADO es un hecho económico.`, "NO_ES_HECHO_ECONOMICO");
    return { fecha: String(r[0].f), importes: { MONTO: importe2(String(r[0].total), "Total") }, entidadFuente: null, referencia: String(r[0].codigo) };
  },
  async OP_CANECA_RECEPCION(c, e, id) {
    const [r] = await c.query<RowDataPacket[]>("SELECT estado, DATE_FORMAT(confirmado_en,'%Y-%m-%d') f FROM canecas_recepciones WHERE empresa_id=? AND id=? FOR UPDATE", [e, id]);
    if (!r.length) falta("Recepción de canecas no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (r[0].estado !== "CONFIRMADA") falta("Solo una recepción CONFIRMADA es un hecho económico.", "NO_ES_HECHO_ECONOMICO");
    const [k] = await c.query<RowDataPacket[]>("SELECT cantidad_inicial q, costo_unitario_centavos cu, moneda m FROM canecas_capas_costo WHERE empresa_id=? AND recepcion_id=? FOR UPDATE", [e, id]);
    if (!k.length || k.some(x => x.cu == null || x.m == null)) falta("La recepción no tiene costo definido en todas sus capas: no se estima ni se contabiliza.", "COSTO_NO_DEFINIDO");
    if (k.some(x => x.m !== MONEDA_LIBRO)) falta("Hay capas de costo en otra moneda.", "MONEDA_NO_SOPORTADA");
    const cent = k.reduce((s, x) => s + BigInt(String(x.cu)) * BigInt(Number(x.q)), BigInt(0));
    if (cent <= BigInt(0)) falta("El costo total de la recepción es cero.", "IMPORTE_INVALIDO");
    return { fecha: String(r[0].f), importes: { MONTO: `${cent / BigInt(100)}.${String(cent % BigInt(100)).padStart(2, "0")}` }, entidadFuente: null, referencia: `recepción canecas ${id}` };
  },
  async OP_CANECA_VENTA_COSTO(c, e, id) {
    const [r] = await c.query<RowDataPacket[]>("SELECT cantidad, CAST(costo_centavos AS CHAR) costo, moneda, reversado_en, DATE_FORMAT(creado_en,'%Y-%m-%d') f, documento FROM canecas_salidas_fifo WHERE empresa_id=? AND id=? FOR UPDATE", [e, id]);
    if (!r.length) falta("Salida de canecas no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (r[0].reversado_en) falta("La salida está reversada: no es un hecho económico vigente.", "NO_ES_HECHO_ECONOMICO");
    if (r[0].moneda !== MONEDA_LIBRO) falta("La salida tiene costo en otra moneda.", "MONEDA_NO_SOPORTADA");
    const cent = BigInt(String(r[0].costo ?? "0")); if (cent <= BigInt(0)) falta("La salida no tiene costo definido: no se estima ni se contabiliza.", "COSTO_NO_DEFINIDO");
    // trazabilidad: el costo debe ser exactamente la suma de sus capas FIFO (cantidad × costo unitario) y la cantidad la de la salida
    const [k] = await c.query<RowDataPacket[]>("SELECT cantidad q, costo_unitario_centavos cu, moneda m FROM canecas_salidas_fifo_capas WHERE empresa_id=? AND salida_id=? FOR UPDATE", [e, id]);
    const sumaCapas = k.reduce((s, x) => s + BigInt(String(x.cu)) * BigInt(Number(x.q)), BigInt(0)), cantCapas = k.reduce((s, x) => s + Number(x.q), 0);
    if (!k.length || sumaCapas !== cent || cantCapas !== Number(r[0].cantidad) || k.some(x => x.m !== MONEDA_LIBRO)) falta("El costo de la salida no concilia con sus capas FIFO.", "COSTO_NO_CONCILIA_CAPAS");
    return { fecha: String(r[0].f), importes: { MONTO: `${cent / BigInt(100)}.${String(cent % BigInt(100)).padStart(2, "0")}` }, entidadFuente: null, referencia: `costo venta canecas salida ${id}` };
  },
  async OP_COMPRA_RECEPCION(c, e, id) {
    const [l] = await c.query<RowDataPacket[]>(`SELECT l.id, l.requerimiento_id req, l.total, r.estado, r.entidad_requirente_id ent FROM compras_requerimiento_lineas l
      JOIN compras_requerimientos r ON r.empresa_id=l.empresa_id AND r.id=l.requerimiento_id WHERE l.empresa_id=? AND l.id=? FOR UPDATE`, [e, id]);
    if (!l.length) falta("Línea de compra no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (l[0].estado !== "Autorizada") falta("La compra no está autorizada.", "NO_ES_HECHO_ECONOMICO");
    let rec: RowDataPacket[];
    try { [rec] = await c.query<RowDataPacket[]>("SELECT tipo, DATE_FORMAT(registrado_en,'%Y-%m-%d') f FROM mil04_eventos_lab WHERE empresa_id=? AND requerimiento_id=? AND linea_id=? ORDER BY id DESC LIMIT 1", [e, l[0].req, id]); }
    catch (x) { if ((x as { code?: string }).code === "ER_NO_SUCH_TABLE") return falta("La recepción de compras no está habilitada en esta base (solo laboratorio).", "RECEPCION_NO_DISPONIBLE"); throw x; }
    if (!rec.length) falta("La línea no tiene recepción registrada.", "SIN_RECEPCION");
    if (rec[0].tipo !== "BIEN_ACEPTADO") falta(`La última recepción es ${rec[0].tipo}: solo BIEN_ACEPTADO es hecho económico (servicios y rechazos sin política).`, "NO_ES_HECHO_ECONOMICO");
    return { fecha: String(rec[0].f), importes: { MONTO: importe2(String(l[0].total), "Total de la línea") }, entidadFuente: l[0].ent == null ? null : Number(l[0].ent), referencia: `compra línea ${id}` };
  },
};

/** Contabiliza un hecho ya leído, DENTRO de la transacción del llamador (que ya bloqueó el documento). Reutilizable por activos fijos. */
export async function postearHechoTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { tipoEvento: string; origenTipo: string; origenId: number; hecho: Hecho; centroId?: number | null; confirmarEntidad?: boolean }): Promise<Resultado> {
  await exigirGestionTx(c, empresaId, ambito, "gestion");
  const [h] = await c.query<RowDataPacket[]>("SELECT habilitada FROM cont_op_habilitadas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=?", [empresaId, ambito.entidadId, d.tipoEvento]);
  if (!h.length || Number(h[0].habilitada) !== 1) throw new ErrorOperaciones("Este tipo de operación no está habilitado para contabilizar en esta entidad.", "OPERACION_NO_HABILITADA");
  if (d.hecho.entidadFuente != null && d.hecho.entidadFuente !== ambito.entidadId) throw new ErrorOperaciones("El documento pertenece a otra entidad fiscal.", "ENTIDAD_DISTINTA");
  if (d.hecho.entidadFuente == null && !d.confirmarEntidad) throw new ErrorOperaciones("El documento no registra entidad fiscal: confirma explícitamente que se atribuye a esta entidad (decisión de negocio pendiente).", "ENTIDAD_NO_ATRIBUIDA");
  const [at] = await c.query<RowDataPacket[]>("SELECT entidad_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [empresaId, d.tipoEvento, d.origenTipo, d.origenId]);
  if (at.length) {
    if (Number(at[0].entidad_id) !== ambito.entidadId) throw new ErrorOperaciones("El documento ya se contabilizó en otra entidad fiscal.", "YA_ATRIBUIDA_OTRA_ENTIDAD");
    const [rv] = await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [empresaId, ambito.entidadId, at[0].evento_id]);
    if (rv.length) throw new ErrorOperaciones("El hecho ya fue reversado: no se recontabiliza automáticamente.", "OPERACION_REVERSADA");
  }
  const r = await contabilizarTx(c, empresaId, usuarioTxt(ambito), ambito, { tipo: d.tipoEvento, origen: { tipo: d.origenTipo, id: d.origenId }, fecha: d.hecho.fecha, moneda: MONEDA_LIBRO, importes: d.hecho.importes }, { laboratorio: true });
  let centroId: number | null = null;
  if (!r.reutilizado) {
    await c.query("INSERT INTO cont_op_atribuciones (empresa_id, tipo_evento, origen_tipo, origen_id, entidad_id, evento_id, centro_id, creado_por) VALUES (?,?,?,?,?,?,?,?)", [empresaId, d.tipoEvento, d.origenTipo, d.origenId, ambito.entidadId, r.eventoId, d.centroId ?? null, ambito.usuarioId]);
    if (d.centroId != null) { await asignarCentroTx(c, empresaId, ambito, r.asientoId, d.centroId); centroId = d.centroId; }
  } else if (at.length) centroId = at[0].centro_id == null ? null : Number((await c.query<RowDataPacket[]>("SELECT centro_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento=? AND origen_tipo=? AND origen_id=?", [empresaId, d.tipoEvento, d.origenTipo, d.origenId]))[0][0].centro_id);
  return { eventoId: r.eventoId, asientoId: r.asientoId, reutilizado: r.reutilizado, tipoEvento: d.tipoEvento, origenTipo: d.origenTipo, origenId: d.origenId, centroId };
}
/** Asigna al centro el 100 % de las líneas de RESULTADOS (ingreso/gasto) del asiento. Si no hay ninguna, rechaza (el centro no aplica a líneas patrimoniales). */
async function asignarCentroTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, asientoId: number, centroId: number) {
  const [ct] = await c.query<RowDataPacket[]>("SELECT activo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, centroId]);
  if (!ct.length) throw new ErrorOperaciones("Centro de costo no encontrado en esta entidad.", "CENTRO_NO_ENCONTRADO", 404);
  if (!Number(ct[0].activo)) throw new ErrorOperaciones("El centro de costo está inactivo.", "CENTRO_INACTIVO");
  const [ls] = await c.query<RowDataPacket[]>(`SELECT d.id, d.debe, d.haber FROM cont_asiento_detalle d JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id AND k.grupo IN ('INGRESO','GASTO')
    WHERE d.empresa_id=? AND d.entidad_id=? AND d.asiento_id=? ORDER BY d.id`, [empresaId, ambito.entidadId, asientoId]);
  if (!ls.length) throw new ErrorOperaciones("El centro de costo solo aplica a líneas de resultados (ingreso/gasto) y esta partida no tiene ninguna clasificada.", "CENTRO_SIN_LINEAS_RESULTADO");
  for (const l of ls) await c.query("INSERT INTO cont_cc_asignaciones (empresa_id, entidad_id, detalle_id, centro_id, monto, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, l.id, centroId, Number(l.debe) > 0 ? l.debe : l.haber, ambito.usuarioId]);
}

/** Contabiliza UN documento operativo: abre su transacción, bloquea el documento PRIMERO, lee el hecho y delega en el motor. */
export async function contabilizarOperacion(empresaId: number, ambito: AmbitoContable, d: { tipoEvento: unknown; origenId: unknown; centroId?: unknown; confirmarEntidad?: unknown }): Promise<Resultado> {
  const tipo = String(d.tipoEvento), p = CATALOGO.find(x => x.adaptador?.tipoEvento === tipo);
  if (!p || !LECTORES[tipo]) throw new ErrorOperaciones("Tipo de operación sin adaptador contable.", "TIPO_NO_SOPORTADO", 400);
  const origenId = idv(d.origenId, "Documento"), centroId = d.centroId == null || d.centroId === "" ? null : idv(d.centroId, "Centro de costo");
  return conTx(async c => {
    let hecho: Hecho;
    try { hecho = await LECTORES[tipo](c, empresaId, origenId); }
    catch (e) { if (e instanceof ErrorOperaciones) await exigirGestionTx(c, empresaId, ambito, "gestion"); throw e; }   // quien no está autorizado recibe 403, no el estado del documento (orden de bloqueos: documento → ámbito)
    return postearHechoTx(c, empresaId, ambito, { tipoEvento: tipo, origenTipo: p.adaptador!.origenTipo, origenId, hecho, centroId, confirmarEntidad: d.confirmarEntidad === true });
  });
}

/** Reverso del hecho contabilizado: contra-asiento exacto del motor + copia de las asignaciones a centros. Uno por evento. */
export async function reversarOperacion(empresaId: number, ambito: AmbitoContable, d: { tipoEvento: unknown; origenId: unknown; fecha: unknown; motivo: unknown }) {
  const tipo = String(d.tipoEvento), origenTipoCat = [...CATALOGO.map(x => x.adaptador).filter(Boolean)].find(a => a!.tipoEvento === tipo)?.origenTipo ?? (tipo.startsWith("OP_ACTIVO_BAJA") ? "ACTIVO" : tipo.startsWith("CXP_OBLIGACION") ? ORIGEN_FACTURA_CXP : tipo === "CXP_NOTA_CREDITO_DIRECTA" ? ORIGEN_NOTA_CREDITO_CXP : null);
  if (!origenTipoCat) throw new ErrorOperaciones("Tipo de operación desconocido.", "TIPO_NO_SOPORTADO", 400);
  const origenId = idv(d.origenId, "Documento"), fecha = typeof d.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ? d.fecha : falta("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400);
  return conTx(async c => {
    // Documento primero (orden global): la factura de la obligación se bloquea antes del ámbito; la recepción se protege con su atribución.
    if (origenTipoCat === ORIGEN_FACTURA_CXP) await c.query("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, origenId]).catch(e => { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; });
    if (origenTipoCat === ORIGEN_NOTA_CREDITO_CXP) {   // nota de crédito: factura → nota (documentos) antes del ámbito
      const [n] = await c.query<RowDataPacket[]>("SELECT factura_id FROM cxp_nota_credito_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, origenId]).catch(e => { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; return [[] as RowDataPacket[]]; });
      if (n.length) { await c.query("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, n[0].factura_id]); await c.query("SELECT id FROM cxp_nota_credito_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, origenId]); }
    }
    await exigirGestionTx(c, empresaId, ambito, "gestion");   // empresa → entidad → B1 ANTES de la atribución (mismo orden que contabilizar; evita interbloqueo)
    const [at] = await c.query<RowDataPacket[]>("SELECT entidad_id, evento_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [empresaId, tipo, origenTipoCat, origenId]);
    if (!at.length || Number(at[0].entidad_id) !== ambito.entidadId) throw new ErrorOperaciones("No hay un hecho contabilizado para este documento en esta entidad.", "OPERACION_NO_CONTABILIZADA", 404);
    const [ya] = await c.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=? FOR UPDATE", [empresaId, ambito.entidadId, at[0].evento_id]);
    if (ya.length) throw new ErrorOperaciones("El hecho ya fue reversado.", "OPERACION_REVERSADA");
    if (origenTipoCat === ORIGEN_FACTURA_CXP && (await aplicacionesVigentesTx(c, empresaId, ambito.entidadId, origenId)) > 0) throw new ErrorOperaciones("La factura tiene pagos o anticipos aplicados: reviértelos antes de reversar la obligación.", "FACTURA_CON_APLICACIONES");
    if (tipo === "OP_COMPRA_RECEPCION") {   // decisión de negocio pendiente (MIL-ACEL-11-02 #3): no se reversa una recepción ya facturada
      const [l] = await c.query<RowDataPacket[]>("SELECT l.proveedor_id, l.serie_factura, l.numero_factura FROM compras_requerimiento_lineas l WHERE l.empresa_id=? AND l.id=?", [empresaId, origenId]);
      const sn = (v: unknown) => String(v ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (l.length && sn(l[0].numero_factura)) {
        const [f] = await c.query<RowDataPacket[]>("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND proveedor_id=? AND serie_norm=? AND numero_norm=?", [empresaId, ambito.entidadId, l[0].proveedor_id, sn(l[0].serie_factura), sn(l[0].numero_factura)]).catch(() => [[]] as unknown as [RowDataPacket[]]);
        for (const x of f) { const o = await obligacionDeFacturaTx(c, empresaId, Number(x.id), false); if (o?.vigente) throw new ErrorOperaciones("La recepción ya fue facturada y contabilizada en CxP: reversa primero la obligación.", "RECEPCION_FACTURADA"); }
      }
    }
    const [orig] = await c.query<RowDataPacket[]>("SELECT asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, at[0].evento_id]);
    const r = await reversarEventoTx(c, empresaId, usuarioTxt(ambito), ambito, { eventoId: Number(at[0].evento_id), fecha, motivo: String(d.motivo ?? "") });
    const [lo] = await c.query<RowDataPacket[]>("SELECT id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, orig[0].asiento_id]);
    const [lr] = await c.query<RowDataPacket[]>("SELECT id FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, r.asientoId]);
    if (origenTipoCat === ORIGEN_NOTA_CREDITO_CXP) await c.query("UPDATE cxp_nota_credito_lab SET reversado_por=?, reversado_en=NOW(), motivo_reversion=? WHERE empresa_id=? AND entidad_id=? AND id=? AND reversado_en IS NULL", [ambito.usuarioId, String(d.motivo ?? "").slice(0, 500) || "reverso", empresaId, ambito.entidadId, origenId]);
    for (let i = 0; i < lo.length && i < lr.length; i++) {
      const [as] = await c.query<RowDataPacket[]>("SELECT centro_id, monto FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id=? FOR UPDATE", [empresaId, ambito.entidadId, lo[i].id]);
      for (const x of as) await c.query("INSERT INTO cont_cc_asignaciones (empresa_id, entidad_id, detalle_id, centro_id, monto, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, lr[i].id, x.centro_id, x.monto, ambito.usuarioId]);
    }
    return { reversoEventoId: r.eventoId, reversoAsientoId: r.asientoId, reutilizado: r.reutilizado };
  });
}

// ───────────── Configuración (B1) ─────────────
export async function habilitarOperacion(empresaId: number, ambito: AmbitoContable, tipoEvento: unknown, habilitada: unknown) {
  const tipo = String(tipoEvento); if (!TIPOS_OPERACION.includes(tipo)) throw new ErrorOperaciones("Tipo de operación desconocido.", "TIPO_NO_SOPORTADO", 400);
  if (typeof habilitada !== "boolean") throw new ErrorOperaciones("«habilitada» debe ser booleano.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion");
    await c.query("INSERT INTO cont_op_habilitadas (empresa_id, entidad_id, tipo_evento, habilitada, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE habilitada=VALUES(habilitada), actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, tipo, habilitada ? 1 : 0, ambito.usuarioId]);
    return { tipoEvento: tipo, habilitada };
  });
}
/** Siembra las reglas SINTÉTICAS del catálogo (solo si la base es de laboratorio: lo impone el trigger/motor). Nunca crea reglas APROBADAS. */
export async function sembrarReglasSinteticas(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const creadas: string[] = [];
    for (const s of SEMILLAS_REGLAS) {
      const [v] = await c.query<RowDataPacket[]>("SELECT id FROM cont_reglas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND estado IN ('SINTETICA','APROBADA') LIMIT 1", [empresaId, ambito.entidadId, s.tipoEvento]);
      if (v.length) continue;
      await definirReglaTx(c, empresaId, ambito, { tipo: s.tipoEvento, moneda: MONEDA_LIBRO, estado: "SINTETICA" as EstadoRegla, lineas: s.lineas });
      creadas.push(s.tipoEvento);
    }
    return { creadas };
  });
}
export async function rolesRequeridos(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!r.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const nuevos = ROLES_MOTOR.filter(x => !["PROVEEDORES", "BANCOS"].includes(x));
    const [cfg] = await c.query<RowDataPacket[]>("SELECT ro.rol, cu.codigo, cu.nombre FROM cont_cuentas_rol ro JOIN cont_cuentas cu ON cu.empresa_id=ro.empresa_id AND cu.entidad_id=ro.entidad_id AND cu.id=ro.cuenta_id WHERE ro.empresa_id=? AND ro.entidad_id=? AND ro.activa=1", [empresaId, ambito.entidadId]);
    const m = new Map(cfg.map(x => [String(x.rol), `${x.codigo} ${x.nombre}`]));
    return nuevos.map(rol => ({ rol, cuenta: m.get(rol) ?? null }));
  });
}
export async function configurarRol(empresaId: number, ambito: AmbitoContable, rol: unknown, cuentaId: unknown) {
  if (!(ROLES_MOTOR as readonly string[]).includes(String(rol))) throw new ErrorOperaciones("Rol desconocido.", "ROL_DESCONOCIDO", 400);
  const cid = idv(cuentaId, "Cuenta");
  return conTx(async c => { await asignarRolMotorTx(c, empresaId, ambito, String(rol) as (typeof ROLES_MOTOR)[number], cid); return { rol: String(rol), cuentaId: cid }; });
}

// ───────────── Lecturas ─────────────
const FUENTES: Record<string, { sql: string; etiqueta: string }> = {
  OP_FONDO_LIQUIDADO: { sql: "SELECT id, codigo ref, estado, total monto, entidad_requirente_id ent FROM tms_solicitudes_fondo WHERE empresa_id=? ORDER BY id DESC LIMIT 100", etiqueta: "Solicitud de fondos" },
  OP_VIATICO_LIQUIDADO: { sql: "SELECT id, CONCAT('plan ',plan_id) ref, estado, monto_asignado monto, NULL ent FROM tms_viaticos WHERE empresa_id=? ORDER BY id DESC LIMIT 100", etiqueta: "Viático" },
  OP_VIATICO_REQ_LIQUIDADO: { sql: "SELECT id, codigo ref, estado, total monto, NULL ent FROM tms_viatico_requerimientos WHERE empresa_id=? ORDER BY id DESC LIMIT 100", etiqueta: "Requerimiento de viáticos" },
  OP_CANECA_RECEPCION: { sql: "SELECT id, CONCAT('recepción ',id) ref, estado, NULL monto, NULL ent FROM canecas_recepciones WHERE empresa_id=? ORDER BY id DESC LIMIT 100", etiqueta: "Recepción de canecas" },
  OP_CANECA_VENTA_COSTO: { sql: "SELECT id, CONCAT('salida ',id) ref, IF(reversado_en IS NULL, 'VIGENTE', 'REVERSADA') estado, CAST(costo_centavos/100 AS CHAR) monto, NULL ent FROM canecas_salidas_fifo WHERE empresa_id=? ORDER BY id DESC LIMIT 100", etiqueta: "Salida de canecas (costo de venta)" },
  OP_COMPRA_RECEPCION: { sql: "SELECT l.id, CONCAT(r.codigo,'/',l.id) ref, r.estado, l.total monto, r.entidad_requirente_id ent FROM compras_requerimiento_lineas l JOIN compras_requerimientos r ON r.empresa_id=l.empresa_id AND r.id=l.requerimiento_id WHERE l.empresa_id=? ORDER BY l.id DESC LIMIT 100", etiqueta: "Línea de compra" },
};
/** Documentos de la empresa por tipo con su situación contable en la entidad: PENDIENTE, CONTABILIZADO, REVERSADO o de OTRA ENTIDAD (sin revelar cuál). */
export async function listarDocumentos(empresaId: number, ambito: AmbitoContable, tipoEvento: unknown, conn?: PoolConnection) {
  const tipo = String(tipoEvento), f = FUENTES[tipo], p = CATALOGO.find(x => x.adaptador?.tipoEvento === tipo);
  if (!f || !p) throw new ErrorOperaciones("Tipo de operación sin adaptador.", "TIPO_NO_SOPORTADO", 400);
  return enConexion(conn, async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!r.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    let docs: RowDataPacket[] = [];
    try { [docs] = await c.query<RowDataPacket[]>(f.sql, [empresaId]); } catch (x) { if ((x as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw x; }
    const [at] = await c.query<RowDataPacket[]>("SELECT origen_id, entidad_id, evento_id, centro_id FROM cont_op_atribuciones WHERE empresa_id=? AND tipo_evento=? AND origen_tipo=?", [empresaId, tipo, p.adaptador!.origenTipo]);
    const [rv] = await c.query<RowDataPacket[]>("SELECT reverso_de_id FROM cont_eventos WHERE empresa_id=? AND reverso_de_id IS NOT NULL", [empresaId]);
    const reversados = new Set(rv.map(x => Number(x.reverso_de_id))), m = new Map(at.map(x => [Number(x.origen_id), x]));
    const [h] = await c.query<RowDataPacket[]>("SELECT habilitada FROM cont_op_habilitadas WHERE empresa_id=? AND entidad_id=? AND tipo_evento=?", [empresaId, ambito.entidadId, tipo]);
    return { tipoEvento: tipo, etiqueta: f.etiqueta, habilitada: h.length > 0 && Number(h[0].habilitada) === 1, documentos: docs.map(d => {
      const a = m.get(Number(d.id));
      const situacion = !a ? "PENDIENTE" : Number(a.entidad_id) !== ambito.entidadId ? "OTRA_ENTIDAD" : reversados.has(Number(a.evento_id)) ? "REVERSADO" : "CONTABILIZADO";
      return { id: Number(d.id), referencia: String(d.ref), estado: String(d.estado), monto: d.monto == null ? null : String(d.monto), entidadFuente: d.ent == null ? null : Number(d.ent), situacion, eventoId: a && situacion !== "OTRA_ENTIDAD" ? Number(a.evento_id) : null };
    }) };
  });
}
export function catalogoPublico() { return CATALOGO.map(p => ({ id: p.id, modulo: p.modulo, nombre: p.nombre, clase: p.clase, fuente: p.fuente, disparador: p.disparador, motivo: p.motivo, tipoEvento: p.adaptador?.tipoEvento ?? null, decisionPendiente: p.adaptador?.decisionPendiente ?? null })); }
export { claveEventoGeneral, MotorContableError };
export { lineasDeFacturaTx };
