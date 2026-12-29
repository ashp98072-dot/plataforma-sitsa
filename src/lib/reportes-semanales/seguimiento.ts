import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { saldosFacturas } from "./saldo-cxc";
import { TRAMOS_ANTIGUEDAD, ROTULO_ANTIGUEDAD, diasEntre, hoyGuatemala, tramoDe, type TramoAntiguedad } from "@/lib/facturacion/antiguedad-cxc-shared";

/**
 * NOVALVION 2027 — Seguimiento integral por cliente y período + vista de excepciones operativas. SOLO LECTURA.
 *
 * Una sola fuente por dato (no hay auxiliares ni registros paralelos): viajes (`tms_planes_viaje`), líneas/reportes (`rep_*`),
 * facturas (`fact_facturas` ← `fact_factura_viajes`) y cobrado (`SQL_COBRADO`, la misma definición que Facturación/CxC).
 * Cohorte: los viajes del cliente cuya fecha de plan cae en el período; todo lo demás se sigue desde esos viajes.
 * Alcance: solo entidades fiscales autorizadas; empresa y entidades salen de la sesión. Nada se corrige ni se calcula con reglas nuevas:
 *  - «ejecutado» = viaje `Cerrado` (la misma condición que ya exige la facturación); «cancelado» = `Cancelado`.
 *  - Sin plazos, tarifas ni umbrales: solo se informan días transcurridos; la antigüedad usa los tramos existentes de CxC
 *    (días desde la emisión, no morosidad).
 */
export type PoolSeg = Pick<Pool, "getConnection">;
/** `entidadMontosIds`: entidades (⊆ `entidadIds`) donde la persona acredita `ver_tarifas`. Los importes son información económica: solo salen de esas entidades. */
export type ActorSeg = { usuarioId: number; empresaId: number; entidadIds: number[]; entidadMontosIds?: number[] };
type Fallo = { ok: false; codigo: "VALIDACION"; mensaje: string };

export const ETAPAS = ["PENDIENTE_EJECUCION", "SIN_REPORTAR", "EN_BORRADOR", "EN_REVISION", "APROBADO_SIN_FACTURAR", "FACTURA_BORRADOR", "FACTURADO", "FACTURA_FUERA_ALCANCE", "SIN_CLASIFICACION_FISCAL", "CANCELADO"] as const;
export type Etapa = (typeof ETAPAS)[number];
export const ETAPAS_EXCEPCION: readonly Etapa[] = ["SIN_REPORTAR", "EN_REVISION", "APROBADO_SIN_FACTURAR", "SIN_CLASIFICACION_FISCAL"];
export const ESTADOS_FILA = ["CON_PENDIENTES", "SIN_PENDIENTES", "CON_SALDO"] as const;
export type EstadoFila = (typeof ESTADOS_FILA)[number];
export const PAGE_SIZE_SEG = 25, PAGE_SIZE_SEG_MAX = 100, DIAS_MAX_PERIODO = 366;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export type FiltrosSeg = { entidadId?: number; clienteId?: number; desde: string; hasta: string; moneda?: string; estado?: string; etapa?: string; page?: number; pageSize?: number; corte?: string };
const num = (v: unknown) => Number(v ?? 0);
const dinero = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const fechaOk = (v: string) => FECHA.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

async function lectura<T>(pool: PoolSeg, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await pool.getConnection();
  try {
    await c.query("SET SESSION TRANSACTION READ ONLY"); await c.query("START TRANSACTION READ ONLY");
    try { return await fn(c); } finally { await c.query("ROLLBACK").catch(() => null); await c.query("SET SESSION TRANSACTION READ WRITE").catch(() => null); }
  } finally { c.release(); }
}

