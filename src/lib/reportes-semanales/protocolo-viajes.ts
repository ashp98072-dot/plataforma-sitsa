import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { PoolConnection as PC } from "mysql2/promise";
import type { AccionPuerto, ProveedorFiscalTx } from "./fiscal-tx";
import { esEsquemaIncompleto, type PoolInfra } from "./infra-servicio";
import { sondeoPrevio } from "./modelo-requerido";

/**
 * REP-SEM-08 — pasos del PROTOCOLO COMÚN de bloqueo con Milenium (MIL-CONT-07A) que Reportes aplica en TODAS sus operaciones de escritura:
 * (1) viajes `FOR UPDATE` en orden ascendente de id, ANTES de cualquier cabecera; (2) cabecera; (3) revalidar los candidatos leídos sin bloqueo; (4) validar bajo ese mismo bloqueo la
 * atribución fiscal vigente del viaje contra la entidad fiscal del reporte. Este módulo NO es un proveedor fiscal ni un helper transaccional alterno: solo ordena los bloqueos de Programación
 * y consulta el puerto `ProveedorFiscalTx` (en integración, respaldado por `conTransaccionFiscal` y `entidad_fiscal_id` de Milenium). Es el punto de enchufe del helper compartido.
 */

/** Los candidatos leídos sin bloqueo cambiaron antes de bloquear la cabecera: rollback y reintento acotado (el llamador decide). */
export class ReintentoProtocolo extends Error {}

const unicosOrdenados = (ids: readonly number[]) => [...new Set(ids)].sort((a, b) => a - b);

/**
 * Paso 2 del orden de Milenium (tras la autorización viva, antes de los viajes): bloquea el estado del módulo Reportes de la empresa y lo retiene hasta el commit/rollback. Devuelve un mensaje si Reportes NO
 * está `HABILITADO` de forma verificable (el llamador debe abandonar la operación con su código de «no disponible»); `null` si puede continuar. Sin proveedor fiscal falla CERRADO (no hay camino económico sin proveedor).
 */
export async function motivoEstadoModulo(c: PoolConnection, fiscal: ProveedorFiscalTx | undefined, empresaId: number): Promise<string | null> {
  if (!fiscal) return "No hay proveedor fiscal: Reportes no opera sin él (falla cerrada).";
  let estado: "HABILITADO" | "DESHABILITADO" | "NO_VERIFICABLE";
  try { estado = await fiscal.estadoModuloTx(c, empresaId); } catch { estado = "NO_VERIFICABLE"; }
  if (estado === "HABILITADO") return null;
  return estado === "DESHABILITADO" ? "El módulo de reportes semanales no está habilitado para esta empresa." : "No se pudo verificar el estado del módulo de reportes semanales: no se opera.";
}

