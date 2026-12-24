/**
 * MIL-ACEL-CIERRE-03 P1-A (Q03) — SOLO laboratorio: conciliación contable de combustible consumo ↔ factura de proveedor (CxP) ↔ obligación ↔ pago.
 *  - El consumo (vale) y los enlaces son CONTROL: no generan asientos. El gasto lo reconoce la factura por Compras/CxP, de modo que consumo + factura nunca duplican el gasto.
 *  - Estados calculados: PENDIENTE_FACTURAR, FACTURADO, PARCIAL, DIFERENCIA_CANTIDAD, DIFERENCIA_IMPORTE; posible duplicado (mismo proveedor/fecha/galones/importe con otra referencia).
 *  - Tolerancias configurables por entidad (lab; por defecto 0). Redondeo: galones a 3 decimales y importes a 2 (aritmética entera, sin flotantes). No modifica los contratos operativos de combustible.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

const Z = BigInt(0);
export class ErrorComb extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorComb(m, c, s);
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
/** Decimal exacto en milésimas (galones) o centésimas (importes) como entero; rechaza más decimales de los permitidos. */
const dec = (v: unknown, campo: string, escala: 2 | 3, permitirCero = false) => {
  const s = String(v ?? "").trim(); const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(s); if (!m || (m[2] ?? "").length > escala) throw err(`${campo} inválido (máximo ${escala} decimales).`, "CAMPO_INVALIDO", 400);
  const n = BigInt(m[1]) * BigInt(10 ** escala) + BigInt((m[2] ?? "").padEnd(escala, "0") || "0"); if (n === Z && !permitirCero) throw err(`${campo} debe ser mayor que cero.`, "CAMPO_INVALIDO", 400); return n;
};
const txt = (n: bigint, escala: number): string => { if (n < Z) return `-${txt(-n, escala)}`; const s = n.toString().padStart(escala + 1, "0"); return `${s.slice(0, -escala)}.${s.slice(-escala)}`; };
const fecha = (v: unknown) => { const s = String(v ?? ""); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw err("Fecha inválida (AAAA-MM-DD).", "CAMPO_INVALIDO", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400); return s; };
const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, e: number, a: AmbitoContable) => { const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const hist = (c: PoolConnection, e: number, ent: number, t: string, id: number, accion: string, u: number, d: unknown) => c.execute("INSERT INTO cont_comb_hist_lab (empresa_id, entidad_id, ref_tipo, ref_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?,?)", [e, ent, t, id, accion, u, d == null ? null : JSON.stringify(d).slice(0, 1500)]);
const abs = (n: bigint) => (n < Z ? -n : n);

export async function configurarToleranciasCombLab(empresaId: number, ambito: AmbitoContable, x: { tolGalones?: unknown; tolImporte?: unknown }) {
  const tg = dec(x.tolGalones ?? "0", "Tolerancia de galones", 3, true), ti = dec(x.tolImporte ?? "0", "Tolerancia de importe", 2, true);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    await c.execute("INSERT INTO cont_comb_config_lab (empresa_id, entidad_id, tol_galones, tol_importe, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE tol_galones=VALUES(tol_galones), tol_importe=VALUES(tol_importe), version=version+1, actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, txt(tg, 3), txt(ti, 2), ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", 0, "TOLERANCIAS", ambito.usuarioId, { tolGalones: txt(tg, 3), tolImporte: txt(ti, 2) });
    return { tolGalones: txt(tg, 3), tolImporte: txt(ti, 2) };
  });
}