function validar(f: FiltrosSeg): Fallo | { ok: true; page: number; pageSize: number; moneda?: string; corte: string } {
  const bad = (mensaje: string): Fallo => ({ ok: false, codigo: "VALIDACION", mensaje });
  if (!fechaOk(f.desde) || !fechaOk(f.hasta)) return bad("Período no válido (AAAA-MM-DD).");
  const dias = diasEntre(f.desde, f.hasta); if (dias < 0) return bad("La fecha final es anterior a la inicial.");
  if (dias > DIAS_MAX_PERIODO) return bad(`El período no puede exceder ${DIAS_MAX_PERIODO} días.`);
  for (const [k, v] of [["entidadId", f.entidadId], ["clienteId", f.clienteId]] as const) if (v !== undefined && (!Number.isSafeInteger(v) || v <= 0)) return bad(`Filtro ${k} no válido.`);
  if (f.moneda !== undefined && !/^[A-Z]{3}$/.test(f.moneda)) return bad("Moneda no válida.");
  if (f.estado !== undefined && !(ESTADOS_FILA as readonly string[]).includes(f.estado)) return bad("Estado no válido.");
  if (f.etapa !== undefined && !(ETAPAS as readonly string[]).includes(f.etapa)) return bad("Etapa no válida.");
  const corte = f.corte ?? hoyGuatemala(); if (!fechaOk(corte)) return bad("Fecha de corte no válida.");
  const page = f.page ?? 1, pageSize = f.pageSize ?? PAGE_SIZE_SEG;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > PAGE_SIZE_SEG_MAX) return bad("Paginación no válida.");
  return { ok: true, page, pageSize, moneda: f.moneda, corte };
}

/** Tabla derivada: un renglón por viaje de la cohorte con su etapa. Los parámetros se repiten en cada uso. */
function derivada(a: ActorSeg, f: FiltrosSeg, moneda?: string): { sql: string; params: unknown[] } {
  const ents = f.entidadId !== undefined ? a.entidadIds.filter((e) => e === f.entidadId) : a.entidadIds;
  const mts = (a.entidadMontosIds ?? []).filter((e) => ents.includes(e));
  const params: unknown[] = [...mts, a.empresaId, a.empresaId, ...ents, a.empresaId, f.desde, f.hasta, ...ents];
  let extra = ""; if (f.clienteId !== undefined) { extra += " AND p.cliente_id = ?"; params.push(f.clienteId); }
  if (moneda) { extra += " AND (l.id IS NULL OR l.moneda = ?)"; params.push(moneda); }
  const sql = `(SELECT p.id plan_id, p.codigo, p.cliente_id, cl.nombre cliente, p.estado pest, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') fecha,
      IF(p.entidad_fiscal_id IN (${mts.length ? mts.map(() => "?").join(",") : "NULL"}), 1, 0) ver_monto, l.id linea_id, l.monto_final, l.moneda, r.id reporte_id, r.numero, r.estado rest, f.id factura_id, f.estado_admin fest, f.numero_factura,
      CASE WHEN p.estado = 'Cancelado' THEN 'CANCELADO'
           WHEN r.id IS NULL THEN IF(p.estado = 'Cerrado', 'SIN_REPORTAR', 'PENDIENTE_EJECUCION')
           WHEN r.estado = 'BORRADOR' THEN 'EN_BORRADOR' WHEN r.estado = 'EN_REVISION' THEN 'EN_REVISION'
           WHEN f.id IS NULL THEN IF(EXISTS (SELECT 1 FROM fact_factura_viajes v3 JOIN fact_facturas f3 ON f3.id = v3.factura_id AND f3.empresa_id = p.empresa_id AND f3.estado_admin <> 'Anulada' WHERE v3.plan_id = p.id), 'FACTURA_FUERA_ALCANCE', 'APROBADO_SIN_FACTURAR') WHEN f.estado_admin = 'Borrador' THEN 'FACTURA_BORRADOR' ELSE 'FACTURADO' END etapa
    FROM tms_planes_viaje p
    LEFT JOIN tms_clientes cl ON cl.empresa_id = p.empresa_id AND cl.id = p.cliente_id
    LEFT JOIN (SELECT plan_id, MAX(id) lid FROM rep_reporte_lineas WHERE empresa_id = ? AND vigente = 1 GROUP BY plan_id) lx ON lx.plan_id = p.id
    LEFT JOIN rep_reporte_lineas l ON l.empresa_id = p.empresa_id AND l.id = lx.lid
    LEFT JOIN rep_reportes r ON r.empresa_id = l.empresa_id AND r.id = l.reporte_id AND r.estado <> 'ANULADO'
    LEFT JOIN (SELECT v.plan_id, MAX(f2.id) factura_id FROM fact_factura_viajes v JOIN fact_facturas f2 ON f2.id = v.factura_id AND f2.empresa_id = ? AND f2.estado_admin <> 'Anulada' AND f2.entidad_id IN (${ents.length ? ents.map(() => "?").join(",") : "NULL"}) GROUP BY v.plan_id) fx ON fx.plan_id = p.id
    LEFT JOIN fact_facturas f ON f.empresa_id = p.empresa_id AND f.id = fx.factura_id
    WHERE p.empresa_id = ? AND p.fecha_plan BETWEEN ? AND ? AND p.cliente_id IS NOT NULL
      AND p.entidad_fiscal_id IN (${ents.length ? ents.map(() => "?").join(",") : "NULL"})${extra}) t`;
  return { sql, params };
}

