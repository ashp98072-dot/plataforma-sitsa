import { sondearModelo } from "./modelo-requerido";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { aplicarLimitesSesion, restablecerLimitesSesion } from "@/lib/db-limites";
import type { FiltrosViajes } from "./validacion";

/**
 * REP-SEM-04 (F2) — recuperación de viajes desde Programación. SOLO LECTURA:
 *  - UNA conexión del pool (sin adquisiciones anidadas), sesión `TRANSACTION READ ONLY`: el servidor rechaza cualquier escritura;
 *  - consultas acotadas y en lote (sin N+1): cliente, sondeo de esquema, conteo, página, y una consulta por dato relacionado (≤ 5);
 *  - campos de salida EXPLÍCITOS (ANT-39/ANT-40): sin tarifas, montos, costos, totales ni números de factura; la facturación sale solo como estado;
 *  - `empresa_id` en cada tabla que lo tiene; las que no lo tienen (paradas, auxiliares) se acotan por plan de la empresa.
 * No inventa datos: lo ausente es `null`/«SIN_REGISTRO», nunca 0 ni texto de relleno; los kilómetros distinguen 0 real de no registrado.
 */
export type PoolLectura = Pick<Pool, "getConnection">;

export type EstadoFacturacion = "No aplica" | "Pendiente de facturación" | "En borrador de factura" | "Facturado" | "Vínculo inconsistente";
/** `MULTIPLE`: Flota tiene más de un registro para el viaje; no se elige uno al azar ni se suman: no se usan kilómetros hasta que se corrija. */
export type EstadoKm = "REGISTRADO" | "SIN_REGISTRO" | "INCOMPLETO" | "INCONSISTENTE" | "MULTIPLE" | "NO_DISPONIBLE";
export type EstadoReporte = "EN_REPORTE" | "SIN_REPORTE" | "DESCONOCIDO";
export type DisponibilidadFuente = "DISPONIBLE" | "NO_DISPONIBLE";

export type ViajeRepSem = {
  id: number;
  codigo: string;
  fecha: string;
  estado: string;
  cerrado: boolean;
  tipoTraslado: string | null;
  rutaCodigo: string | null;
  destino: string | null;
  vehiculoSolicitado: string | null;
  placa: { valor: string; origen: "PROPIA" | "EXTERNA" } | null;
  piloto: { nombre: string; origen: "PROPIO" | "EXTERNO" } | null;
  pilotoExtra: string | null;
  auxiliares: string[];
  auxiliaresExternos: string | null;
  paradas: { orden: number; lugar: string; tipo: string }[];
  km: { estado: EstadoKm; salida: number | null; llegada: number | null; recorridos: number | null };
  facturacion: EstadoFacturacion;
  reporte: { estado: EstadoReporte; reporteId: number | null; estadoReporte: string | null; numero: string | null };
  /** Puede incorporarse a un BORRADOR de reporte (no cancelado, sin reporte vigente, sin factura). */
  seleccionable: boolean;
  /** Facturable en el futuro: además debe estar Cerrado. F2 NO factura; es solo un indicador. */
  facturable: boolean;
  motivosBloqueo: string[];
};

/** Diagnóstico comprensible a nivel de consulta (REP-F2-H01): por qué no se puede garantizar el estado de reporte o persistir. */
export type Diagnostico = { codigo: "MODELO_REPORTES_NO_DISPONIBLE" | "BORRADORES_NO_DISPONIBLES"; mensaje: string };

export type ResultadoConsulta =
  | { estado: "CLIENTE_NO_ENCONTRADO" }
  | {
      estado: "OK";
      cliente: { id: number; nombre: string };
      viajes: ViajeRepSem[];
      total: number;
      page: number;
      pageSize: number;
      totalPaginas: number;
      fuentes: { reportes: DisponibilidadFuente; borradores: DisponibilidadFuente; vehiculoSolicitado: DisponibilidadFuente; km: DisponibilidadFuente; pilotoExtra: DisponibilidadFuente };
      /** Vacío cuando todo es verificable. Con diagnóstico NO se permite incorporar a reportes ni facturar (estado desconocido ≠ sin reporte). */
      diagnosticos: Diagnostico[];
    };

const LIMITE_SENTENCIA_MS = 15_000;

