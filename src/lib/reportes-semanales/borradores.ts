import type { ProveedorFiscalTx } from "./fiscal-tx";
import { candidatosDeReporte, viaFiscal, motivoEstadoModulo, bloquearViajes, planesVigentesDeReporte, ReintentoProtocolo, rechazosDeAtribucion, revalidarConjunto } from "./protocolo-viajes";
import { createHash } from "node:crypto";
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { aplicarLimitesSesion, restablecerLimitesSesion } from "@/lib/db-limites";
import { sondearModelo } from "./modelo-requerido";
import { viajesPorIds, type ViajeRepSem } from "./viajes-consulta";

/**
 * REP-SEM-05 (F3) — borradores persistentes de Reportes Semanales.
 *
 * GARANTÍAS (cada una tiene prueba contra MariaDB y mutación que la rompe):
 *  - Solo se ESCRIBE en rep_* (rep_reportes, rep_reporte_lineas, rep_secuencias, rep_reporte_historial). Programación, Flota y Facturación solo se LEEN
 *    (`LOCK IN SHARE MODE` sobre los viajes: bloqueo de lectura, no escritura).
 *  - Cada operación se revalida en el SERVIDOR: empresa, cliente, entidad autorizada, estado del viaje, factura, reporte vigente, período.
 *  - Todo o nada: si un viaje no es elegible no se crea ni se incorpora ninguno, y se devuelve el motivo por viaje.
 *  - Idempotencia: misma clave + mismo contenido = misma respuesta sin duplicar; misma clave + otro contenido = 409.
 *  - Concurrencia: versión optimista (`version_fila`), UNIQUE(plan_vigente_id) y bloqueo de la fila del reporte.
 *  - Un borrador NO inventa tarifas ni montos: las líneas quedan «sin tarifar» (monto NULL). Un viaje no cerrado puede estar en un borrador pero NUNCA es facturable.
 */

export type PoolBorradores = Pick<Pool, "getConnection">;
export type Actor = { usuarioId: number; empresaId: number; entidadIds: readonly number[]; /** Puerto fiscal transaccional: con él se valida la atribución fiscal de los viajes bajo su bloqueo (protocolo común con Milenium). */ fiscal?: ProveedorFiscalTx };

export type CodigoError =
  | "VALIDACION" | "NO_AUTORIZADO_ENTIDAD" | "NO_ENCONTRADO" | "CONFLICTO_VERSION" | "CLAVE_REUTILIZADA" | "VIAJES_NO_ELEGIBLES"
  | "ESTADO_NO_EDITABLE" | "CONFLICTO_CONCURRENCIA" | "SIN_PLANTILLA" | "ENTIDAD_NO_ADMITIDA" | "BORRADORES_NO_DISPONIBLES" | "FUERA_DE_PERIODO" | "SIN_LINEAS" | "REEMPLAZO_INVALIDO" | "YA_REEMPLAZADO";
export type Rechazo = { planId: number; codigo: string; mensaje: string };
export type Fallo = { ok: false; codigo: CodigoError; status: number; mensaje: string; rechazos?: Rechazo[]; versionActual?: number };
export type Exito<T> = { ok: true } & T;
export type Resultado<T> = Exito<T> | Fallo;

const STATUS: Record<CodigoError, number> = {
  VALIDACION: 400, NO_AUTORIZADO_ENTIDAD: 403, NO_ENCONTRADO: 404, CONFLICTO_VERSION: 409, CLAVE_REUTILIZADA: 409, VIAJES_NO_ELEGIBLES: 422,
  ESTADO_NO_EDITABLE: 409, CONFLICTO_CONCURRENCIA: 409, SIN_PLANTILLA: 422, ENTIDAD_NO_ADMITIDA: 422, BORRADORES_NO_DISPONIBLES: 503, FUERA_DE_PERIODO: 422, SIN_LINEAS: 422, REEMPLAZO_INVALIDO: 422, YA_REEMPLAZADO: 409,
};
const fallo = (codigo: CodigoError, mensaje: string, extra: Partial<Fallo> = {}): Fallo => ({ ok: false, codigo, status: STATUS[codigo], mensaje, ...extra });

export const MAX_VIAJES_POR_OPERACION = 200;
export const MAX_DIAS_PERIODO = 62;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const CLAVE = /^[A-Za-z0-9._:-]{8,64}$/;