export type FilaSeg = {
  clienteId: number; cliente: string | null;
  viajes: { planificados: number; ejecutados: number; pendientesEjecucion: number; cancelados: number; sinEntidadFiscal: number };
  servicios: { sinReportar: number; incorporados: number; enBorrador: number; enRevision: number; aprobadosSinFacturar: number; facturaBorrador: number; facturados: number; facturaFueraAlcance: number };
  reportes: { borrador: number; enRevision: number; aprobados: number };
  facturas: { borrador: number; emitidas: number; pendientesCertificacion: number; conViajesOtroPeriodo: number; conSaldo: number };
  /** Por moneda (nunca mezcladas). `saldoFactura` = total − cobrado; `saldo` = saldo vigente de cartera (como CxC: − anticipos − notas − compensaciones, sin negativos). `otrosPeriodos` = facturas emitidas que incluyen viajes fuera del período. */
  porMoneda: Record<string, MonedaSeg>;
};
export type MontosSeg = "COMPLETOS" | "PARCIALES" | "NINGUNO";
const montosDe = (a: ActorSeg, f: FiltrosSeg): MontosSeg => { const ents = f.entidadId !== undefined ? a.entidadIds.filter((e) => e === f.entidadId) : a.entidadIds; const m = (a.entidadMontosIds ?? []).filter((e) => ents.includes(e)); return m.length === 0 ? "NINGUNO" : m.length === ents.length ? "COMPLETOS" : "PARCIALES"; };
export type MonedaSeg = { aprobado: string; aprobadoSinFacturar: string; facturadoEmitido: string; cobrado: string; anticipado: string; ajusteNotas: string; compensado: string; saldoFactura: string; saldo: string; antiguedad: Record<TramoAntiguedad, string>; otrosPeriodos: { facturas: number; total: string; saldo: string } };
export type TotalesSeg = Omit<FilaSeg, "clienteId" | "cliente"> & { clientes: number };
export type RespuestaSeg = { ok: true; montos: MontosSeg; totales: TotalesSeg; entidades: { id: number; nombre: string }[]; filas: FilaSeg[]; total: number; page: number; pageSize: number; totalPaginas: number; corte: string; rotulo: string; nota: string };
const NOTA = "Cohorte: viajes del cliente con fecha de plan en el período; reportes, facturas y cobros se siguen desde esos viajes. Un cobro se aplica a la factura completa: no se reparte entre los viajes de una factura.";

const vacia = (clienteId: number, cliente: string | null): FilaSeg => ({
  clienteId, cliente, viajes: { planificados: 0, ejecutados: 0, pendientesEjecucion: 0, cancelados: 0, sinEntidadFiscal: 0 },
  servicios: { sinReportar: 0, incorporados: 0, enBorrador: 0, enRevision: 0, aprobadosSinFacturar: 0, facturaBorrador: 0, facturados: 0, facturaFueraAlcance: 0 },
  reportes: { borrador: 0, enRevision: 0, aprobados: 0 }, facturas: { borrador: 0, emitidas: 0, pendientesCertificacion: 0, conViajesOtroPeriodo: 0, conSaldo: 0 }, porMoneda: {},
});
type Mon = { aprobado: number; aprobadoSinFacturar: number; facturadoEmitido: number; cobrado: number; anticipado: number; ajusteNotas: number; compensado: number; saldoFactura: number; saldo: number; ant: Record<TramoAntiguedad, number>; otrosPeriodos: { facturas: number; total: number; saldo: number } };
const monVacia = (): Mon => ({ aprobado: 0, aprobadoSinFacturar: 0, facturadoEmitido: 0, cobrado: 0, anticipado: 0, ajusteNotas: 0, compensado: 0, saldoFactura: 0, saldo: 0, otrosPeriodos: { facturas: 0, total: 0, saldo: 0 }, ant: Object.fromEntries(TRAMOS_ANTIGUEDAD.map((t) => [t, 0])) as Record<TramoAntiguedad, number> });