/** Misma semántica que `derivarEstadoFacturacion` de reportes-viajes (la prueba verifica la paridad). */
export function derivarFacturacion(estadoPlan: string, estadoAdminFactura: string | null, vinculoAjeno = false): EstadoFacturacion {
  // REP-F2-H04: el viaje está vinculado a una factura que pertenece a OTRA empresa: nunca se interpreta como «sin factura».
  if (vinculoAjeno) return "Vínculo inconsistente";
  if (estadoAdminFactura === "Emitida") return "Facturado";
  if (estadoAdminFactura === "Borrador") return "En borrador de factura";
  return estadoPlan === "Cerrado" ? "Pendiente de facturación" : "No aplica";
}

const numOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const txtOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** Km: 0 es un valor REAL; la ausencia nunca se convierte en 0. */
export function evaluarKm(salida: number | null, llegada: number | null, hayViajeFlota: boolean, registros = hayViajeFlota ? 1 : 0): { estado: EstadoKm; salida: number | null; llegada: number | null; recorridos: number | null } {
  if (registros > 1) return { estado: "MULTIPLE", salida: null, llegada: null, recorridos: null };
  if (!hayViajeFlota || (salida === null && llegada === null)) return { estado: "SIN_REGISTRO", salida: null, llegada: null, recorridos: null };
  if (salida === null || llegada === null) return { estado: "INCOMPLETO", salida, llegada, recorridos: null };
  if (llegada < salida) return { estado: "INCONSISTENTE", salida, llegada, recorridos: null };
  return { estado: "REGISTRADO", salida, llegada, recorridos: llegada - salida };
}