export const fechaValida = (s: unknown): s is string => {
  if (typeof s !== "string" || !FECHA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
export const claveValida = (s: unknown): s is string => typeof s === "string" && CLAVE.test(s);
const entero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const huella = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
const txt = (v: unknown) => (v === null || v === undefined ? null : String(v));
const recorta = (s: string | null, n: number) => (s === null ? null : s.slice(0, n));

/** Ids únicos y ordenados; null si la lista no es válida (vacía, demasiado larga o con valores que no son enteros positivos). */
export function normalizarIds(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_VIAJES_POR_OPERACION || !v.every(entero)) return null;
  return [...new Set(v as number[])].sort((a, b) => a - b);
}
const motivoValido = (s: unknown, obligatorio: boolean): s is string | undefined =>
  s === undefined || s === null ? !obligatorio : typeof s === "string" && s.trim().length >= (obligatorio ? 5 : 0) && s.length <= 300;

// --- infraestructura ------------------------------------------------------------------------------------------------------------------

const esDuplicado = (e: unknown) => (e as { errno?: number } | null)?.errno === 1062;
/** 1213 = deadlock; 1020 = «Record has changed since last read» (MariaDB ≥ 11.6.2 con `innodb_snapshot_isolation`). Ambos se resuelven reintentando la transacción. */
const esReintentable = (e: unknown) => { const n = (e as { errno?: number } | null)?.errno; return n === 1213 || n === 1020; };

/**
 * Transacción de escritura con límites de sesión. Corre en READ COMMITTED: las escrituras de F3 se protegen con bloqueos explícitos, `UNIQUE` y versión optimista, y así
 * MariaDB ≥ 11.6.2 (snapshot isolation por defecto) no rechaza con 1020 un contador que otra transacción acaba de confirmar. Un deadlock o 1020 se reintenta hasta 2 veces.
 * La conexión nunca vuelve al pool con la sesión alterada.
 */
async function transaccion<T>(pool: PoolBorradores, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  for (let intento = 0; ; intento++) {
    const conn = await pool.getConnection();
    let aplicadas: string[] = [];
    let limpia = true;
    try {
      aplicadas = await aplicarLimitesSesion(conn, 15_000);
      await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");   // solo para la próxima transacción: no queda en la sesión
      await conn.query("START TRANSACTION");
      try {
        const r = await fn(conn);
        await conn.query("COMMIT");
        return r;
      } catch (e) {
        try { await conn.query("ROLLBACK"); } catch { limpia = false; }
        throw e;
      }
    } catch (e) {
      if (esReintentable(e) && intento < 2) continue;
      if (esEsquemaIncompleto(e)) return NO_DISPONIBLE() as T;
      throw e;
    } finally {
      try { if (limpia) limpia = await restablecerLimitesSesion(conn, aplicadas); } catch { limpia = false; }
      if (limpia) conn.release(); else conn.destroy();
    }
  }
}

/** Lectura en una sola instantánea y en solo lectura (el servidor rechaza cualquier escritura). */
async function lectura<T>(pool: PoolBorradores, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  let aplicadas: string[] = [];
  let limpia = true;
  let abierta = false;
  try {
    aplicadas = await aplicarLimitesSesion(conn, 15_000, { soloLectura: true });
    await conn.query("START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT");
    abierta = true;
    return await fn(conn);
  } catch (e) {
    if (esEsquemaIncompleto(e)) return NO_DISPONIBLE() as T;
    throw e;
  } finally {
    try { if (abierta) await conn.query("ROLLBACK"); } catch { limpia = false; }
    try { if (limpia) limpia = await restablecerLimitesSesion(conn, aplicadas); } catch { limpia = false; }
    if (limpia) conn.release(); else conn.destroy();
  }
}

/** Un esquema incompleto que se descubre a mitad de una sentencia (tabla o columna inexistente) también es «no disponible», nunca un 500. */
const esEsquemaIncompleto = (e: unknown) => { const n = (e as { errno?: number } | null)?.errno; return n === 1146 || n === 1054 || n === 1176 || n === 1072; };
const NO_DISPONIBLE = (faltantes: string[] = []) => fallo("BORRADORES_NO_DISPONIBLES", `El modelo de borradores de reportes no está instalado o está incompleto en esta base: no se puede guardar nada. No se asume que los viajes estén libres.${faltantes.length ? ` Falta: ${faltantes.slice(0, 6).join(", ")}${faltantes.length > 6 ? ` y ${faltantes.length - 6} más` : ""}.` : ""}`);

// --- elegibilidad de viajes -----------------------------------------------------------------------------------------------------------

/** Motivos (por viaje) que impiden ponerlo en un borrador. `reporteActualId`: permite distinguir «ya en ESTE reporte» de «ya en otro». */
export function evaluarElegibilidad(planId: number, v: ViajeRepSem | undefined, periodo: { desde: string; hasta: string }, reporteActualId: number | null = null): Rechazo[] {
  if (!v) return [{ planId, codigo: "NO_ENCONTRADO", mensaje: "El viaje no existe para este cliente en esta empresa." }];
  const r: Rechazo[] = [];
  const add = (codigo: string, mensaje: string) => r.push({ planId, codigo, mensaje });
  if (v.estado === "Cancelado") add("CANCELADO", "El viaje está cancelado.");
  if (v.reporte.estado === "DESCONOCIDO") add("REPORTE_NO_VERIFICABLE", "No se puede verificar si ya está en un reporte.");
  if (v.reporte.estado === "EN_REPORTE") {
    // Rechazo funcional EXPLÍCITO también cuando el viaje ya está vigente en el MISMO reporte (no se deja llegar al índice único ni se confunde con un conflicto).
    if (reporteActualId !== null && v.reporte.reporteId === reporteActualId) add("YA_EN_ESTE_REPORTE", `El viaje ya está en este reporte (${v.reporte.numero ?? `#${v.reporte.reporteId}`}).`);
    else add("YA_EN_REPORTE", `Ya está en el reporte ${v.reporte.numero ?? `#${v.reporte.reporteId}`}.`);
  }
  if (v.facturacion === "Vínculo inconsistente") add("VINCULO_INCONSISTENTE", "Tiene un vínculo de facturación inconsistente: requiere revisión.");
  if (v.facturacion === "Facturado") add("FACTURADO", "Ya está facturado.");
  if (v.facturacion === "En borrador de factura") add("EN_BORRADOR_FACTURA", "Está en un borrador de factura.");
  if (v.fecha < periodo.desde || v.fecha > periodo.hasta) add("FUERA_DE_PERIODO", `La fecha del viaje (${v.fecha}) está fuera del período del reporte.`);
  return r;
}

type FilaLinea = { sql: string; params: (string | number | null)[] };
function insertarLinea(empresaId: number, reporteId: number, clienteId: number, plantillaId: number, orden: number, v: ViajeRepSem, usuarioId: number): FilaLinea {
  const origen = v.paradas.filter((p) => p.tipo.toLowerCase().includes("carga") || p.tipo.toLowerCase().includes("origen")).map((p) => p.lugar);
  return {
    sql: `INSERT INTO rep_reporte_lineas (empresa_id, reporte_id, cliente_tms_id, plantilla_id, plan_id, orden, plan_codigo, fecha_servicio, estado_viaje, placa, piloto_nombre, auxiliar_nombre,
            ruta_codigo, origen, destino, puntos_origen, km_origen, sincronizada_en, creado_por)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
    params: [empresaId, reporteId, clienteId, plantillaId, v.id, orden, v.codigo, v.fecha, v.estado, v.placa?.valor ?? null, recorta(v.piloto?.nombre ?? null, 200),
      recorta([...v.auxiliares, ...(v.auxiliaresExternos ? [v.auxiliaresExternos] : [])].join(", ") || null, 200), recorta(v.rutaCodigo, 40), recorta(origen[0] ?? null, 200),
      recorta(v.destino, 300), recorta(origen.join(" | ") || null, 1000), v.km.estado === "REGISTRADO" ? v.km.recorridos : null, usuarioId],
  };
}

async function historial(c: PoolConnection, a: { empresaId: number; reporteId: number; accion: string; clave: string | null; huella: string | null; version: number; motivo: string; detalle: unknown; usuarioId: number }) {
  await c.query(`INSERT INTO rep_reporte_historial (empresa_id, reporte_id, accion, clave, huella, version_resultante, motivo, detalle_json, usuario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [a.empresaId, a.reporteId, a.accion, a.clave, a.huella, a.version, a.motivo, JSON.stringify(a.detalle), a.usuarioId]);
}

const autorizaEntidad = (a: Actor, entidadId: number | null) => entidadId !== null && a.entidadIds.includes(entidadId);

// --- contexto para crear (plantilla vigente y entidades admitidas) ---------------------------------------------------------------------

export type Contexto = { plantilla: { id: number; codigo: string; version: number; nombre: string } | null; entidades: { id: number; nombre: string }[] };

/** Plantilla vigente del cliente y SOLO las entidades admitidas por ella que el usuario puede gestionar. */
export async function contextoCliente(pool: PoolBorradores, a: Actor, clienteId: number): Promise<Resultado<{ contexto: Contexto }>> {
  if (!entero(clienteId)) return fallo("VALIDACION", "Cliente no válido.");
  return lectura(pool, async (c) => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    const [cl] = await c.query<RowDataPacket[]>("SELECT id FROM tms_clientes WHERE empresa_id = ? AND id = ?", [a.empresaId, clienteId]);
    if (cl.length === 0) return fallo("NO_ENCONTRADO", "Cliente no encontrado.");
    const [p] = await c.query<RowDataPacket[]>(
      "SELECT id, codigo, version, nombre FROM rep_plantillas WHERE empresa_id = ? AND cliente_tms_id = ? AND estado = 'VIGENTE' ORDER BY version DESC, id DESC LIMIT 1", [a.empresaId, clienteId]);
    if (p.length === 0) return { ok: true as const, contexto: { plantilla: null, entidades: [] } };
    const plantilla = { id: Number(p[0].id), codigo: String(p[0].codigo), version: Number(p[0].version), nombre: String(p[0].nombre) };
    if (a.entidadIds.length === 0) return { ok: true as const, contexto: { plantilla, entidades: [] } };
    const [e] = await c.query<RowDataPacket[]>(
      `SELECT en.id, en.nombre FROM rep_plantilla_entidades pe JOIN cont_entidades en ON en.empresa_id = pe.empresa_id AND en.id = pe.entidad_id
        WHERE pe.empresa_id = ? AND pe.plantilla_id = ? AND pe.entidad_id IN (${a.entidadIds.map(() => "?").join(",")}) ORDER BY en.nombre, en.id`, [a.empresaId, plantilla.id, ...a.entidadIds]);
    return { ok: true as const, contexto: { plantilla, entidades: e.map((r) => ({ id: Number(r.id), nombre: String(r.nombre) })) } };
  });
}

// --- crear ----------------------------------------------------------------------------------------------------------------------------

export type EntradaCrear = { clienteId: number; entidadId: number; periodoDesde: string; periodoHasta: string; planIds: number[]; clave: string; motivo?: string; /** F6: el reporte nuevo reemplaza a este reporte ANULADO (mismo cliente y entidad; uno solo vigente). */ reemplazaReporteId?: number };
export type ResumenCreado = { reporteId: number; numero: string; version: number; lineas: number; noCerrados: number; repetido: boolean };

export async function crearBorrador(pool: PoolBorradores, a: Actor, e: EntradaCrear): Promise<Resultado<{ reporte: ResumenCreado }>> {
  if (!entero(e.clienteId) || !entero(e.entidadId)) return fallo("VALIDACION", "Cliente o entidad no válidos.");
  if (!fechaValida(e.periodoDesde) || !fechaValida(e.periodoHasta) || e.periodoHasta < e.periodoDesde) return fallo("VALIDACION", "Período no válido.");
  if (diasEntre(e.periodoDesde, e.periodoHasta) > MAX_DIAS_PERIODO) return fallo("VALIDACION", `El período no puede exceder ${MAX_DIAS_PERIODO} días.`);
  const ids = normalizarIds(e.planIds);
  if (!ids) return fallo("VALIDACION", `Selecciona entre 1 y ${MAX_VIAJES_POR_OPERACION} viajes.`);
  if (!claveValida(e.clave)) return fallo("VALIDACION", "Clave de idempotencia no válida.");
  if (!motivoValido(e.motivo, false)) return fallo("VALIDACION", "Motivo no válido.");
  if (!autorizaEntidad(a, e.entidadId)) return fallo("NO_AUTORIZADO_ENTIDAD", "No tienes autorización para gestionar reportes de esa entidad.");
  if (e.reemplazaReporteId !== undefined && !entero(e.reemplazaReporteId)) return fallo("VALIDACION", "Reporte a reemplazar no válido.");
  const h = huella({ c: e.clienteId, n: e.entidadId, d: e.periodoDesde, h: e.periodoHasta, p: ids, ...(e.reemplazaReporteId !== undefined ? { x: e.reemplazaReporteId } : {}) });

  const intentar = () => viaFiscal<Resultado<{ reporte: ResumenCreado }>>(pool, a, { accion: "gestion", viajes: ids }, (cuerpo) => transaccion(pool, cuerpo), { noDisp: () => NO_DISPONIBLE(), sondeo: async (c0) => { const m = await sondearModelo(c0); return m.completo ? null : NO_DISPONIBLE(m.faltantes); } }, async (c): Promise<Resultado<{ reporte: ResumenCreado }>> => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    // Idempotencia: la clave ya usada devuelve el MISMO reporte (si es el mismo contenido) sin tocar nada.
    const previo = await porClave(c, a.empresaId, e.clave);
    if (previo) return replay(c, a, previo, h);

    { const em = await motivoEstadoModulo(c, a.fiscal, a.empresaId); if (em) return fallo("BORRADORES_NO_DISPONIBLES", em); }   // estado del módulo antes que viajes
    if (a.fiscal && !(await a.fiscal.autorizadoTx(c, a.empresaId, e.entidadId, a.usuarioId, "gestion"))) return fallo("NO_AUTORIZADO_ENTIDAD", "No tienes autorización fiscal vigente para gestionar reportes de esa entidad.");   // autorización VIVA sobre la entidad del reporte, bajo el mismo bloqueo
    await bloquearViajes(c, a.empresaId, ids);   // protocolo común: viajes FOR UPDATE (ascendente) antes de cualquier cabecera
    const [cl] = await c.query<RowDataPacket[]>("SELECT id FROM tms_clientes WHERE empresa_id = ? AND id = ?", [a.empresaId, e.clienteId]);
    if (cl.length === 0) return fallo("NO_ENCONTRADO", "Cliente no encontrado.");
    const [pl] = await c.query<RowDataPacket[]>("SELECT id FROM rep_plantillas WHERE empresa_id = ? AND cliente_tms_id = ? AND estado = 'VIGENTE' ORDER BY version DESC, id DESC LIMIT 1 LOCK IN SHARE MODE", [a.empresaId, e.clienteId]);
    if (pl.length === 0) return fallo("SIN_PLANTILLA", "El cliente no tiene una plantilla de reporte vigente.");
    const plantillaId = Number(pl[0].id);
    const [adm] = await c.query<RowDataPacket[]>("SELECT 1 FROM rep_plantilla_entidades WHERE empresa_id = ? AND plantilla_id = ? AND entidad_id = ?", [a.empresaId, plantillaId, e.entidadId]);
    if (adm.length === 0) return fallo("ENTIDAD_NO_ADMITIDA", "La plantilla vigente del cliente no admite esa entidad.");

    if (e.reemplazaReporteId !== undefined) {
      // F6: se bloquea el reporte original (serializa dos reemplazos simultáneos) y se exige que esté ANULADO, sea del mismo cliente y entidad y no tenga ya un reemplazo vigente.
      const [o] = await c.query<RowDataPacket[]>("SELECT estado, cliente_tms_id, entidad_id FROM rep_reportes WHERE empresa_id = ? AND id = ? FOR UPDATE", [a.empresaId, e.reemplazaReporteId]);
      if (o.length === 0 || !autorizaEntidad(a, o[0].entidad_id === null ? null : Number(o[0].entidad_id))) return fallo("REEMPLAZO_INVALIDO", "El reporte a reemplazar no existe.");
      if (String(o[0].estado) !== "ANULADO" || Number(o[0].cliente_tms_id) !== e.clienteId || Number(o[0].entidad_id) !== e.entidadId) return fallo("REEMPLAZO_INVALIDO", "Solo se reemplaza un reporte ANULADO del mismo cliente y entidad.");
      const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reportes WHERE empresa_id = ? AND reemplaza_reporte_id = ? AND estado <> 'ANULADO' LIMIT 1", [a.empresaId, e.reemplazaReporteId]);
      if (ya.length > 0) return fallo("YA_REEMPLAZADO", "El reporte ya tiene un reemplazo vigente.");
    }
    const { viajes } = await viajesPorIds(c, a.empresaId, e.clienteId, ids, "compartido");
    const porId = new Map(viajes.map((v) => [v.id, v]));
    const rechazos: Rechazo[] = [...ids.flatMap((id) => evaluarElegibilidad(id, porId.get(id), { desde: e.periodoDesde, hasta: e.periodoHasta })), ...(await rechazosDeAtribucion(c, a.fiscal, { empresaId: a.empresaId, entidadId: e.entidadId, planIds: ids }))];
    if (rechazos.length > 0) {
      // Un reenvío simultáneo con la MISMA clave puede haber confirmado el reporte mientras esta transacción validaba: en ese caso los viajes «ya están en reporte» porque ya los
      // tomó ESTE mismo envío, y la respuesta correcta es el reporte guardado, no un rechazo.
      const ya = await porClave(c, a.empresaId, e.clave);
      if (ya) return replay(c, a, ya, h);
      return fallo("VIAJES_NO_ELEGIBLES", "Hay viajes que no pueden incorporarse; no se creó el reporte.", { rechazos });
    }

    const numero = await siguienteNumero(c, a.empresaId, e.periodoDesde.slice(0, 4));
    const [ins] = await c.query<ResultSetHeader>(
      `INSERT INTO rep_reportes (empresa_id, cliente_tms_id, plantilla_id, entidad_id, periodo_desde, periodo_hasta, numero, clave_envio, huella_creacion, creado_por, reemplaza_reporte_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [a.empresaId, e.clienteId, plantillaId, e.entidadId, e.periodoDesde, e.periodoHasta, numero, e.clave, h, a.usuarioId, e.reemplazaReporteId ?? null]);
    const reporteId = ins.insertId;
    let orden = 0;
    for (const id of ids) { const l = insertarLinea(a.empresaId, reporteId, e.clienteId, plantillaId, ++orden, porId.get(id)!, a.usuarioId); await c.query(l.sql, l.params); }
    const noCerrados = ids.filter((id) => !porId.get(id)!.cerrado).length;
    await historial(c, { empresaId: a.empresaId, reporteId, accion: "CREAR", clave: e.clave, huella: h, version: 1, motivo: e.motivo?.trim() || "Creación del borrador", detalle: { planIds: ids, noCerrados, numero, ...(e.reemplazaReporteId !== undefined ? { reemplazaReporteId: e.reemplazaReporteId } : {}) }, usuarioId: a.usuarioId });
    return { ok: true as const, reporte: { reporteId, numero, version: 1, lineas: ids.length, noCerrados, repetido: false } };
  });

  try {
    return await intentar();
  } catch (err) {
    // Carrera: otro envío con la misma clave, o el mismo viaje en otro reporte, ganó entre la validación y el INSERT. Se revalida una vez con el estado ya confirmado.
    if (!esDuplicado(err)) throw err;
    try { return await intentar(); } catch (e2) {
      if (esDuplicado(e2)) return fallo("CONFLICTO_CONCURRENCIA", "Otra operación modificó los mismos viajes al mismo tiempo; vuelve a intentar.");
      throw e2;
    }
  }
}

async function porClave(c: PoolConnection, empresaId: number, clave: string): Promise<RowDataPacket | null> {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, numero, version_fila, huella_creacion, entidad_id FROM rep_reportes WHERE empresa_id = ? AND clave_envio = ?", [empresaId, clave]);
  return r[0] ?? null;
}

async function replay(c: PoolConnection, a: Actor, fila: RowDataPacket, h: string): Promise<Resultado<{ reporte: ResumenCreado }>> {
  if (String(fila.huella_creacion) !== h) return fallo("CLAVE_REUTILIZADA", "Esa clave ya se usó con un contenido distinto.");
  if (!autorizaEntidad(a, Number(fila.entidad_id))) return fallo("NO_AUTORIZADO_ENTIDAD", "No tienes autorización para gestionar reportes de esa entidad.");
  const [n] = await c.query<RowDataPacket[]>("SELECT COUNT(*) AS n, SUM(estado_viaje <> 'Cerrado') AS nc FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1", [a.empresaId, fila.id]);
  return { ok: true as const, reporte: { reporteId: Number(fila.id), numero: String(fila.numero), version: Number(fila.version_fila), lineas: Number(n[0].n), noCerrados: Number(n[0].nc ?? 0), repetido: true } };
}

/** Número RS-AAAA-NNNNNN por empresa y año, sin saltos: el contador se revierte con la transacción. */
async function siguienteNumero(c: PoolConnection, empresaId: number, anio: string): Promise<string> {
  await c.query("INSERT INTO rep_secuencias (empresa_id, clave, ultimo) VALUES (?, ?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE ultimo = LAST_INSERT_ID(ultimo + 1)", [empresaId, `REPORTE-${anio}`]);
  const [r] = await c.query<RowDataPacket[]>("SELECT LAST_INSERT_ID() AS n");
  return `RS-${anio}-${String(Number(r[0].n)).padStart(6, "0")}`;
}

// --- cargar reporte para modificar ------------------------------------------------------------------------------------------------------

export type Cabecera = { id: number; clienteId: number; plantillaId: number; entidadId: number | null; desde: string; hasta: string; estado: string; version: number; numero: string | null };
export async function cargarParaModificar(c: PoolConnection, a: Actor, reporteId: number): Promise<{ cab: Cabecera } | { error: Fallo }> {
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT id, cliente_tms_id, plantilla_id, entidad_id, DATE_FORMAT(periodo_desde,'%Y-%m-%d') AS d, DATE_FORMAT(periodo_hasta,'%Y-%m-%d') AS h, estado, version_fila, numero
       FROM rep_reportes WHERE empresa_id = ? AND id = ? FOR UPDATE`, [a.empresaId, reporteId]);
  // Un reporte de una entidad no autorizada es indistinguible de uno inexistente.
  if (r.length === 0 || !autorizaEntidad(a, r[0].entidad_id === null ? null : Number(r[0].entidad_id))) return { error: fallo("NO_ENCONTRADO", "Reporte no encontrado.") };
  const x = r[0];
  return { cab: { id: Number(x.id), clienteId: Number(x.cliente_tms_id), plantillaId: Number(x.plantilla_id), entidadId: x.entidad_id === null ? null : Number(x.entidad_id), desde: String(x.d), hasta: String(x.h), estado: String(x.estado), version: Number(x.version_fila), numero: txt(x.numero) } };
}

type Replay = { reporteId: number; version: number; repetido: boolean };
/** Si la clave ya se aplicó a este reporte: mismo contenido → resultado guardado; otro contenido → 409. null = clave nueva. */
async function buscarClave(c: PoolConnection, a: Actor, cab: Cabecera, clave: string, h: string): Promise<Resultado<{ resultado: Replay }> | null> {
  const [r] = await c.query<RowDataPacket[]>("SELECT huella, version_resultante FROM rep_reporte_historial WHERE empresa_id = ? AND reporte_id = ? AND clave = ?", [a.empresaId, cab.id, clave]);
  if (r.length === 0) return null;
  if (String(r[0].huella) !== h) return fallo("CLAVE_REUTILIZADA", "Esa clave ya se usó con un contenido distinto.");
  return { ok: true as const, resultado: { reporteId: cab.id, version: Number(r[0].version_resultante), repetido: true } };
}

export const verificaEditable = (cab: Cabecera, esperada: number): Fallo | null =>
  cab.estado !== "BORRADOR" ? fallo("ESTADO_NO_EDITABLE", `El reporte está en estado ${cab.estado}; solo un borrador puede modificarse.`)
    : cab.version !== esperada ? fallo("CONFLICTO_VERSION", "El reporte cambió desde que lo abriste. Recarga para ver la versión actual.", { versionActual: cab.version }) : null;

export async function subeVersion(c: PoolConnection, a: Actor, cab: Cabecera, extra = "", params: (string | number)[] = []): Promise<number> {
  const [u] = await c.query<ResultSetHeader>(`UPDATE rep_reportes SET version_fila = version_fila + 1${extra} WHERE empresa_id = ? AND id = ? AND version_fila = ?`, [...params, a.empresaId, cab.id, cab.version]);
  if (u.affectedRows !== 1) throw Object.assign(new Error("version"), { errno: 1062 });
  return cab.version + 1;
}

// --- incorporar -----------------------------------------------------------------------------------------------------------------------

export type EntradaMod = { clave: string; versionEsperada: number; motivo?: string };

export async function incorporarViajes(pool: PoolBorradores, a: Actor, reporteId: number, e: EntradaMod & { planIds: number[] }): Promise<Resultado<{ resultado: Replay & { agregadas: number } }>> {
  if (!entero(reporteId) || !entero(e.versionEsperada)) return fallo("VALIDACION", "Reporte o versión no válidos.");
  const ids = normalizarIds(e.planIds);
  if (!ids) return fallo("VALIDACION", `Selecciona entre 1 y ${MAX_VIAJES_POR_OPERACION} viajes.`);
  if (!claveValida(e.clave)) return fallo("VALIDACION", "Clave de idempotencia no válida.");
  if (!motivoValido(e.motivo, false)) return fallo("VALIDACION", "Motivo no válido.");
  const h = huella({ r: reporteId, p: ids });
  const correr = () => viaFiscal<Resultado<{ resultado: Replay & { agregadas: number } }>>(pool, a, { accion: "gestion", viajes: ids, reporteId }, (cuerpo) => transaccion(pool, cuerpo), { noDisp: () => NO_DISPONIBLE(), sondeo: async (c0) => { const m = await sondearModelo(c0); return m.completo ? null : NO_DISPONIBLE(m.faltantes); } }, async (c): Promise<Resultado<{ resultado: Replay & { agregadas: number } }>> => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    { const em = await motivoEstadoModulo(c, a.fiscal, a.empresaId); if (em) return fallo("BORRADORES_NO_DISPONIBLES", em); }
    await bloquearViajes(c, a.empresaId, ids);   // protocolo común: los viajes (ids del cliente) se bloquean ANTES que la cabecera
    const cg = await cargarParaModificar(c, a, reporteId);
    if ("error" in cg) return cg.error;
    const { cab } = cg;
    const rep = await buscarClave(c, a, cab, e.clave, h);
    if (rep) return rep.ok ? { ok: true as const, resultado: { ...rep.resultado, agregadas: 0 } } : rep;
    const bloqueo = verificaEditable(cab, e.versionEsperada);
    if (bloqueo) return bloqueo;
    const { viajes } = await viajesPorIds(c, a.empresaId, cab.clienteId, ids, "compartido");
    const porId = new Map(viajes.map((v) => [v.id, v]));
    const rechazos: Rechazo[] = [...ids.flatMap((id) => evaluarElegibilidad(id, porId.get(id), { desde: cab.desde, hasta: cab.hasta }, cab.id)), ...(cab.entidadId === null ? [{ planId: ids[0], codigo: "ATRIBUCION_PENDIENTE", mensaje: "El reporte no tiene entidad fiscal." }] : await rechazosDeAtribucion(c, a.fiscal, { empresaId: a.empresaId, entidadId: cab.entidadId, planIds: ids }))];
    if (rechazos.length > 0) return fallo("VIAJES_NO_ELEGIBLES", "Hay viajes que no pueden incorporarse; no se agregó ninguno.", { rechazos });
    const [mx] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(orden), 0) AS m FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ?", [a.empresaId, cab.id]);
    let orden = Number(mx[0].m);
    for (const id of ids) { const l = insertarLinea(a.empresaId, cab.id, cab.clienteId, cab.plantillaId, ++orden, porId.get(id)!, a.usuarioId); await c.query(l.sql, l.params); }
    const version = await subeVersion(c, a, cab);
    await historial(c, { empresaId: a.empresaId, reporteId: cab.id, accion: "INCORPORAR", clave: e.clave, huella: h, version, motivo: e.motivo?.trim() || "Incorporación de viajes", detalle: { planIds: ids }, usuarioId: a.usuarioId });
    return { ok: true as const, resultado: { reporteId: cab.id, version, repetido: false, agregadas: ids.length } };
  });
  return conCarrera(correr);
}

// --- retirar --------------------------------------------------------------------------------------------------------------------------

export async function retirarLineas(pool: PoolBorradores, a: Actor, reporteId: number, e: EntradaMod & { lineaIds: number[]; motivo: string }): Promise<Resultado<{ resultado: Replay & { retiradas: number } }>> {
  if (!entero(reporteId) || !entero(e.versionEsperada)) return fallo("VALIDACION", "Reporte o versión no válidos.");
  const ids = normalizarIds(e.lineaIds);
  if (!ids) return fallo("VALIDACION", "Selecciona al menos una línea.");
  if (!claveValida(e.clave)) return fallo("VALIDACION", "Clave de idempotencia no válida.");
  if (!motivoValido(e.motivo, true)) return fallo("VALIDACION", "El motivo del retiro es obligatorio (mínimo 5 caracteres).");
  const h = huella({ r: reporteId, l: ids, m: e.motivo.trim() });
  const correr = () => viaFiscal<Resultado<{ resultado: Replay & { retiradas: number } }>>(pool, a, { accion: "gestion", viajes: () => candidatosDeReporte(pool, a.empresaId, reporteId, ids), reporteId }, (cuerpo) => transaccion(pool, cuerpo), { noDisp: () => NO_DISPONIBLE(), sondeo: async (c0) => { const m = await sondearModelo(c0); return m.completo ? null : NO_DISPONIBLE(m.faltantes); } }, async (c): Promise<Resultado<{ resultado: Replay & { retiradas: number } }>> => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    { const em = await motivoEstadoModulo(c, a.fiscal, a.empresaId); if (em) return fallo("BORRADORES_NO_DISPONIBLES", em); }
    const candidatos = await planesVigentesDeReporte(c, a.empresaId, reporteId, ids);   // candidatos SIN bloqueo
    await bloquearViajes(c, a.empresaId, candidatos);                                   // viajes antes que la cabecera
    const cg = await cargarParaModificar(c, a, reporteId);
    if ("error" in cg) return cg.error;
    const { cab } = cg;
    const rep = await buscarClave(c, a, cab, e.clave, h);
    if (rep) return rep.ok ? { ok: true as const, resultado: { ...rep.resultado, retiradas: 0 } } : rep;
    const bloqueo = verificaEditable(cab, e.versionEsperada);
    if (bloqueo) return bloqueo;
    const [vig] = await c.query<RowDataPacket[]>(`SELECT id, plan_id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1 AND id IN (${ids.map(() => "?").join(",")}) FOR UPDATE`, [a.empresaId, cab.id, ...ids]);
    if (vig.length !== ids.length) return fallo("NO_ENCONTRADO", "Alguna línea no existe en este reporte o ya fue retirada.");
    const [restantes] = await c.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1", [a.empresaId, cab.id]);
    if (Number(restantes[0].n) === ids.length) return fallo("SIN_LINEAS", "No puedes retirar todas las líneas: un reporte vigente debe conservar al menos un viaje.");
    await c.query(`UPDATE rep_reporte_lineas SET vigente = 0, retirada_motivo = ?, retirada_por = ?, retirada_en = NOW(), version_fila = version_fila + 1 WHERE empresa_id = ? AND reporte_id = ? AND id IN (${ids.map(() => "?").join(",")})`,
      [e.motivo.trim(), a.usuarioId, a.empresaId, cab.id, ...ids]);
    const version = await subeVersion(c, a, cab);
    await historial(c, { empresaId: a.empresaId, reporteId: cab.id, accion: "RETIRAR", clave: e.clave, huella: h, version, motivo: e.motivo.trim(), detalle: { lineaIds: ids, planIds: vig.map((x) => Number(x.plan_id)) }, usuarioId: a.usuarioId });
    return { ok: true as const, resultado: { reporteId: cab.id, version, repetido: false, retiradas: ids.length } };
  });
  return conCarrera(correr);
}

// --- editar período -------------------------------------------------------------------------------------------------------------------

export async function editarPeriodo(pool: PoolBorradores, a: Actor, reporteId: number, e: EntradaMod & { periodoDesde: string; periodoHasta: string; motivo: string }): Promise<Resultado<{ resultado: Replay }>> {
  if (!entero(reporteId) || !entero(e.versionEsperada)) return fallo("VALIDACION", "Reporte o versión no válidos.");
  if (!fechaValida(e.periodoDesde) || !fechaValida(e.periodoHasta) || e.periodoHasta < e.periodoDesde) return fallo("VALIDACION", "Período no válido.");
  if (diasEntre(e.periodoDesde, e.periodoHasta) > MAX_DIAS_PERIODO) return fallo("VALIDACION", `El período no puede exceder ${MAX_DIAS_PERIODO} días.`);
  if (!claveValida(e.clave)) return fallo("VALIDACION", "Clave de idempotencia no válida.");
  if (!motivoValido(e.motivo, true)) return fallo("VALIDACION", "El motivo del cambio es obligatorio (mínimo 5 caracteres).");
  const h = huella({ r: reporteId, d: e.periodoDesde, h: e.periodoHasta, m: e.motivo.trim() });
  const correr = () => viaFiscal<Resultado<{ resultado: Replay }>>(pool, a, { accion: "gestion", viajes: () => candidatosDeReporte(pool, a.empresaId, reporteId), reporteId }, (cuerpo) => transaccion(pool, cuerpo), { noDisp: () => NO_DISPONIBLE(), sondeo: async (c0) => { const m = await sondearModelo(c0); return m.completo ? null : NO_DISPONIBLE(m.faltantes); } }, async (c): Promise<Resultado<{ resultado: Replay }>> => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    { const em = await motivoEstadoModulo(c, a.fiscal, a.empresaId); if (em) return fallo("BORRADORES_NO_DISPONIBLES", em); }
    const candidatos = await planesVigentesDeReporte(c, a.empresaId, reporteId);
    await bloquearViajes(c, a.empresaId, candidatos);
    const cg = await cargarParaModificar(c, a, reporteId);
    if ("error" in cg) return cg.error;
    const { cab } = cg;
    await revalidarConjunto(c, a.empresaId, reporteId, candidatos);
    const rep = await buscarClave(c, a, cab, e.clave, h);
    if (rep) return rep;
    const bloqueo = verificaEditable(cab, e.versionEsperada);
    if (bloqueo) return bloqueo;
    const [fuera] = await c.query<RowDataPacket[]>(
      "SELECT plan_id, plan_codigo FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1 AND (fecha_servicio < ? OR fecha_servicio > ?) ORDER BY id", [a.empresaId, cab.id, e.periodoDesde, e.periodoHasta]);
    if (fuera.length > 0) return fallo("FUERA_DE_PERIODO", "Hay viajes del reporte fuera del nuevo período; retíralos primero.",
      { rechazos: fuera.map((f) => ({ planId: Number(f.plan_id), codigo: "FUERA_DE_PERIODO", mensaje: `El viaje ${String(f.plan_codigo)} queda fuera del nuevo período.` })) });
    const version = await subeVersion(c, a, cab, ", periodo_desde = ?, periodo_hasta = ?", [e.periodoDesde, e.periodoHasta]);
    await historial(c, { empresaId: a.empresaId, reporteId: cab.id, accion: "EDITAR_PERIODO", clave: e.clave, huella: h, version, motivo: e.motivo.trim(), detalle: { antes: { desde: cab.desde, hasta: cab.hasta }, despues: { desde: e.periodoDesde, hasta: e.periodoHasta } }, usuarioId: a.usuarioId });
    return { ok: true as const, resultado: { reporteId: cab.id, version, repetido: false } };
  });
  return conCarrera(correr);
}