/** Suma de TODAS las filas filtradas (no solo la página). Las monedas no se mezclan. */
function sumarFilas(filas: FilaSeg[]): TotalesSeg {
  const t = vacia(0, null) as Partial<FilaSeg> & ReturnType<typeof vacia>; const mons: Record<string, Mon> = {};
  for (const x of filas) {
    for (const k of Object.keys(t.viajes) as (keyof FilaSeg["viajes"])[]) t.viajes[k] += x.viajes[k];
    for (const k of Object.keys(t.servicios) as (keyof FilaSeg["servicios"])[]) t.servicios[k] += x.servicios[k];
    for (const k of Object.keys(t.reportes) as (keyof FilaSeg["reportes"])[]) t.reportes[k] += x.reportes[k];
    for (const k of Object.keys(t.facturas) as (keyof FilaSeg["facturas"])[]) t.facturas[k] += x.facturas[k];
    for (const [m, z] of Object.entries(x.porMoneda)) {
      const a = (mons[m] ??= monVacia());
      for (const k of ["aprobado", "aprobadoSinFacturar", "facturadoEmitido", "cobrado", "anticipado", "ajusteNotas", "compensado", "saldoFactura", "saldo"] as const) a[k] += Number(z[k]);
      for (const tr of TRAMOS_ANTIGUEDAD) a.ant[tr] += Number(z.antiguedad[tr]);
      a.otrosPeriodos.facturas += z.otrosPeriodos.facturas; a.otrosPeriodos.total += Number(z.otrosPeriodos.total); a.otrosPeriodos.saldo += Number(z.otrosPeriodos.saldo);
    }
  }
  const pm: FilaSeg["porMoneda"] = {};
  for (const [m, z] of Object.entries(mons).sort(([p], [q2]) => p.localeCompare(q2))) pm[m] = { aprobado: dinero(z.aprobado), aprobadoSinFacturar: dinero(z.aprobadoSinFacturar), facturadoEmitido: dinero(z.facturadoEmitido), cobrado: dinero(z.cobrado), anticipado: dinero(z.anticipado), ajusteNotas: dinero(z.ajusteNotas), compensado: dinero(z.compensado), saldoFactura: dinero(z.saldoFactura), saldo: dinero(z.saldo), otrosPeriodos: { facturas: z.otrosPeriodos.facturas, total: dinero(z.otrosPeriodos.total), saldo: dinero(z.otrosPeriodos.saldo) }, antiguedad: Object.fromEntries(TRAMOS_ANTIGUEDAD.map((tr) => [tr, dinero(z.ant[tr])])) as Record<TramoAntiguedad, string> };
  return { clientes: filas.length, viajes: t.viajes, servicios: t.servicios, reportes: t.reportes, facturas: t.facturas, porMoneda: pm };
}

