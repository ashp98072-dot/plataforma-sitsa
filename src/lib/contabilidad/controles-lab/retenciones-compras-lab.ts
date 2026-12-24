/**
 * MIL-ACEL-CIERRE-04 P1-B (C10) — SOLO laboratorio: retenciones en compras CONFIGURABLES (IVA/ISR sobre facturas de proveedor).
 *  - NO trae tasas reales ni decide quién es agente de retención: la entidad nace DESHABILITADA; tasa, base, mínimo y fuente los captura quien configura y la versión se activa por OTRA persona (aprobación B1).
 *  - Se registra sobre una factura de CxP REGISTRADA y ya contabilizada por su escritor; el tope es el saldo CANÓNICO de CxP (obtenerEstadoCuentaCxp), sin fórmula paralela. Proveedor identificado por NIT.
 *  - Bruto / retenido / neto, versión de configuración vigente a la fecha del documento, constancia INTERNA sin validez fiscal, historial insert-only, reversión y conciliación contra CxP.
 *  - NO modifica la factura ni crea asiento: el efecto en el auxiliar/Mayor del proveedor es decisión de Contabilidad (documentado). Pendiente de aprobación para uso real.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { obtenerEstadoCuentaCxp } from "@/lib/contabilidad/cxp/estado-cuenta";

export const LEYENDA_CONSTANCIA_RET = "Constancia INTERNA de laboratorio, sin validez fiscal: no sustituye la constancia de retención oficial.";
export class ErrorRet extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorRet(m, c, s);
const D = (v: unknown) => new Decimal(String(v ?? "0"));
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, max: number, min = 1) => { const s = String(v ?? "").trim(); if (s.length < min || s.length > max) throw err(`${campo}: entre ${min} y ${max} caracteres.`, "CAMPO_INVALIDO", 400); return s; };
const fecha = (v: unknown, campo: string) => { const s = String(v ?? ""); const t = new Date(`${s}T00:00:00Z`).getTime(); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400); return s; };
const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const tipoOk = (v: unknown) => { const t = String(v ?? ""); if (t !== "IVA" && t !== "ISR") throw err("Tipo de retención: IVA o ISR.", "CAMPO_INVALIDO", 400); return t; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, e: number, a: AmbitoContable) => { const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const hist = (c: PoolConnection, e: number, ent: number, t: string, id: number, accion: string, u: number, d: unknown) => c.execute("INSERT INTO cont_retc_hist_lab (empresa_id, entidad_id, ref_tipo, ref_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?,?)", [e, ent, t, id, accion, u, d == null ? null : JSON.stringify(d).slice(0, 1500)]);

export async function configurarEntidadRetLab(empresaId: number, ambito: AmbitoContable, x: { habilitado?: unknown; fuente?: unknown }) {
  const hab = x.habilitado === true || x.habilitado === 1 ? 1 : 0, fuente = hab ? texto(x.fuente, "Fuente (documento que sustenta la designación)", 200, 5) : null;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    await c.execute("INSERT INTO cont_retc_entidad_lab (empresa_id, entidad_id, habilitado, fuente, actualizado_por) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE habilitado=VALUES(habilitado), fuente=VALUES(fuente), actualizado_por=VALUES(actualizado_por)", [empresaId, ambito.entidadId, hab, fuente, ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, "ENTIDAD", 0, hab ? "HABILITAR" : "DESHABILITAR", ambito.usuarioId, { fuente });
    return { habilitado: hab === 1 };
  });
}

export async function crearConfigRetLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const tipo = tipoOk(x.tipo), base = String(x.base ?? ""); if (!["IVA_DOCUMENTO", "BASE_NETO", "TOTAL_DOCUMENTO"].includes(base)) throw err("Base de cálculo inválida.", "CAMPO_INVALIDO", 400);
  const ps = String(x.porcentaje ?? ""); if (!/^\d{1,3}(\.\d{1,4})?$/.test(ps) || D(ps).lte(0) || D(ps).gt(100)) throw err("Porcentaje inválido (mayor que 0 y hasta 100, máximo 4 decimales).", "CAMPO_INVALIDO", 400);
  const ms = String(x.montoMinimo ?? "0"); if (!/^\d{1,12}(\.\d{1,2})?$/.test(ms)) throw err("Monto mínimo inválido.", "CAMPO_INVALIDO", 400);
  const desde = fecha(x.vigenteDesde, "Vigencia desde"), fuente = texto(x.fuente, "Fuente de la configuración", 200, 5);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [v] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0)+1 v FROM cont_retc_config_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? FOR UPDATE", [empresaId, ambito.entidadId, tipo]);
    const [r] = await c.execute("INSERT INTO cont_retc_config_lab (empresa_id, entidad_id, tipo, version, porcentaje, base, monto_minimo, vigente_desde, fuente, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, Number(v[0].v), ps, base, ms, desde, fuente, ambito.usuarioId]);
    const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "CREAR", ambito.usuarioId, { tipo, version: Number(v[0].v), porcentaje: ps, base, ms, desde });
    return { configId: id, version: Number(v[0].v), estado: "PROPUESTA" };
  });
}

export async function activarConfigRetLab(empresaId: number, ambito: AmbitoContable, x: { configId?: unknown }) {
  const id = entero(x.configId, "configId");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [g] = await c.query<RowDataPacket[]>("SELECT tipo, estado, creado_por, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde FROM cont_retc_config_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!g[0]) throw err("Configuración no encontrada.", "CONFIG_NO_ENCONTRADA", 404);
    if (g[0].estado === "VIGENTE") return { configId: id, repetido: true };
    if (g[0].estado !== "PROPUESTA") throw err("Solo se activa una versión en PROPUESTA.", "ESTADO_INVALIDO");
    if (Number(g[0].creado_por) === ambito.usuarioId) throw err("La versión la activa una persona distinta de quien la creó.", "SEGREGACION_FUNCIONES", 403);
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde FROM cont_retc_config_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND estado='VIGENTE' FOR UPDATE", [empresaId, ambito.entidadId, g[0].tipo]);
    if (pv[0]) {
      if (String(g[0].desde) <= String(pv[0].desde)) throw err("La nueva versión debe iniciar después de la vigente (sin solapes).", "VIGENCIA_SOLAPADA");
      await c.execute("UPDATE cont_retc_config_lab SET estado='REEMPLAZADA', vigente_hasta=DATE_SUB(?, INTERVAL 1 DAY) WHERE empresa_id=? AND entidad_id=? AND id=?", [g[0].desde, empresaId, ambito.entidadId, pv[0].id]);
    }
    await c.execute("UPDATE cont_retc_config_lab SET estado='VIGENTE', activado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [ambito.usuarioId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "CONFIG", id, "ACTIVAR", ambito.usuarioId, { reemplaza: pv[0]?.id ?? null });
    return { configId: id, repetido: false };
  });
}

type Calculo = { facturaId: number; proveedorId: number; proveedorNit: string; tipo: string; configId: number; configVersion: number; porcentaje: string; base: string; baseImporte: string; monto: string; bruto: string; neto: string; saldoCxp: string };

/** Cálculo común (solo lectura sobre la factura ya bloqueada por quien registra). Rechaza sin escribir. */
async function calcular(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number, tipo: string): Promise<Calculo> {
  const [en] = await c.query<RowDataPacket[]>("SELECT habilitado FROM cont_retc_entidad_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, entidadId]);
  if (!en[0] || Number(en[0].habilitado) !== 1) throw err("La entidad no está habilitada como agente de retención en este laboratorio (decisión de Contabilidad).", "AGENTE_NO_HABILITADO");
  const [f] = await c.query<RowDataPacket[]>("SELECT proveedor_id, estado_admin, CAST(base_neto AS CHAR) base_neto, CAST(iva_monto AS CHAR) iva, CAST(total_documento AS CHAR) total, CAST(total_neto_pagar AS CHAR) pagadero, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, entidadId, facturaId]);
  if (!f[0]) throw err("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
  if (f[0].estado_admin !== "REGISTRADA") throw err("La factura está anulada.", "FACTURA_ANULADA");
  const [ob] = await c.query<RowDataPacket[]>("SELECT e.id FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='CXP_FACTURA' AND e.origen_id=? AND e.tipo_evento LIKE 'CXP_OBLIGACION%' AND e.reverso_de_id IS NULL AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id) LOCK IN SHARE MODE", [empresaId, entidadId, facturaId]);
  if (!ob[0]) throw err("La factura aún no está contabilizada por CxP (obligación).", "SIN_OBLIGACION");
  const [p] = await c.query<RowDataPacket[]>("SELECT nit FROM compras_proveedores WHERE empresa_id=? AND id=?", [empresaId, f[0].proveedor_id]);
  const nit = String(p[0]?.nit ?? "").trim(); if (!nit) throw err("El proveedor no tiene NIT registrado: no se identifica al sujeto de la retención.", "PROVEEDOR_SIN_NIT");
  const [cf] = await c.query<RowDataPacket[]>("SELECT id, version, CAST(porcentaje AS CHAR) pct, base, CAST(monto_minimo AS CHAR) minimo FROM cont_retc_config_lab WHERE empresa_id=? AND entidad_id=? AND tipo=? AND estado IN ('VIGENTE','REEMPLAZADA') AND vigente_desde<=? AND (vigente_hasta IS NULL OR vigente_hasta>=?) ORDER BY version DESC LIMIT 1", [empresaId, entidadId, tipo, f[0].fecha, f[0].fecha]);
  if (!cf[0]) throw err("No hay configuración vigente a la fecha del documento.", "SIN_CONFIGURACION_VIGENTE");
  const baseImporte = D(cf[0].base === "IVA_DOCUMENTO" ? f[0].iva : cf[0].base === "BASE_NETO" ? f[0].base_neto : f[0].total);
  if (baseImporte.lte(0) || baseImporte.lt(D(cf[0].minimo))) throw err("La base no alcanza el monto mínimo configurado.", "BAJO_MINIMO");
  const monto = baseImporte.times(D(cf[0].pct)).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP); if (monto.lte(0)) throw err("La retención calculada es cero.", "RETENCION_CERO");
  const [ya] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(SUM(monto_retenido),0) AS CHAR) t FROM cont_retc_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=? AND estado='VIGENTE'", [empresaId, entidadId, facturaId]);
  const saldo = await saldoCanonico(empresaId, entidadId, Number(f[0].proveedor_id), facturaId);
  if (monto.plus(D(ya[0].t)).gt(D(saldo))) throw err(`La retención (${monto.toFixed(2)}) excede el saldo pendiente de CxP (${saldo}).`, "RETENCION_EXCEDE_SALDO");
  return { facturaId, proveedorId: Number(f[0].proveedor_id), proveedorNit: nit, tipo, configId: Number(cf[0].id), configVersion: Number(cf[0].version), porcentaje: D(cf[0].pct).toFixed(4), base: String(cf[0].base), baseImporte: baseImporte.toFixed(2), monto: monto.toFixed(2), bruto: D(f[0].pagadero).toFixed(2), neto: D(f[0].pagadero).minus(monto).toFixed(2), saldoCxp: saldo };
}

/** Saldo pendiente según el cálculo canónico de CxP (pagos registrados, anticipos, notas de crédito, anulación). */
async function saldoCanonico(empresaId: number, entidadId: number, proveedorId: number, facturaId: number): Promise<string> {
  for (const moneda of ["SIN_MONEDA", "GTQ", "USD"] as const) for (let page = 1; page <= 50; page++) {
    const r = await obtenerEstadoCuentaCxp(empresaId, entidadId, { proveedorId, incluirPagadas: true, incluirAnuladas: true, moneda, page, pageSize: 500 }, { verPagos: false, verFiscal: false });
    const fila = r.filas.find(x => x.facturaId === facturaId); if (fila) return fila.saldo;
    if (page * r.pageSize >= r.totalReal) break;
  }
  throw err("No se pudo determinar el saldo de CxP de la factura.", "SALDO_NO_DISPONIBLE");
}

export async function previsualizarRetencionRetLab(empresaId: number, ambito: AmbitoContable, x: { facturaId?: unknown; tipo?: unknown }) {
  const fid = entero(x.facturaId, "facturaId"), tipo = tipoOk(x.tipo);
  return conTx(async c => { await consultaTx(c, empresaId, ambito); await labTx(c); return calcular(c, empresaId, ambito.entidadId, fid, tipo); });
}

export async function registrarRetencionRetLab(empresaId: number, ambito: AmbitoContable, x: { facturaId?: unknown; tipo?: unknown; clave?: unknown }) {
  const fid = entero(x.facturaId, "facturaId"), tipo = tipoOk(x.tipo), cl = clave(x.clave), h = huella({ fid, tipo });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [en] = await c.query<RowDataPacket[]>("SELECT habilitado FROM cont_retc_entidad_lab WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [empresaId, ambito.entidadId]);   // serializa la numeración de constancias
    const [pv] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_retc_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [empresaId, ambito.entidadId, cl]);
    if (pv[0]) { if (String(pv[0].huella) !== h) throw err("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { retencionId: Number(pv[0].id), repetido: true }; }
    if (!en[0]) throw err("La entidad no está habilitada como agente de retención en este laboratorio (decisión de Contabilidad).", "AGENTE_NO_HABILITADO");
    const k = await calcular(c, empresaId, ambito.entidadId, fid, tipo);
    const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*)+1 n FROM cont_retc_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const constancia = `RETC-${ambito.entidadId}-${String(Number(n[0].n)).padStart(6, "0")}`;
    try {
      const [r] = await c.execute("INSERT INTO cont_retc_lab (empresa_id, entidad_id, factura_id, proveedor_id, proveedor_nit, config_id, config_version, tipo, base_importe, porcentaje, monto_retenido, bruto, neto, constancia, clave, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [empresaId, ambito.entidadId, fid, k.proveedorId, k.proveedorNit, k.configId, k.configVersion, tipo, k.baseImporte, k.porcentaje, k.monto, k.bruto, k.neto, constancia, cl, h, ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, "RETENCION", id, "REGISTRAR", ambito.usuarioId, { fid, tipo, monto: k.monto, config: k.configVersion });
      return { retencionId: id, repetido: false, constancia, monto: k.monto, neto: k.neto, configVersion: k.configVersion };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("La factura ya tiene una retención vigente de ese tipo.", "RETENCION_DUPLICADA"); throw e; }
  });
}

export async function reversarRetencionRetLab(empresaId: number, ambito: AmbitoContable, x: { retencionId?: unknown; motivo?: unknown }) {
  const id = entero(x.retencionId, "retencionId"), motivo = texto(x.motivo, "Motivo", 300, 5);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM cont_retc_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!r[0]) throw err("Retención no encontrada.", "RETENCION_NO_ENCONTRADA", 404); if (r[0].estado === "REVERSADA") return { retencionId: id, repetido: true };
    await c.execute("UPDATE cont_retc_lab SET estado='REVERSADA', reversado_por=?, motivo_reverso=? WHERE empresa_id=? AND entidad_id=? AND id=?", [ambito.usuarioId, motivo, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, "RETENCION", id, "REVERSAR", ambito.usuarioId, { motivo }); return { retencionId: id, repetido: false };
  });
}