/** Una violación de unicidad (otro reporte tomó el viaje, o la versión cambió) se informa como conflicto de concurrencia, nunca como error 500. */
async function conCarrera<T extends Resultado<object>>(f: () => Promise<T>): Promise<T | Fallo> {
  try { return await f(); } catch (e) {
    if (e instanceof ReintentoProtocolo) return fallo("CONFLICTO_CONCURRENCIA", "Los viajes del reporte cambiaron mientras se bloqueaban; recarga e inténtalo de nuevo.");
    if (esDuplicado(e)) return fallo("CONFLICTO_CONCURRENCIA", "Otra operación modificó el reporte o los mismos viajes al mismo tiempo; recarga e inténtalo de nuevo.");
    throw e;
  }
}

// --- lectura: lista, detalle, historial -------------------------------------------------------------------------------------------------

export type FiltrosLista = { clienteId?: number; entidadId?: number; estado?: string; desde?: string; hasta?: string; /** NOVALVION 2027: seguimiento de facturación del reporte. */ facturacion?: string; page: number; pageSize: number };
export type ReporteResumen = { id: number; numero: string | null; clienteId: number; clienteNombre: string; entidadId: number | null; entidadNombre: string | null; estado: string; periodoDesde: string; periodoHasta: string; lineas: number; noCerrados: number; version: number; creadoEn: string; actualizadoEn: string; /** Importe congelado por la aprobación (solo reportes aprobados). */ importeAprobado: string | null; /** Suma de los vínculos de factura VIGENTES (0.00 si no hay). */ importeFacturado: string | null; facturas: number };
const ESTADOS = ["BORRADOR", "EN_REVISION", "APROBADO", "ANULADO"];
const FACTURACION = ["SIN_FACTURA", "CON_FACTURA"];