export async function seguimientoClientes(pool: PoolSeg, a: ActorSeg, f: FiltrosSeg): Promise<RespuestaSeg | Fallo> {
  const v = validar(f); if (!v.ok) return v;
  return lectura(pool, async (c) => {
    const q = async (sql: string, p: unknown[]) => (await c.query<RowDataPacket[]>(sql, p))[0];
    const D = derivada(a, f, v.moneda);
    const filas = new Map<number, FilaSeg>(); const monedas = new Map<number, Record<string, Mon>>();
    const fila = (id: number, nombre: unknown) => { let x = filas.get(id); if (!x) { x = vacia(id, nombre === null || nombre === undefined ? null : String(nombre)); filas.set(id, x); monedas.set(id, {}); } return x; };
    const mon = (id: number, m: string) => { const mm = monedas.get(id)!; return (mm[m] ??= monVacia()); };

    // Viajes y servicios por etapa (+ importes aprobados por moneda)
    for (const r of await q(`SELECT cliente_id, MAX(cliente) cliente, etapa, rest, moneda, ver_monto, COUNT(*) n, COALESCE(SUM(monto_final), 0) importe FROM ${D.sql} GROUP BY cliente_id, etapa, rest, moneda, ver_monto`, D.params)) {
      const x = fila(num(r.cliente_id), r.cliente); const n = num(r.n); const e = String(r.etapa) as Etapa;
      x.viajes.planificados += n;
      if (e === "CANCELADO") x.viajes.cancelados += n; else if (e === "PENDIENTE_EJECUCION") x.viajes.pendientesEjecucion += n; else x.viajes.ejecutados += n;
      if (e === "SIN_REPORTAR") x.servicios.sinReportar += n;
      if (["EN_BORRADOR", "EN_REVISION", "APROBADO_SIN_FACTURAR", "FACTURA_BORRADOR", "FACTURADO", "FACTURA_FUERA_ALCANCE"].includes(e)) x.servicios.incorporados += n;
      if (e === "EN_BORRADOR") x.servicios.enBorrador += n; if (e === "EN_REVISION") x.servicios.enRevision += n;
      if (e === "APROBADO_SIN_FACTURAR") x.servicios.aprobadosSinFacturar += n; if (e === "FACTURA_BORRADOR") x.servicios.facturaBorrador += n; if (e === "FACTURA_FUERA_ALCANCE") x.servicios.facturaFueraAlcance += n; if (e === "FACTURADO") x.servicios.facturados += n;
      if (r.rest === "APROBADO" && r.moneda && num(r.ver_monto) === 1) { mon(x.clienteId, String(r.moneda)).aprobado += num(r.importe); if (e === "APROBADO_SIN_FACTURAR") mon(x.clienteId, String(r.moneda)).aprobadoSinFacturar += num(r.importe); }
    }
    // Reportes distintos por estado
    for (const r of await q(`SELECT cliente_id, rest, COUNT(DISTINCT reporte_id) n FROM ${D.sql} WHERE reporte_id IS NOT NULL GROUP BY cliente_id, rest`, D.params)) {
      const x = fila(num(r.cliente_id), null); const n = num(r.n);
      if (r.rest === "BORRADOR") x.reportes.borrador += n; else if (r.rest === "EN_REVISION") x.reportes.enRevision += n; else if (r.rest === "APROBADO") x.reportes.aprobados += n;
    }
    // Facturas de la cohorte (no anuladas): una fila por (cliente, factura). Cobrado, anticipos, notas y compensaciones salen de `saldosFacturas`
    // (las MISMAS expresiones que la antigüedad de CxC); `fuera` = viajes de la factura con fecha fuera del período consultado.
    const facs = await q(`SELECT x.cliente_id, x.vm, f.id, f.estado_admin,
        EXISTS (SELECT 1 FROM fel_documentos d WHERE d.empresa_id = f.empresa_id AND d.factura_id = f.id AND d.tipo_documento = 'FACTURA' AND d.estado = 'CERTIFICADO') cert,
        (SELECT COUNT(DISTINCT v2.plan_id) FROM fact_factura_viajes v2 JOIN tms_planes_viaje p2 ON p2.empresa_id = f.empresa_id AND p2.id = v2.plan_id WHERE v2.factura_id = f.id AND (p2.fecha_plan < ? OR p2.fecha_plan > ?)) fuera
      FROM (SELECT cliente_id, factura_id, MAX(ver_monto) vm FROM ${D.sql} WHERE factura_id IS NOT NULL GROUP BY cliente_id, factura_id) x
      JOIN fact_facturas f ON f.empresa_id = ? AND f.id = x.factura_id`, [f.desde, f.hasta, ...D.params, a.empresaId]);
    const saldos = await saldosFacturas(c, a.empresaId, facs.map((r) => num(r.id)));
    for (const r of facs) {
      const x = fila(num(r.cliente_id), null); const emitida = r.estado_admin === "Emitida"; const sf = saldos.get(num(r.id)); const otros = num(r.fuera) > 0;
      if (v.moneda && sf?.moneda !== v.moneda) continue;      // filtro de moneda: la factura entera queda fuera si no está en esa moneda
      if (r.estado_admin === "Borrador") x.facturas.borrador++; else if (emitida) x.facturas.emitidas++;
      if (!num(r.cert)) x.facturas.pendientesCertificacion++;
      if (otros) x.facturas.conViajesOtroPeriodo++;
      if (emitida && sf?.moneda && num(r.vm) === 1) {
        const m = mon(x.clienteId, sf.moneda); const total = num(sf.total), cartera = num(sf.saldoCartera);
        m.facturadoEmitido += total; m.cobrado += num(sf.cobrado); m.anticipado += num(sf.anticipado); m.ajusteNotas += num(sf.ajusteNotas); m.compensado += num(sf.compensado);
        m.saldoFactura += num(sf.saldoFactura); m.saldo += Math.max(0, cartera);
        if (cartera > 0) x.facturas.conSaldo++;
        if (cartera > 0 && sf.fecha) m.ant[tramoDe(diasEntre(sf.fecha, v.corte))] += cartera;
        if (otros) { m.otrosPeriodos.facturas++; m.otrosPeriodos.total += total; m.otrosPeriodos.saldo += Math.max(0, cartera); }
      }
    }
    // Viajes sin entidad fiscal asignada (solo conteo; no se detalla)
    if (f.entidadId === undefined) for (const r of await q("SELECT p.cliente_id, MAX(cl.nombre) cliente, COUNT(*) n FROM tms_planes_viaje p LEFT JOIN tms_clientes cl ON cl.empresa_id = p.empresa_id AND cl.id = p.cliente_id WHERE p.empresa_id = ? AND p.fecha_plan BETWEEN ? AND ? AND p.cliente_id IS NOT NULL AND p.entidad_fiscal_id IS NULL AND p.estado <> 'Cancelado' AND " + SIN_CLASIFICAR_VISIBLE(a.entidadIds) + (f.clienteId !== undefined ? " AND p.cliente_id = ?" : "") + " GROUP BY p.cliente_id", [a.empresaId, f.desde, f.hasta, ...a.entidadIds, ...(f.clienteId !== undefined ? [f.clienteId] : [])]))
      fila(num(r.cliente_id), r.cliente).viajes.sinEntidadFiscal = num(r.n);

    let lista = [...filas.values()].map((x) => {
      const pm: FilaSeg["porMoneda"] = {};
      for (const [m, z] of Object.entries(monedas.get(x.clienteId) ?? {}).sort(([p], [q2]) => p.localeCompare(q2))) pm[m] = { aprobado: dinero(z.aprobado), aprobadoSinFacturar: dinero(z.aprobadoSinFacturar), facturadoEmitido: dinero(z.facturadoEmitido), cobrado: dinero(z.cobrado), anticipado: dinero(z.anticipado), ajusteNotas: dinero(z.ajusteNotas), compensado: dinero(z.compensado), saldoFactura: dinero(z.saldoFactura), saldo: dinero(z.saldo), otrosPeriodos: { facturas: z.otrosPeriodos.facturas, total: dinero(z.otrosPeriodos.total), saldo: dinero(z.otrosPeriodos.saldo) }, antiguedad: Object.fromEntries(TRAMOS_ANTIGUEDAD.map((t) => [t, dinero(z.ant[t])])) as Record<TramoAntiguedad, string> };
      return { ...x, porMoneda: pm };
    }).sort((p, q2) => (p.cliente ?? "").localeCompare(q2.cliente ?? "") || p.clienteId - q2.clienteId);
    const pendiente = (x: FilaSeg) => x.viajes.pendientesEjecucion + x.servicios.sinReportar + x.servicios.enBorrador + x.servicios.enRevision + x.servicios.aprobadosSinFacturar + x.servicios.facturaBorrador + x.facturas.pendientesCertificacion > 0;
    const conSaldo = (x: FilaSeg) => Object.values(x.porMoneda).some((m) => Number(m.saldo) > 0);
    if (f.estado === "CON_PENDIENTES") lista = lista.filter(pendiente); else if (f.estado === "SIN_PENDIENTES") lista = lista.filter((x) => !pendiente(x) && !conSaldo(x)); else if (f.estado === "CON_SALDO") lista = lista.filter(conSaldo);
    const totales = sumarFilas(lista);
    const total = lista.length, totalPaginas = Math.max(1, Math.ceil(total / v.pageSize));
    const entidades = a.entidadIds.length ? (await q(`SELECT id, nombre FROM cont_entidades WHERE empresa_id = ? AND id IN (${a.entidadIds.map(() => "?").join(",")}) ORDER BY nombre`, [a.empresaId, ...a.entidadIds])).map((e) => ({ id: num(e.id), nombre: String(e.nombre) })) : [];
    return { ok: true as const, montos: montosDe(a, f), totales, entidades, filas: lista.slice((v.page - 1) * v.pageSize, v.page * v.pageSize), total, page: v.page, pageSize: v.pageSize, totalPaginas, corte: v.corte, rotulo: ROTULO_ANTIGUEDAD, nota: NOTA };
  });
}

