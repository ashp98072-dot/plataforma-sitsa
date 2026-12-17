import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "./ambito";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { registrarAsientoTx } from "./asientos";
import { ROLES_CONTROL_TERCEROS } from "./control-terceros";
import { conTx, ErrorEstados, exigirGestionTx, lectura } from "./estados/estados";

/**
 * B20 (trazabilidad de documento de origen) y B15 (reversión vinculada de partidas manuales).
 * Trazabilidad: de un asiento al documento que lo originó (evento del motor, transferencia, saldos iniciales, cierre) o «manual», con reversos vinculados; SOLO LECTURA.
 * Reversión: solo partidas MANUALES; las que tienen un escritor propietario se revierten por ese escritor (motor, transferencias, saldos iniciales, cierre).
 */
export type Linea = { cuentaId: number; codigo: string; nombre: string; debe: string; haber: string; rolControl: string | null };
export type Traza = {
  asiento: { id: number; numero: string; fecha: string; glosa: string | null; estado: string; creadoPor: string | null };
  lineas: Linea[]; totales: { debe: string; haber: string; cuadra: boolean };
  origen: { clase: "EVENTO" | "TRANSFERENCIA" | "SALDOS_INICIALES" | "CIERRE" | "REVERSO_MANUAL" | "MANUAL"; escritorPropietario: string | null; evento: { id: number; tipo: string; origenTipo: string | null; origenId: number | null; reversoDeId: number | null; facturaId: number | null } | null; documento: { tipo: string; id: number; referencia: string; estado: string | null } | null };
  reversaA: { asientoId: number; numero: string } | null; reversadoPor: { asientoId: number; numero: string; fecha: string; motivo: string } | null;
  reversible: { si: boolean; motivo: string | null };
};
const f2 = (v: unknown) => Number(v).toFixed(2);
const PREFIJOS_ESCRITOR: [RegExp, Traza["origen"]["clase"], string][] = [[/^TRF-LAB-/, "TRANSFERENCIA", "Transferencias entre cuentas propias"], [/^(RV-)?SI-/, "SALDOS_INICIALES", "Saldos iniciales"], [/^(RV-)?CI-/, "CIERRE", "Cierre contable"], [/^AJ-/, "CIERRE", "Ajuste de cierre"]];