export async function listarReportes(pool: PoolBorradores, a: Actor, f: FiltrosLista): Promise<Resultado<{ reportes: ReporteResumen[]; total: number; page: number; pageSize: number; totalPaginas: number }>> {
  if (f.estado !== undefined && !ESTADOS.includes(f.estado)) return fallo("VALIDACION", "Estado no válido.");
  if (f.facturacion !== undefined && !FACTURACION.includes(f.facturacion)) return fallo("VALIDACION", "Filtro de facturación no válido.");
  for (const x of [f.desde, f.hasta]) if (x !== undefined && !fechaValida(x)) return fallo("VALIDACION", "Fecha no válida.");
  if (!Number.isInteger(f.page) || f.page < 1 || !Number.isInteger(f.pageSize) || f.pageSize < 1 || f.pageSize > 100) return fallo("VALIDACION", "Paginación no válida.");
  // Sin entidades autorizadas no hay nada que listar (y nunca se arma `IN ()`).
  const permitidas = f.entidadId !== undefined ? a.entidadIds.filter((x) => x === f.entidadId) : [...a.entidadIds];
  const vacio = { ok: true as const, reportes: [], total: 0, page: f.page, pageSize: f.pageSize, totalPaginas: 0 };
  if (permitidas.length === 0) return vacio;
  return lectura(pool, async (c) => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    const w = ["r.empresa_id = ?", `r.entidad_id IN (${permitidas.map(() => "?").join(",")})`];
    const p: (string | number)[] = [a.empresaId, ...permitidas];
    // Facturación (F7) es opcional en el esquema: sin la tabla de vínculos no hay facturas y el filtro CON_FACTURA no devuelve nada.
    const [tf] = await c.query<RowDataPacket[]>("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rep_linea_facturas' LIMIT 1");
    const hayFact = tf.length > 0;
    const vigFact = "EXISTS (SELECT 1 FROM rep_linea_facturas lf WHERE lf.empresa_id = r.empresa_id AND lf.reporte_id = r.id AND lf.vigente = 1)";
    if (f.facturacion === "CON_FACTURA") w.push(hayFact ? vigFact : "1 = 0");
    if (f.facturacion === "SIN_FACTURA" && hayFact) w.push(`NOT ${vigFact}`);
    if (f.clienteId !== undefined) { w.push("r.cliente_tms_id = ?"); p.push(f.clienteId); }
    if (f.estado) { w.push("r.estado = ?"); p.push(f.estado); }
    // Período que se TRASLAPA con el rango pedido.
    if (f.desde) { w.push("r.periodo_hasta >= ?"); p.push(f.desde); }
    if (f.hasta) { w.push("r.periodo_desde <= ?"); p.push(f.hasta); }
    const [[{ n }]] = (await c.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM rep_reportes r WHERE ${w.join(" AND ")}`, p)) as unknown as [[{ n: number }]];
    const total = Number(n);
    const totalPaginas = Math.ceil(total / f.pageSize);
    // La página fuera de rango (p. ej. tras borrar/filtrar) devuelve vacío coherente con el total, nunca un error.
    if (total === 0 || f.page > totalPaginas) return { ok: true as const, reportes: [], total, page: f.page, pageSize: f.pageSize, totalPaginas };
    const [rows] = await c.query<RowDataPacket[]>(
      `SELECT r.id, r.numero, r.cliente_tms_id, cl.nombre AS cliente, r.entidad_id, en.nombre AS entidad, r.estado, DATE_FORMAT(r.periodo_desde,'%Y-%m-%d') AS d, DATE_FORMAT(r.periodo_hasta,'%Y-%m-%d') AS h,
              r.version_fila, DATE_FORMAT(r.creado_en,'%Y-%m-%d %H:%i:%s') AS creado, DATE_FORMAT(r.actualizado_en,'%Y-%m-%d %H:%i:%s') AS actualizado,
              (SELECT COUNT(*) FROM rep_reporte_lineas l WHERE l.empresa_id = r.empresa_id AND l.reporte_id = r.id AND l.vigente = 1) AS lineas,
              (SELECT COUNT(*) FROM rep_reporte_lineas l WHERE l.empresa_id = r.empresa_id AND l.reporte_id = r.id AND l.vigente = 1 AND l.estado_viaje <> 'Cerrado') AS no_cerrados,
              r.aprobado_total AS aprobado_total,
              ${hayFact ? "(SELECT COALESCE(SUM(lf.monto_facturado), 0) FROM rep_linea_facturas lf WHERE lf.empresa_id = r.empresa_id AND lf.reporte_id = r.id AND lf.vigente = 1)" : "0"} AS facturado,
              ${hayFact ? "(SELECT COUNT(DISTINCT lf.factura_id) FROM rep_linea_facturas lf WHERE lf.empresa_id = r.empresa_id AND lf.reporte_id = r.id AND lf.vigente = 1)" : "0"} AS n_facturas
         FROM rep_reportes r
         JOIN tms_clientes cl ON cl.empresa_id = r.empresa_id AND cl.id = r.cliente_tms_id
         LEFT JOIN cont_entidades en ON en.empresa_id = r.empresa_id AND en.id = r.entidad_id
        WHERE ${w.join(" AND ")} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...p, f.pageSize, (f.page - 1) * f.pageSize]);
    return {
      ok: true as const, total, page: f.page, pageSize: f.pageSize, totalPaginas,
      reportes: rows.map((r) => ({ id: Number(r.id), numero: txt(r.numero), clienteId: Number(r.cliente_tms_id), clienteNombre: String(r.cliente), entidadId: r.entidad_id === null ? null : Number(r.entidad_id), entidadNombre: txt(r.entidad),
        estado: String(r.estado), periodoDesde: String(r.d), periodoHasta: String(r.h), lineas: Number(r.lineas), noCerrados: Number(r.no_cerrados), version: Number(r.version_fila), creadoEn: String(r.creado), actualizadoEn: String(r.actualizado), importeAprobado: r.aprobado_total === null || r.aprobado_total === undefined ? null : Number(r.aprobado_total).toFixed(2), importeFacturado: Number(r.facturado).toFixed(2), facturas: Number(r.n_facturas) })),
    };
  });
}