export type ServicioSeg = {
  planId: number; codigo: string; clienteId: number; cliente: string | null; fecha: string; estadoViaje: string; etapa: Etapa; diasDesdeServicio: number;
  reporteId: number | null; reporteNumero: string | null; reporteEstado: string | null; facturaId: number | null; facturaNumero: string | null; facturaEstado: string | null; importe: string | null; moneda: string | null;
};
export type RespuestaServicios = { ok: true; montos: MontosSeg; servicios: ServicioSeg[]; total: number; page: number; pageSize: number; totalPaginas: number; corte: string; aviso: string };
const AVISO = "Solo se informan días transcurridos; la plataforma no define plazos ni umbrales para estas excepciones.";

/** Un viaje SIN entidad fiscal solo es visible para quien tiene alcance sobre al menos una entidad a la que su CLIENTE está vinculado (tms_cliente_entidad_fiscal vigente). Sin vínculo no se revela cliente, código ni fecha. */
const SIN_CLASIFICAR_VISIBLE = (ents: number[]) => `EXISTS (SELECT 1 FROM tms_cliente_entidad_fiscal ef WHERE ef.empresa_id = p.empresa_id AND ef.cliente_id = p.cliente_id AND ef.vigente = 1 AND ef.entidad_id IN (${ents.length ? ents.map(() => "?").join(",") : "NULL"}))`;

