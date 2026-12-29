import type { Pool, RowDataPacket } from "mysql2/promise";
import type { PoolConnection } from "mysql2/promise";
import { saldosFacturas } from "./saldo-cxc";

/**
 * NOVALVION 2027 — Trazabilidad de servicios y controles de consistencia/duplicidad de Reportes Semanales.
 * SOLO LECTURA (sesión `TRANSACTION READ ONLY`), una conexión, `empresa_id` en cada consulta y alcance por las entidades
 * fiscales que la persona está autorizada a ver (misma regla que el resto del módulo). No corrige nada: reporta.
 * No inventa reglas contables: solo contrasta datos que ya deben cuadrar por construcción (un servicio, un reporte vigente,
 * una factura vigente por línea, importes iguales).
 */
export type PoolTraza = Pick<Pool, "getConnection">;
/** `entidadMontosIds`: entidades (⊆ `entidadIds`) donde la persona acredita `ver_tarifas`; los importes solo salen de ellas. */
export type ActorTraza = { usuarioId: number; empresaId: number; entidadIds: number[]; entidadMontosIds?: number[] };
type Fallo = { ok: false; codigo: "NO_ENCONTRADO" | "VALIDACION"; mensaje: string };

export type Severidad = "ERROR" | "ADVERTENCIA";
export type CodigoControl =
  | "LINEA_VIGENTE_DUPLICADA" | "LINEA_SIN_VIAJE" | "CLIENTE_DISTINTO" | "VIAJE_CANCELADO_EN_REPORTE" | "FECHA_FUERA_DE_PERIODO"
  | "ENTIDAD_DISTINTA" | "FACTURA_DUPLICADA_POR_LINEA" | "FACTURA_SIN_REPORTE_APROBADO" | "FACTURA_ANULADA_VIGENTE" | "IMPORTE_FACTURADO_DISTINTO"
  | "VIAJE_FACTURADO_POR_OTRA_VIA" | "AJUSTE_POSTERIOR_SIN_AUTORIZACION"
  | "FACTURA_ENTIDAD_DISTINTA" | "FACTURA_CON_VIAJE_AJENO" | "MONEDA_FACTURA_DISTINTA" | "COBRO_ENTIDAD_DISTINTA" | "COBRO_MONEDA_DISTINTA";
export type Hallazgo = { codigo: CodigoControl; severidad: Severidad; reporteId: number | null; lineaId: number | null; planId: number | null; facturaId: number | null; detalle: string };

const DESCRIPCION: Record<CodigoControl, [Severidad, string]> = {
  LINEA_VIGENTE_DUPLICADA: ["ERROR", "El mismo viaje está vigente en más de un reporte activo."],
  LINEA_SIN_VIAJE: ["ERROR", "La línea apunta a un viaje que no existe en la empresa."],
  CLIENTE_DISTINTO: ["ERROR", "El cliente del viaje no coincide con el del reporte."],
  VIAJE_CANCELADO_EN_REPORTE: ["ERROR", "Hay un viaje cancelado en una línea vigente de un reporte no anulado."],
  FECHA_FUERA_DE_PERIODO: ["ADVERTENCIA", "La fecha del viaje cae fuera del período del reporte."],
  ENTIDAD_DISTINTA: ["ERROR", "La entidad fiscal atribuida al viaje no es la del reporte."],
  FACTURA_DUPLICADA_POR_LINEA: ["ERROR", "La línea tiene más de una factura vigente."],
  FACTURA_SIN_REPORTE_APROBADO: ["ERROR", "Hay una factura vigente de un reporte que no está aprobado."],
  FACTURA_ANULADA_VIGENTE: ["ERROR", "El vínculo sigue vigente aunque la factura está anulada."],
  IMPORTE_FACTURADO_DISTINTO: ["ERROR", "El importe facturado de la línea difiere del importe final del reporte."],
  VIAJE_FACTURADO_POR_OTRA_VIA: ["ERROR", "El viaje del reporte aprobado está en una factura que no proviene de ese reporte (posible doble facturación)."],
  AJUSTE_POSTERIOR_SIN_AUTORIZACION: ["ADVERTENCIA", "Hay un ajuste posterior a la aprobación sin autorización registrada."],
  FACTURA_ENTIDAD_DISTINTA: ["ERROR", "La entidad fiscal de la factura vinculada no es la del reporte."],
  FACTURA_CON_VIAJE_AJENO: ["ERROR", "La factura vinculada al reporte incluye un viaje que no pertenece a ese reporte."],
  MONEDA_FACTURA_DISTINTA: ["ERROR", "La moneda de la línea del reporte no coincide con la de la factura vinculada."],
  COBRO_ENTIDAD_DISTINTA: ["ERROR", "Un cobro vigente aplicado a la factura pertenece a otra entidad fiscal."],
  COBRO_MONEDA_DISTINTA: ["ERROR", "Un cobro vigente aplicado a la factura está en otra moneda."],
};

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const txt = (v: unknown) => (v === null || v === undefined ? null : String(v));
const marcas = (n: number) => Array.from({ length: n }, () => "?").join(",");