export type Inconsistencia = { codigo: string; severidad: "BLOQUEO" | "RESTRICCION" | "AVISO"; mensaje: string };
export type LineaDetalle = {
  id: number; planId: number; planCodigo: string; fecha: string; estadoSnapshot: string; placa: string | null; piloto: string | null; auxiliares: string | null; ruta: string | null; origen: string | null; destino: string | null;
  kmSnapshot: number | null; sinTarifar: boolean; monto: string | null; vigente: boolean; retiradaMotivo: string | null; retiradaEn: string | null; sincronizadaEn: string; inconsistencias: Inconsistencia[];
};
export type DetalleReporte = {
  id: number; numero: string | null; clienteId: number; clienteNombre: string; entidadId: number | null; entidadNombre: string | null; plantilla: { id: number; codigo: string; version: number; nombre: string };
  estado: string; periodoDesde: string; periodoHasta: string; version: number; creadoPor: number; creadoEn: string; lineas: LineaDetalle[]; vigentes: number; noCerrados: number; bloqueos: number;
  /** F5: viajes vigentes SIN importe registrado (sin calcular, sin tarifa, sin km o con moneda no determinada). Cuentas, nunca montos. */
  sinImporte: number;
  /** Solo un borrador sin bloqueos, con TODOS los viajes cerrados y TODOS con importe registrado sería facturable en el futuro (y aun así es PRELIMINAR hasta la aprobación de F6). F5 no factura. */
  facturable: boolean; editable: boolean;
};