export async function registrarConsumoCombLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const prov = entero(x.proveedorId, "proveedorId"), ref = String(x.referencia ?? "").trim(); if (ref.length < 1 || ref.length > 60) throw err("Referencia del vale: entre 1 y 60 caracteres.", "CAMPO_INVALIDO", 400);
  const f = fecha(x.fecha), g = dec(x.galones, "Galones", 3), i = dec(x.importe, "Importe", 2), cl = clave(x.clave), h = huella({ prov, ref, f, g: String(g), i: String(i) });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_comb_consumo_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [empresaId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { consumoId: Number(pv[0].id), repetido: true }; }
    const [p] = await c.query<RowDataPacket[]>("SELECT proveedor_id FROM cxp_proveedor_fiscal WHERE empresa_id=? AND entidad_id=? AND proveedor_id=?", [empresaId, ambito.entidadId, prov]);
    if (!p[0]) throw err("El proveedor no está configurado fiscalmente en esta entidad.", "PROVEEDOR_NO_ENCONTRADO", 404);
    try {
      const [r] = await c.execute("INSERT INTO cont_comb_consumo_lab (empresa_id, entidad_id, proveedor_id, referencia, fecha, galones, importe, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, prov, ref, f, txt(g, 3), txt(i, 2), cl, h, ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "CONSUMO", id, "REGISTRAR", ambito.usuarioId, { ref, galones: txt(g, 3), importe: txt(i, 2) });
      return { consumoId: id, repetido: false };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ese vale ya fue registrado para el proveedor.", "VALE_DUPLICADO"); throw e; }
  });
}

export async function enlazarFacturaCombLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const cid = entero(x.consumoId, "consumoId"), fid = entero(x.facturaId, "facturaId"), g = dec(x.galones, "Galones", 3), i = dec(x.importe, "Importe", 2), cl = clave(x.clave), h = huella({ cid, fid, g: String(g), i: String(i) });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_comb_enlace_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [empresaId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { enlaceId: Number(pv[0].id), repetido: true }; }
    const [f] = await c.query<RowDataPacket[]>("SELECT proveedor_id, CAST(total_documento AS CHAR) total FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, fid]);
    if (!f[0]) throw err("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    const [k] = await c.query<RowDataPacket[]>("SELECT proveedor_id FROM cont_comb_consumo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, cid]);
    if (!k[0]) throw err("Consumo no encontrado en esta entidad.", "CONSUMO_NO_ENCONTRADO", 404);
    if (Number(k[0].proveedor_id) !== Number(f[0].proveedor_id)) throw err("La factura y el consumo son de proveedores distintos.", "PROVEEDOR_DISTINTO");
    const [s] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(importe),0) AS CHAR) t FROM cont_comb_enlace_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND estado='VIGENTE'", [empresaId, ambito.entidadId, fid]);
    const ya = dec(s[0].t, "t", 2, true), total = dec(f[0].total, "t", 2, true);
    if (ya + i > total) throw err(`El enlace excede el total de la factura (enlazado ${txt(ya, 2)} + ${txt(i, 2)} > ${txt(total, 2)}).`, "FACTURA_SOBREASIGNADA");
    const [r] = await c.execute("INSERT INTO cont_comb_enlace_lab (empresa_id, entidad_id, consumo_id, factura_id, galones, importe, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, cid, fid, txt(g, 3), txt(i, 2), cl, h, ambito.usuarioId]);
    const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "ENLACE", id, "ENLAZAR", ambito.usuarioId, { cid, fid, galones: txt(g, 3), importe: txt(i, 2) });
    return { enlaceId: id, repetido: false };
  });
}

export async function anularEnlaceCombLab(empresaId: number, ambito: AmbitoContable, x: { enlaceId?: unknown; motivo?: unknown }) {
  const id = entero(x.enlaceId, "enlaceId"), motivo = String(x.motivo ?? "").trim(); if (motivo.length < 5 || motivo.length > 300) throw err("Motivo: entre 5 y 300 caracteres.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [e] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_comb_enlace_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!e[0]) throw err("Enlace no encontrado.", "ENLACE_NO_ENCONTRADO", 404); if (e[0].estado === "ANULADO") return { enlaceId: id, repetido: true };
    await c.execute("UPDATE cont_comb_enlace_lab SET estado='ANULADO', anulado_por=?, motivo_anulacion=? WHERE empresa_id=? AND entidad_id=? AND id=?", [ambito.usuarioId, motivo, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "ENLACE", id, "ANULAR", ambito.usuarioId, { motivo }); return { enlaceId: id, repetido: false };
  });
}

