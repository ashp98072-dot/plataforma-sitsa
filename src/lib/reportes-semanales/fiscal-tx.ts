import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { laboratorioVerificado } from "./autorizacion";
import { esEsquemaIncompleto } from "./infra-servicio";

/**
 * REP-SEM-08 (F6) — PUERTO FISCAL TRANSACCIONAL. Lo consume el servicio de aprobación DENTRO de su transacción (con el reporte ya bloqueado), de modo que una revocación concurrente
 * se serializa con la operación y la autorización se evalúa sobre el estado confirmado en ese instante. Es el lado «consumidor» del protocolo transaccional compartido con Milenium:
 *
 *   - `autorizadoTx(c, empresa, entidad, usuario)` tiene la MISMA firma y semántica que `autorizacionFiscalLabTx` de Codex (el llamador mantiene la transacción abierta hasta terminar la
 *     operación protegida; el proveedor real debe bloquear la fila de autorización para que la revocación espere). Un proveedor real solo debe implementar esta interfaz.
 *   - `entidadAcreditadaTx`: la entidad fiscal está acreditada/activa. `atribucionViajesTx`: entidad fiscal atribuida a cada viaje (null = sin atribución). Estos dos contratos son una
 *     PROPUESTA de este lado hasta revisar los contratos publicados de Codex (atribución fiscal de viajes); no duplican su mecanismo: solo lo consultan.
 *
 * Falla CERRADO: cualquier error, esquema ausente o respuesta ambigua equivale a denegar / sin atribución. Producción usa `proveedorFiscalBloqueado` (NO_INTEGRADO) hasta que exista la integración
 * real. La implementación sintética solo se resuelve en un laboratorio verificado (misma prueba de identidad de base que el puerto de autorización).
 */
export type AccionPuerto = "consulta" | "gestion" | "aprobacion";
/** Lo que Reportes pide al helper transaccional compartido (Milenium `conTransaccionFiscal`): viajes (ya conocidos) y cabecera de reporte; el proveedor abre, bloquea en el orden común y confirma. */
export type SolicitudTxFiscal = { empresaId: number; usuarioId: number; accion: AccionPuerto; entidadId?: number; viajes: readonly number[]; reporteId?: number };
export interface ProveedorFiscalTx {
  /** false ⇒ el proveedor real aún no existe: todo se deniega con motivo NO_INTEGRADO. */
  readonly integrado: boolean;
  /** `accion` (opcional) concreta el permiso fiscal exigido (consulta/gestión/aprobación); por defecto el del proveedor. */
  autorizadoTx(c: PoolConnection, empresaId: number, entidadId: number, usuarioId: number, accion?: AccionPuerto): Promise<boolean>;
  entidadAcreditadaTx(c: PoolConnection, empresaId: number, entidadId: number): Promise<boolean>;
  atribucionViajesTx(c: PoolConnection, empresaId: number, planIds: readonly number[]): Promise<Map<number, number | null>>;
  /**
   * Contrato de Milenium (MIL-FISCAL-ESTADO-BLOQUEO): bloquea `cont_fiscal_estado_reportes` de la empresa (`bloquearEstadoReportesFiscalTx`) DESPUÉS de la autorización viva y ANTES de los viajes, y lo mantiene hasta
   * el final de la transacción. Reportes solo opera con `HABILITADO`; `DESHABILITADO` y `NO_VERIFICABLE` (fila ausente, valor inválido, esquema incompleto) fallan cerrados. OBLIGATORIO: un proveedor sin esta capacidad no puede operar Reportes.
   */
  /**
   * OPCIONAL. Ejecuta `fn` DENTRO de la transacción del helper compartido de Milenium (una sola conexión, sin anidar ni abrir otra): autorización viva → estado del módulo → viajes ↑ id → vínculos → cabecera → ...
   * Lanza `DenegacionFiscal` si la autorización o la cabecera no están disponibles. Sin esta capacidad, Reportes usa su propia transacción con los mismos pasos en el mismo orden (laboratorio/pruebas).
   */
  conTransaccion?<T>(s: SolicitudTxFiscal, fn: (c: PoolConnection) => Promise<T>): Promise<T>;
  estadoModuloTx(c: PoolConnection, empresaId: number): Promise<"HABILITADO" | "DESHABILITADO" | "NO_VERIFICABLE">;
}

/** Producción: deniega siempre y no atribuye nada. */
export const proveedorFiscalBloqueado: ProveedorFiscalTx = {
  integrado: false,
  async autorizadoTx() { return false; },
  async entidadAcreditadaTx() { return false; },
  async estadoModuloTx() { return "NO_VERIFICABLE" as const; },
  async atribucionViajesTx(_c, _e, planIds) { return new Map(planIds.map((p) => [p, null] as [number, number | null])); },
};