export function inconsistenciasDeLinea(snap: { fecha: string; estado: string }, v: ViajeRepSem | undefined, reporteId: number): Inconsistencia[] {
  if (!v) return [{ codigo: "VIAJE_NO_ENCONTRADO", severidad: "BLOQUEO", mensaje: "El viaje ya no existe o cambió de cliente." }];
  const r: Inconsistencia[] = [];
  const add = (codigo: string, severidad: Inconsistencia["severidad"], mensaje: string) => r.push({ codigo, severidad, mensaje });
  if (v.estado === "Cancelado") add("VIAJE_CANCELADO", "BLOQUEO", "El viaje fue cancelado después de incorporarse.");
  if (v.facturacion === "Facturado") add("VIAJE_FACTURADO", "BLOQUEO", "El viaje ya está facturado.");
  if (v.facturacion === "En borrador de factura") add("VIAJE_EN_BORRADOR_FACTURA", "BLOQUEO", "El viaje está en un borrador de factura.");
  if (v.facturacion === "Vínculo inconsistente") add("VINCULO_INCONSISTENTE", "BLOQUEO", "El viaje tiene un vínculo de facturación inconsistente (otra empresa): requiere revisión.");
  if (v.reporte.estado === "DESCONOCIDO") add("REPORTE_NO_VERIFICABLE", "BLOQUEO", "No se puede verificar el estado de reporte del viaje.");
  if (v.reporte.estado === "EN_REPORTE" && v.reporte.reporteId !== reporteId) add("OTRO_REPORTE", "BLOQUEO", "El viaje aparece en otro reporte vigente.");
  if (!v.cerrado && v.estado !== "Cancelado") add("NO_CERRADO", "RESTRICCION", `El viaje está «${v.estado}», no cerrado: puede quedar en el borrador pero no es facturable.`);
  if (v.estado !== snap.estado) add("CAMBIO_ESTADO", "AVISO", `El estado cambió de «${snap.estado}» a «${v.estado}» desde que se incorporó.`);
  if (v.fecha !== snap.fecha) add("CAMBIO_FECHA", "AVISO", "La fecha del viaje cambió desde que se incorporó.");
  if (v.km.estado === "MULTIPLE" || v.km.estado === "INCONSISTENTE") add("KM_REVISAR", "AVISO", "Los kilómetros de Flota requieren revisión; no se usan.");
  return r;
}