export async function listarRetLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const q = (s: string) => c.query<RowDataPacket[]>(s, [empresaId, ambito.entidadId]).then(r => r[0]);
    const en = await q("SELECT habilitado, fuente FROM cont_retc_entidad_lab WHERE empresa_id=? AND entidad_id=?");
    const cfg = await q("SELECT id, tipo, version, CAST(porcentaje AS CHAR) porcentaje, base, CAST(monto_minimo AS CHAR) minimo, DATE_FORMAT(vigente_desde,'%Y-%m-%d') desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') hasta, fuente, estado FROM cont_retc_config_lab WHERE empresa_id=? AND entidad_id=? ORDER BY tipo, version");
    const rt = await q("SELECT r.id, r.factura_id, r.proveedor_id, r.proveedor_nit, r.config_version, r.tipo, CAST(r.base_importe AS CHAR) base_importe, CAST(r.porcentaje AS CHAR) porcentaje, CAST(r.monto_retenido AS CHAR) monto, CAST(r.bruto AS CHAR) bruto, CAST(r.neto AS CHAR) neto, r.constancia, r.estado, f.estado_admin FROM cont_retc_lab r JOIN cxp_facturas f ON f.empresa_id=r.empresa_id AND f.entidad_id=r.entidad_id AND f.id=r.factura_id WHERE r.empresa_id=? AND r.entidad_id=? ORDER BY r.id DESC LIMIT 500");
    const saldos = new Map<number, string>();
    for (const r of rt) if (r.estado === "VIGENTE" && r.estado_admin === "REGISTRADA" && !saldos.has(Number(r.factura_id))) saldos.set(Number(r.factura_id), await saldoCanonico(empresaId, ambito.entidadId, Number(r.proveedor_id), Number(r.factura_id)).catch(() => "?"));
    const vig = new Map<number, Decimal>(); for (const r of rt) if (r.estado === "VIGENTE") vig.set(Number(r.factura_id), (vig.get(Number(r.factura_id)) ?? new Decimal(0)).plus(D(r.monto)));
    const retenciones = rt.map(r => {
      const s = saldos.get(Number(r.factura_id)); let conciliacion = "OK";
      if (r.estado === "VIGENTE") { if (r.estado_admin === "ANULADA") conciliacion = "FACTURA_ANULADA_CON_RETENCION"; else if (s === "?" || s == null) conciliacion = "SALDO_NO_DISPONIBLE"; else if ((vig.get(Number(r.factura_id)) ?? new Decimal(0)).gt(D(s))) conciliacion = "RETENCION_EXCEDE_SALDO_ACTUAL"; }
      return { id: Number(r.id), facturaId: Number(r.factura_id), proveedorId: Number(r.proveedor_id), nit: String(r.proveedor_nit), tipo: String(r.tipo), configVersion: Number(r.config_version), baseImporte: String(r.base_importe), porcentaje: String(r.porcentaje), monto: String(r.monto), bruto: String(r.bruto), neto: String(r.neto), constancia: String(r.constancia), estado: String(r.estado), saldoCxp: s ?? null, conciliacion };
    });
    return { aviso: `Laboratorio: tasas SINTÉTICAS capturadas por la entidad; no hay agente de retención ni tasa real determinados. ${LEYENDA_CONSTANCIA_RET} No genera asientos ni modifica la factura de CxP.`,
      entidad: { habilitado: Number(en[0]?.habilitado ?? 0) === 1, fuente: en[0]?.fuente ?? null }, configuraciones: cfg.map(x => ({ id: Number(x.id), tipo: String(x.tipo), version: Number(x.version), porcentaje: String(x.porcentaje), base: String(x.base), montoMinimo: String(x.minimo), desde: String(x.desde), hasta: x.hasta ?? null, fuente: String(x.fuente), estado: String(x.estado) })),
      retenciones, resumen: { vigentes: retenciones.filter(x => x.estado === "VIGENTE").length, totalRetenido: retenciones.filter(x => x.estado === "VIGENTE").reduce((a, x) => a.plus(D(x.monto)), new Decimal(0)).toFixed(2), conDiferencia: retenciones.filter(x => x.conciliacion !== "OK").length } };
  });
}

export async function constanciaRetLab(empresaId: number, ambito: AmbitoContable, x: { retencionId?: unknown }) {
  const id = entero(x.retencionId, "retencionId");
  const l = await listarRetLab(empresaId, ambito); const r = l.retenciones.find(y => y.id === id); if (!r) throw err("Retención no encontrada.", "RETENCION_NO_ENCONTRADA", 404);
  return { leyenda: LEYENDA_CONSTANCIA_RET, ...r };
}