/** Proveedor en memoria para pruebas unitarias (sin base). `revocar` afecta a las siguientes consultas. */
export function crearProveedorFiscalMemoria(init: { autorizaciones: { empresaId: number; entidadId: number; usuarioId: number }[]; acreditadas: { empresaId: number; entidadId: number }[]; atribucion: { empresaId: number; planId: number; entidadId: number | null }[] }): ProveedorFiscalTx & { revocar(empresaId: number, entidadId: number, usuarioId: number): void; desacreditar(empresaId: number, entidadId: number): void; atribuir(empresaId: number, planId: number, entidadId: number | null): void } {
  const aut = new Set(init.autorizaciones.map((a) => `${a.empresaId}:${a.entidadId}:${a.usuarioId}`));
  const acr = new Set(init.acreditadas.map((a) => `${a.empresaId}:${a.entidadId}`));
  const atr = new Map(init.atribucion.map((a) => [`${a.empresaId}:${a.planId}`, a.entidadId] as [string, number | null]));
  return {
    integrado: true,
    async autorizadoTx(_c, e, ent, u) { return aut.has(`${e}:${ent}:${u}`); },
    async entidadAcreditadaTx(_c, e, ent) { return acr.has(`${e}:${ent}`); },
    async estadoModuloTx() { return "HABILITADO" as const; },
    async atribucionViajesTx(_c, e, ids) { return new Map(ids.map((p) => [p, atr.get(`${e}:${p}`) ?? null] as [number, number | null])); },
    revocar(e, ent, u) { aut.delete(`${e}:${ent}:${u}`); },
    desacreditar(e, ent) { acr.delete(`${e}:${ent}`); },
    atribuir(e, p, ent) { atr.set(`${e}:${p}`, ent); },
  };
}

/**
 * Proveedor sintético CON BASE (solo bases desechables): tablas `rep_lab_fiscal_*` creadas por el arnés. La autorización bloquea su fila (`FOR UPDATE`) como el laboratorio de Codex, así que
 * una revocación en otra transacción espera a que termine la operación (o la operación ve la revocación ya confirmada). Cualquier error de esquema ⇒ denegar.
 */
export const proveedorFiscalSinteticoBd: ProveedorFiscalTx = {
  integrado: true,
  async autorizadoTx(c, e, ent, u) {
    try {
      const [r] = await c.query<RowDataPacket[]>("SELECT vigente FROM rep_lab_fiscal_autorizacion WHERE empresa_id = ? AND entidad_id = ? AND usuario_id = ? FOR UPDATE", [e, ent, u]);
      return r.length === 1 && Number(r[0].vigente) === 1;
    } catch (err) { if (esEsquemaIncompleto(err)) return false; throw err; }
  },
  async entidadAcreditadaTx(c, e, ent) {
    try {
      const [r] = await c.query<RowDataPacket[]>("SELECT acreditada FROM rep_lab_fiscal_entidad WHERE empresa_id = ? AND entidad_id = ? LOCK IN SHARE MODE", [e, ent]);
      return r.length === 1 && Number(r[0].acreditada) === 1;
    } catch (err) { if (esEsquemaIncompleto(err)) return false; throw err; }
  },
  async estadoModuloTx() { return "HABILITADO" as const; },   // laboratorio sintético: el estado real lo gobierna `cont_fiscal_estado_reportes` en la integración con Milenium
  async atribucionViajesTx(c, e, ids) {
    const out = new Map(ids.map((p) => [p, null] as [number, number | null]));
    if (ids.length === 0) return out;
    try {
      const [r] = await c.query<RowDataPacket[]>(`SELECT plan_id, entidad_id FROM rep_lab_fiscal_atribucion WHERE empresa_id = ? AND plan_id IN (${ids.map(() => "?").join(",")}) LOCK IN SHARE MODE`, [e, ...ids]);
      for (const x of r) out.set(Number(x.plan_id), x.entidad_id === null ? null : Number(x.entidad_id));
    } catch (err) { if (!esEsquemaIncompleto(err)) throw err; }
    return out;
  },
};

let proveedorPrueba: ProveedorFiscalTx | null = null;
/** Solo pruebas (NODE_ENV=test). */
export function fijarProveedorFiscalParaPruebas(p: ProveedorFiscalTx | null): void {
  if (process.env.NODE_ENV !== "test") throw new Error("fijarProveedorFiscalParaPruebas solo existe en pruebas.");
  proveedorPrueba = p;
}

/** Producción ⇒ bloqueado. El sintético con base SOLO en un laboratorio verificado (bandera + base del arnés + token coincidente con la tabla marcador + NODE_ENV≠production). */
export async function resolverProveedorFiscal(): Promise<ProveedorFiscalTx> {
  if (proveedorPrueba) return proveedorPrueba;
  return (await laboratorioVerificado()) ? proveedorFiscalSinteticoBd : proveedorFiscalBloqueado;
}