/** `incluirMontos` (por omisión false): el monto de la línea es información económica; solo se devuelve si quien llama acredita `ver_tarifas`. */
export async function obtenerReporte(pool: PoolBorradores, a: Actor, reporteId: number, opciones: { incluirMontos?: boolean } = {}): Promise<Resultado<{ reporte: DetalleReporte }>> {
  if (!entero(reporteId)) return fallo("VALIDACION", "Reporte no válido.");
  if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  return lectura(pool, async (c) => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    const [r] = await c.query<RowDataPacket[]>(
      `SELECT r.id, r.numero, r.cliente_tms_id, cl.nombre AS cliente, r.entidad_id, en.nombre AS entidad, r.plantilla_id, pl.codigo AS pcodigo, pl.version AS pversion, pl.nombre AS pnombre, r.estado,
              DATE_FORMAT(r.periodo_desde,'%Y-%m-%d') AS d, DATE_FORMAT(r.periodo_hasta,'%Y-%m-%d') AS h, r.version_fila, r.creado_por, DATE_FORMAT(r.creado_en,'%Y-%m-%d %H:%i:%s') AS creado
         FROM rep_reportes r JOIN tms_clientes cl ON cl.empresa_id = r.empresa_id AND cl.id = r.cliente_tms_id
         JOIN rep_plantillas pl ON pl.empresa_id = r.empresa_id AND pl.id = r.plantilla_id
         LEFT JOIN cont_entidades en ON en.empresa_id = r.empresa_id AND en.id = r.entidad_id
        WHERE r.empresa_id = ? AND r.id = ?`, [a.empresaId, reporteId]);
    if (r.length === 0 || !autorizaEntidad(a, r[0].entidad_id === null ? null : Number(r[0].entidad_id))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const x = r[0];
    const [ls] = await c.query<RowDataPacket[]>(
      `SELECT id, plan_id, plan_codigo, DATE_FORMAT(fecha_servicio,'%Y-%m-%d') AS fecha, estado_viaje, placa, piloto_nombre, auxiliar_nombre, ruta_codigo, origen, destino, km_origen, monto_final, vigente,
              retirada_motivo, DATE_FORMAT(retirada_en,'%Y-%m-%d %H:%i:%s') AS retirada_en, DATE_FORMAT(sincronizada_en,'%Y-%m-%d %H:%i:%s') AS sinc
         FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? ORDER BY vigente DESC, orden, id`, [a.empresaId, reporteId]);
    const vigentes = ls.filter((l) => Number(l.vigente) === 1);
    const { viajes } = await viajesPorIds(c, a.empresaId, Number(x.cliente_tms_id), vigentes.map((l) => Number(l.plan_id)));
    const porId = new Map(viajes.map((v) => [v.id, v]));
    const lineas: LineaDetalle[] = ls.map((l) => {
      const vig = Number(l.vigente) === 1;
      return {
        id: Number(l.id), planId: Number(l.plan_id), planCodigo: String(l.plan_codigo), fecha: String(l.fecha), estadoSnapshot: String(l.estado_viaje), placa: txt(l.placa), piloto: txt(l.piloto_nombre), auxiliares: txt(l.auxiliar_nombre),
        ruta: txt(l.ruta_codigo), origen: txt(l.origen), destino: txt(l.destino), kmSnapshot: l.km_origen === null ? null : Number(l.km_origen), sinTarifar: l.monto_final === null, monto: opciones.incluirMontos === true && l.monto_final !== null ? String(l.monto_final) : null,
        vigente: vig, retiradaMotivo: txt(l.retirada_motivo), retiradaEn: txt(l.retirada_en), sincronizadaEn: String(l.sinc),
        inconsistencias: vig ? inconsistenciasDeLinea({ fecha: String(l.fecha), estado: String(l.estado_viaje) }, porId.get(Number(l.plan_id)), reporteId) : [],
      };
    });
    const bloqueos = lineas.reduce((n, l) => n + l.inconsistencias.filter((i) => i.severidad === "BLOQUEO").length, 0);
    const noCerrados = lineas.filter((l) => l.vigente && l.inconsistencias.some((i) => i.codigo === "NO_CERRADO")).length;
    const sinImporte = lineas.filter((l) => l.vigente && l.sinTarifar).length;
    const estado = String(x.estado);
    return {
      ok: true as const,
      reporte: {
        id: Number(x.id), numero: txt(x.numero), clienteId: Number(x.cliente_tms_id), clienteNombre: String(x.cliente), entidadId: x.entidad_id === null ? null : Number(x.entidad_id), entidadNombre: txt(x.entidad),
        plantilla: { id: Number(x.plantilla_id), codigo: String(x.pcodigo), version: Number(x.pversion), nombre: String(x.pnombre) }, estado, periodoDesde: String(x.d), periodoHasta: String(x.h), version: Number(x.version_fila),
        creadoPor: Number(x.creado_por), creadoEn: String(x.creado), lineas, vigentes: vigentes.length, noCerrados, bloqueos, sinImporte, facturable: vigentes.length > 0 && bloqueos === 0 && noCerrados === 0 && sinImporte === 0, editable: estado === "BORRADOR",
      },
    };
  });
}

