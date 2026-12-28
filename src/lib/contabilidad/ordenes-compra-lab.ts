/**
 * MIL-CONSOL-13 (C02, SOLO laboratorio): órdenes de compra (solicitud → OC → autorización por contenido → recepción parcial/total → vínculo con la factura CxP).
 *  - La OC NO crea gasto, obligación ni asiento, y NO hay contabilización automática de compromisos: la obligación nace al registrar la factura con el escritor CxP existente.
 *  - Autorizar exige a una SEGUNDA persona (A15, operación C02_OC_AUTORIZAR) ligada al hash del contenido; cambiar la OC después invalida la autorización (la OC autorizada ya no se edita).
 *  - Recepciones inmutables, idempotentes por clave y nunca por encima de lo pedido. La factura se vincula solo hasta el valor recibido (cantidad recibida × precio).
 * Orden de bloqueos: factura CxP (si aplica) → empresa → entidad → B1 → OC.
 */
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { exigirPoliticaTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { consumirAutorizacionTx, emitirAutorizacionContenidoLab, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";

const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1 || x > 2147483647) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min} a ${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };
const dec = (v: unknown, n: string, dec: number, positivo: boolean) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; const re = new RegExp(`^\\d{1,10}(\\.\\d{1,${dec}})?$`); if (!re.test(s)) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); const d = new Decimal(s); if (positivo ? d.lte(0) : d.lt(0)) throw new ErrorOperaciones(`${n} debe ser ${positivo ? "mayor que cero" : "no negativo"}.`, "CAMPO_INVALIDO", 400); return d; };
const lab = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const hist = (c: PoolConnection, e: number, ent: number, oc: number, accion: string, u: number, motivo: string | null) => c.execute("INSERT INTO cont_oc_hist_lab (oc_id, empresa_id, entidad_id, accion, usuario_id, motivo) VALUES (?,?,?,?,?,?)", [oc, e, ent, accion, u, motivo]);
type Linea = { descripcion: string; cantidad: Decimal; precio: Decimal };
const lineasDe = (v: unknown): Linea[] => {
  if (!Array.isArray(v) || !v.length || v.length > 50) throw new ErrorOperaciones("Indica de 1 a 50 líneas.", "CAMPO_INVALIDO", 400);
  return v.map((x, i) => { const o = (x ?? {}) as Record<string, unknown>; return { descripcion: txt(o.descripcion, `Descripción de la línea ${i + 1}`, 1, 200), cantidad: dec(o.cantidad, `Cantidad de la línea ${i + 1}`, 4, true), precio: dec(o.precioUnitario, `Precio de la línea ${i + 1}`, 2, false) }; });
};
async function proveedorTx(c: PoolConnection, e: number, ent: number, proveedorId: number) {
  const [p] = await c.query<RowDataPacket[]>("SELECT proveedor_id FROM cxp_proveedor_fiscal WHERE empresa_id=? AND entidad_id=? AND proveedor_id=? AND activo=1 LOCK IN SHARE MODE", [e, ent, proveedorId]);
  if (!p[0]) throw new ErrorOperaciones("Proveedor no disponible en esta entidad.", "PROVEEDOR_NO_DISPONIBLE", 404);
}
async function insertarLineas(c: PoolConnection, e: number, ent: number, oc: number, ls: Linea[]) {
  for (const [i, l] of ls.entries()) await c.execute("INSERT INTO cont_oc_linea_lab (oc_id, empresa_id, entidad_id, n, descripcion, cantidad, precio_unitario) VALUES (?,?,?,?,?,?,?)", [oc, e, ent, i + 1, l.descripcion, l.cantidad.toFixed(4), l.precio.toFixed(2)]);
}
export const valorLinea = (cantidad: Decimal.Value, precio: Decimal.Value) => new Decimal(cantidad).times(precio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export async function crearOcLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const proveedorId = idv(x.proveedorId, "Proveedor"), referencia = txt(x.referencia, "Referencia", 1, 40), ls = lineasDe(x.lineas);
  const requerimientoId = x.requerimientoId == null || x.requerimientoId === "" ? null : idv(x.requerimientoId, "Requerimiento");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c); await proveedorTx(c, empresaId, ambito.entidadId, proveedorId);
    if (requerimientoId) {
      const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM compras_requerimientos WHERE empresa_id=? AND id=? LOCK IN SHARE MODE", [empresaId, requerimientoId]);
      if (!r[0]) throw new ErrorOperaciones("Requerimiento no encontrado en la empresa.", "REQUERIMIENTO_NO_ENCONTRADO", 404);
      if (r[0].estado !== "Autorizada") throw new ErrorOperaciones("Solo un requerimiento AUTORIZADO puede originar una orden de compra.", "REQUERIMIENTO_NO_AUTORIZADO", 409);
    }
    const [dup] = await c.query<RowDataPacket[]>("SELECT id FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND referencia=? LOCK IN SHARE MODE", [empresaId, ambito.entidadId, referencia]);
    if (dup[0]) throw new ErrorOperaciones("Ya existe una orden de compra con esa referencia.", "OC_DUPLICADA", 409);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_oc_lab (empresa_id, entidad_id, proveedor_id, requerimiento_id, referencia, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, proveedorId, requerimientoId, referencia, ambito.usuarioId]);
    await insertarLineas(c, empresaId, ambito.entidadId, r.insertId, ls); await hist(c, empresaId, ambito.entidadId, r.insertId, "CREAR", ambito.usuarioId, null);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "oc_crear", detalle: JSON.stringify({ entidadId: ambito.entidadId, ocId: r.insertId }) });
    return { ocId: r.insertId, total: ls.reduce((a, l) => a.plus(valorLinea(l.cantidad, l.precio)), new Decimal(0)).toFixed(2) };
  });
}