async function documentoDe(c: PoolConnection, e: ScopeEv, ev: { origenTipo: string | null; origenId: number | null; facturaId: number | null }): Promise<Traza["origen"]["documento"]> {
  const one = async (sql: string, p: unknown[]) => { try { const [r] = await c.query<RowDataPacket[]>(sql, p); return r[0] ?? null; } catch { return null; } };
  const t = ev.origenTipo ?? "", id = ev.origenId;
  if (t === "TES_TRANSITO" && id) { const r = await one("SELECT origen_tipo, origen_id, estado FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e.empresaId, e.entidadId, id]); if (r) return { tipo: "Tránsito bancario (G04)", id, referencia: `${r.origen_tipo}#${r.origen_id}`, estado: String(r.estado) }; }
  if (t === "TES_MOVIMIENTO" && id) { const r = await one("SELECT tipo, monto, estado FROM tes_movimientos_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e.empresaId, e.entidadId, id]); if (r) return { tipo: "Movimiento bancario (G06/G08)", id, referencia: `${r.tipo} ${f2(r.monto)}`, estado: String(r.estado) }; }
  if (/CXP_FACTURA|CXP_OBLIGACION/.test(t) && id) { const r = await one("SELECT numero_documento, estado_admin FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [e.empresaId, e.entidadId, id]); if (r) return { tipo: "Factura de proveedor (CxP)", id, referencia: String(r.numero_documento), estado: String(r.estado_admin) }; }
  if (ev.facturaId) { const r = await one("SELECT numero_factura, estado_admin FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [e.empresaId, e.entidadId, ev.facturaId]); if (r) return { tipo: "Factura emitida", id: ev.facturaId, referencia: String(r.numero_factura), estado: String(r.estado_admin) }; }
  return t && id ? { tipo: t, id, referencia: `${t}#${id}`, estado: null } : null;
}
type ScopeEv = { empresaId: number; entidadId: number };

export async function trazarAsiento(empresaId: number, entidadId: number, d: { asientoId?: unknown; numero?: unknown }): Promise<Traza> {
  const asientoId = d.asientoId == null || d.asientoId === "" ? null : Number(d.asientoId), numero = typeof d.numero === "string" ? d.numero.trim() : "";
  if ((asientoId === null || !Number.isSafeInteger(asientoId) || asientoId < 1) && !numero) throw new ErrorEstados("Indica el id o el número del asiento.", "CAMPO_INVALIDO", 400);
  return lectura(async c => {
    const [as] = await c.query<RowDataPacket[]>(asientoId ? "SELECT id, numero, fecha, glosa, estado, creado_por FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id=?" : "SELECT id, numero, fecha, glosa, estado, creado_por FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND numero=? ORDER BY id LIMIT 1", [empresaId, entidadId, asientoId ?? numero]);
    if (!as.length) throw new ErrorEstados("El asiento no existe en esta entidad.", "ASIENTO_NO_ENCONTRADO", 404);
    const a = as[0], id = Number(a.id), e = { empresaId, entidadId };
    const [ls] = await c.query<RowDataPacket[]>(`SELECT d.cuenta_id, cu.codigo, cu.nombre, d.debe, d.haber, (SELECT r.rol FROM cont_cuentas_rol r WHERE r.empresa_id=d.empresa_id AND r.entidad_id=d.entidad_id AND r.cuenta_id=d.cuenta_id AND r.activa=1 AND r.rol IN (${ROLES_CONTROL_TERCEROS.map(() => "?").join(",")}) LIMIT 1) rol
      FROM cont_asiento_detalle d JOIN cont_cuentas cu ON cu.id=d.cuenta_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.asiento_id=? ORDER BY d.id`, [...ROLES_CONTROL_TERCEROS, empresaId, entidadId, id]);
    const lineas: Linea[] = ls.map(l => ({ cuentaId: Number(l.cuenta_id), codigo: String(l.codigo), nombre: String(l.nombre), debe: f2(l.debe), haber: f2(l.haber), rolControl: l.rol ? String(l.rol) : null }));
    const debe = lineas.reduce((t, l) => t + Math.round(Number(l.debe) * 100), 0), haber = lineas.reduce((t, l) => t + Math.round(Number(l.haber) * 100), 0);
    const [evs] = await c.query<RowDataPacket[]>("SELECT id, tipo_evento, origen_tipo, origen_id, reverso_de_id, factura_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id LIMIT 1", [empresaId, entidadId, id]);
    const [esRev] = await c.query<RowDataPacket[]>("SELECT r.asiento_id, o.numero FROM cont_asientos_reverso_lab r JOIN cont_asientos o ON o.id=r.asiento_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.reverso_asiento_id=?", [empresaId, entidadId, id]);
    const [rev] = await c.query<RowDataPacket[]>("SELECT r.reverso_asiento_id, o.numero, r.fecha, r.motivo FROM cont_asientos_reverso_lab r JOIN cont_asientos o ON o.id=r.reverso_asiento_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.asiento_id=?", [empresaId, entidadId, id]);
    let origen: Traza["origen"];
    const pre = PREFIJOS_ESCRITOR.find(([re]) => re.test(String(a.numero)));
    if (evs.length) { const ev = { id: Number(evs[0].id), tipo: String(evs[0].tipo_evento), origenTipo: evs[0].origen_tipo ? String(evs[0].origen_tipo) : null, origenId: evs[0].origen_id == null ? null : Number(evs[0].origen_id), reversoDeId: evs[0].reverso_de_id == null ? null : Number(evs[0].reverso_de_id), facturaId: evs[0].factura_id == null ? null : Number(evs[0].factura_id) };
      origen = { clase: "EVENTO", escritorPropietario: "Motor contable (evento " + ev.tipo + ")", evento: ev, documento: await documentoDe(c, e, ev) }; }
    else if (pre) { let doc: Traza["origen"]["documento"] = null; if (pre[1] === "TRANSFERENCIA") { const m = /^TRF-LAB-(\d+)/.exec(String(a.numero)); if (m) { const [t] = await c.query<RowDataPacket[]>("SELECT monto, estado FROM tes_transferencias_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidadId, Number(m[1])]); if (t.length) doc = { tipo: "Transferencia entre cuentas propias (G07)", id: Number(m[1]), referencia: f2(t[0].monto), estado: String(t[0].estado) }; } } origen = { clase: pre[1], escritorPropietario: pre[2], evento: null, documento: doc }; }
    else if (esRev.length) origen = { clase: "REVERSO_MANUAL", escritorPropietario: null, evento: null, documento: null };
    else origen = { clase: "MANUAL", escritorPropietario: null, evento: null, documento: null };
    let reversible: Traza["reversible"] = { si: true, motivo: null };
    if (origen.clase !== "MANUAL") reversible = { si: false, motivo: origen.clase === "REVERSO_MANUAL" ? "Es un asiento de reversión: no se revierte otra vez." : `Tiene escritor propietario (${origen.escritorPropietario}): se revierte por ese escritor.` };
    else if (rev.length) reversible = { si: false, motivo: "Ya fue revertido." };
    else if (lineas.some(l => l.rolControl)) reversible = { si: false, motivo: "Mueve una cuenta de control de terceros: solo un escritor autorizado con auxiliar puede moverla." };
    return { asiento: { id, numero: String(a.numero), fecha: String(a.fecha instanceof Date ? a.fecha.toISOString().slice(0, 10) : a.fecha).slice(0, 10), glosa: a.glosa ?? null, estado: String(a.estado), creadoPor: a.creado_por ?? null }, lineas, totales: { debe: (debe / 100).toFixed(2), haber: (haber / 100).toFixed(2), cuadra: debe === haber }, origen,
      reversaA: esRev.length ? { asientoId: Number(esRev[0].asiento_id), numero: String(esRev[0].numero) } : null,
      reversadoPor: rev.length ? { asientoId: Number(rev[0].reverso_asiento_id), numero: String(rev[0].numero), fecha: String(rev[0].fecha instanceof Date ? rev[0].fecha.toISOString().slice(0, 10) : rev[0].fecha).slice(0, 10), motivo: String(rev[0].motivo) } : null, reversible };
  });
}

/** Reversión vinculada de una partida MANUAL: asiento espejo (debe↔haber), una sola vez, en período abierto, con motivo, B1 de gestión y auditoría. */
export async function reversarAsientoManual(empresaId: number, usuario: string, ambito: AmbitoContable, d: { asientoId: unknown; fecha: unknown; motivo: unknown }) {
  const asientoId = Number(d.asientoId), fecha = String(d.fecha ?? ""), motivo = String(d.motivo ?? "").replace(/\s+/g, " ").trim();
  if (!Number.isSafeInteger(asientoId) || asientoId < 1) throw new ErrorEstados("Asiento inválido.", "CAMPO_INVALIDO", 400);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(`${fecha}T00:00:00Z`)) || new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new ErrorEstados("Fecha inválida.", "CAMPO_INVALIDO", 400);
  if (motivo.length < 10 || motivo.length > 300) throw new ErrorEstados("El motivo debe tener entre 10 y 300 caracteres.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito);
    const [as] = await c.query<RowDataPacket[]>("SELECT id, numero, glosa FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, asientoId]);
    if (!as.length) throw new ErrorEstados("El asiento no existe en esta entidad.", "ASIENTO_NO_ENCONTRADO", 404);
    const [ya] = await c.query<RowDataPacket[]>("SELECT reverso_asiento_id FROM cont_asientos_reverso_lab WHERE empresa_id=? AND entidad_id=? AND (asiento_id=? OR reverso_asiento_id=?) FOR UPDATE", [empresaId, ambito.entidadId, asientoId, asientoId]);
    if (ya.length) throw new ErrorEstados("El asiento ya fue revertido o es una reversión.", "YA_REVERTIDO", 409);
    const [ev] = await c.query<RowDataPacket[]>("SELECT id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND asiento_id=? LIMIT 1", [empresaId, ambito.entidadId, asientoId]);
    const pre = PREFIJOS_ESCRITOR.find(([re]) => re.test(String(as[0].numero)));
    if (ev.length || pre) throw new ErrorEstados(`La partida tiene escritor propietario (${ev.length ? "motor contable" : pre![2]}): se revierte por ese escritor.`, "ESCRITOR_PROPIETARIO", 409);
    const [ls] = await c.query<RowDataPacket[]>("SELECT cuenta_id, debe, haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id", [empresaId, ambito.entidadId, asientoId]);
    const numero = `REV-${String(as[0].numero)}`.slice(0, 40);
    const espejo = await registrarAsientoTx(c, empresaId, usuario, { numero, fecha, glosa: `REVERSIÓN de #${asientoId}: ${motivo}`.slice(0, 250), lineas: ls.map(l => ({ cuentaId: Number(l.cuenta_id), debe: Number(l.haber), haber: Number(l.debe) })) }, ambito);   // sin escritor autorizado: si toca una cuenta de control se rechaza
    await c.execute("INSERT INTO cont_asientos_reverso_lab (empresa_id, entidad_id, asiento_id, reverso_asiento_id, fecha, motivo, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, asientoId, espejo, fecha, motivo, usuario]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "revertir_partida_manual", detalle: `Entidad #${ambito.entidadId}; asiento #${asientoId} → reverso #${espejo}.` });
    return { asientoId, reversoAsientoId: espejo, numero };
  });
}