export async function listarCombLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [cf] = await c.query<RowDataPacket[]>("SELECT CAST(tol_galones AS CHAR) tg, CAST(tol_importe AS CHAR) ti FROM cont_comb_config_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const tg = dec(cf[0]?.tg ?? "0", "t", 3, true), ti = dec(cf[0]?.ti ?? "0", "t", 2, true);
    const [cs] = await c.query<RowDataPacket[]>("SELECT id, proveedor_id, referencia, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, CAST(galones AS CHAR) galones, CAST(importe AS CHAR) importe FROM cont_comb_consumo_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 500", [empresaId, ambito.entidadId]);
    const [en] = await c.query<RowDataPacket[]>("SELECT id, consumo_id, factura_id, CAST(galones AS CHAR) galones, CAST(importe AS CHAR) importe, estado FROM cont_comb_enlace_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [empresaId, ambito.entidadId]);
    const [fs] = await c.query<RowDataPacket[]>(`SELECT f.id, f.serie, f.numero, CAST(f.total_documento AS CHAR) total,
        CAST(COALESCE((SELECT SUM(a.monto) FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.pago_id WHERE a.empresa_id=f.empresa_id AND a.entidad_id=f.entidad_id AND a.factura_id=f.id AND p.estado='REGISTRADO'),0) AS CHAR) pagado,
        EXISTS(SELECT 1 FROM cont_eventos e WHERE e.empresa_id=f.empresa_id AND e.entidad_id=f.entidad_id AND e.origen_tipo='CXP_FACTURA' AND e.origen_id=f.id AND e.tipo_evento LIKE 'CXP_OBLIGACION%' AND e.reverso_de_id IS NULL) contabilizada
      FROM cxp_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.id IN (SELECT factura_id FROM cont_comb_enlace_lab WHERE empresa_id=? AND entidad_id=?)`, [empresaId, ambito.entidadId, empresaId, ambito.entidadId]);
    const facturas = fs.map(f => { const t = dec(f.total, "t", 2, true), p = dec(f.pagado, "t", 2, true); return { id: Number(f.id), documento: `${f.serie}${f.serie ? "-" : ""}${f.numero}`, total: txt(t, 2), pagado: txt(p, 2), saldo: txt(t - p, 2), contabilizadaEnCxp: Number(f.contabilizada) === 1 }; });
    const consumos = cs.map(k => {
      const cg = dec(k.galones, "t", 3), ci = dec(k.importe, "t", 2), mine = en.filter(e => Number(e.consumo_id) === Number(k.id) && e.estado === "VIGENTE");
      const g = mine.reduce((a, e) => a + dec(e.galones, "t", 3), Z), i = mine.reduce((a, e) => a + dec(e.importe, "t", 2), Z);
      const estado = mine.length === 0 ? "PENDIENTE_FACTURAR" : g < cg - tg ? "PARCIAL" : g > cg + tg ? "DIFERENCIA_CANTIDAD" : abs(i - ci) > ti ? "DIFERENCIA_IMPORTE" : "FACTURADO";
      const dup = cs.filter(o => o.id !== k.id && o.proveedor_id === k.proveedor_id && o.fecha === k.fecha && o.galones === k.galones && o.importe === k.importe).map(o => String(o.referencia));
      return { id: Number(k.id), proveedorId: Number(k.proveedor_id), referencia: String(k.referencia), fecha: String(k.fecha), galones: txt(cg, 3), importe: txt(ci, 2), estado, galonesFacturados: txt(g, 3), importeFacturado: txt(i, 2), difGalones: txt(g - cg, 3), difImporte: txt(i - ci, 2), posibleDuplicadoDe: dup, facturas: mine.map(e => Number(e.factura_id)) };
    });
    return { aviso: "Laboratorio: datos SINTÉTICOS; el consumo no genera asiento (el gasto lo reconoce la factura por Compras/CxP). Redondeo: galones a 3 y importes a 2 decimales (identificado como de laboratorio).", tolerancias: { galones: txt(tg, 3), importe: txt(ti, 2) },
      consumos, enlaces: en.map(e => ({ id: Number(e.id), consumoId: Number(e.consumo_id), facturaId: Number(e.factura_id), galones: String(e.galones), importe: String(e.importe), estado: String(e.estado) })), facturas,
      resumen: { pendientes: consumos.filter(k => k.estado === "PENDIENTE_FACTURAR").length, facturados: consumos.filter(k => k.estado === "FACTURADO").length, parciales: consumos.filter(k => k.estado === "PARCIAL").length, conDiferencia: consumos.filter(k => k.estado.startsWith("DIFERENCIA")).length, posiblesDuplicados: consumos.filter(k => k.posibleDuplicadoDe.length > 0).length } };
  });
}