export type EventoHistorial = { id: number; accion: string; version: number; motivo: string; detalle: unknown; usuarioId: number; creadoEn: string };
export async function historialReporte(pool: PoolBorradores, a: Actor, reporteId: number): Promise<Resultado<{ eventos: EventoHistorial[] }>> {
  if (!entero(reporteId)) return fallo("VALIDACION", "Reporte no válido.");
  if (a.entidadIds.length === 0) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
  return lectura(pool, async (c) => {
    { const m = await sondearModelo(c); if (!m.completo) return NO_DISPONIBLE(m.faltantes); }
    const [r] = await c.query<RowDataPacket[]>("SELECT entidad_id FROM rep_reportes WHERE empresa_id = ? AND id = ?", [a.empresaId, reporteId]);
    if (r.length === 0 || !autorizaEntidad(a, r[0].entidad_id === null ? null : Number(r[0].entidad_id))) return fallo("NO_ENCONTRADO", "Reporte no encontrado.");
    const [h] = await c.query<RowDataPacket[]>("SELECT id, accion, version_resultante, motivo, detalle_json, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS creado FROM rep_reporte_historial WHERE empresa_id = ? AND reporte_id = ? ORDER BY id", [a.empresaId, reporteId]);
    const detalle = (v: unknown) => { if (typeof v !== "string") return v ?? null; try { return JSON.parse(v); } catch { return null; } };
    return { ok: true as const, eventos: h.map((x) => ({ id: Number(x.id), accion: String(x.accion), version: Number(x.version_resultante), motivo: String(x.motivo), detalle: detalle(x.detalle_json), usuarioId: Number(x.usuario_id), creadoEn: String(x.creado) })) };
  });
}