/** Lectura paginada por desplazamiento (offset/limit) de la bandeja de viajes sin clasificación fiscal. */
async function sinClasificarPagina(c: PoolConnection, a: ActorSeg, f: FiltrosSeg, corte: string, offset: number, limit: number): Promise<{ servicios: ServicioSeg[]; total: number }> {
  const q = async (sql: string, p: unknown[]) => (await c.query<RowDataPacket[]>(sql, p))[0];
  if (f.entidadId !== undefined) return { servicios: [], total: 0 };   // con una entidad concreta no aplica: el viaje no tiene entidad
  const where = `p.empresa_id = ? AND p.fecha_plan BETWEEN ? AND ? AND p.cliente_id IS NOT NULL AND p.entidad_fiscal_id IS NULL AND p.estado <> 'Cancelado' AND ${SIN_CLASIFICAR_VISIBLE(a.entidadIds)}${f.clienteId !== undefined ? " AND p.cliente_id = ?" : ""}`;
  const params = [a.empresaId, f.desde, f.hasta, ...a.entidadIds, ...(f.clienteId !== undefined ? [f.clienteId] : [])];
  const [{ n }] = await q(`SELECT COUNT(*) n FROM tms_planes_viaje p WHERE ${where}`, params) as { n: number }[];
  const rows = limit > 0 ? await q(`SELECT p.id plan_id, p.codigo, p.cliente_id, cl.nombre cliente, p.estado pest, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') fecha FROM tms_planes_viaje p LEFT JOIN tms_clientes cl ON cl.empresa_id = p.empresa_id AND cl.id = p.cliente_id WHERE ${where} ORDER BY p.fecha_plan, p.id LIMIT ? OFFSET ?`, [...params, limit, offset]) : [];
  return { total: Number(n), servicios: rows.map((r) => ({ planId: num(r.plan_id), codigo: String(r.codigo), clienteId: num(r.cliente_id), cliente: r.cliente === null ? null : String(r.cliente), fecha: String(r.fecha), estadoViaje: String(r.pest), etapa: "SIN_CLASIFICACION_FISCAL" as Etapa, diasDesdeServicio: Math.max(0, diasEntre(String(r.fecha), corte)), reporteId: null, reporteNumero: null, reporteEstado: null, facturaId: null, facturaNumero: null, facturaEstado: null, importe: null, moneda: null })) };
}
/** Viajes pendientes de CLASIFICACIÓN FISCAL (sin entidad): bandeja de excepción. No asigna nada ni propone entidad; no incluye importes, facturas ni documentos. Excluye cancelados. */
export async function viajesSinClasificacionFiscal(pool: PoolSeg, a: ActorSeg, f: FiltrosSeg): Promise<RespuestaServicios | Fallo> {
  const v = validar(f); if (!v.ok) return v;
  return lectura(pool, async (c) => {
    const r = await sinClasificarPagina(c, a, f, v.corte, (v.page - 1) * v.pageSize, v.pageSize);
    return { ok: true as const, montos: montosDe(a, f), servicios: r.servicios, total: r.total, page: v.page, pageSize: v.pageSize, totalPaginas: Math.max(1, Math.ceil(r.total / v.pageSize)), corte: v.corte, aviso: AVISO_SIN_CLASIFICAR };
  });
}
const AVISO_SIN_CLASIFICAR = "Viajes sin entidad fiscal asignada (de clientes vinculados a sus entidades). La clasificación se hace desde la pantalla de Programación; la plataforma no asigna entidades automáticamente.";