/** Solo BORRADOR: reemplaza las líneas y sube la versión (invalida cualquier autorización emitida antes por contenido). */
export async function modificarOcLab(empresaId: number, ambito: AmbitoContable, x: { ocId: unknown; version: unknown; lineas: unknown }) {
  const id = idv(x.ocId, "OC"), version = idv(x.version, "Versión"), ls = lineasDe(x.lineas);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const [o] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
    if (Number(o[0].version) !== version) throw new ErrorOperaciones("La orden cambió: recarga y vuelve a intentar.", "VERSION_OBSOLETA", 409);
    if (o[0].estado !== "BORRADOR") throw new ErrorOperaciones("Solo una orden en BORRADOR se modifica.", "TRANSICION_INVALIDA", 409);
    await c.execute("DELETE FROM cont_oc_linea_lab WHERE oc_id=?", [id]); await insertarLineas(c, empresaId, ambito.entidadId, id, ls);
    await c.execute("UPDATE cont_oc_lab SET version=version+1 WHERE id=?", [id]); await hist(c, empresaId, ambito.entidadId, id, "MODIFICAR", ambito.usuarioId, null);
    return { ocId: id, version: version + 1 };
  });
}

async function huellaTx(c: PoolConnection, e: number, ent: number, id: number) {
  const [o] = await c.query<RowDataPacket[]>("SELECT id, version, proveedor_id, referencia, estado, creado_por FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
  if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
  const [ls] = await c.query<RowDataPacket[]>("SELECT n, descripcion, cantidad, precio_unitario FROM cont_oc_linea_lab WHERE oc_id=? ORDER BY n", [id]);
  return { o: o[0], huella: huellaContenido("C02_OC_AUTORIZAR", [e, ent, Number(o[0].id), Number(o[0].version), Number(o[0].proveedor_id), String(o[0].referencia), ls.map(l => [Number(l.n), String(l.descripcion), new Decimal(String(l.cantidad)).toFixed(4), new Decimal(String(l.precio_unitario)).toFixed(2)])]) };
}
/** Huella que la segunda persona autoriza: la OC debe estar en BORRADOR (lista para autorizar). */
export async function huellaOcParaAutorizar(empresaId: number, ambito: AmbitoContable, ocId: unknown) {
  const id = idv(ocId, "OC");
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c); const h = await huellaTx(c, empresaId, ambito.entidadId, id); if (h.o.estado !== "BORRADOR") throw new ErrorOperaciones("Solo una orden en BORRADOR puede ser autorizada.", "TRANSICION_INVALIDA", 409); return h.huella; });
}

