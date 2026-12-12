import type { ProveedorFiscalTx } from "./fiscal-tx";
import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { clasificarMoneda } from "./moneda";
import { esDuplicado, lectura, transaccion, type PoolInfra } from "./infra-servicio";
import { PERFIL_ADOPCION, PERFIL_TARIFAS, sondearPerfil, type PerfilModelo } from "./modelo-requerido";

/**
 * REP-SEM-06 (F4b) — catálogo de tarifas de Reportes Semanales (`rep_tarifas`) y adopción CONTROLADA desde Programación.
 *
 * GARANTÍAS (cada una con prueba contra MariaDB y mutación):
 *  - `rep_tarifas` es la fuente económica de los reportes. Una tarifa NUNCA se modifica en monto ni inicio ni se borra: solo se CIERRA (fin exclusivo) o se REEMPLAZA (cierra la
 *    vigente y crea otra desde una fecha posterior). Todo cambio queda en `rep_tarifa_historial` (append-only) con motivo, usuario y autorizador.
 *  - No hay traslapes: lo garantiza `WITHOUT OVERLAPS` en la base (aquí solo se traduce el error a TARIFA_TRASLAPE). Una tarifa ya usada por una línea no puede cerrarse antes de la
 *    última fecha de servicio que prició: el historial de reportes aprobados no cambia.
 *  - Dinero solo como CADENA decimal (nunca number/float). Solo GTQ. Monto > 0 (nunca 0 automático).
 *  - Aislamiento: empresa SIEMPRE de la sesión; el cliente debe pertenecer a la empresa y el actor debe estar autorizado para TODAS las entidades de sus plantillas BORRADOR/VIGENTE (catálogo por cliente).
 *    Si no, 404 (no se revela que existe). Los montos solo se devuelven a quien tiene permiso de tarifas (lo exige la capa HTTP por acción).
 *  - Adopción desde Programación (`tms_ruta_tarifas`): NUNCA automática. Vista previa (solo lectura, no escribe) → adopción explícita por ítems, con motivo, clave idempotente y
 *    huella de lo previsualizado (si Programación cambió ⇒ 409 PREVIA_OBSOLETA). Todo o nada. Programación solo se LEE.
 *  - Idempotencia por (empresa, clave): misma clave + mismo contenido = misma respuesta; otro contenido = 409.
 */

export type ActorTarifas = { usuarioId: number; empresaId: number; entidadIds: readonly number[]; /** Puerto fiscal transaccional (protocolo común con Milenium): obligatorio en la práctica para operar; ausente ⇒ falla cerrada. */ fiscal?: ProveedorFiscalTx };
export type CodigoTarifa =
  | "VALIDACION" | "NO_ENCONTRADO" | "CLAVE_REUTILIZADA" | "TARIFA_TRASLAPE" | "TARIFAS_NO_DISPONIBLES" | "VIGENCIA_NO_ABIERTA" | "VIGENCIA_USADA"
  | "SIN_CAMBIO" | "PREVIA_OBSOLETA" | "ADOPCION_RECHAZADA" | "CONFLICTO_CONCURRENCIA";
export type FalloTarifa = { ok: false; codigo: CodigoTarifa; status: number; mensaje: string; rechazos?: RechazoAdopcion[] };
export type ResultadoTarifa<T> = ({ ok: true } & T) | FalloTarifa;
const STATUS: Record<CodigoTarifa, number> = {
  VALIDACION: 400, NO_ENCONTRADO: 404, CLAVE_REUTILIZADA: 409, TARIFA_TRASLAPE: 409, TARIFAS_NO_DISPONIBLES: 503, VIGENCIA_NO_ABIERTA: 422, VIGENCIA_USADA: 422,
  SIN_CAMBIO: 422, PREVIA_OBSOLETA: 409, ADOPCION_RECHAZADA: 422, CONFLICTO_CONCURRENCIA: 409,
};
const fallo = (codigo: CodigoTarifa, mensaje: string, extra: Partial<FalloTarifa> = {}): FalloTarifa => ({ ok: false, codigo, status: STATUS[codigo], mensaje, ...extra });
const NO_DISP = (faltantes: string[] = []) => fallo("TARIFAS_NO_DISPONIBLES", `El catálogo de tarifas no está instalado o está incompleto en esta base: no se puede operar.${faltantes.length ? ` Falta: ${faltantes.slice(0, 6).join("; ")}.` : ""}`);