/** Servicios de la cohorte con su etapa (detalle de cada fila) o, con `soloExcepciones`, la vista de excepciones operativas. */
export async function serviciosSeguimiento(pool: PoolSeg, a: ActorSeg, f: FiltrosSeg, o: { soloExcepciones?: boolean } = {}): Promise<RespuestaServicios | Fallo> {
  const v = validar(f); if (!v.ok) return v;
  if (f.etapa === "SIN_CLASIFICACION_FISCAL") return viajesSinClasificacionFiscal(pool, a, f);
  if (o.soloExcepciones && f.etapa !== undefined && !ETAPAS_EXCEPCION.includes(f.etapa as Etapa)) return { ok: false, codigo: "VALIDACION", mensaje: "Etapa no válida para excepciones." };
  const etapas = f.etapa ? [f.etapa] : o.soloExcepciones ? [...ETAPAS_EXCEPCION] : [];
  return lectura(pool, async (c) => {
    const D = derivada(a, f, v.moneda); const w = etapas.length ? ` WHERE etapa IN (${etapas.map(() => "?").join(",")})` : "";
    const q = async (sql: string, p: unknown[]) => (await c.query<RowDataPacket[]>(sql, p))[0];
    const etapasDerivada = etapas.filter((e) => e !== "SIN_CLASIFICACION_FISCAL");
    const w2 = etapasDerivada.length ? ` WHERE etapa IN (${etapasDerivada.map(() => "?").join(",")})` : w;
    const offset = (v.page - 1) * v.pageSize;
    const [{ n: n1 }] = await q(`SELECT COUNT(*) n FROM ${D.sql}${w2}`, [...D.params, ...etapasDerivada]) as { n: number }[];
    const rows = offset < Number(n1) ? await q(`SELECT * FROM ${D.sql}${w2} ORDER BY fecha, plan_id LIMIT ? OFFSET ?`, [...D.params, ...etapasDerivada, v.pageSize, offset]) : [];
    const sc = etapas.includes("SIN_CLASIFICACION_FISCAL") ? await sinClasificarPagina(c, a, f, v.corte, Math.max(0, offset - Number(n1)), Math.max(0, v.pageSize - rows.length)) : { servicios: [] as ServicioSeg[], total: 0 };
    const n = Number(n1) + sc.total;
    const servicios: ServicioSeg[] = rows.map((r) => ({
      planId: num(r.plan_id), codigo: String(r.codigo), clienteId: num(r.cliente_id), cliente: r.cliente === null ? null : String(r.cliente), fecha: String(r.fecha), estadoViaje: String(r.pest), etapa: String(r.etapa) as Etapa,
      diasDesdeServicio: Math.max(0, diasEntre(String(r.fecha), v.corte)), reporteId: r.reporte_id === null ? null : num(r.reporte_id), reporteNumero: r.numero === null ? null : String(r.numero), reporteEstado: r.rest === null ? null : String(r.rest),
      facturaId: r.factura_id === null ? null : num(r.factura_id), facturaNumero: r.numero_factura === null ? null : String(r.numero_factura), facturaEstado: r.fest === null ? null : String(r.fest),
      importe: r.monto_final === null || num(r.ver_monto) !== 1 ? null : Number(r.monto_final).toFixed(2), moneda: r.moneda === null ? null : String(r.moneda),
    }));
    servicios.push(...sc.servicios);
    return { ok: true as const, montos: montosDe(a, f), servicios, total: Number(n), page: v.page, pageSize: v.pageSize, totalPaginas: Math.max(1, Math.ceil(Number(n) / v.pageSize)), corte: v.corte, aviso: AVISO };
  });
}