/** Bloquea `tms_planes_viaje` FOR UPDATE por id ascendente. Un viaje inexistente simplemente no se bloquea (la elegibilidad lo rechazará). */
export async function bloquearViajes(c: PoolConnection, empresaId: number, planIds: readonly number[]): Promise<void> {
  const ids = unicosOrdenados(planIds);
  if (ids.length === 0) return;
  await c.query(`SELECT id FROM tms_planes_viaje WHERE empresa_id = ? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, ...ids]);
}

/** Viajes de las líneas vigentes del reporte (candidatos, SIN bloqueo): ordenados y únicos. `lineaIds` restringe a esas líneas. */
export async function planesVigentesDeReporte(c: PoolConnection, empresaId: number, reporteId: number, lineaIds?: readonly number[]): Promise<number[]> {
  const filtro = lineaIds && lineaIds.length > 0 ? ` AND id IN (${lineaIds.map(() => "?").join(",")})` : "";
  const [r] = await c.query<RowDataPacket[]>(`SELECT plan_id FROM rep_reporte_lineas WHERE empresa_id = ? AND reporte_id = ? AND vigente = 1${filtro}`, [empresaId, reporteId, ...(lineaIds ?? [])]);
  return unicosOrdenados(r.map((x) => Number(x.plan_id)));
}

export type RechazoAtribucion = { planId: number; codigo: "ATRIBUCION_PENDIENTE" | "ENTIDAD_INCOMPATIBLE" | "PROVEEDOR_FISCAL_AUSENTE"; mensaje: string };

/**
 * Con los viajes YA bloqueados: la atribución fiscal vigente de cada viaje debe existir y coincidir con la entidad fiscal del reporte. Sin atribución ⇒ no elegible para procesos económicos
 * (nunca se infiere de empresa o cliente). `fiscal` ausente ⇒ FALLA CERRADO (ausente ⇒ rechaza todo; en producción el proveedor es el bloqueado).
 */
export async function rechazosDeAtribucion(c: PoolConnection, fiscal: ProveedorFiscalTx | undefined, e: { empresaId: number; entidadId: number; planIds: readonly number[] }): Promise<RechazoAtribucion[]> {
  const ids = unicosOrdenados(e.planIds);
  if (ids.length === 0) return [];
  // Sin proveedor NO hay comprobación posible: se rechaza todo viaje (nunca se omite la atribución).
  if (!fiscal) return ids.map((planId) => ({ planId, codigo: "PROVEEDOR_FISCAL_AUSENTE" as const, mensaje: "No hay proveedor fiscal: no se puede acreditar la atribución del viaje." }));
  const atribucion = await fiscal.atribucionViajesTx(c, e.empresaId, ids);
  const out: RechazoAtribucion[] = [];
  for (const id of ids) {
    const x = atribucion.get(id) ?? null;
    if (x === null) out.push({ planId: id, codigo: "ATRIBUCION_PENDIENTE", mensaje: "El viaje no tiene atribución fiscal vigente: no es elegible para procesos económicos." });
    else if (x !== e.entidadId) out.push({ planId: id, codigo: "ENTIDAD_INCOMPATIBLE", mensaje: "El viaje está atribuido a otra entidad fiscal distinta de la del reporte." });
  }
  return out;
}

/** Revalida, ya con la cabecera bloqueada, que los viajes candidatos siguen siendo exactamente los de las líneas vigentes; si no, el llamador reinicia con el conjunto completo. */
export async function revalidarConjunto(c: PoolConnection, empresaId: number, reporteId: number, candidatos: readonly number[], lineaIds?: readonly number[]): Promise<void> {
  const reales = await planesVigentesDeReporte(c, empresaId, reporteId, lineaIds);
  if (reales.length !== candidatos.length || reales.some((x, i) => x !== candidatos[i])) throw new ReintentoProtocolo();
}

/** La autorización fiscal viva, la cabecera o el estado del módulo no permiten operar (lo lanza el proveedor desde su transacción compartida). */
export class DenegacionFiscal extends Error { constructor(mensaje: string, readonly porEstado = false) { super(mensaje); } }

/**
 * REP-SEM-09 — punto único de enchufe del helper transaccional compartido (Milenium `conTransaccionFiscal`). Si el proveedor ofrece `conTransaccion`, la operación corre dentro de ESA transacción (una conexión,
 * sin anidar ni abrir otra; el helper bloquea autorización → estado → viajes → vínculos → cabecera y confirma). Los viajes candidatos se leen ANTES, sin transacción y con la conexión liberada; el cuerpo
 * revalida bajo bloqueo y lanza `ReintentoProtocolo` si cambiaron. Sin la capacidad (o sin viajes que bloquear) se usa la transacción propia, que ejecuta los mismos pasos en el mismo orden.
 */
export async function viaFiscal<T>(
  pool: PoolInfra, a: { usuarioId: number; empresaId: number; fiscal?: ProveedorFiscalTx },
  plan: { accion: AccionPuerto; entidadId?: number; viajes: readonly number[] | (() => Promise<number[]>); reporteId?: number },
  local: (cuerpo: (c: PoolConnection) => Promise<T>) => Promise<T>, res: { noDisp: () => T; denegado?: () => T; /** El sondeo del modelo del llamador; se ejecuta ANTES de la transacción compartida con una conexión propia. */ sondeo: (c: PoolConnection) => Promise<T | null> }, cuerpo: (c: PoolConnection) => Promise<T>,
): Promise<T> {
  const f = a.fiscal; const conTx = f?.conTransaccion?.bind(f);
  if (!conTx) return local(cuerpo);
  let viajes: readonly number[];
  if (typeof plan.viajes === "function") viajes = await plan.viajes(); else viajes = plan.viajes;
  if (viajes.length === 0) return local(cuerpo);
  const c0 = await pool.getConnection(); let nd: T | null;
  try { nd = await res.sondeo(c0); } catch (e) { if (esEsquemaIncompleto(e)) return res.noDisp(); throw e; } finally { c0.release(); }
  if (nd) return nd;
  try {
    return await sondeoPrevio.run(true, () => conTx({ empresaId: a.empresaId, usuarioId: a.usuarioId, accion: plan.accion, entidadId: plan.entidadId, viajes, reporteId: plan.reporteId }, cuerpo as (c: PC) => Promise<T>));
  } catch (e) {
    if (esEsquemaIncompleto(e)) return res.noDisp();
    if (e instanceof DenegacionFiscal) return (e.porEstado ? res.noDisp : (res.denegado ?? res.noDisp))();
    throw e;
  }
}

/** Lectura previa de los viajes de las líneas vigentes: conexión propia, sin transacción abierta y liberada antes de iniciar la operación. */
export async function candidatosDeReporte(pool: PoolInfra, empresaId: number, reporteId: number, lineaIds?: readonly number[]): Promise<number[]> {
  const c = await pool.getConnection();
  try { return await planesVigentesDeReporte(c, empresaId, reporteId, lineaIds); } finally { c.release(); }
}