export const FIN_ABIERTO = "9999-12-31";
export const MAX_ITEMS_ADOPCION = 200;
export const MAX_ORIGENES_PREVIA = 500;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const CLAVE = /^[A-Za-z0-9._:-]{8,64}$/;
const MONTO = /^\d{1,10}(\.\d{1,4})?$/;
const TAMANO = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const HUELLA = /^[0-9a-f]{64}$/;
const entero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
const enteroOCero = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const sha = (o: unknown) => createHash("sha256").update(JSON.stringify(o)).digest("hex");
export const fechaIso = (s: unknown): s is string => {
  if (typeof s !== "string" || !FECHA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const sumarDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Monto decimal exacto, como CADENA, estrictamente positivo. Un `number` se rechaza (nada de float). */
export const montoValido = (m: unknown): m is string => typeof m === "string" && MONTO.test(m) && /[1-9]/.test(m);
const motivoValido = (s: unknown): s is string => typeof s === "string" && s.trim().length >= 5 && s.length <= 300;
const claveValida = (s: unknown): s is string => typeof s === "string" && CLAVE.test(s);
const canon = (m: string) => { const [e, f = ""] = m.split("."); return `${e.replace(/^0+(?=\d)/, "")}.${f.padEnd(4, "0")}`; };

// --- acceso ---------------------------------------------------------------------------------------------------------------------------

/**
 * ALCANCE DEL CATÁLOGO (decisión de seguridad, REP-SEM-06-03): una tarifa es del CLIENTE (no tiene entidad fiscal) y se aplica a los reportes de TODAS las entidades fiscales que atienden
 * a ese cliente. Por eso el acceso económico (consultar, crear, reemplazar, cerrar, historial, previa y adopción) exige autorización fiscal sobre CADA entidad vinculada a alguna plantilla
 * BORRADOR/VIGENTE del cliente: si el usuario solo está autorizado para una de dos, NO ve ni modifica nada (404, sin revelar que existe). Un cliente sin entidades vinculadas tampoco se
 * concede. Nunca se concede acceso económico por omisión.
 */
export async function clienteAutorizado(c: PoolConnection, a: ActorTarifas, clienteId: number): Promise<boolean> {
  if (a.entidadIds.length === 0) return false;
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT pe.entidad_id) AS total, COUNT(DISTINCT CASE WHEN pe.entidad_id IN (${a.entidadIds.map(() => "?").join(",")}) THEN pe.entidad_id END) AS propias
       FROM tms_clientes cl
       JOIN rep_plantillas p ON p.empresa_id = cl.empresa_id AND p.cliente_tms_id = cl.id AND p.estado IN ('BORRADOR','VIGENTE')
       JOIN rep_plantilla_entidades pe ON pe.empresa_id = p.empresa_id AND pe.plantilla_id = p.id
      WHERE cl.empresa_id = ? AND cl.id = ?`, [...a.entidadIds, a.empresaId, clienteId]);
  const total = Number(r[0]?.total ?? 0);
  return total > 0 && total === Number(r[0]?.propias ?? 0);
}
const NO_ENC_CLIENTE = () => fallo("NO_ENCONTRADO", "Cliente no encontrado.");
async function rutaDeCliente(c: PoolConnection, a: ActorTarifas, clienteId: number, rutaId: number): Promise<boolean> {
  if (rutaId === 0) return true;
  const [r] = await c.query<RowDataPacket[]>("SELECT 1 FROM tms_cliente_rutas WHERE empresa_id = ? AND cliente_id = ? AND id = ?", [a.empresaId, clienteId, rutaId]);
  return r.length > 0;
}

// --- modelo -----------------------------------------------------------------------------------------------------------------------------

export type Tarifa = { id: number; clienteId: number; rutaId: number; tamano: string; modo: "FIJA" | "POR_KM"; monto: string; moneda: string; vigenteDesde: string; vigenteHastaExcl: string; abierta: boolean; motivo: string | null; creadoPor: number | null; creadoEn: string };
const COLS_T = `t.id, t.cliente_tms_id, t.ruta_id, t.tamano_codigo, t.modo, CAST(t.monto AS CHAR) AS monto, t.moneda, DATE_FORMAT(t.vigente_desde,'%Y-%m-%d') AS desde, DATE_FORMAT(t.vigente_hasta_excl,'%Y-%m-%d') AS hasta, t.motivo, t.creado_por, DATE_FORMAT(t.creado_en,'%Y-%m-%d %H:%i:%s') AS creado`;
const aTarifa = (r: RowDataPacket): Tarifa => ({
  id: Number(r.id), clienteId: Number(r.cliente_tms_id), rutaId: Number(r.ruta_id), tamano: String(r.tamano_codigo), modo: r.modo, monto: String(r.monto), moneda: String(r.moneda),
  vigenteDesde: String(r.desde), vigenteHastaExcl: String(r.hasta), abierta: String(r.hasta) === FIN_ABIERTO, motivo: r.motivo === null ? null : String(r.motivo), creadoPor: r.creado_por === null ? null : Number(r.creado_por), creadoEn: String(r.creado),
});

async function sondear(c: PoolConnection, perfil: PerfilModelo): Promise<FalloTarifa | null> {
  const m = await sondearPerfil(c, perfil);
  return m.completo ? null : NO_DISP(m.faltantes);
}

async function maxFechaUsada(c: PoolConnection, empresaId: number, tarifaId: number): Promise<string | null> {
  const [r] = await c.query<RowDataPacket[]>("SELECT DATE_FORMAT(MAX(fecha_servicio),'%Y-%m-%d') AS f FROM rep_reporte_lineas WHERE empresa_id = ? AND tarifa_id = ?", [empresaId, tarifaId]);
  return r[0]?.f ? String(r[0].f) : null;
}

async function historial(c: PoolConnection, a: ActorTarifas, h: { tarifaId: number; accion: string; clave: string; detalle: unknown; motivo: string; autorizadoPor: number | null }) {
  await c.query("INSERT INTO rep_tarifa_historial (empresa_id, tarifa_id, accion, operacion_clave, detalle_json, motivo, usuario_id, autorizado_por) VALUES (?,?,?,?,?,?,?,?)",
    [a.empresaId, h.tarifaId, h.accion, h.clave, JSON.stringify(h.detalle), h.motivo, a.usuarioId, h.autorizadoPor]);
}

// --- idempotencia y traducción de errores ---------------------------------------------------------------------------------------------

type Tipo = "CREAR" | "REEMPLAZAR" | "CERRAR" | "ADOPTAR";
type Cuerpo = { ok: true; clienteId: number } & Record<string, unknown>;

/** Ejecuta una operación de escritura con idempotencia por (empresa, clave). `fn` devuelve el resultado (con `clienteId`) o un fallo; solo un éxito consume la clave. */
async function operar<T extends Cuerpo>(pool: PoolInfra, a: ActorTarifas, perfil: PerfilModelo, tipo: Tipo, clave: string, h: string, fn: (c: PoolConnection) => Promise<ResultadoTarifa<T>>): Promise<ResultadoTarifa<T & { repetido: boolean }>> {
  for (let intento = 0; ; intento++) {
    try {
      return await transaccion<ResultadoTarifa<T & { repetido: boolean }>>(pool, () => NO_DISP(), async (c) => {
        const nd = await sondear(c, perfil); if (nd) return nd;
        const [prev] = await c.query<RowDataPacket[]>("SELECT tipo, huella, resultado_json FROM rep_tarifa_operaciones WHERE empresa_id = ? AND clave = ?", [a.empresaId, clave]);
        if (prev.length > 0) {
          if (String(prev[0].huella) !== h || String(prev[0].tipo) !== tipo) return fallo("CLAVE_REUTILIZADA", "Esa clave ya se usó con un contenido distinto.");
          const r = (typeof prev[0].resultado_json === "string" ? JSON.parse(prev[0].resultado_json) : prev[0].resultado_json) as T;
          if (!(await clienteAutorizado(c, a, r.clienteId))) return NO_ENC_CLIENTE();
          return { ...r, ok: true as const, repetido: true };
        }
        const r = await fn(c);
        if (!r.ok) return r;
        await c.query("INSERT INTO rep_tarifa_operaciones (empresa_id, clave, tipo, huella, resultado_json, usuario_id) VALUES (?,?,?,?,?,?)", [a.empresaId, clave, tipo, h, JSON.stringify(r), a.usuarioId]);
        return { ...r, repetido: false };
      });
    } catch (e) {
      if (esDuplicado(e)) {
        const m = String((e as { message?: string }).message ?? "");
        // Carrera: otra transacción con la MISMA clave (o la misma vigencia) acaba de confirmar. Se repite UNA vez: ahora la clave existe (replay) o el traslape es real.
        if (intento === 0) continue;
        if (m.includes("uq_reptar_sin_traslape")) return fallo("TARIFA_TRASLAPE", "La vigencia se traslapa con otra tarifa del mismo cliente, ruta, tamaño y modo.");
        return fallo("CONFLICTO_CONCURRENCIA", "Otra operación modificó las mismas tarifas al mismo tiempo; recarga e inténtalo de nuevo.");
      }
      throw e;
    }
  }
}

// --- lectura ----------------------------------------------------------------------------------------------------------------------------

export type FiltroTarifas = { clienteId: number; rutaId?: number; fecha?: string };
export async function listarTarifas(pool: PoolInfra, a: ActorTarifas, f: FiltroTarifas): Promise<ResultadoTarifa<{ tarifas: Tarifa[] }>> {
  if (!entero(f.clienteId) || (f.rutaId !== undefined && !enteroOCero(f.rutaId)) || (f.fecha !== undefined && !fechaIso(f.fecha))) return fallo("VALIDACION", "Filtros no válidos.");
  return lectura<ResultadoTarifa<{ tarifas: Tarifa[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c, PERFIL_TARIFAS); if (nd) return nd;
    if (!(await clienteAutorizado(c, a, f.clienteId))) return NO_ENC_CLIENTE();
    const p: (string | number)[] = [a.empresaId, f.clienteId];
    let w = "";
    if (f.rutaId !== undefined) { w += " AND t.ruta_id = ?"; p.push(f.rutaId); }
    if (f.fecha) { w += " AND t.vigente_desde <= ? AND t.vigente_hasta_excl > ?"; p.push(f.fecha, f.fecha); }
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS_T} FROM rep_tarifas t WHERE t.empresa_id = ? AND t.cliente_tms_id = ?${w} ORDER BY t.ruta_id, t.tamano_codigo, t.modo, t.vigente_desde, t.id LIMIT 1000`, p);
    return { ok: true as const, tarifas: r.map(aTarifa) };
  });
}