export async function transicionarOcLab(empresaId: number, ambito: AmbitoContable, x: { ocId: unknown; accion: unknown; version: unknown; motivo?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown }) {
  const id = idv(x.ocId, "OC"), version = idv(x.version, "Versión"), accion = String(x.accion ?? "");
  if (accion !== "autorizar" && accion !== "cancelar") throw new ErrorOperaciones("Acción inválida.", "CAMPO_INVALIDO", 400);
  const motivo = accion === "cancelar" ? txt(x.motivo, "Motivo", 5, 300) : null;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, accion === "autorizar" ? "aprobacion" : "gestion"); await lab(c);
    const [o] = await c.query<RowDataPacket[]>("SELECT estado, version, creado_por FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
    if (Number(o[0].version) !== version) throw new ErrorOperaciones("La orden cambió: recarga y vuelve a intentar.", "VERSION_OBSOLETA", 409);
    if (accion === "autorizar") {
      if (o[0].estado !== "BORRADOR") throw new ErrorOperaciones("Solo una orden en BORRADOR se autoriza.", "TRANSICION_INVALIDA", 409);
      if (x.autorizacionId == null) throw new ErrorOperaciones("La autorización de una orden exige la autorización de otra persona ligada al contenido.", "AUTORIZACION_REQUERIDA", 400);
      const por = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, idv(x.autorizacionId, "Autorización"), "C02_OC_AUTORIZAR", (await huellaTx(c, empresaId, ambito.entidadId, id)).huella, ambito.usuarioId);
      if (por === Number(o[0].creado_por)) throw new ErrorOperaciones("Quien autoriza no puede ser quien preparó la orden.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
      const [tl] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(ROUND(cantidad*precio_unitario,2)),0) t FROM cont_oc_linea_lab WHERE oc_id=?", [id]);
      await exigirPoliticaTx(c, empresaId, ambito.entidadId, "C02_OC_AUTORIZAR", new Decimal(String(tl[0].t)), { primario: por, preparadorId: ambito.usuarioId, huella: (await huellaTx(c, empresaId, ambito.entidadId, id)).huella, extras: x.autorizacionesAdicionales, participantes: [Number(o[0].creado_por)] });   // MIL-CONSOL-15
      await c.execute("UPDATE cont_oc_lab SET estado='AUTORIZADA', autorizado_por=?, autorizado_en=NOW(3), version=version+1 WHERE id=?", [por, id]);
    } else {
      if (!["BORRADOR", "AUTORIZADA"].includes(String(o[0].estado))) throw new ErrorOperaciones("Solo se cancela una orden sin recepciones.", "TRANSICION_INVALIDA", 409);
      const [rc] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_oc_recepcion_lab WHERE oc_id=?", [id]); if (Number(rc[0].n) > 0) throw new ErrorOperaciones("La orden ya tiene recepciones: no se cancela.", "TRANSICION_INVALIDA", 409);
      await c.execute("UPDATE cont_oc_lab SET estado='CANCELADA', motivo=?, version=version+1 WHERE id=?", [motivo, id]);
    }
    await hist(c, empresaId, ambito.entidadId, id, accion.toUpperCase(), ambito.usuarioId, motivo);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: `oc_${accion}`, detalle: JSON.stringify({ entidadId: ambito.entidadId, ocId: id }) });
    return { ocId: id, estado: accion === "autorizar" ? "AUTORIZADA" : "CANCELADA" };
  });
}