export function patronLike(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

type Esquema = { reportes: boolean; borradores: boolean; vehiculoSolicitado: boolean; km: boolean; pilotoExtra: boolean };

async function sondearEsquema(conn: PoolConnection): Promise<Esquema> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns
      WHERE table_schema = DATABASE() AND (
        (table_name = 'tms_planes_viaje' AND column_name = 'vehiculo_solicitado_nombre')
        OR (table_name = 'tms_plan_pilotos_adicionales' AND column_name IN ('plan_id', 'personal_id'))
        OR (table_name = 'flota_viajes' AND column_name IN ('plan_id', 'empresa_id', 'km_salida', 'km_llegada', 'estado'))
        OR (table_name = 'rep_reporte_lineas' AND column_name IN ('empresa_id', 'reporte_id', 'plan_vigente_id'))
        OR (table_name = 'rep_reportes' AND column_name IN ('id', 'empresa_id', 'estado', 'numero', 'version_fila'))
        OR (table_name = 'rep_secuencias' AND column_name IN ('empresa_id', 'clave', 'ultimo'))
        OR (table_name = 'rep_reporte_historial' AND column_name IN ('empresa_id', 'reporte_id', 'accion', 'clave', 'huella')))`,
  );
  const tiene = (t: string, c: string) => rows.some((r) => String(r.t).toLowerCase() === t && String(r.c).toLowerCase() === c);
  const todas = (t: string, cs: string[]) => cs.every((c) => tiene(t, c));
  const reportesOk = todas("rep_reporte_lineas", ["empresa_id", "reporte_id", "plan_vigente_id"]) && todas("rep_reportes", ["id", "empresa_id", "estado"]);
  return {
    vehiculoSolicitado: tiene("tms_planes_viaje", "vehiculo_solicitado_nombre"),
    pilotoExtra: todas("tms_plan_pilotos_adicionales", ["plan_id", "personal_id"]),
    km: todas("flota_viajes", ["plan_id", "empresa_id", "km_salida", "km_llegada", "estado"]),
    reportes: reportesOk,
    // Mismo criterio EXACTO que el servicio de borradores (columnas + índices únicos): si falta algo, la consulta funciona pero avisa y no ofrece guardar.
    borradores: reportesOk && (await sondearModelo(conn)).completo,
  };
}

// REP-F2-H04: `fx` es el vínculo a una factura de OTRA empresa (solo se usa su existencia; ningún dato de esa factura sale de la consulta). El SQL no lleva comentarios: la conexión del helper fiscal los rechaza.
function construirFrom(esq: Esquema): string {
  return `FROM tms_planes_viaje p
    LEFT JOIN tms_unidades u ON u.id = p.unidad_id AND u.empresa_id = p.empresa_id
    LEFT JOIN tms_personal pil ON pil.id = p.piloto_id AND pil.empresa_id = p.empresa_id
    LEFT JOIN fact_factura_viajes ffv ON ffv.plan_id = p.id
    LEFT JOIN fact_facturas f ON f.id = ffv.factura_id AND f.empresa_id = p.empresa_id AND f.estado_admin <> 'Anulada'
    LEFT JOIN fact_facturas fx ON fx.id = ffv.factura_id AND fx.empresa_id <> p.empresa_id
    ${esq.reportes ? `LEFT JOIN rep_reporte_lineas rl ON rl.empresa_id = p.empresa_id AND rl.plan_vigente_id = p.id
    LEFT JOIN rep_reportes rr ON rr.id = rl.reporte_id AND rr.empresa_id = rl.empresa_id` : ""}`;
}

function construirWhere(empresaId: number, f: FiltrosViajes, esq: Esquema): { sql: string; params: (string | number)[] } {
  const c = ["p.empresa_id = ?", "p.cliente_id = ?", "p.fecha_plan >= ?", "p.fecha_plan <= ?", "p.estado <> 'Cancelado'"];
  const params: (string | number)[] = [empresaId, f.clienteId, f.fechaDesde, f.fechaHasta];
  if (f.estado) { c.push("p.estado = ?"); params.push(f.estado); }
  if (f.facturacion === "sin_facturar") c.push("f.id IS NULL AND fx.id IS NULL");
  else if (f.facturacion === "inconsistente") c.push("fx.id IS NOT NULL");
  else if (f.facturacion === "borrador") c.push("f.estado_admin = 'Borrador'");
  else if (f.facturacion === "facturado") c.push("f.estado_admin = 'Emitida'");
  if (f.reporte === "sin_reporte" && esq.reportes) c.push("rl.id IS NULL");
  // Sin el modelo instalado NINGÚN viaje puede estar en un reporte: «en_reporte» no devuelve nada.
  if (f.reporte === "en_reporte") c.push(esq.reportes ? "rl.id IS NOT NULL" : "1 = 0");
  if (f.q) {
    const like = patronLike(f.q);
    c.push("(p.codigo LIKE ? OR p.ruta_codigo_historico LIKE ? OR p.lugar_descarga_historico LIKE ? OR u.placa LIKE ? OR p.unidad_externa_placa LIKE ? OR pil.nombre LIKE ? OR p.piloto_externo_nombre LIKE ?)");
    for (let i = 0; i < 7; i++) params.push(like);
  }
  return { sql: c.join(" AND "), params };
}

const marcas = (n: number) => Array(n).fill("?").join(",");

/** Arma los viajes (con paradas, auxiliares, kilómetros y estados derivados) a partir de las filas base. Compartido por la consulta (F2) y por los borradores (F3). */
async function armarViajes(conn: PoolConnection, empresaId: number, esq: Esquema, filas: RowDataPacket[]): Promise<ViajeRepSem[]> {
    const ids = filas.map((r) => Number(r.id));
    if (ids.length === 0) return [];
    const enIds = marcas(ids.length);

    const [paradasR] = await conn.query<RowDataPacket[]>(
      `SELECT pp.plan_id, pp.orden, pp.lugar_nombre, pp.tipo FROM tms_plan_paradas pp
        JOIN tms_planes_viaje p ON p.id = pp.plan_id AND p.empresa_id = ?
        WHERE pp.plan_id IN (${enIds}) ORDER BY pp.plan_id, pp.orden, pp.id`, [empresaId, ...ids]);
    const [auxR] = await conn.query<RowDataPacket[]>(
      `SELECT a.plan_id, per.nombre FROM tms_plan_auxiliares a
        JOIN tms_planes_viaje p ON p.id = a.plan_id AND p.empresa_id = ?
        JOIN tms_personal per ON per.id = a.personal_id AND per.empresa_id = p.empresa_id
        WHERE a.plan_id IN (${enIds}) ORDER BY a.plan_id, a.orden, a.id`, [empresaId, ...ids]);
    const extraR = esq.pilotoExtra ? (await conn.query<RowDataPacket[]>(
      `SELECT x.plan_id, per.nombre FROM tms_plan_pilotos_adicionales x
        JOIN tms_planes_viaje p ON p.id = x.plan_id AND p.empresa_id = ?
        JOIN tms_personal per ON per.id = x.personal_id AND per.empresa_id = p.empresa_id
        WHERE x.plan_id IN (${enIds}) ORDER BY x.plan_id, x.orden, x.id`, [empresaId, ...ids]))[0] : [];
    const kmR = esq.km ? (await conn.query<RowDataPacket[]>(
      `SELECT fv.plan_id, fv.km_salida, fv.km_llegada, fv.estado FROM flota_viajes fv
        WHERE fv.empresa_id = ? AND fv.plan_id IN (${enIds}) ORDER BY fv.plan_id, fv.id`, [empresaId, ...ids]))[0] : [];

    const agrupar = <T>(rows: RowDataPacket[], f: (r: RowDataPacket) => T) => {
      const m = new Map<number, T[]>();
      for (const r of rows) { const k = Number(r.plan_id); const l = m.get(k) ?? []; l.push(f(r)); m.set(k, l); }
      return m;
    };
    const paradas = agrupar(paradasR, (r) => ({ orden: Number(r.orden), lugar: String(r.lugar_nombre), tipo: String(r.tipo) }));
    const auxiliares = agrupar(auxR, (r) => String(r.nombre));
    const extras = agrupar(extraR, (r) => String(r.nombre));
    // REP-F2 (mejora): más de un registro de Flota por viaje → MULTIPLE; no se elige uno ni se suman kilómetros.
    const kmPorPlan = new Map<number, { fila: RowDataPacket; registros: number }>();
    for (const r of kmR) { const k = Number(r.plan_id); const a = kmPorPlan.get(k); if (a) a.registros += 1; else kmPorPlan.set(k, { fila: r, registros: 1 }); }

    const viajes: ViajeRepSem[] = filas.map((r) => {
      const id = Number(r.id);
      const estado = String(r.estado);
      const cerrado = estado === "Cerrado";
      const vinculoAjeno = Number(r.vinculo_ajeno) === 1;
      const facturacion = derivarFacturacion(estado, txtOrNull(r.estado_admin_factura), vinculoAjeno);
      const placaPropia = txtOrNull(r.placa_propia);
      const placaExterna = txtOrNull(r.placa_externa);
      const pilotoPropio = txtOrNull(r.piloto_propio);
      const pilotoExterno = txtOrNull(r.piloto_externo);
      const k = kmPorPlan.get(id);
      const reporteId = numOrNull(r.reporte_id);
      const reporteEstado: EstadoReporte = !esq.reportes ? "DESCONOCIDO" : reporteId !== null ? "EN_REPORTE" : "SIN_REPORTE";
      const motivos: string[] = [];
      if (estado === "Cancelado") motivos.push("El viaje está cancelado.");
      if (reporteEstado === "EN_REPORTE") motivos.push("Ya está incorporado a un reporte vigente.");
      if (reporteEstado === "DESCONOCIDO") motivos.push("No se puede verificar si ya está en un reporte (modelo de reportes no disponible).");
      if (facturacion === "Vínculo inconsistente") motivos.push("Tiene un vínculo de facturación inconsistente (apunta a una factura de otra empresa): requiere revisión.");
      if (facturacion === "Facturado") motivos.push("Ya está facturado.");
      if (facturacion === "En borrador de factura") motivos.push("Está en un borrador de factura.");
      const seleccionable = motivos.length === 0;
      const facturableMotivos = cerrado ? [] : ["El viaje no está cerrado: no se puede facturar."];
      return {
        id, codigo: String(r.codigo), fecha: String(r.fecha), estado, cerrado,
        tipoTraslado: txtOrNull(r.tipo_traslado), rutaCodigo: txtOrNull(r.ruta_codigo), destino: txtOrNull(r.destino),
        vehiculoSolicitado: txtOrNull(r.vehiculo_solicitado),
        placa: placaPropia ? { valor: placaPropia, origen: "PROPIA" } : placaExterna ? { valor: placaExterna, origen: "EXTERNA" } : null,
        piloto: pilotoPropio ? { nombre: pilotoPropio, origen: "PROPIO" } : pilotoExterno ? { nombre: pilotoExterno, origen: "EXTERNO" } : null,
        pilotoExtra: extras.get(id)?.[0] ?? null,
        auxiliares: auxiliares.get(id) ?? [],
        auxiliaresExternos: txtOrNull(r.auxiliares_externos),
        paradas: paradas.get(id) ?? [],
        km: esq.km ? evaluarKm(numOrNull(k?.fila.km_salida), numOrNull(k?.fila.km_llegada), Boolean(k), k?.registros ?? 0) : { estado: "NO_DISPONIBLE", salida: null, llegada: null, recorridos: null },
        facturacion,
        reporte: { estado: reporteEstado, reporteId, estadoReporte: txtOrNull(r.estado_reporte), numero: txtOrNull(r.numero_reporte) },
        seleccionable,
        facturable: seleccionable && cerrado,
        motivosBloqueo: [...motivos, ...facturableMotivos],
      };
    });
    return viajes;
}

const COLUMNAS_VIAJE = (esq: Esquema) => `SELECT p.id, p.codigo, DATE_FORMAT(p.fecha_plan, '%Y-%m-%d') AS fecha, p.estado, p.tipo_traslado,
              p.ruta_codigo_historico AS ruta_codigo, p.lugar_descarga_historico AS destino,
              ${esq.vehiculoSolicitado ? "p.vehiculo_solicitado_nombre" : "NULL"} AS vehiculo_solicitado,
              u.placa AS placa_propia, p.unidad_externa_placa AS placa_externa,
              pil.nombre AS piloto_propio, p.piloto_externo_nombre AS piloto_externo, p.auxiliares_externos,
              f.estado_admin AS estado_admin_factura, (fx.id IS NOT NULL) AS vinculo_ajeno
              ${esq.reportes ? `, rl.reporte_id AS reporte_id, rr.estado AS estado_reporte, ${esq.borradores ? "rr.numero" : "NULL"} AS numero_reporte` : ", NULL AS reporte_id, NULL AS estado_reporte, NULL AS numero_reporte"}`;

/**
 * Viajes por id de UNA empresa y UN cliente, con la MISMA derivación que la consulta (estado de reporte, facturación, vínculos inconsistentes, km).
 * No filtra por estado (un cancelado se devuelve marcado). Los ids ajenos o de otro cliente simplemente no aparecen. Sin escrituras.
 * `bloqueo`: «compartido» añade `LOCK IN SHARE MODE` a la lectura de los viajes (la usa la transacción de borradores para que nadie los cambie mientras se valida).
 */
export async function viajesPorIds(conn: PoolConnection, empresaId: number, clienteId: number, ids: number[], bloqueo: "ninguno" | "compartido" = "ninguno"): Promise<{ viajes: ViajeRepSem[]; esquema: { reportes: boolean; borradores: boolean } }> {
  const esq = await sondearEsquema(conn);
  const unicos = [...new Set(ids)].sort((a, b) => a - b);
  if (unicos.length === 0) return { viajes: [], esquema: { reportes: esq.reportes, borradores: esq.borradores } };
  if (bloqueo === "compartido") {
    await conn.query(`SELECT id FROM tms_planes_viaje WHERE empresa_id = ? AND cliente_id = ? AND id IN (${marcas(unicos.length)}) ORDER BY id LOCK IN SHARE MODE`, [empresaId, clienteId, ...unicos]);
  }
  const [filas] = await conn.query<RowDataPacket[]>(
    `${COLUMNAS_VIAJE(esq)}
       ${construirFrom(esq)}
       WHERE p.empresa_id = ? AND p.cliente_id = ? AND p.id IN (${marcas(unicos.length)})
       ORDER BY p.fecha_plan ASC, p.id ASC`, [empresaId, clienteId, ...unicos]);
  return { viajes: await armarViajes(conn, empresaId, esq, filas), esquema: { reportes: esq.reportes, borradores: esq.borradores } };
}

export async function consultarViajes(pool: PoolLectura, empresaId: number, filtros: FiltrosViajes): Promise<ResultadoConsulta> {
  const conn = await pool.getConnection();
  let aplicadas: string[] = [];
  let sesionLimpia = true;
  let enTransaccion = false;
  try {
    aplicadas = await aplicarLimitesSesion(conn, LIMITE_SENTENCIA_MS, { soloLectura: true });
    // REP-F2-H03: conteo, página y datos relacionados se leen de UNA instantánea consistente: una modificación concurrente no puede hacer que
    // el total y la página se contradigan ni dejar una página vacía con total > 0.
    await conn.query("START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT");
    enTransaccion = true;

    const [cli] = await conn.query<RowDataPacket[]>("SELECT id, nombre FROM tms_clientes WHERE id = ? AND empresa_id = ? LIMIT 1", [filtros.clienteId, empresaId]);
    if (!cli.length) return { estado: "CLIENTE_NO_ENCONTRADO" };

    const esq = await sondearEsquema(conn);
    const from = construirFrom(esq);
    const where = construirWhere(empresaId, filtros, esq);

    const [cnt] = await conn.query<RowDataPacket[]>(`SELECT COUNT(DISTINCT p.id) AS total ${from} WHERE ${where.sql}`, where.params);
    const total = Number(cnt[0]?.total ?? 0);
    const totalPaginas = Math.max(1, Math.ceil(total / filtros.pageSize));
    const fuentes = {
      reportes: esq.reportes ? "DISPONIBLE" : "NO_DISPONIBLE",
      borradores: esq.borradores ? "DISPONIBLE" : "NO_DISPONIBLE",
      vehiculoSolicitado: esq.vehiculoSolicitado ? "DISPONIBLE" : "NO_DISPONIBLE",
      km: esq.km ? "DISPONIBLE" : "NO_DISPONIBLE",
      pilotoExtra: esq.pilotoExtra ? "DISPONIBLE" : "NO_DISPONIBLE",
    } as const;
    const cliente = { id: Number(cli[0].id), nombre: String(cli[0].nombre) };
    const diagnosticos: Diagnostico[] = [];
    if (!esq.reportes) diagnosticos.push({ codigo: "MODELO_REPORTES_NO_DISPONIBLE", mensaje: "El modelo de reportes semanales no está instalado en esta base: no se puede saber si un viaje ya está en un reporte, así que no se permite incorporar viajes ni facturar." });
    else if (!esq.borradores) diagnosticos.push({ codigo: "BORRADORES_NO_DISPONIBLES", mensaje: "Faltan las tablas de numeración o historial de reportes: se pueden consultar viajes, pero no guardar borradores." });
    if (total === 0 || filtros.page > totalPaginas) {
      return { estado: "OK", cliente, viajes: [], total, page: filtros.page, pageSize: filtros.pageSize, totalPaginas, fuentes, diagnosticos };
    }

    const [filas] = await conn.query<RowDataPacket[]>(
      `${COLUMNAS_VIAJE(esq)}
       ${from}
       WHERE ${where.sql}
       ORDER BY p.fecha_plan ASC, p.id ASC
       LIMIT ? OFFSET ?`,
      [...where.params, filtros.pageSize, (filtros.page - 1) * filtros.pageSize],
    );
    if (filas.length === 0) return { estado: "OK", cliente, viajes: [], total, page: filtros.page, pageSize: filtros.pageSize, totalPaginas, fuentes, diagnosticos };   // nunca `IN ()` (SQL inválido)
    const viajes = await armarViajes(conn, empresaId, esq, filas);
    return { estado: "OK", cliente, viajes, total, page: filtros.page, pageSize: filtros.pageSize, totalPaginas, fuentes, diagnosticos };
  } finally {
    // La sesión vuelve limpia al pool o la conexión se destruye (nunca queda en READ ONLY ni con límites alterados).
    if (enTransaccion) { try { await conn.query("ROLLBACK"); } catch { sesionLimpia = false; } }
    try { sesionLimpia = await restablecerLimitesSesion(conn, aplicadas); } catch { sesionLimpia = false; }
    if (sesionLimpia) conn.release(); else conn.destroy();
  }
}

/** Búsqueda de clientes por NOMBRE (o código) de la empresa; no se escriben ids a mano. Máx. 20 filas; solo id/nombre/código. */
export async function buscarClientesPorNombre(pool: PoolLectura, empresaId: number, q: string): Promise<{ id: number; nombre: string; codigo: string | null }[]> {
  const conn = await pool.getConnection();
  let aplicadas: string[] = [];
  try {
    aplicadas = await aplicarLimitesSesion(conn, 5_000, { soloLectura: true });
    const texto = q.trim().slice(0, 80);
    const like = patronLike(texto);
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT t.id, t.nombre, c.codigo FROM tms_clientes t
        LEFT JOIN clientes c ON c.tms_cliente_id = t.id AND c.empresa_id = t.empresa_id
        WHERE t.empresa_id = ? ${texto ? "AND (t.nombre LIKE ? OR c.codigo LIKE ?)" : ""}
        ORDER BY t.nombre ASC, t.id ASC LIMIT 20`,
      texto ? [empresaId, like, like] : [empresaId],
    );
    return rows.map((r) => ({ id: Number(r.id), nombre: String(r.nombre), codigo: txtOrNull(r.codigo) }));
  } finally {
    let limpia = false;
    try { limpia = await restablecerLimitesSesion(conn, aplicadas); } catch { limpia = false; }
    if (limpia) conn.release(); else conn.destroy();
  }
}