/** Rutas del cliente (código y nombre) para elegir la ruta de una tarifa; solo con autorización sobre TODAS las entidades del cliente. No contiene montos. */
export type RutaCliente = { id: number; codigo: string; nombre: string | null };
export async function listarRutasCliente(pool: PoolInfra, a: ActorTarifas, clienteId: number): Promise<ResultadoTarifa<{ rutas: RutaCliente[] }>> {
  if (!entero(clienteId)) return fallo("VALIDACION", "Cliente no válido.");
  return lectura<ResultadoTarifa<{ rutas: RutaCliente[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c, PERFIL_TARIFAS); if (nd) return nd;
    if (!(await clienteAutorizado(c, a, clienteId))) return NO_ENC_CLIENTE();
    const [r] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre FROM tms_cliente_rutas WHERE empresa_id = ? AND cliente_id = ? ORDER BY codigo LIMIT 500", [a.empresaId, clienteId]);
    return { ok: true as const, rutas: r.map((x) => ({ id: Number(x.id), codigo: String(x.codigo), nombre: x.nombre === null ? null : String(x.nombre) })) };
  });
}

async function cargarTarifa(c: PoolConnection, a: ActorTarifas, id: number, bloquear: boolean): Promise<{ t: Tarifa } | { error: FalloTarifa }> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS_T} FROM rep_tarifas t WHERE t.empresa_id = ? AND t.id = ?${bloquear ? " FOR UPDATE" : ""}`, [a.empresaId, id]);
  if (r.length === 0) return { error: fallo("NO_ENCONTRADO", "Tarifa no encontrada.") };
  const t = aTarifa(r[0]);
  if (!(await clienteAutorizado(c, a, t.clienteId))) return { error: fallo("NO_ENCONTRADO", "Tarifa no encontrada.") };
  return { t };
}

export async function obtenerTarifa(pool: PoolInfra, a: ActorTarifas, id: number): Promise<ResultadoTarifa<{ tarifa: Tarifa }>> {
  if (!entero(id)) return fallo("NO_ENCONTRADO", "Tarifa no encontrada.");
  return lectura<ResultadoTarifa<{ tarifa: Tarifa }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c, PERFIL_TARIFAS); if (nd) return nd;
    const r = await cargarTarifa(c, a, id, false);
    return "error" in r ? r.error : { ok: true as const, tarifa: r.t };
  });
}

export type EventoTarifa = { id: number; accion: string; operacionClave: string; detalle: unknown; motivo: string; usuarioId: number; autorizadoPor: number | null; creadoEn: string };
export async function historialTarifa(pool: PoolInfra, a: ActorTarifas, id: number): Promise<ResultadoTarifa<{ eventos: EventoTarifa[] }>> {
  if (!entero(id)) return fallo("NO_ENCONTRADO", "Tarifa no encontrada.");
  return lectura<ResultadoTarifa<{ eventos: EventoTarifa[] }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c, PERFIL_TARIFAS); if (nd) return nd;
    const t = await cargarTarifa(c, a, id, false); if ("error" in t) return t.error;
    const [r] = await c.query<RowDataPacket[]>(
      `SELECT id, accion, operacion_clave, detalle_json, motivo, usuario_id, autorizado_por, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS creado FROM rep_tarifa_historial WHERE empresa_id = ? AND tarifa_id = ? ORDER BY id LIMIT 500`, [a.empresaId, id]);
    return { ok: true as const, eventos: r.map((x) => ({ id: Number(x.id), accion: String(x.accion), operacionClave: String(x.operacion_clave), detalle: typeof x.detalle_json === "string" ? JSON.parse(x.detalle_json) : x.detalle_json, motivo: String(x.motivo), usuarioId: Number(x.usuario_id), autorizadoPor: x.autorizado_por === null ? null : Number(x.autorizado_por), creadoEn: String(x.creado) })) };
  });
}

// --- crear / reemplazar / cerrar ------------------------------------------------------------------------------------------------------

export type EntradaCrearTarifa = { clienteId: number; rutaId: number; tamano: string; modo: "FIJA" | "POR_KM"; monto: string; moneda: string; vigenteDesde: string; vigenteHastaExcl?: string; motivo: string; clave: string };
export async function crearTarifa(pool: PoolInfra, a: ActorTarifas, e: EntradaCrearTarifa): Promise<ResultadoTarifa<{ tarifa: Tarifa; clienteId: number; repetido: boolean }>> {
  const hasta = e.vigenteHastaExcl ?? FIN_ABIERTO;
  if (!claveValida(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!motivoValido(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (!entero(e.clienteId) || !enteroOCero(e.rutaId)) return fallo("VALIDACION", "Cliente o ruta no válidos.");
  if (typeof e.tamano !== "string" || (e.tamano !== "" && !TAMANO.test(e.tamano))) return fallo("VALIDACION", "El tamaño de vehículo no es válido (vacío o código en mayúsculas).");
  if (e.modo !== "FIJA" && e.modo !== "POR_KM") return fallo("VALIDACION", "El modo debe ser FIJA o POR_KM.");
  if (!montoValido(e.monto)) return fallo("VALIDACION", "El monto debe ser una cadena decimal positiva (hasta 4 decimales); un monto en cero no se admite.");
  if (e.moneda !== "GTQ") return fallo("VALIDACION", "Solo se admite GTQ.");
  if (!fechaIso(e.vigenteDesde) || !fechaIso(hasta) || hasta <= e.vigenteDesde) return fallo("VALIDACION", "La vigencia no es válida: la fecha fin (exclusiva) debe ser posterior al inicio.");
  const h = sha({ t: "CREAR", c: e.clienteId, r: e.rutaId, z: e.tamano, m: e.modo, v: canon(e.monto), mo: e.moneda, d: e.vigenteDesde, h: hasta });
  return operar(pool, a, PERFIL_TARIFAS, "CREAR", e.clave, h, async (c) => {
    if (!(await clienteAutorizado(c, a, e.clienteId))) return NO_ENC_CLIENTE();
    if (!(await rutaDeCliente(c, a, e.clienteId, e.rutaId))) return fallo("NO_ENCONTRADO", "Ruta no encontrada para ese cliente.");
    const [ins] = await c.query<ResultSetHeader>("INSERT INTO rep_tarifas (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, monto, moneda, vigente_desde, vigente_hasta_excl, motivo, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, e.clienteId, e.rutaId, e.tamano, e.modo, e.monto, e.moneda, e.vigenteDesde, hasta, e.motivo.trim(), a.usuarioId]);
    const id = Number(ins.insertId);
    await historial(c, a, { tarifaId: id, accion: "CREAR", clave: e.clave, detalle: { monto: canon(e.monto), vigenteDesde: e.vigenteDesde, vigenteHastaExcl: hasta, rutaId: e.rutaId, tamano: e.tamano, modo: e.modo }, motivo: e.motivo.trim(), autorizadoPor: a.usuarioId });
    const t = await cargarTarifa(c, a, id, false); if ("error" in t) return t.error;
    return { ok: true as const, tarifa: t.t, clienteId: e.clienteId };
  });
}

export type EntradaReemplazo = { monto: string; vigenteDesde: string; motivo: string; clave: string };
/** Cierra la tarifa abierta en `vigenteDesde` (fin exclusivo) y crea otra desde esa fecha. Nunca toca los reportes ya hechos. */
export async function reemplazarTarifa(pool: PoolInfra, a: ActorTarifas, id: number, e: EntradaReemplazo): Promise<ResultadoTarifa<{ anterior: Tarifa; nueva: Tarifa; clienteId: number; repetido: boolean }>> {
  if (!entero(id)) return fallo("NO_ENCONTRADO", "Tarifa no encontrada.");
  if (!claveValida(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!motivoValido(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (!montoValido(e.monto)) return fallo("VALIDACION", "El monto debe ser una cadena decimal positiva (hasta 4 decimales).");
  if (!fechaIso(e.vigenteDesde)) return fallo("VALIDACION", "La fecha de inicio no es válida.");
  const h = sha({ t: "REEMPLAZAR", i: id, v: canon(e.monto), d: e.vigenteDesde });
  return operar(pool, a, PERFIL_TARIFAS, "REEMPLAZAR", e.clave, h, async (c) => {
    const cur = await cargarTarifa(c, a, id, true); if ("error" in cur) return cur.error;
    const t = cur.t;
    if (!t.abierta) return fallo("VIGENCIA_NO_ABIERTA", "Solo se reemplaza la tarifa vigente sin fecha fin; para una cerrada, crea una nueva.");
    if (e.vigenteDesde <= t.vigenteDesde) return fallo("VALIDACION", "La nueva vigencia debe empezar después de la actual.");
    if (canon(e.monto) === canon(t.monto)) return fallo("SIN_CAMBIO", "El monto es igual al vigente: no hay nada que reemplazar.");
    const usada = await maxFechaUsada(c, a.empresaId, id);
    if (usada !== null && e.vigenteDesde <= usada) return fallo("VIGENCIA_USADA", `Hay líneas de reporte con fecha de servicio hasta ${usada} calculadas con esta tarifa: la nueva debe empezar después.`);
    await c.query("UPDATE rep_tarifas SET vigente_hasta_excl = ? WHERE empresa_id = ? AND id = ? AND vigente_hasta_excl = ?", [e.vigenteDesde, a.empresaId, id, FIN_ABIERTO]);
    const [ins] = await c.query<ResultSetHeader>("INSERT INTO rep_tarifas (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, monto, moneda, vigente_desde, vigente_hasta_excl, motivo, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, t.clienteId, t.rutaId, t.tamano, t.modo, e.monto, t.moneda, e.vigenteDesde, FIN_ABIERTO, e.motivo.trim(), a.usuarioId]);
    const nuevaId = Number(ins.insertId);
    const mot = e.motivo.trim();
    await historial(c, a, { tarifaId: id, accion: "REEMPLAZAR_CIERRE", clave: e.clave, detalle: { montoAnterior: canon(t.monto), vigenteHastaExclAnterior: FIN_ABIERTO, vigenteHastaExclNueva: e.vigenteDesde, reemplazadaPor: nuevaId }, motivo: mot, autorizadoPor: a.usuarioId });
    await historial(c, a, { tarifaId: nuevaId, accion: "REEMPLAZAR_NUEVA", clave: e.clave, detalle: { reemplazaA: id, montoAnterior: canon(t.monto), monto: canon(e.monto), vigenteDesde: e.vigenteDesde }, motivo: mot, autorizadoPor: a.usuarioId });
    const ant = await cargarTarifa(c, a, id, false), nue = await cargarTarifa(c, a, nuevaId, false);
    if ("error" in ant) return ant.error; if ("error" in nue) return nue.error;
    return { ok: true as const, anterior: ant.t, nueva: nue.t, clienteId: t.clienteId };
  });
}

export type EntradaCierre = { vigenteHastaExcl: string; motivo: string; clave: string };
/** Acorta la vigencia (fin exclusivo). No puede dejar fuera una fecha de servicio ya prizada, ni alargarla. */
export async function cerrarTarifa(pool: PoolInfra, a: ActorTarifas, id: number, e: EntradaCierre): Promise<ResultadoTarifa<{ tarifa: Tarifa; clienteId: number; repetido: boolean }>> {
  if (!entero(id)) return fallo("NO_ENCONTRADO", "Tarifa no encontrada.");
  if (!claveValida(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!motivoValido(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (!fechaIso(e.vigenteHastaExcl) || e.vigenteHastaExcl === FIN_ABIERTO) return fallo("VALIDACION", "La fecha de cierre no es válida.");
  const h = sha({ t: "CERRAR", i: id, h: e.vigenteHastaExcl });
  return operar(pool, a, PERFIL_TARIFAS, "CERRAR", e.clave, h, async (c) => {
    const cur = await cargarTarifa(c, a, id, true); if ("error" in cur) return cur.error;
    const t = cur.t;
    if (e.vigenteHastaExcl <= t.vigenteDesde) return fallo("VALIDACION", "La fecha de cierre debe ser posterior al inicio de la vigencia.");
    if (e.vigenteHastaExcl >= t.vigenteHastaExcl) return fallo("VALIDACION", "Cerrar solo acorta la vigencia; no se amplía.");
    const usada = await maxFechaUsada(c, a.empresaId, id);
    if (usada !== null && e.vigenteHastaExcl <= usada) return fallo("VIGENCIA_USADA", `Hay líneas de reporte con fecha de servicio hasta ${usada} calculadas con esta tarifa: el cierre debe ser posterior.`);
    await c.query("UPDATE rep_tarifas SET vigente_hasta_excl = ? WHERE empresa_id = ? AND id = ?", [e.vigenteHastaExcl, a.empresaId, id]);
    await historial(c, a, { tarifaId: id, accion: "CERRAR", clave: e.clave, detalle: { vigenteHastaExclAnterior: t.vigenteHastaExcl, vigenteHastaExclNueva: e.vigenteHastaExcl }, motivo: e.motivo.trim(), autorizadoPor: a.usuarioId });
    const n = await cargarTarifa(c, a, id, false); if ("error" in n) return n.error;
    return { ok: true as const, tarifa: n.t, clienteId: t.clienteId };
  });
}

// --- adopción controlada desde Programación -----------------------------------------------------------------------------------------------

export type EstadoOrigen = "ADOPTABLE" | "YA_ADOPTADA" | "CONFLICTO_TARIFA_EXISTENTE" | "CONFLICTO_ENTRE_ORIGENES" | "MONEDA_NO_SOPORTADA" | "MONEDA_NO_DETERMINADA" | "MONTO_INVALIDO" | "VIGENCIA_INVALIDA";
export type Origen = { origenId: number; rutaId: number; rutaCodigo: string; nombre: string; monto: string; moneda: string; desde: string; hasta: string | null; hastaExcl: string | null; huella: string };
export type RechazoAdopcion = { origenId: number; estado: EstadoOrigen; mensaje: string };
export type ItemPrevia = Origen & { estado: EstadoOrigen };

/** Huella de lo que Programación decía al previsualizar: si algo de esto cambia antes de adoptar, la previa está obsoleta. */
export const huellaOrigen = (o: Pick<Origen, "origenId" | "rutaId" | "monto" | "moneda" | "desde" | "hasta">) => sha({ i: o.origenId, r: o.rutaId, m: o.monto, mo: o.moneda, d: o.desde, h: o.hasta });
const MSG: Record<EstadoOrigen, string> = {
  ADOPTABLE: "Se puede adoptar.", YA_ADOPTADA: "Esta tarifa de Programación ya fue adoptada.", CONFLICTO_TARIFA_EXISTENTE: "Ya existe una tarifa de reportes vigente en ese rango para la misma ruta y tamaño.",
  CONFLICTO_ENTRE_ORIGENES: "Otra tarifa de Programación de la misma ruta (y tamaño) se traslapa con esta.", MONEDA_NO_SOPORTADA: "Solo se admite GTQ.", MONEDA_NO_DETERMINADA: "La tarifa de Programación no tiene moneda registrada: no se asume GTQ.", MONTO_INVALIDO: "El monto debe ser mayor que cero.", VIGENCIA_INVALIDA: "La vigencia no es válida.",
};

async function leerOrigenes(c: PoolConnection, a: ActorTarifas, clienteId: number, bloquear: boolean): Promise<{ origenes: Origen[]; truncado: boolean }> {
  const [r] = await c.query<RowDataPacket[]>(
    `SELECT t.id, t.ruta_id, r.codigo, t.nombre, CAST(t.monto AS CHAR) AS monto, t.moneda, DATE_FORMAT(t.vigente_desde,'%Y-%m-%d') AS desde, DATE_FORMAT(t.vigente_hasta,'%Y-%m-%d') AS hasta
       FROM tms_ruta_tarifas t JOIN tms_cliente_rutas r ON r.empresa_id = t.empresa_id AND r.id = t.ruta_id
      WHERE t.empresa_id = ? AND r.cliente_id = ? AND t.activa = 1 ORDER BY t.ruta_id, t.vigente_desde, t.id LIMIT ${MAX_ORIGENES_PREVIA + 1}${bloquear ? " LOCK IN SHARE MODE" : ""}`, [a.empresaId, clienteId]);
  const origenes = r.slice(0, MAX_ORIGENES_PREVIA).map((x): Origen => {
    const base = { origenId: Number(x.id), rutaId: Number(x.ruta_id), rutaCodigo: String(x.codigo ?? ""), nombre: String(x.nombre ?? ""), monto: String(x.monto), moneda: String(x.moneda ?? ""), desde: String(x.desde), hasta: x.hasta ? String(x.hasta) : null };
    const hastaExcl = base.hasta ? sumarDias(base.hasta, 1) : null;
    return { ...base, hastaExcl, huella: huellaOrigen(base) };
  });
  return { origenes, truncado: r.length > MAX_ORIGENES_PREVIA };
}

/** Evaluación pura de un origen para un tamaño dado. `otros` = los demás orígenes del mismo lote/ruta; `existentes` = tarifas de reportes del cliente. */
export function evaluarOrigen(o: Origen, tamano: string, ctx: { adoptados: ReadonlySet<number>; existentes: readonly { rutaId: number; tamano: string; modo: string; moneda: string; desde: string; hastaExcl: string }[]; otros: readonly Origen[] }): EstadoOrigen {
  if (ctx.adoptados.has(o.origenId)) return "YA_ADOPTADA";
  const mon = clasificarMoneda(o.moneda);
  if (mon.tipo === "NO_DETERMINADA") return "MONEDA_NO_DETERMINADA";
  if (mon.tipo === "OTRA") return "MONEDA_NO_SOPORTADA";
  if (!montoValido(o.monto)) return "MONTO_INVALIDO";
  const fin = o.hastaExcl ?? FIN_ABIERTO;
  if (!fechaIso(o.desde) || !fechaIso(fin) || fin <= o.desde) return "VIGENCIA_INVALIDA";
  if (ctx.existentes.some((x) => x.rutaId === o.rutaId && x.tamano === tamano && x.modo === "FIJA" && x.moneda === "GTQ" && x.desde < fin && x.hastaExcl > o.desde)) return "CONFLICTO_TARIFA_EXISTENTE";
  if (ctx.otros.some((x) => x.origenId !== o.origenId && x.rutaId === o.rutaId && (x.hastaExcl ?? FIN_ABIERTO) > o.desde && fin > x.desde && !ctx.adoptados.has(x.origenId))) return "CONFLICTO_ENTRE_ORIGENES";
  return "ADOPTABLE";
}

async function contextoAdopcion(c: PoolConnection, a: ActorTarifas, clienteId: number) {
  const [ad] = await c.query<RowDataPacket[]>("SELECT origen_id FROM rep_tarifa_adopciones WHERE empresa_id = ? AND origen_tabla = 'TMS_RUTA_TARIFAS'", [a.empresaId]);
  const [ex] = await c.query<RowDataPacket[]>("SELECT ruta_id, tamano_codigo, modo, moneda, DATE_FORMAT(vigente_desde,'%Y-%m-%d') AS desde, DATE_FORMAT(vigente_hasta_excl,'%Y-%m-%d') AS hasta FROM rep_tarifas WHERE empresa_id = ? AND cliente_tms_id = ?", [a.empresaId, clienteId]);
  return { adoptados: new Set(ad.map((x) => Number(x.origen_id))), existentes: ex.map((x) => ({ rutaId: Number(x.ruta_id), tamano: String(x.tamano_codigo), modo: String(x.modo), moneda: String(x.moneda), desde: String(x.desde), hastaExcl: String(x.hasta) })) };
}

/** Vista previa de lo que se podría adoptar de Programación. SOLO LECTURA: no escribe nada y nunca adopta. El tamaño se decide al adoptar (aquí se evalúa con tamaño vacío). */
export async function previaAdopcion(pool: PoolInfra, a: ActorTarifas, clienteId: number): Promise<ResultadoTarifa<{ items: ItemPrevia[]; truncado: boolean }>> {
  if (!entero(clienteId)) return fallo("VALIDACION", "Cliente no válido.");
  return lectura<ResultadoTarifa<{ items: ItemPrevia[]; truncado: boolean }>>(pool, () => NO_DISP(), async (c) => {
    const nd = await sondear(c, PERFIL_ADOPCION); if (nd) return nd;
    if (!(await clienteAutorizado(c, a, clienteId))) return NO_ENC_CLIENTE();
    const { origenes, truncado } = await leerOrigenes(c, a, clienteId, false);
    const ctx = await contextoAdopcion(c, a, clienteId);
    return { ok: true as const, truncado, items: origenes.map((o) => ({ ...o, estado: evaluarOrigen(o, "", { ...ctx, otros: origenes }) })) };
  });
}

export type ItemAdopcion = { origenId: number; tamano: string; huella: string };
export type EntradaAdopcion = { clienteId: number; items: ItemAdopcion[]; motivo: string; clave: string };
/** Adopción explícita, todo o nada. Relee Programación bajo bloqueo de lectura y exige que coincida con lo previsualizado. `autorizado_por` = el actor (nivel `adoptar_tarifas`). */
export async function adoptarTarifas(pool: PoolInfra, a: ActorTarifas, e: EntradaAdopcion): Promise<ResultadoTarifa<{ adoptadas: { origenId: number; tarifaId: number }[]; clienteId: number; repetido: boolean }>> {
  if (!claveValida(e.clave)) return fallo("VALIDACION", "La clave de operación no es válida (8–64 caracteres).");
  if (!motivoValido(e.motivo)) return fallo("VALIDACION", "El motivo es obligatorio (mínimo 5 caracteres).");
  if (!entero(e.clienteId)) return fallo("VALIDACION", "Cliente no válido.");
  if (!Array.isArray(e.items) || e.items.length === 0 || e.items.length > MAX_ITEMS_ADOPCION) return fallo("VALIDACION", `Indica entre 1 y ${MAX_ITEMS_ADOPCION} tarifas a adoptar.`);
  const vistos = new Set<number>();
  for (const it of e.items) {
    if (!it || !entero(it.origenId) || typeof it.tamano !== "string" || (it.tamano !== "" && !TAMANO.test(it.tamano)) || typeof it.huella !== "string" || !HUELLA.test(it.huella)) return fallo("VALIDACION", "Algún ítem no es válido.");
    if (vistos.has(it.origenId)) return fallo("VALIDACION", "Hay ítems repetidos.");
    vistos.add(it.origenId);
  }
  const h = sha({ t: "ADOPTAR", c: e.clienteId, i: [...e.items].sort((x, y) => x.origenId - y.origenId).map((x) => [x.origenId, x.tamano, x.huella]) });
  return operar(pool, a, PERFIL_ADOPCION, "ADOPTAR", e.clave, h, async (c) => {
    if (!(await clienteAutorizado(c, a, e.clienteId))) return NO_ENC_CLIENTE();
    const { origenes } = await leerOrigenes(c, a, e.clienteId, true);
    const porId = new Map(origenes.map((o) => [o.origenId, o]));
    for (const it of e.items) {
      const o = porId.get(it.origenId);
      if (!o) return fallo("NO_ENCONTRADO", "Una tarifa de Programación ya no existe, no está activa o no es de ese cliente.");
      if (o.huella !== it.huella) return fallo("PREVIA_OBSOLETA", "Programación cambió desde la vista previa: vuelve a previsualizar antes de adoptar.");
    }
    const ctx = await contextoAdopcion(c, a, e.clienteId);
    const seleccion = e.items.map((it) => ({ it, o: porId.get(it.origenId) as Origen }));
    // Entre sí, los ítems seleccionados no deben traslaparse en la misma ruta y tamaño (los NO seleccionados de otra variante no cuentan).
    const rechazos: RechazoAdopcion[] = [];
    for (const { it, o } of seleccion) {
      let estado = evaluarOrigen(o, it.tamano, { ...ctx, otros: [] });
      if (estado === "ADOPTABLE" && seleccion.some((s) => s.o.origenId !== o.origenId && s.o.rutaId === o.rutaId && s.it.tamano === it.tamano && (s.o.hastaExcl ?? FIN_ABIERTO) > o.desde && (o.hastaExcl ?? FIN_ABIERTO) > s.o.desde)) estado = "CONFLICTO_ENTRE_ORIGENES";
      if (estado !== "ADOPTABLE") rechazos.push({ origenId: o.origenId, estado, mensaje: MSG[estado] });
    }
    if (rechazos.length > 0) return fallo("ADOPCION_RECHAZADA", "No se adoptó ninguna tarifa: hay ítems que no se pueden adoptar.", { rechazos });
    const adoptadas: { origenId: number; tarifaId: number }[] = [];
    const mot = e.motivo.trim();
    for (const { it, o } of seleccion) {
      const [ins] = await c.query<ResultSetHeader>("INSERT INTO rep_tarifas (empresa_id, cliente_tms_id, ruta_id, tamano_codigo, modo, monto, moneda, vigente_desde, vigente_hasta_excl, motivo, creado_por) VALUES (?,?,?,?,'FIJA',?,'GTQ',?,?,?,?)",
        [a.empresaId, e.clienteId, o.rutaId, it.tamano, o.monto, o.desde, o.hastaExcl ?? FIN_ABIERTO, `Adoptada de Programación: ${mot}`.slice(0, 300), a.usuarioId]);
      const tarifaId = Number(ins.insertId);
      await c.query("INSERT INTO rep_tarifa_adopciones (empresa_id, tarifa_id, operacion_clave, origen_tabla, origen_id, origen_ruta_id, origen_monto, origen_moneda, origen_vigente_desde, origen_vigente_hasta, tamano_asignado, motivo, usuario_id, autorizado_por) VALUES (?,?,?,'TMS_RUTA_TARIFAS',?,?,?,?,?,?,?,?,?,?)",
        [a.empresaId, tarifaId, e.clave, o.origenId, o.rutaId, o.monto, o.moneda, o.desde, o.hasta, it.tamano, mot, a.usuarioId, a.usuarioId]);
      await historial(c, a, { tarifaId, accion: "ADOPTAR", clave: e.clave, detalle: { origenId: o.origenId, rutaId: o.rutaId, monto: canon(o.monto), vigenteDesde: o.desde, vigenteHastaExcl: o.hastaExcl ?? FIN_ABIERTO, tamano: it.tamano }, motivo: mot, autorizadoPor: a.usuarioId });
      adoptadas.push({ origenId: o.origenId, tarifaId });
    }
    return { ok: true as const, adoptadas, clienteId: e.clienteId };
  });
}