async function lectura<T>(pool: PoolTraza, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.query("SET SESSION TRANSACTION READ ONLY");
    await c.query("START TRANSACTION READ ONLY");
    try { return await fn(c); } finally { await c.query("ROLLBACK").catch(() => null); await c.query("SET SESSION TRANSACTION READ WRITE").catch(() => null); }
  } finally { c.release(); }
}

/** Fragmento SQL de alcance por entidad: `(r.entidad_id IN (...))`; sin entidades ⇒ nada es visible. */
function alcance(a: ActorTraza, col: string): { sql: string; params: number[] } {
  return a.entidadIds.length ? { sql: `${col} IN (${marcas(a.entidadIds.length)})`, params: [...a.entidadIds] } : { sql: "1 = 0", params: [] };
}

export async function controlesConsistencia(pool: PoolTraza, a: ActorTraza, o: { reporteId?: number } = {}): Promise<{ ok: true; hallazgos: Hallazgo[]; revisados: number; generado: string } | Fallo> {
  if (o.reporteId !== undefined && (!Number.isSafeInteger(o.reporteId) || o.reporteId <= 0)) return { ok: false, codigo: "VALIDACION", mensaje: "Reporte no válido." };
  return lectura(pool, async (c) => {
    const al = alcance(a, "r.entidad_id");
    // Un documento (o dato) de una entidad NO autorizada no se identifica: ni id, ni número, ni importe. Los importes exigen `ver_tarifas` en la entidad.
    const okEnt = (e: unknown) => e !== null && e !== undefined && a.entidadIds.includes(Number(e));
    const okMonto = (e: unknown) => e !== null && e !== undefined && (a.entidadMontosIds ?? []).includes(Number(e)) && a.entidadIds.includes(Number(e));
    const sinCobro = (r: RowDataPacket): RowDataPacket => ({ ...r, cobro_id: null } as RowDataPacket);
    const sinFactura = (r: RowDataPacket): RowDataPacket => ({ ...r, factura_id: null } as RowDataPacket);
    const filtroRep = o.reporteId ? " AND r.id = ?" : "";
    const base = (extra: number[] = []) => [a.empresaId, ...al.params, ...(o.reporteId ? [o.reporteId] : []), ...extra];
    const hall: Hallazgo[] = [];
    const add = (codigo: CodigoControl, r: RowDataPacket, detalle: string) => hall.push({ codigo, severidad: DESCRIPCION[codigo][0], reporteId: num(r.reporte_id), lineaId: num(r.linea_id), planId: num(r.plan_id), facturaId: num(r.factura_id), detalle: `${DESCRIPCION[codigo][1]} ${detalle}`.trim() });
    const q = async (sql: string, p: unknown[]) => (await c.query<RowDataPacket[]>(sql, p))[0];
    const activos = "r.estado IN ('BORRADOR','EN_REVISION','APROBADO')";

    // 1. Mismo viaje vigente en más de un reporte activo. Se cuenta en TODA la empresa (no solo en el reporte consultado ni en las
    //    entidades visibles): un duplicado en otro reporte se detecta aunque se consulte un reporte individual; de los reportes
    //    fuera de alcance solo se informa la cantidad, nunca su identificador.
    const al2 = alcance(a, "r2.entidad_id"); const vistosDup = new Set<number>();
    for (const r of await q(`SELECT l.plan_id, r.id reporte_id, COUNT(DISTINCT r2.id) n,
          GROUP_CONCAT(DISTINCT IF(${al2.sql}, r2.id, NULL) ORDER BY r2.id) reportes
        FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id
        JOIN rep_reporte_lineas l2 ON l2.empresa_id = l.empresa_id AND l2.plan_id = l.plan_id AND l2.vigente = 1
        JOIN rep_reportes r2 ON r2.empresa_id = l2.empresa_id AND r2.id = l2.reporte_id AND r2.estado IN ('BORRADOR','EN_REVISION','APROBADO')
        WHERE l.empresa_id = ? AND ${al.sql} AND l.vigente = 1 AND ${activos}${filtroRep}
        GROUP BY l.plan_id, r.id HAVING COUNT(DISTINCT r2.id) > 1`, [...al2.params, ...base()])) {
      if (vistosDup.has(Number(r.plan_id))) continue; vistosDup.add(Number(r.plan_id));
      const ids = String(r.reportes ?? "").split(",").filter(Boolean); const fuera = Number(r.n) - ids.length;
      add("LINEA_VIGENTE_DUPLICADA", r, `Viaje ${r.plan_id}: reportes ${ids.join(", ") || "—"}${fuera > 0 ? ` y ${fuera} fuera de su alcance` : ""}.`);
    }

    // 2-6. Origen del servicio contra el viaje real.
    for (const r of await q(`SELECT l.id linea_id, l.plan_id, r.id reporte_id, r.cliente_tms_id rc, r.entidad_id re, r.periodo_desde pd, r.periodo_hasta ph, r.estado rest,
          p.id pid, p.cliente_id pc, p.estado pest, p.fecha_plan pf, p.entidad_fiscal_id pe
        FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id
        LEFT JOIN tms_planes_viaje p ON p.empresa_id = l.empresa_id AND p.id = l.plan_id
        WHERE l.empresa_id = ? AND ${al.sql} AND l.vigente = 1 AND r.estado <> 'ANULADO'${filtroRep}`, base())) {
      if (r.pid === null) { add("LINEA_SIN_VIAJE", r, `Línea ${r.linea_id}.`); continue; }
      if (r.rc !== null && num(r.pc) !== num(r.rc)) add("CLIENTE_DISTINTO", r, `Viaje ${r.plan_id}: cliente ${r.pc ?? "—"} vs reporte ${r.rc}.`);
      if (r.pest === "Cancelado") add("VIAJE_CANCELADO_EN_REPORTE", r, `Viaje ${r.plan_id}.`);
      if (r.pf && r.pd && r.ph) { const f = new Date(r.pf).getTime(), d = new Date(r.pd).getTime(), h = new Date(r.ph).getTime(); if (f < d || f > h) add("FECHA_FUERA_DE_PERIODO", r, `Viaje ${r.plan_id}.`); }
      if (r.pe !== null && r.re !== null && num(r.pe) !== num(r.re)) add("ENTIDAD_DISTINTA", r, okEnt(r.pe) ? `Viaje ${r.plan_id}: entidad ${r.pe} vs reporte ${r.re}.` : `Viaje ${r.plan_id}: atribuido a una entidad no autorizada.`);
    }
    const [{ n: revisados }] = await q(`SELECT COUNT(*) n FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id WHERE l.empresa_id = ? AND ${al.sql} AND l.vigente = 1 AND r.estado <> 'ANULADO'${filtroRep}`, base()) as { n: number }[];

    // 7-10. Facturación vinculada.
    for (const r of await q(`SELECT lf.linea_id, MIN(lf.reporte_id) reporte_id, COUNT(*) n FROM rep_linea_facturas lf JOIN rep_reportes r ON r.empresa_id = lf.empresa_id AND r.id = lf.reporte_id
        WHERE lf.empresa_id = ? AND ${al.sql} AND lf.vigente = 1${filtroRep} GROUP BY lf.linea_id HAVING COUNT(*) > 1`, base())) add("FACTURA_DUPLICADA_POR_LINEA", r, `Línea ${r.linea_id}: ${r.n} facturas vigentes.`);
    for (const r0 of await q(`SELECT lf.linea_id, lf.reporte_id, lf.factura_id, l.plan_id, r.estado rest, r.entidad_id rent, f.estado_admin fest, f.entidad_id fent, lf.monto_facturado mf, l.monto_final mfin
        FROM rep_linea_facturas lf JOIN rep_reportes r ON r.empresa_id = lf.empresa_id AND r.id = lf.reporte_id
        JOIN rep_reporte_lineas l ON l.empresa_id = lf.empresa_id AND l.id = lf.linea_id
        LEFT JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id
        WHERE lf.empresa_id = ? AND ${al.sql} AND lf.vigente = 1${filtroRep}`, base())) {
      const r = okEnt(r0.fent) ? r0 : sinFactura(r0); const fx = r.factura_id === null ? "de una entidad no autorizada" : String(r.factura_id);
      if (r.rest !== "APROBADO") add("FACTURA_SIN_REPORTE_APROBADO", r, `Factura ${fx}, reporte ${r.reporte_id} en ${r.rest}.`);
      if (r.fest === "Anulada") add("FACTURA_ANULADA_VIGENTE", r, `Factura ${fx}.`);
      if (r.mf !== null && r.mfin !== null && Number(r.mf).toFixed(2) !== Number(r.mfin).toFixed(2)) add("IMPORTE_FACTURADO_DISTINTO", r, okMonto(r.rent) ? `Línea ${r.linea_id}: facturado ${Number(r.mf).toFixed(2)} vs final ${Number(r.mfin).toFixed(2)}.` : `Línea ${r.linea_id}: el importe facturado difiere del final (importes no visibles sin permiso de ver tarifas).`);
    }
    // 10b. Entidad, moneda y viajes de la factura vinculada frente al reporte; cobros vigentes frente a la factura.
    for (const r of await q(`SELECT DISTINCT lf.reporte_id, lf.factura_id, l.id linea_id, l.plan_id, l.moneda lmon, f.moneda fmon, f.entidad_id fent, r.entidad_id rent
        FROM rep_linea_facturas lf JOIN rep_reportes r ON r.empresa_id = lf.empresa_id AND r.id = lf.reporte_id
        JOIN rep_reporte_lineas l ON l.empresa_id = lf.empresa_id AND l.id = lf.linea_id
        JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id
        WHERE lf.empresa_id = ? AND ${al.sql} AND lf.vigente = 1${filtroRep}`, base())) {
      if (r.fent !== null && num(r.fent) !== num(r.rent)) add("FACTURA_ENTIDAD_DISTINTA", okEnt(r.fent) ? r : sinFactura(r), okEnt(r.fent) ? `Factura ${r.factura_id}: entidad ${r.fent} vs reporte ${r.rent}.` : "Una factura vinculada pertenece a una entidad no autorizada.");
      if (r.lmon && r.fmon && String(r.lmon).toUpperCase() !== String(r.fmon).toUpperCase() && okEnt(r.fent)) add("MONEDA_FACTURA_DISTINTA", r, `Línea ${r.linea_id}: ${r.lmon} vs factura ${r.fmon}.`);
    }
    for (const r of await q(`SELECT DISTINCT lf.reporte_id, lf.factura_id, fv.plan_id, p9.entidad_fiscal_id pent, f.entidad_id fent FROM rep_linea_facturas lf JOIN rep_reportes r ON r.empresa_id = lf.empresa_id AND r.id = lf.reporte_id
        JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id AND f.estado_admin <> 'Anulada'
        JOIN fact_factura_viajes fv ON fv.factura_id = f.id
        LEFT JOIN tms_planes_viaje p9 ON p9.empresa_id = lf.empresa_id AND p9.id = fv.plan_id
        WHERE lf.empresa_id = ? AND ${al.sql} AND lf.vigente = 1${filtroRep}
          AND NOT EXISTS (SELECT 1 FROM rep_reporte_lineas l3 WHERE l3.empresa_id = lf.empresa_id AND l3.reporte_id = lf.reporte_id AND l3.plan_id = fv.plan_id)`, base()))
      add("FACTURA_CON_VIAJE_AJENO", okEnt(r.fent) ? r : sinFactura(r), `Factura ${okEnt(r.fent) ? r.factura_id : "de una entidad no autorizada"}: ${okEnt(r.pent) ? `viaje ${r.plan_id}` : "un viaje de otra entidad o sin entidad"} no está en el reporte ${r.reporte_id}.`);
    for (const r of await q(`SELECT DISTINCT lf.reporte_id, lf.factura_id, k.id cobro_id, k.entidad_id kent, k.moneda kmon, f.entidad_id fent, f.moneda fmon
        FROM rep_linea_facturas lf JOIN rep_reportes r ON r.empresa_id = lf.empresa_id AND r.id = lf.reporte_id
        JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id
        JOIN fact_cobro_aplicaciones ap ON ap.empresa_id = lf.empresa_id AND ap.factura_id = lf.factura_id
        JOIN fact_cobros k ON k.empresa_id = ap.empresa_id AND k.id = ap.cobro_id AND k.estado = 'VIGENTE'
        WHERE lf.empresa_id = ? AND ${al.sql} AND lf.vigente = 1${filtroRep}`, base())) {
      if (!okEnt(r.fent)) continue;   // factura de otra entidad: ya señalada por FACTURA_ENTIDAD_DISTINTA, sin revelar sus cobros
      const rc = okEnt(r.kent) ? r : sinCobro(r);
      if (num(r.kent) !== num(r.fent)) add("COBRO_ENTIDAD_DISTINTA", rc, okEnt(r.kent) ? `Cobro ${r.cobro_id}: entidad ${r.kent} vs factura ${r.fent}.` : "Un cobro aplicado a la factura pertenece a una entidad no autorizada.");
      else if (String(r.kmon).toUpperCase() !== String(r.fmon).toUpperCase()) add("COBRO_MONEDA_DISTINTA", rc, `Cobro ${r.cobro_id}: ${r.kmon} vs factura ${r.fmon}.`);
    }
    // 11. Viaje de un reporte aprobado facturado por otra vía (factura no anulada que no es la vinculada al reporte).
    for (const r0 of await q(`SELECT l.id linea_id, l.plan_id, r.id reporte_id, fv.factura_id, f.entidad_id fent FROM rep_reporte_lineas l
        JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id AND r.estado = 'APROBADO'
        JOIN fact_factura_viajes fv ON fv.plan_id = l.plan_id JOIN fact_facturas f ON f.id = fv.factura_id AND f.empresa_id = l.empresa_id AND f.estado_admin <> 'Anulada'
        WHERE l.empresa_id = ? AND ${al.sql} AND l.vigente = 1${filtroRep}
          AND NOT EXISTS (SELECT 1 FROM rep_linea_facturas lf WHERE lf.empresa_id = l.empresa_id AND lf.linea_id = l.id AND lf.factura_id = fv.factura_id AND lf.vigente = 1)`, base())) add("VIAJE_FACTURADO_POR_OTRA_VIA", okEnt(r0.fent) ? r0 : sinFactura(r0), `Viaje ${r0.plan_id} en ${okEnt(r0.fent) ? `la factura ${r0.factura_id}` : "una factura de una entidad no autorizada"}.`);

    // 12. Correcciones posteriores a la aprobación sin autorización registrada.
    for (const r of await q(`SELECT aj.linea_id, r.id reporte_id, l.plan_id, aj.campo FROM rep_linea_ajustes aj
        JOIN rep_reporte_lineas l ON l.empresa_id = aj.empresa_id AND l.id = aj.linea_id JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id
        WHERE aj.empresa_id = ? AND ${al.sql} AND r.aprobado_en IS NOT NULL AND aj.creado_en > r.aprobado_en AND aj.autorizado_por IS NULL${filtroRep}`, base())) add("AJUSTE_POSTERIOR_SIN_AUTORIZACION", r, `Línea ${r.linea_id}, campo ${r.campo}.`);

    return { ok: true as const, hallazgos: hall, revisados: Number(revisados), generado: new Date().toISOString() };
  });
}