/** Recepción parcial o total de UNA línea. Idempotente por clave; nunca supera lo pedido. */
export async function recibirOcLab(empresaId: number, ambito: AmbitoContable, x: { ocId: unknown; lineaN: unknown; cantidad: unknown; clave: unknown }) {
  const id = idv(x.ocId, "OC"), n = idv(x.lineaN, "Línea"), cant = dec(x.cantidad, "Cantidad", 4, true), clave = txt(x.clave, "Clave", 8, 60);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const [o] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
    const [prev] = await c.query<RowDataPacket[]>("SELECT linea_id, cantidad FROM cont_oc_recepcion_lab WHERE oc_id=? AND clave=?", [id, clave]);
    const [l] = await c.query<RowDataPacket[]>("SELECT id, cantidad, recibido FROM cont_oc_linea_lab WHERE oc_id=? AND n=? FOR UPDATE", [id, n]);
    if (!l[0]) throw new ErrorOperaciones("Línea no encontrada.", "LINEA_NO_ENCONTRADA", 404);
    if (prev[0]) { if (Number(prev[0].linea_id) !== Number(l[0].id) || !new Decimal(String(prev[0].cantidad)).eq(cant)) throw new ErrorOperaciones("La clave ya se usó con otra recepción.", "IDEMPOTENCIA_CONFLICTO", 409); return { repetido: true, estado: String(o[0].estado) }; }
    if (!["AUTORIZADA", "PARCIAL"].includes(String(o[0].estado))) throw new ErrorOperaciones("Solo se recibe contra una orden AUTORIZADA o PARCIAL.", "TRANSICION_INVALIDA", 409);
    const nuevo = new Decimal(String(l[0].recibido)).plus(cant);
    if (nuevo.gt(new Decimal(String(l[0].cantidad)))) throw new ErrorOperaciones("La recepción supera la cantidad pedida.", "RECEPCION_EXCEDE_PEDIDO", 409);
    await c.execute("INSERT INTO cont_oc_recepcion_lab (oc_id, linea_id, empresa_id, entidad_id, cantidad, clave, usuario_id) VALUES (?,?,?,?,?,?,?)", [id, l[0].id, empresaId, ambito.entidadId, cant.toFixed(4), clave, ambito.usuarioId]);
    await c.execute("UPDATE cont_oc_linea_lab SET recibido=? WHERE id=?", [nuevo.toFixed(4), l[0].id]);
    const [pend] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_oc_linea_lab WHERE oc_id=? AND recibido<cantidad", [id]);
    const estado = Number(pend[0].n) === 0 ? "RECIBIDA" : "PARCIAL";
    await c.execute("UPDATE cont_oc_lab SET estado=?, version=version+1 WHERE id=?", [estado, id]); await hist(c, empresaId, ambito.entidadId, id, "RECIBIR", ambito.usuarioId, `Línea ${n}: ${cant.toFixed(4)}`);
    return { repetido: false, estado };
  });
}

