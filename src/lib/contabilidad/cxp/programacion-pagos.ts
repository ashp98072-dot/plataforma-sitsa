/**
 * Programación de pagos a proveedores (MIL-ACEL-12 §3, SOLO laboratorio): PREVISIÓN de desembolsos. NO crea movimientos bancarios, desembolsos, eventos ni asientos;
 * la ejecución es de Tesorería (pago-tesoreria.ts) y aquí solo se VINCULA el pago ya realizado. No se inventan vencimientos: el calendario usa únicamente la fecha del documento.
 *  - Estados: BORRADOR → SOLICITADA → AUTORIZADA → EJECUTADA (cuando todas las líneas tienen su pago); CANCELADA con motivo. Cada transición queda en el historial.
 *  - Una línea no puede superar el saldo vigente de la factura menos lo ya previsto en otras programaciones activas (evita programar dos veces el mismo saldo).
 *  - Autorizar exige B1 de aprobación y un usuario DISTINTO del que programó (política conservadora, pregunta #14 pendiente de Contabilidad).
 *  - Orden de bloqueos: facturas (por id) → empresa → entidad → B1 → programación. Lecturas previas en READ COMMITTED: sin instantánea obsoleta.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { ResultSetHeader, RowDataPacket, PoolConnection } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";
import { exigirPoliticaTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { consumirAutorizacionTx, emitirAutorizacionContenidoLab, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { pagarFacturasConDesembolsoCxp } from "./pago-tesoreria";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { obtenerAplicado } from "./aplicaciones";
import { anticiposAplicadosLab } from "./anticipos-saldo-lab";

const ACTIVAS = ["BORRADOR", "SOLICITADA", "REVISADA", "AUTORIZADA"];
const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };
const fechaIso = (v: unknown) => { if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErrorOperaciones("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return v; };
const monto2 = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : ""; if (!/^\d{1,12}(\.\d{1,2})?$/.test(s) || new Decimal(s).lte(0)) throw new ErrorOperaciones("Monto inválido (positivo, máximo 2 decimales).", "CAMPO_INVALIDO", 400); return new Decimal(s).toFixed(2); };
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };

async function laboratorio(c: PoolConnection) {
  if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
}
async function historial(c: PoolConnection, e: number, ent: number, prog: number, accion: string, de: string | null, a: string, usuario: number, motivo: string | null) {
  await c.execute("INSERT INTO cxp_programacion_hist_lab (empresa_id, entidad_id, programacion_id, accion, de_estado, a_estado, usuario_id, motivo) VALUES (?,?,?,?,?,?,?,?)", [e, ent, prog, accion, de, a, usuario, motivo]);
}
async function auditar(c: PoolConnection, e: number, ambito: AmbitoContable, accion: string, detalle: object) {
  const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [ambito.usuarioId]);
  await registrarAuditoriaTx(c, { empresaId: e, usuario: String(u[0]?.username ?? ambito.usuarioId), modulo: "contabilidad", accion, detalle: JSON.stringify({ entidadId: ambito.entidadId, ...detalle }) });
}
/** Saldo vigente de una factura = neto − pagos − anticipos − notas; menos lo previsto en otras programaciones activas. */
async function saldoProgramable(c: PoolConnection, e: number, ent: number, f: RowDataPacket, excluir: number | null) {
  const fid = Number(f.id);
  const pagado = (await obtenerAplicado(e, ent, [fid], c)).get(fid) ?? "0.00";
  const cred = (await anticiposAplicadosLab(c, e, ent, [fid])).get(fid) ?? new Decimal(0);
  const [prev] = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(l.monto),0) t FROM cxp_programacion_linea_lab l JOIN cxp_programacion_lab p ON p.empresa_id=l.empresa_id AND p.entidad_id=l.entidad_id AND p.id=l.programacion_id
    WHERE l.empresa_id=? AND l.entidad_id=? AND l.factura_id=? AND p.estado IN ('BORRADOR','SOLICITADA','AUTORIZADA') AND p.id<>? AND l.pago_id IS NULL`, [e, ent, fid, excluir ?? 0]);
  return new Decimal(String(f.total_neto_pagar)).minus(pagado).minus(cred).minus(String(prev[0].t));
}

export async function crearProgramacionPagos(empresaId: number, ambito: AmbitoContable, d: { referencia: unknown; fechaProgramada: unknown; claveIdempotencia: unknown; lineas: unknown }) {
  const referencia = txt(d.referencia, "Referencia", 3, 120), fecha = fechaIso(d.fechaProgramada);
  const clave = txt(d.claveIdempotencia, "Clave de operación", 8, 64); if (!/^[A-Za-z0-9_-]{8,64}$/.test(clave)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400);
  if (!Array.isArray(d.lineas) || d.lineas.length < 1 || d.lineas.length > 50) throw new ErrorOperaciones("Indica entre 1 y 50 documentos.", "CAMPO_INVALIDO", 400);
  const lineas = d.lineas.map(l => ({ facturaId: idv((l as { facturaId?: unknown }).facturaId, "Factura"), monto: monto2((l as { monto?: unknown }).monto) })).sort((a, b) => a.facturaId - b.facturaId);
  if (new Set(lineas.map(l => l.facturaId)).size !== lineas.length) throw new ErrorOperaciones("Una factura no puede repetirse en la misma programación.", "FACTURA_REPETIDA", 400);
  const huella = createHash("sha256").update(JSON.stringify([referencia, fecha, lineas])).digest("hex");
  return conTx(async c => {
    await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED").catch(() => undefined);
    const fs: RowDataPacket[] = [];
    for (const l of lineas) { const [r] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, estado_admin, total_neto_pagar, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, l.facturaId]); fs.push(r[0]); }
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    await laboratorio(c);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [empresaId, ambito.entidadId, clave]);
    if (previa.length) { if (previa[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { programacionId: Number(previa[0].id), repetido: true }; }
    for (let i = 0; i < lineas.length; i++) {
      const f = fs[i], l = lineas[i];
      if (!f) throw new ErrorOperaciones(`Factura ${l.facturaId} no encontrada en esta entidad.`, "DOCUMENTO_NO_ENCONTRADO", 404);
      if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones(`La factura ${l.facturaId} está anulada.`, "FACTURA_ANULADA");
      const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, l.facturaId]);
      if (!mo.length) throw new ErrorOperaciones(`La moneda de la factura ${l.facturaId} no está registrada.`, "MONEDA_DESCONOCIDA");
      if (mo[0].moneda !== "GTQ") throw new ErrorOperaciones(`La factura ${l.facturaId} está en ${mo[0].moneda}: sin tasa ni política de conversión.`, "MONEDA_NO_SOPORTADA");
      const ob = await obligacionDeFacturaTx(c, empresaId, l.facturaId, true);
      if (!ob?.vigente || ob.entidadId !== ambito.entidadId) throw new ErrorOperaciones(`La obligación de la factura ${l.facturaId} no está contabilizada: Tesorería no podría pagarla.`, "OBLIGACION_NO_CONTABILIZADA");
      if (fecha < String(f.fecha)) throw new ErrorOperaciones(`La fecha programada es anterior a la factura ${l.facturaId}.`, "FECHA_ANTERIOR_FACTURA");
      const saldo = await saldoProgramable(c, empresaId, ambito.entidadId, f, null);
      if (new Decimal(l.monto).gt(saldo)) throw new ErrorOperaciones(`La factura ${l.facturaId} solo tiene Q${saldo.toFixed(2)} sin programar ni pagar.`, "PROGRAMACION_EXCEDE_SALDO");
    }
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cxp_programacion_lab (empresa_id, entidad_id, referencia, fecha_programada, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, referencia, fecha, clave, huella, ambito.usuarioId]);
    const id = Number(r.insertId);
    for (let i = 0; i < lineas.length; i++) await c.execute("INSERT INTO cxp_programacion_linea_lab (empresa_id, entidad_id, programacion_id, factura_id, proveedor_id, monto) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, id, lineas[i].facturaId, fs[i].proveedor_id, lineas[i].monto]);
    await historial(c, empresaId, ambito.entidadId, id, "CREAR", null, "BORRADOR", ambito.usuarioId, null);
    await auditar(c, empresaId, ambito, "cxp_programacion_crear", { programacionId: id, fecha, lineas });
    return { programacionId: id, repetido: false };
  });
}

type Accion = "solicitar" | "devolver" | "revisar" | "rechazar" | "autorizar" | "revocar" | "cancelar";
const TRANSICIONES: Record<Accion, { de: string[]; a: string; b1: "gestion" | "aprobacion"; motivo: boolean }> = {
  solicitar: { de: ["BORRADOR"], a: "SOLICITADA", b1: "gestion", motivo: false },
  devolver: { de: ["SOLICITADA", "REVISADA"], a: "BORRADOR", b1: "gestion", motivo: true },
  revisar: { de: ["SOLICITADA"], a: "REVISADA", b1: "gestion", motivo: false },
  rechazar: { de: ["SOLICITADA", "REVISADA"], a: "RECHAZADA", b1: "gestion", motivo: true },
  autorizar: { de: ["SOLICITADA", "REVISADA"], a: "AUTORIZADA", b1: "aprobacion", motivo: false },
  revocar: { de: ["AUTORIZADA"], a: "REVOCADA", b1: "aprobacion", motivo: true },
  cancelar: { de: ACTIVAS, a: "CANCELADA", b1: "gestion", motivo: true },
};
/** F06: huella del CONTENIDO completo de una programación (id, versión, referencia, fecha, moneda y líneas): cualquier cambio posterior invalida la autorización. */
export const huellaProgramacionContenido = (p: { id: unknown; version: unknown; referencia: unknown; fecha: unknown; moneda: unknown }, lineas: { facturaId: unknown; monto: unknown }[]) =>
  huellaContenido("F06_PAGO_AUTORIZAR", [Number(p.id), Number(p.version), String(p.referencia), String(p.fecha), String(p.moneda), lineas.map(l => [Number(l.facturaId), new Decimal(String(l.monto)).toFixed(2)]).sort((a, b) => Number(a[0]) - Number(b[0]))]);
async function huellaActualTx(c: PoolConnection, e: number, ent: number, id: number) {
  const [ps] = await c.query<RowDataPacket[]>("SELECT id, version, referencia, DATE_FORMAT(fecha_programada,'%Y-%m-%d') fecha, moneda FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, id]);
  if (!ps[0]) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
  const [ls] = await c.query<RowDataPacket[]>("SELECT factura_id facturaId, monto FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? ORDER BY factura_id", [e, ent, id]);
  return { huella: huellaProgramacionContenido(ps[0] as { id: unknown; version: unknown; referencia: unknown; fecha: unknown; moneda: unknown }, ls as { facturaId: unknown; monto: unknown }[]), estado: undefined as string | undefined };
}
/** Huella que la segunda persona autoriza: lee la programación VIGENTE (debe estar REVISADA, es decir, lista para autorizar). */
export async function huellaProgramacionParaAutorizar(empresaId: number, ambito: AmbitoContable, programacionId: unknown) {
  const id = idv(programacionId, "Programación");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    await laboratorio(c);
    const [ps] = await c.query<RowDataPacket[]>("SELECT estado FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (!ps[0]) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (ps[0].estado !== "REVISADA") throw new ErrorOperaciones("Solo una programación REVISADA puede ser autorizada por contenido.", "TRANSICION_INVALIDA", 409);
    return (await huellaActualTx(c, empresaId, ambito.entidadId, id)).huella;
  });
}
export async function transicionarProgramacionPagos(empresaId: number, ambito: AmbitoContable, d0: { programacionId: unknown; accion: unknown; version: unknown; motivo?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown; exigirContenido?: boolean; vincularAutorizacion?: boolean }) {
  let d = d0;
  const id = idv(d.programacionId, "Programación"), version = idv(d.version, "Versión");
  const accion = String(d.accion) as Accion, t = TRANSICIONES[accion]; if (!t) throw new ErrorOperaciones("Acción inválida.", "CAMPO_INVALIDO", 400);
  const motivo = t.motivo ? txt(d.motivo, "Motivo", 3, 500) : null;
  return conTx(async c => {
    await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED").catch(() => undefined);
    const [ls] = await c.query<RowDataPacket[]>("SELECT factura_id FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? ORDER BY factura_id", [empresaId, ambito.entidadId, id]);
    for (const l of ls) await c.query("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, l.factura_id]);
    await exigirGestionTx(c, empresaId, ambito, t.b1);
    await laboratorio(c);
    const [ps] = await c.query<RowDataPacket[]>("SELECT * FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    const p = ps[0]; if (!p) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (Number(p.version) !== version) throw new ErrorOperaciones("La programación cambió: recárgala.", "VERSION_OBSOLETA", 409);
    if (!t.de.includes(p.estado)) throw new ErrorOperaciones(`No se puede ${accion} una programación ${p.estado}.`, "TRANSICION_INVALIDA", 409);
    if (accion === "autorizar" && Number(p.creado_por) === ambito.usuarioId) throw new ErrorOperaciones("Quien programa no puede autorizar la misma programación (pregunta #14 pendiente de Contabilidad).", "AUTORIZADOR_IGUAL_A_CREADOR", 403);
    if (accion === "revisar" && Number(p.creado_por) === ambito.usuarioId) throw new ErrorOperaciones("Quien prepara la programación no la revisa (segregación preparación/revisión).", "REVISOR_IGUAL_A_CREADOR", 403);
    let autorizadoPor = ambito.usuarioId;
    if (accion === "autorizar" && d.autorizacionId == null && d.vincularAutorizacion === true) {
      // UAT-02 P1-4: la autorización de la otra persona se localiza por CONTENIDO (operación + huella vigente) y por independencia; el usuario no copia ids. Se sigue consumiendo una sola vez dentro de esta transacción.
      if (p.estado !== "REVISADA") throw new ErrorOperaciones("La autorización por contenido exige una programación REVISADA.", "TRANSICION_INVALIDA", 409);
      const h = (await huellaActualTx(c, empresaId, ambito.entidadId, id)).huella;
      const [v] = await c.query<RowDataPacket[]>("SELECT id FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? AND operacion='F06_PAGO_AUTORIZAR' AND huella=? AND estado='VIGENTE' AND autorizado_por NOT IN (?,?,?) ORDER BY id LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, h, ambito.usuarioId, Number(p.creado_por), Number(p.revisado_por ?? 0)]);
      if (!v[0]) throw new ErrorOperaciones("Falta la firma de autorización de una persona independiente (distinta de quien prepara, revisa y ejecuta) sobre el contenido vigente de esta programación. Pídela desde la bandeja «Pendientes de autorizar».", "AUTORIZACION_REQUERIDA", 409);
      d = { ...d, autorizacionId: Number(v[0].id) };
    }
    if (accion === "autorizar") {
      if (d.autorizacionId != null) {   // F06: autorización de una segunda persona ligada al contenido, de un solo uso, consumida en esta misma transacción
        if (p.estado !== "REVISADA") throw new ErrorOperaciones("La autorización por contenido exige una programación REVISADA.", "TRANSICION_INVALIDA", 409);
        autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, idv(d.autorizacionId, "Autorización"), "F06_PAGO_AUTORIZAR", (await huellaActualTx(c, empresaId, ambito.entidadId, id)).huella, ambito.usuarioId);
        if (autorizadoPor === Number(p.creado_por) || autorizadoPor === Number(p.revisado_por)) throw new ErrorOperaciones("Quien autoriza no puede ser quien preparó ni quien revisó la programación.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
        const [tot] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) t FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=?", [empresaId, ambito.entidadId, id]);
        await exigirPoliticaTx(c, empresaId, ambito.entidadId, "F06_PAGO_AUTORIZAR", new Decimal(String(tot[0].t)), { primario: autorizadoPor, preparadorId: ambito.usuarioId, huella: (await huellaActualTx(c, empresaId, ambito.entidadId, id)).huella, extras: d.autorizacionesAdicionales, participantes: [Number(p.creado_por), Number(p.revisado_por)] });   // MIL-CONSOL-15
      } else {
        const [tot] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(monto),0) t FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=?", [empresaId, ambito.entidadId, id]);
        if (d.exigirContenido) throw new ErrorOperaciones("La autorización de un pago exige la autorización de otra persona ligada al contenido.", "AUTORIZACION_REQUERIDA", 400);
        await exigirPoliticaTx(c, empresaId, ambito.entidadId, "F06_PAGO_AUTORIZAR", new Decimal(String(tot[0].t)), { primario: null, preparadorId: ambito.usuarioId, huella: "", extras: null });   // la vía sin contenido no cumple una política vigente
      }
    }
    if (accion === "revocar") { const [ej] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND pago_id IS NOT NULL", [empresaId, ambito.entidadId, id]); if (Number(ej[0].n) > 0) throw new ErrorOperaciones("Hay pagos ejecutados vinculados: no se revoca; se reversa el pago por su escritor.", "PROGRAMACION_CON_PAGOS", 409); }
    if (accion === "cancelar") { const [ej] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND pago_id IS NOT NULL", [empresaId, ambito.entidadId, id]); if (Number(ej[0].n) > 0) throw new ErrorOperaciones("Hay líneas con pago vinculado: no se cancela.", "PROGRAMACION_CON_PAGOS", 409); }
    if (accion === "autorizar") {   // revalida saldos al autorizar
      for (const l of ls) {
        const [fr] = await c.query<RowDataPacket[]>("SELECT id, estado_admin, total_neto_pagar FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, l.factura_id]);
        const [ln] = await c.query<RowDataPacket[]>("SELECT monto FROM cxp_programacion_linea_lab WHERE programacion_id=? AND factura_id=?", [id, l.factura_id]);
        if (fr[0].estado_admin !== "REGISTRADA") throw new ErrorOperaciones(`La factura ${l.factura_id} fue anulada.`, "FACTURA_ANULADA");
        if (new Decimal(String(ln[0].monto)).gt(await saldoProgramable(c, empresaId, ambito.entidadId, fr[0], id))) throw new ErrorOperaciones(`La factura ${l.factura_id} ya no tiene saldo para este monto.`, "PROGRAMACION_EXCEDE_SALDO");
      }
    }
    await c.execute("UPDATE cxp_programacion_lab SET estado=?, version=version+1, autorizado_por=?, autorizado_en=?, revisado_por=?, revisado_en=? WHERE empresa_id=? AND entidad_id=? AND id=?", [t.a, accion === "autorizar" ? autorizadoPor : (accion === "revocar" || accion === "devolver") ? null : p.autorizado_por, accion === "autorizar" ? new Date() : (accion === "revocar" || accion === "devolver") ? null : p.autorizado_en, accion === "revisar" ? ambito.usuarioId : (accion === "devolver") ? null : p.revisado_por, accion === "revisar" ? new Date() : accion === "devolver" ? null : p.revisado_en, empresaId, ambito.entidadId, id]);
    await historial(c, empresaId, ambito.entidadId, id, accion.toUpperCase(), p.estado, t.a, ambito.usuarioId, motivo);
    await auditar(c, empresaId, ambito, `cxp_programacion_${accion}`, { programacionId: id, de: p.estado, a: t.a, motivo });
    return { programacionId: id, estado: t.a, version: version + 1 };
  });
}

/** Vincula el pago ya ejecutado por Tesorería a la línea programada. No mueve dinero ni crea asientos. */
export async function vincularPagoProgramacion(empresaId: number, ambito: AmbitoContable, d: { programacionId: unknown; facturaId: unknown; pagoId: unknown }) {
  const id = idv(d.programacionId, "Programación"), facturaId = idv(d.facturaId, "Factura"), pagoId = idv(d.pagoId, "Pago");
  return conTx(async c => {
    await c.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED").catch(() => undefined);
    await c.query("SELECT id FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, facturaId]);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    await laboratorio(c);
    const [ps] = await c.query<RowDataPacket[]>("SELECT * FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    const p = ps[0]; if (!p) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (p.estado !== "AUTORIZADA") throw new ErrorOperaciones("Solo una programación AUTORIZADA admite pagos vinculados.", "TRANSICION_INVALIDA", 409);
    const [ls] = await c.query<RowDataPacket[]>("SELECT id, monto, pago_id FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND factura_id=? FOR UPDATE", [empresaId, ambito.entidadId, id, facturaId]);
    if (!ls.length) throw new ErrorOperaciones("La factura no está en esta programación.", "LINEA_NO_ENCONTRADA", 404);
    if (ls[0].pago_id) throw new ErrorOperaciones("La línea ya tiene un pago vinculado.", "LINEA_YA_PAGADA", 409);
    const [ap] = await c.query<RowDataPacket[]>("SELECT a.monto, p.estado FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.id=a.pago_id WHERE a.pago_id=? AND a.factura_id=? AND p.empresa_id=? AND p.entidad_id=?", [pagoId, facturaId, empresaId, ambito.entidadId]);
    if (!ap.length || ap[0].estado === "REVERSADO") throw new ErrorOperaciones("El pago no existe, está reversado o no aplica a esa factura.", "PAGO_NO_VALIDO", 409);
    if (!new Decimal(String(ap[0].monto)).eq(String(ls[0].monto))) throw new ErrorOperaciones("El monto del pago difiere del programado (no hay política de tolerancia).", "MONTO_DISTINTO", 409);
    const [uso] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND pago_id=? AND factura_id=?", [empresaId, ambito.entidadId, pagoId, facturaId]);
    if (Number(uso[0].n) > 0) throw new ErrorOperaciones("Ese pago ya cubre otra línea programada.", "PAGO_YA_VINCULADO", 409);
    await c.execute("UPDATE cxp_programacion_linea_lab SET pago_id=? WHERE id=?", [pagoId, ls[0].id]);
    const [pend] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND pago_id IS NULL", [empresaId, ambito.entidadId, id]);
    let estado = "AUTORIZADA";
    if (Number(pend[0].n) === 0) { estado = "EJECUTADA"; await c.execute("UPDATE cxp_programacion_lab SET estado='EJECUTADA', version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]); }
    await historial(c, empresaId, ambito.entidadId, id, "VINCULAR_PAGO", "AUTORIZADA", estado, ambito.usuarioId, `factura ${facturaId} · pago ${pagoId}`);
    await auditar(c, empresaId, ambito, "cxp_programacion_vincular_pago", { programacionId: id, facturaId, pagoId });
    return { programacionId: id, estado };
  });
}

/**
 * F06: EJECUCIÓN de una línea autorizada por el escritor propietario de Tesorería/CxP (`pagarFacturasConDesembolsoCxp`, que exige un desembolso EMITIDO por Tesorería) y vínculo a la línea.
 * Anti doble ejecución: solo una programación AUTORIZADA; la clave de idempotencia es DETERMINISTA por (programación, factura) — repetir o concurrir devuelve el mismo pago —;
 * un desembolso ya aplicado se rechaza por el propio escritor y una línea con pago vinculado se rechaza aquí. Esta función no crea movimientos bancarios ni asientos por sí misma.
 */
export async function ejecutarLineaProgramacionLab(empresaId: number, ambito: AmbitoContable, d: { programacionId: unknown; facturaId: unknown; desembolsoId: unknown }) {
  const id = idv(d.programacionId, "Programación"), facturaId = idv(d.facturaId, "Factura"), desembolsoId = idv(d.desembolsoId, "Desembolso");
  const linea = await conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    await laboratorio(c);
    const [ps] = await c.query<RowDataPacket[]>("SELECT estado FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]);
    if (!ps[0]) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
    if (ps[0].estado !== "AUTORIZADA") throw new ErrorOperaciones("Solo una programación AUTORIZADA se ejecuta.", "TRANSICION_INVALIDA", 409);
    const [ls] = await c.query<RowDataPacket[]>("SELECT monto, pago_id FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND factura_id=?", [empresaId, ambito.entidadId, id, facturaId]);
    if (!ls[0]) throw new ErrorOperaciones("La factura no está en esta programación.", "LINEA_NO_ENCONTRADA", 404);
    return { monto: new Decimal(String(ls[0].monto)).toFixed(2), pagoId: ls[0].pago_id == null ? null : Number(ls[0].pago_id) };
  });
  const clave = `f06-${empresaId}-${ambito.entidadId}-${id}-${facturaId}`;
  const pago = await pagarFacturasConDesembolsoCxp(empresaId, ambito, { desembolsoId, aplicaciones: [{ facturaId, monto: linea.monto }], claveIdempotencia: clave, observaciones: `Programación ${id}` });
  if (linea.pagoId !== null) {
    if (linea.pagoId === pago.pagoId) return { programacionId: id, facturaId, pagoId: pago.pagoId, repetido: true };
    throw new ErrorOperaciones("La línea ya tiene un pago vinculado.", "LINEA_YA_PAGADA", 409);
  }
  try { const v = await vincularPagoProgramacion(empresaId, ambito, { programacionId: id, facturaId, pagoId: pago.pagoId }); return { programacionId: id, facturaId, pagoId: pago.pagoId, estado: v.estado, repetido: pago.repetido }; }
  catch (e) {   // una ejecución concurrente con la misma clave ya vinculó ESE mismo pago: es el mismo resultado, no un segundo pago
    if ((e as { codigo?: string }).codigo === "LINEA_YA_PAGADA") { const [r] = await (await import("@/lib/db")).getPool().query<RowDataPacket[]>("SELECT pago_id FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND factura_id=?", [empresaId, ambito.entidadId, id, facturaId]); if (Number(r[0]?.pago_id) === pago.pagoId) return { programacionId: id, facturaId, pagoId: pago.pagoId, repetido: true }; }
    throw e;
  }
}

/** UAT-02 P0-3: moneda REGISTRADA por factura (`cxp_factura_moneda_lab`); sin registro → SIN_MONEDA. Nunca se infiere ni se convierte. */
async function monedasRegistradas(c: PoolConnection, empresaId: number, entidadId: number, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const [r] = await c.query<RowDataPacket[]>(`SELECT factura_id, moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${ids.map(() => "?").join(",")})`, [empresaId, entidadId, ...ids]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]]; throw e; });
  return new Map(r.map(x => [Number(x.factura_id), String(x.moneda)]));
}
export async function listarProgramacionesPagos(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [ps] = await c.query<RowDataPacket[]>("SELECT id, referencia, DATE_FORMAT(fecha_programada,'%Y-%m-%d') fecha, estado, version, creado_por, autorizado_por, revisado_por FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 100", [empresaId, ambito.entidadId]);
    const ids = ps.map(p => Number(p.id));
    const [ls] = ids.length ? await c.query<RowDataPacket[]>(`SELECT l.programacion_id, l.factura_id, l.proveedor_id, l.monto, l.pago_id, pg.estado pago_estado, f.serie, f.numero FROM cxp_programacion_linea_lab l JOIN cxp_facturas f ON f.empresa_id=l.empresa_id AND f.entidad_id=l.entidad_id AND f.id=l.factura_id
      LEFT JOIN cxp_pagos pg ON pg.id=l.pago_id WHERE l.empresa_id=? AND l.entidad_id=? AND l.programacion_id IN (${ids.map(() => "?").join(",")}) ORDER BY l.factura_id`, [empresaId, ambito.entidadId, ...ids]) : [[]];
    const [hs] = ids.length ? await c.query<RowDataPacket[]>(`SELECT programacion_id, accion, de_estado, a_estado, usuario_id, motivo, DATE_FORMAT(momento,'%Y-%m-%d %H:%i:%s') momento FROM cxp_programacion_hist_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`, [empresaId, ambito.entidadId, ...ids]) : [[]];
    // UAT-02: desembolso de Tesorería iniciado desde cada línea (clave determinista `prog-empresa-entidad-programación-factura-n`); el vigente = no anulado.
    const [dsx] = ids.length ? await c.query<RowDataPacket[]>("SELECT id, clave_idempotencia, numero_voucher, estado, monto, moneda, instrumento FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia LIKE ? ORDER BY id", [empresaId, ambito.entidadId, `prog-${empresaId}-${ambito.entidadId}-%`]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]]; throw e; }) : [[]];
    const monedas = await monedasRegistradas(c, empresaId, ambito.entidadId, [...new Set(ls.map(l => Number(l.factura_id)))]);
    const desembolsoDe = (prog: number, fact: number) => { const pref = `prog-${empresaId}-${ambito.entidadId}-${prog}-${fact}-`, m = dsx.filter(x => String(x.clave_idempotencia).startsWith(pref)), v = m.find(x => x.estado !== "ANULADO") ?? null;
      return v ? { id: Number(v.id), voucher: v.numero_voucher ?? null, estado: String(v.estado), monto: new Decimal(String(v.monto)).toFixed(2), moneda: String(v.moneda), instrumento: String(v.instrumento), anulados: m.length - 1 } : null; };
    return ps.map(p => {
      const lineas = ls.filter(l => Number(l.programacion_id) === Number(p.id)).map(l => ({ desembolso: desembolsoDe(Number(p.id), Number(l.factura_id)), facturaId: Number(l.factura_id), factura: `${l.serie ? `${l.serie}-` : ""}${l.numero}`, proveedorId: Number(l.proveedor_id), monto: new Decimal(String(l.monto)).toFixed(2), moneda: monedas.get(Number(l.factura_id)) ?? "SIN_MONEDA", pagoId: l.pago_id ? Number(l.pago_id) : null, ejecucion: !l.pago_id ? "PENDIENTE" : l.pago_estado === "REVERSADO" ? "PAGO_REVERSADO" : "PAGADA" }));
      const porProveedor = [...lineas.reduce((m, l) => m.set(`${l.proveedorId}|${l.moneda}`, (m.get(`${l.proveedorId}|${l.moneda}`) ?? new Decimal(0)).plus(l.monto)), new Map<string, Decimal>())].map(([k, t]) => ({ proveedorId: Number(k.split("|")[0]), moneda: k.split("|")[1], total: t.toFixed(2) }));
      const totalesPorMoneda = [...lineas.reduce((m, l) => m.set(l.moneda, (m.get(l.moneda) ?? new Decimal(0)).plus(l.monto)), new Map<string, Decimal>())].map(([moneda, t]) => ({ moneda, total: t.toFixed(2) }));
      return { id: Number(p.id), referencia: String(p.referencia), fechaProgramada: String(p.fecha), estado: String(p.estado), version: Number(p.version), creadoPor: Number(p.creado_por), autorizadoPor: p.autorizado_por ? Number(p.autorizado_por) : null, revisadoPor: p.revisado_por ? Number(p.revisado_por) : null, total: totalesPorMoneda.length <= 1 ? (totalesPorMoneda[0]?.total ?? "0.00") : null, totalesPorMoneda, lineas, porProveedor, historial: hs.filter(h => Number(h.programacion_id) === Number(p.id)).map(h => ({ accion: String(h.accion), de: h.de_estado ? String(h.de_estado) : null, a: String(h.a_estado), usuarioId: Number(h.usuario_id), motivo: h.motivo ? String(h.motivo) : null, momento: String(h.momento) })) };
    });
  });
}

/** Calendario de vencimientos y previsión de desembolsos (lectura). Sin fecha de vencimiento registrada → «sin vencimiento»; nunca se inventa una. */
export async function calendarioPagosCxp(empresaId: number, ambito: AmbitoContable, d: { desde?: unknown; hasta?: unknown } = {}) {
  const desde = d.desde ? fechaIso(d.desde) : null, hasta = d.hasta ? fechaIso(d.hasta) : null;
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [fs] = await c.query<RowDataPacket[]>(`SELECT f.id, f.proveedor_id, f.serie, f.numero, f.total_neto_pagar, DATE_FORMAT(f.fecha_vencimiento,'%Y-%m-%d') vence FROM cxp_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin='REGISTRADA' ORDER BY f.id`, [empresaId, ambito.entidadId]);
    const ids = fs.map(f => Number(f.id));
    const pagado = ids.length ? await obtenerAplicado(empresaId, ambito.entidadId, ids, c) : new Map<number, string>();
    const cred = ids.length ? await anticiposAplicadosLab(c, empresaId, ambito.entidadId, ids) : new Map<number, Decimal>();
    const [pr] = await c.query<RowDataPacket[]>(`SELECT l.factura_id, SUM(l.monto) t FROM cxp_programacion_linea_lab l JOIN cxp_programacion_lab p ON p.empresa_id=l.empresa_id AND p.entidad_id=l.entidad_id AND p.id=l.programacion_id WHERE l.empresa_id=? AND l.entidad_id=? AND p.estado IN ('BORRADOR','SOLICITADA','AUTORIZADA') AND l.pago_id IS NULL GROUP BY l.factura_id`, [empresaId, ambito.entidadId]);
    const programado = new Map(pr.map(r => [Number(r.factura_id), new Decimal(String(r.t))]));
    const monedasCal = await monedasRegistradas(c, empresaId, ambito.entidadId, ids);
    const docs = fs.map(f => { const fid = Number(f.id); const saldo = new Decimal(String(f.total_neto_pagar)).minus(pagado.get(fid) ?? "0").minus(cred.get(fid) ?? 0); const prog = programado.get(fid) ?? new Decimal(0);
      return { facturaId: fid, moneda: monedasCal.get(fid) ?? "SIN_MONEDA", factura: `${f.serie ? `${f.serie}-` : ""}${f.numero}`, proveedorId: Number(f.proveedor_id), vence: f.vence ? String(f.vence) : null, saldo: saldo.toFixed(2), programado: prog.toFixed(2), sinProgramar: Decimal.max(saldo.minus(prog), 0).toFixed(2) }; })
      .filter(x => new Decimal(x.saldo).gt(0) && (!desde || !x.vence || x.vence >= desde) && (!hasta || !x.vence || x.vence <= hasta));
    const porFecha = new Map<string, Decimal>();   // clave fecha|moneda: GTQ y USD (y SIN_MONEDA) nunca se suman entre sí
    for (const x of docs) { const k = `${x.vence ?? "SIN_VENCIMIENTO"}|${x.moneda}`; porFecha.set(k, (porFecha.get(k) ?? new Decimal(0)).plus(x.saldo)); }
    const [prev] = await c.query<RowDataPacket[]>(`SELECT DATE_FORMAT(p.fecha_programada,'%Y-%m-%d') fecha, p.estado, COALESCE(m.moneda,'SIN_MONEDA') moneda, SUM(l.monto) t FROM cxp_programacion_lab p JOIN cxp_programacion_linea_lab l ON l.empresa_id=p.empresa_id AND l.entidad_id=p.entidad_id AND l.programacion_id=p.id
      LEFT JOIN cxp_factura_moneda_lab m ON m.empresa_id=l.empresa_id AND m.entidad_id=l.entidad_id AND m.factura_id=l.factura_id
      WHERE p.empresa_id=? AND p.entidad_id=? AND p.estado IN ('SOLICITADA','AUTORIZADA') AND l.pago_id IS NULL GROUP BY p.fecha_programada, p.estado, COALESCE(m.moneda,'SIN_MONEDA') ORDER BY p.fecha_programada`, [empresaId, ambito.entidadId]);
    return { documentos: docs, vencimientos: [...porFecha].map(([k, t]) => ({ fecha: k.split("|")[0], moneda: k.split("|")[1], saldo: t.toFixed(2) })).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.moneda.localeCompare(b.moneda)),
      previsionDesembolsos: prev.map(r => ({ fecha: String(r.fecha), estado: String(r.estado), moneda: String(r.moneda), total: new Decimal(String(r.t)).toFixed(2) })) };
  });
}

/**
 * UAT-02 P1-4 — Bandeja «Pendientes de autorizar»: programaciones REVISADAS con su contenido legible (documentos, proveedor, moneda, importes), los roles de cada persona
 * (preparó, revisó) y las firmas vigentes sobre el contenido ACTUAL. La huella nunca viaja desde el cliente: el servidor la recalcula al firmar y al autorizar.
 */
export async function bandejaAutorizacionProgramaciones(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    await laboratorio(c);
    const [ps] = await c.query<RowDataPacket[]>("SELECT id, referencia, DATE_FORMAT(fecha_programada,'%Y-%m-%d') fecha, version, creado_por, revisado_por FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND estado='REVISADA' ORDER BY id", [empresaId, ambito.entidadId]);
    const out = [];
    for (const p of ps) {
      const [ls] = await c.query<RowDataPacket[]>(`SELECT l.factura_id, l.monto, f.serie, f.numero, f.proveedor_id, pr.nombre_comercial proveedor, COALESCE(m.moneda,'SIN_MONEDA') moneda FROM cxp_programacion_linea_lab l JOIN cxp_facturas f ON f.empresa_id=l.empresa_id AND f.entidad_id=l.entidad_id AND f.id=l.factura_id
        LEFT JOIN compras_proveedores pr ON pr.empresa_id=f.empresa_id AND pr.id=f.proveedor_id LEFT JOIN cxp_factura_moneda_lab m ON m.empresa_id=l.empresa_id AND m.entidad_id=l.entidad_id AND m.factura_id=l.factura_id
        WHERE l.empresa_id=? AND l.entidad_id=? AND l.programacion_id=? ORDER BY l.factura_id`, [empresaId, ambito.entidadId, p.id]);
      const h = (await huellaActualTx(c, empresaId, ambito.entidadId, Number(p.id))).huella;
      const [fs] = await c.query<RowDataPacket[]>("SELECT id, autorizado_por FROM cont_autorizaciones_contenido_lab WHERE empresa_id=? AND entidad_id=? AND operacion='F06_PAGO_AUTORIZAR' AND huella=? AND estado='VIGENTE' ORDER BY id", [empresaId, ambito.entidadId, h]);
      const tot = new Map<string, Decimal>(); for (const l of ls) tot.set(String(l.moneda), (tot.get(String(l.moneda)) ?? new Decimal(0)).plus(String(l.monto)));
      const creado = Number(p.creado_por), revisado = p.revisado_por == null ? null : Number(p.revisado_por), yo = ambito.usuarioId;
      out.push({ programacionId: Number(p.id), referencia: String(p.referencia), fechaProgramada: String(p.fecha), version: Number(p.version), preparadoPor: creado, revisadoPor: revisado,
        lineas: ls.map(l => ({ facturaId: Number(l.factura_id), documento: `${l.serie ? `${l.serie}-` : ""}${l.numero}`, proveedorId: Number(l.proveedor_id), proveedor: l.proveedor ? String(l.proveedor) : null, moneda: String(l.moneda), monto: new Decimal(String(l.monto)).toFixed(2) })),
        totalesPorMoneda: [...tot].map(([moneda, t]) => ({ moneda, total: t.toFixed(2) })), huellaCorta: h.slice(0, 12),
        firmas: fs.map(x => ({ autorizacionId: Number(x.id), autorizadoPor: Number(x.autorizado_por), esMia: Number(x.autorizado_por) === yo })),
        puedeFirmar: yo !== creado && yo !== revisado, puedeAutorizar: yo !== creado && fs.some(x => Number(x.autorizado_por) !== yo && Number(x.autorizado_por) !== creado && Number(x.autorizado_por) !== revisado) });
    }
    return out;
  });
}
/** Firma de la segunda persona desde la bandeja: el servidor recalcula la huella del contenido vigente; quien prepara o revisa no puede firmar. */
export async function firmarProgramacionDesdeBandeja(empresaId: number, ambito: AmbitoContable, programacionId: unknown) {
  const id = idv(programacionId, "Programación");
  const [p] = await conTx(async c => c.query<RowDataPacket[]>("SELECT creado_por, revisado_por FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, id]));
  if (!p[0]) throw new ErrorOperaciones("Programación no encontrada.", "DOCUMENTO_NO_ENCONTRADO", 404);
  if (Number(p[0].creado_por) === ambito.usuarioId || Number(p[0].revisado_por) === ambito.usuarioId) throw new ErrorOperaciones("Quien prepara o revisa la programación no puede firmar su autorización: debe hacerlo otra persona.", "AUTORIZADOR_NO_INDEPENDIENTE", 403);
  const huella = await huellaProgramacionParaAutorizar(empresaId, ambito, id);
  return emitirAutorizacionContenidoLab(empresaId, ambito, "F06_PAGO_AUTORIZAR", huella);
}