export type PasoTraza = { etapa: "SOLICITUD" | "VIAJE" | "LINEA_REPORTE" | "FACTURA" | "COBRO" | "PAGO_LEGADO"; id: number; estado: string | null; fecha: string | null; referencia: string | null; importe: string | null; moneda?: string | null; vigente?: boolean };
/**
 * Atribución del cobro a UN servicio. Un cobro se aplica a una FACTURA completa; no existe regla aprobada para repartirlo entre los
 * viajes de una factura. Por eso:
 *  - `facturas[]`/`cobradoFactura`: lo cobrado de las facturas vinculadas con la definición de CxC (cobros vigentes + pagos legados), por moneda, SIN repartir.
 *  - `cobroAtribuible`: solo cuando la factura contiene únicamente este viaje (evidencia directa); con varios viajes `NO_ATRIBUIBLE_MULTIVIAJE`, sin importes.
 */
export type AtribucionCobro = "SIN_FACTURA" | "ATRIBUIBLE_FACTURA_UN_VIAJE" | "NO_ATRIBUIBLE_MULTIVIAJE" | "MIXTA";
export type MontosTraza = "COMPLETOS" | "PARCIALES" | "NINGUNO";
export type FacturaTraza = {
  facturaId: number; numero: string | null; estado: string; moneda: string | null; viajes: number; otrosViajes: number; vigente: boolean;
  /** Importes (null si la persona no tiene `ver_tarifas` en la entidad de la factura). `saldoFactura` = total − cobrado; `saldoCartera` = como CxC (− anticipos − notas − compensaciones). */
  total: string | null; cobrado: string | null; anticipado: string | null; ajusteNotas: string | null; compensado: string | null; saldoFactura: string | null; saldoCartera: string | null;
};
export type Trazabilidad = {
  viaje: { id: number; codigo: string; clienteId: number | null; cliente: string | null; estado: string; fecha: string; entidadFiscalId: number | null };
  pasos: PasoTraza[]; reportesVigentes: number; facturasVigentes: number; montos: MontosTraza; facturas: FacturaTraza[];
  cobradoFactura: Record<string, string>;
  cobroAtribuible: { estado: AtribucionCobro; importes: Record<string, string>; facturasMultiviaje: number[] };
  vinculosFueraDeAlcance: number;
};