/** Vincula una factura CxP ya REGISTRADA (obligación existente, creada por el escritor CxP) a la OC, hasta el valor recibido. No crea gasto, obligación ni asiento. */
export async function vincularFacturaOcLab(empresaId: number, ambito: AmbitoContable, x: { ocId: unknown; facturaId: unknown }) {
  const id = idv(x.ocId, "OC"), facturaId = idv(x.facturaId, "Factura");
  return conTx(async c => {
    const [f] = await c.query<RowDataPacket[]>("SELECT proveedor_id, base_neto, estado_admin FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    if (!f[0]) throw new ErrorOperaciones("Factura no encontrada en esta entidad.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (f[0].estado_admin !== "REGISTRADA") throw new ErrorOperaciones("Solo se vincula una factura REGISTRADA.", "FACTURA_NO_REGISTRADA", 409);
    const [o] = await c.query<RowDataPacket[]>("SELECT estado, proveedor_id FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
    if (!["PARCIAL", "RECIBIDA"].includes(String(o[0].estado))) throw new ErrorOperaciones("La orden no tiene recepciones: no hay valor recibido que facturar.", "OC_SIN_RECEPCION", 409);
    if (Number(o[0].proveedor_id) !== Number(f[0].proveedor_id)) throw new ErrorOperaciones("La factura es de otro proveedor.", "PROVEEDOR_DISTINTO", 409);
    const [ya] = await c.query<RowDataPacket[]>("SELECT oc_id FROM cont_oc_factura_lab WHERE factura_id=? FOR UPDATE", [facturaId]); if (ya[0]) throw new ErrorOperaciones(`La factura ya está vinculada a la orden #${ya[0].oc_id}.`, "FACTURA_YA_VINCULADA", 409);
    const [ls] = await c.query<RowDataPacket[]>("SELECT recibido, precio_unitario FROM cont_oc_linea_lab WHERE oc_id=?", [id]);
    const recibidoValor = ls.reduce((a, l) => a.plus(valorLinea(String(l.recibido), String(l.precio_unitario))), new Decimal(0));
    const [vin] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(base_neto),0) s FROM cont_oc_factura_lab WHERE oc_id=?", [id]);
    const base = new Decimal(String(f[0].base_neto));
    if (new Decimal(String(vin[0].s)).plus(base).gt(recibidoValor)) throw new ErrorOperaciones(`La factura (${base.toFixed(2)}) supera el valor recibido aún no facturado (${recibidoValor.minus(String(vin[0].s)).toFixed(2)}).`, "FACTURA_EXCEDE_RECIBIDO", 409);
    await c.execute("INSERT INTO cont_oc_factura_lab (oc_id, factura_id, empresa_id, entidad_id, base_neto, usuario_id) VALUES (?,?,?,?,?,?)", [id, facturaId, empresaId, ambito.entidadId, base.toFixed(2), ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, id, "VINCULAR", ambito.usuarioId, `Factura #${facturaId}`);
    return { ocId: id, facturaId, valorRecibido: recibidoValor.toFixed(2), facturado: new Decimal(String(vin[0].s)).plus(base).toFixed(2) };
  });
}

export async function listarOcLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [os] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, requerimiento_id, referencia, estado, version, creado_por, autorizado_por FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    const [ls] = await c.query<RowDataPacket[]>("SELECT oc_id, n, descripcion, cantidad, precio_unitario, recibido FROM cont_oc_linea_lab WHERE empresa_id=? AND entidad_id=? ORDER BY oc_id, n", [empresaId, ambito.entidadId]);
    const [fs] = await c.query<RowDataPacket[]>("SELECT oc_id, factura_id, base_neto FROM cont_oc_factura_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const [hs] = await c.query<RowDataPacket[]>("SELECT oc_id, accion, usuario_id, motivo FROM cont_oc_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 400", [empresaId, ambito.entidadId]);
    const nombres = await nombresUsuarios(c, [...hs.map(h => Number(h.usuario_id)), ...os.map(o => Number(o.creado_por))]);
    return {
      ordenes: os.map(o => { const lin = ls.filter(l => Number(l.oc_id) === Number(o.id)), fac = fs.filter(f => Number(f.oc_id) === Number(o.id)); return {
        id: Number(o.id), proveedorId: Number(o.proveedor_id), requerimientoId: o.requerimiento_id == null ? null : Number(o.requerimiento_id), referencia: String(o.referencia), estado: String(o.estado), version: Number(o.version), creadoPor: Number(o.creado_por), autorizadoPor: o.autorizado_por == null ? null : Number(o.autorizado_por),
        lineas: lin.map(l => ({ n: Number(l.n), descripcion: String(l.descripcion), cantidad: new Decimal(String(l.cantidad)).toFixed(4), precioUnitario: new Decimal(String(l.precio_unitario)).toFixed(2), recibido: new Decimal(String(l.recibido)).toFixed(4) })),
        total: lin.reduce((a, l) => a.plus(valorLinea(String(l.cantidad), String(l.precio_unitario))), new Decimal(0)).toFixed(2), valorRecibido: lin.reduce((a, l) => a.plus(valorLinea(String(l.recibido), String(l.precio_unitario))), new Decimal(0)).toFixed(2),
        facturas: fac.map(f => ({ facturaId: Number(f.factura_id), base: new Decimal(String(f.base_neto)).toFixed(2) })) }; }),
      historial: hs.map(h => ({ ocId: Number(h.oc_id), accion: String(h.accion), usuarioId: Number(h.usuario_id), usuario: nombres.get(Number(h.usuario_id)) ?? null, motivo: h.motivo == null ? null : String(h.motivo) })),
    };
  });
}

/** Bandeja de autorización de órdenes de compra en BORRADOR: contenido legible + firmas vigentes. La OC no tiene moneda en su modelo: se informa "SIN_MONEDA" (no se supone GTQ). */
export async function bandejaAutorizacionOc(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const [os] = await c.query<RowDataPacket[]>(`SELECT o.id, o.referencia, o.version, o.proveedor_id, pr.nombre_comercial proveedor, o.creado_por, COALESCE(NULLIF(u.nombre,''), u.username) preparador, DATE_FORMAT(o.creado_en,'%Y-%m-%d %H:%i') creado
      FROM cont_oc_lab o LEFT JOIN compras_proveedores pr ON pr.empresa_id=o.empresa_id AND pr.id=o.proveedor_id LEFT JOIN usuarios u ON u.id=o.creado_por
      WHERE o.empresa_id=? AND o.entidad_id=? AND o.estado='BORRADOR' ORDER BY o.id DESC LIMIT 100`, [empresaId, ambito.entidadId]);
    const out = [];
    for (const o of os) {
      const id = Number(o.id), h = await huellaTx(c, empresaId, ambito.entidadId, id);
      const [ls] = await c.query<RowDataPacket[]>("SELECT n, descripcion, cantidad, precio_unitario FROM cont_oc_linea_lab WHERE oc_id=? ORDER BY n", [id]);
      const total = ls.reduce((a, l) => a.plus(new Decimal(String(l.cantidad)).times(String(l.precio_unitario)).toDecimalPlaces(2)), new Decimal(0));
      const [fs] = await c.query<RowDataPacket[]>(`SELECT a.id, a.autorizado_por, COALESCE(NULLIF(u.nombre,''), u.username) nombre FROM cont_autorizaciones_contenido_lab a LEFT JOIN usuarios u ON u.id=a.autorizado_por WHERE a.empresa_id=? AND a.entidad_id=? AND a.operacion='C02_OC_AUTORIZAR' AND a.huella=? AND a.estado='VIGENTE' ORDER BY a.id`, [empresaId, ambito.entidadId, h.huella]);
      const creado = Number(o.creado_por), yo = ambito.usuarioId;
      out.push({ ocId: id, referencia: String(o.referencia), version: Number(o.version), proveedorId: Number(o.proveedor_id), proveedor: o.proveedor ? String(o.proveedor) : null, preparadoPor: creado, preparador: o.preparador ? String(o.preparador) : null, creadoEn: String(o.creado),
        moneda: "SIN_MONEDA", total: total.toFixed(2), lineas: ls.map(l => ({ n: Number(l.n), descripcion: String(l.descripcion), cantidad: new Decimal(String(l.cantidad)).toFixed(4), precioUnitario: new Decimal(String(l.precio_unitario)).toFixed(2) })), huellaCorta: h.huella.slice(0, 12),
        firmas: fs.map(x => ({ autorizacionId: Number(x.id), autorizadoPor: Number(x.autorizado_por), nombre: x.nombre ? String(x.nombre) : null, esMia: Number(x.autorizado_por) === yo })),
        puedeFirmar: yo !== creado });
    }
    return out;
  });
}
/** Firma desde la bandeja: el servidor recalcula la huella vigente de la OC; quien la preparó no puede firmar. */
export async function firmarOcDesdeBandeja(empresaId: number, ambito: AmbitoContable, ocId: unknown) {
  const id = idv(ocId, "OC");
  const [o] = await conTx(async c => c.query<RowDataPacket[]>("SELECT creado_por FROM cont_oc_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]));
  if (!o[0]) throw new ErrorOperaciones("Orden de compra no encontrada.", "OC_NO_ENCONTRADA", 404);
  if (Number(o[0].creado_por) === ambito.usuarioId) throw new ErrorOperaciones("Quien preparó la orden no puede firmar su autorización: debe hacerlo otra persona.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
  const huella = await huellaOcParaAutorizar(empresaId, ambito, id);
  return emitirAutorizacionContenidoLab(empresaId, ambito, "C02_OC_AUTORIZAR", huella);
}