const sumar = (m: Record<string, number>, mon: string, v: number) => { m[mon] = Math.round(((m[mon] ?? 0) + v) * 100) / 100; };
const fijar = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => [k, v.toFixed(2)]));

/** Cadena completa de un servicio: solicitud → viaje → línea(s) de reporte (vigentes e históricas) → factura(s) → cobro(s) y pagos legados. */
export async function trazabilidadServicio(pool: PoolTraza, a: ActorTraza, planId: number): Promise<({ ok: true } & Trazabilidad) | Fallo> {
  if (!Number.isSafeInteger(planId) || planId <= 0) return { ok: false, codigo: "VALIDACION", mensaje: "Viaje no válido." };
  if (a.entidadIds.length === 0) return { ok: false, codigo: "NO_ENCONTRADO", mensaje: "Viaje no encontrado." };
  const montosIds = (a.entidadMontosIds ?? []).filter((e) => a.entidadIds.includes(e));
  const verMonto = (e: unknown) => e !== null && e !== undefined && montosIds.includes(Number(e));
  return lectura(pool, async (c) => {
    const q = async (sql: string, p: unknown[]) => (await c.query<RowDataPacket[]>(sql, p))[0];
    const [p] = await q(`SELECT p.id, p.codigo, p.cliente_id, p.estado, p.entidad_fiscal_id, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') fecha, cl.nombre cliente
      FROM tms_planes_viaje p LEFT JOIN tms_clientes cl ON cl.empresa_id = p.empresa_id AND cl.id = p.cliente_id WHERE p.empresa_id = ? AND p.id = ?`, [a.empresaId, planId]);
    if (!p) return { ok: false as const, codigo: "NO_ENCONTRADO" as const, mensaje: "Viaje no encontrado." };
    const lineas = await q(`SELECT l.id, l.reporte_id, l.vigente, l.monto_final, l.moneda, r.estado rest, r.numero, DATE_FORMAT(r.periodo_hasta, '%Y-%m-%d') ph, r.entidad_id
      FROM rep_reporte_lineas l JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id
      WHERE l.empresa_id = ? AND l.plan_id = ? AND r.entidad_id IN (${marcas(a.entidadIds.length)}) ORDER BY l.id`, [a.empresaId, planId, ...a.entidadIds]);
    // Un viaje de otra entidad, sin línea en un reporte visible, no se revela.
    const vis = p.entidad_fiscal_id !== null && a.entidadIds.includes(Number(p.entidad_fiscal_id));
    if (!vis && lineas.length === 0) return { ok: false as const, codigo: "NO_ENCONTRADO" as const, mensaje: "Viaje no encontrado." };
    const pasos: PasoTraza[] = [];
    // Solicitud: solo si el viaje es de una entidad autorizada (la solicitud del cliente no tiene entidad propia).
    if (vis) for (const s of await q("SELECT id, estado, DATE_FORMAT(fecha_solicitada, '%Y-%m-%d') f, referencia_cliente FROM tms_solicitudes_cliente WHERE empresa_id = ? AND plan_id = ? ORDER BY id", [a.empresaId, planId]))
      pasos.push({ etapa: "SOLICITUD", id: Number(s.id), estado: txt(s.estado), fecha: txt(s.f), referencia: txt(s.referencia_cliente), importe: null });
    pasos.push({ etapa: "VIAJE", id: Number(p.id), estado: String(p.estado), fecha: String(p.fecha), referencia: String(p.codigo), importe: null });
    for (const l of lineas) pasos.push({ etapa: "LINEA_REPORTE", id: Number(l.id), estado: `${l.rest}${Number(l.vigente) ? "" : " (retirada)"}`, fecha: txt(l.ph), referencia: `Reporte ${l.numero ?? l.reporte_id}`, importe: l.monto_final === null || !verMonto(l.entidad_id) ? null : Number(l.monto_final).toFixed(2), moneda: verMonto(l.entidad_id) ? txt(l.moneda) : null, vigente: Number(l.vigente) === 1 });
    let facturasVigentes = 0, fuera = 0; const vistas = new Set<number>(); const multi: number[] = []; const facturas: FacturaTraza[] = [];
    const cobradoFac: Record<string, number> = {}, atrib: Record<string, number> = {}; let conAtrib = 0, conMulti = 0, conMonto = 0, sinMonto = 0;
    // Los vínculos hacia facturas/cobros de una entidad NO autorizada (dato inconsistente) no se revelan: solo se cuentan.
    const fl = lineas.length ? await q(`SELECT lf.linea_id, lf.factura_id, lf.vigente, lf.monto_facturado, f.estado_admin, f.numero_factura, f.moneda, f.entidad_id fent, DATE_FORMAT(f.fecha_emision, '%Y-%m-%d') fe,
        (SELECT COUNT(DISTINCT fv.plan_id) FROM fact_factura_viajes fv WHERE fv.factura_id = lf.factura_id) nviajes,
        GREATEST((SELECT COUNT(DISTINCT fv.plan_id) FROM fact_factura_viajes fv WHERE fv.factura_id = lf.factura_id),
          (SELECT COUNT(DISTINCT lf9.linea_id) FROM rep_linea_facturas lf9 WHERE lf9.empresa_id = lf.empresa_id AND lf9.factura_id = lf.factura_id AND lf9.vigente = 1)) maxviajes
      FROM rep_linea_facturas lf JOIN fact_facturas f ON f.empresa_id = lf.empresa_id AND f.id = lf.factura_id
      WHERE lf.empresa_id = ? AND lf.linea_id IN (${marcas(lineas.length)}) ORDER BY lf.id`, [a.empresaId, ...lineas.map((l) => Number(l.id))]) : [];
    const saldos = await saldosFacturas(c, a.empresaId, fl.filter((f) => f.fent === null || a.entidadIds.includes(Number(f.fent))).map((f) => Number(f.factura_id)));
    for (const f of fl) {
      if (f.fent === null || !a.entidadIds.includes(Number(f.fent))) { fuera++; continue; }   // sin entidad o de otra entidad: ni id, ni número, ni importe
      const vig = Number(f.vigente) === 1; if (vig) facturasVigentes++; const vm = verMonto(f.fent);
      pasos.push({ etapa: "FACTURA", id: Number(f.factura_id), estado: `${f.estado_admin ?? "—"}${vig ? "" : " (vínculo cerrado)"}`, fecha: txt(f.fe), referencia: txt(f.numero_factura), importe: vm ? Number(f.monto_facturado).toFixed(2) : null, moneda: vm ? txt(f.moneda) : null, vigente: vig });
      if (vig && !vistas.has(Number(f.factura_id))) {
        vistas.add(Number(f.factura_id));
        const unico = Number(f.maxviajes) <= 1; if (unico) conAtrib++; else { conMulti++; multi.push(Number(f.factura_id)); }
        const sf = saldos.get(Number(f.factura_id)); const mon = (sf?.moneda ?? "SIN_MONEDA");
        if (vm) { conMonto++; if (sf) { sumar(cobradoFac, mon, Number(sf.cobrado)); if (unico) sumar(atrib, mon, Number(sf.cobrado)); } } else sinMonto++;
        const otros = (await q("SELECT COUNT(DISTINCT fv.plan_id) n FROM fact_factura_viajes fv WHERE fv.factura_id = ? AND fv.plan_id <> ?", [Number(f.factura_id), planId]))[0];
        facturas.push({ facturaId: Number(f.factura_id), numero: txt(f.numero_factura), estado: String(f.estado_admin), moneda: sf?.moneda ?? null, viajes: Number(f.nviajes), otrosViajes: Number(otros.n), vigente: vig,
          total: vm && sf ? sf.total : null, cobrado: vm && sf ? sf.cobrado : null, anticipado: vm && sf ? sf.anticipado : null, ajusteNotas: vm && sf ? sf.ajusteNotas : null, compensado: vm && sf ? sf.compensado : null, saldoFactura: vm && sf ? sf.saldoFactura : null, saldoCartera: vm && sf ? sf.saldoCartera : null });
        for (const k of await q(`SELECT k.id, k.estado, k.moneda, k.entidad_id kent, DATE_FORMAT(k.fecha_cobro, '%Y-%m-%d') fc, k.referencia, ap.monto FROM fact_cobro_aplicaciones ap
          JOIN fact_cobros k ON k.empresa_id = ap.empresa_id AND k.id = ap.cobro_id WHERE ap.empresa_id = ? AND ap.factura_id = ? ORDER BY k.id`, [a.empresaId, Number(f.factura_id)])) {
          if (!a.entidadIds.includes(Number(k.kent))) { fuera++; continue; }
          const activo = String(k.estado).toUpperCase() === "VIGENTE"; const vk = verMonto(k.kent);
          pasos.push({ etapa: "COBRO", id: Number(k.id), estado: String(k.estado), fecha: txt(k.fc), referencia: vk ? txt(k.referencia) : null, importe: vk ? Number(k.monto).toFixed(2) : null, moneda: vk ? String(k.moneda).toUpperCase() : null, vigente: activo });
        }
        // Pagos legados (`fact_pagos`): parte de la definición de «cobrado» de CxC; un pago = una factura. Se muestran aparte, nunca sumados dos veces.
        for (const g of await q("SELECT id, DATE_FORMAT(fecha_pago, '%Y-%m-%d') fp, referencia, monto FROM fact_pagos WHERE empresa_id = ? AND factura_id = ? ORDER BY id", [a.empresaId, Number(f.factura_id)]))
          pasos.push({ etapa: "PAGO_LEGADO", id: Number(g.id), estado: "REGISTRADO", fecha: txt(g.fp), referencia: vm ? txt(g.referencia) : null, importe: vm ? Number(g.monto).toFixed(2) : null, moneda: vm ? (sf?.moneda ?? null) : null, vigente: true });
      }
    }
    const estado: AtribucionCobro = conAtrib + conMulti === 0 ? "SIN_FACTURA" : conMulti === 0 ? "ATRIBUIBLE_FACTURA_UN_VIAJE" : conAtrib === 0 ? "NO_ATRIBUIBLE_MULTIVIAJE" : "MIXTA";
    const montos: MontosTraza = montosIds.length === 0 ? "NINGUNO" : (vis ? verMonto(p.entidad_fiscal_id) : true) && sinMonto === 0 && lineas.every((l) => verMonto(l.entidad_id)) ? "COMPLETOS" : "PARCIALES";
    void conMonto;
    return { ok: true as const, viaje: { id: Number(p.id), codigo: String(p.codigo), clienteId: num(p.cliente_id), cliente: txt(p.cliente), estado: String(p.estado), fecha: String(p.fecha), entidadFiscalId: num(p.entidad_fiscal_id) }, pasos, reportesVigentes: lineas.filter((l) => Number(l.vigente) === 1 && l.rest !== "ANULADO").length, facturasVigentes, montos, facturas, cobradoFactura: fijar(cobradoFac), cobroAtribuible: { estado, importes: fijar(atrib), facturasMultiviaje: multi }, vinculosFueraDeAlcance: fuera };
  });
}
