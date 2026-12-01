import type { RowDataPacket } from 'mysql2/promise';
import { labDemoGate } from '../lab-demo/gate';
import { homologationGate } from '../homologation/gate';
import { leerIndicadorRestauracion, type FsIndicador } from './indicador-restauracion';

// PRICESMART-CIERRE-02 — COMPUERTA de la OPERACIÓN INTERNA de Operaciones sobre datos de PriceSmart (bandeja, «Reconocer», resolución de cancelaciones).
// Diseño: docs/integraciones/pricesmart/PRICESMART-CIERRE-02-DISENO.md (decisiones O-1 y O-2 aprobadas por el propietario el 2026-12-01).
//  · NO autoriza por la existencia de tablas: exige un MODO ÚNICO verificado (laboratorio local `labDemoGate` O sandbox de homologación `homologationGate`, que ya rechaza
//    cualquier variable `PRICESMART_LAB_*`), NUNCA producción, y que la base a la que realmente apunta el pool sea el sandbox declarado (`novalvion_environment`).
//    Las tablas ausentes solo CIERRAN (segunda barrera).
//  · O-1: no consulta el modo del runtime ni el interruptor. Reconocer/resolver es trabajo INTERNO sobre lo YA recibido: no acepta órdenes, no despacha ni comunica nada
//    hacia fuera. En un sandbox verificado sigue disponible con el runtime DISABLED o el interruptor OFF.
//  · Escrituras en homologación: además, un INDICADOR POSITIVO de root (`indicador-restauracion.ts`) que diga `LIBRE`. La ausencia de una marca NO prueba nada: sin indicador,
//    con otro propietario, permisos abiertos, enlaces, formato distinto o `EN_CURSO`, la escritura se BLOQUEA. La generación se vuelve a comprobar justo antes de confirmar.
//    Con el instalador actual (que aún no publica el indicador) las escrituras quedan bloqueadas en el host: es el comportamiento seguro hasta autorizar su publicación.
//  · No lee secretos ni devuelve valores del entorno: solo motivos acotados.
export type ModoOperacion = 'LAB' | 'HOMOLOGACION';
export type MotivoCierre = 'ENTORNO_NO_VERIFICADO' | 'MODO_AMBIGUO' | 'PRODUCCION' | 'IDENTIDAD_BD' | 'SIN_TABLAS' | 'ESCRITURA_BLOQUEADA';
/** `generacion`: en escrituras de HOMOLOGACIÓN, la generación del indicador LIBRE comprobada al entrar (se vuelve a exigir antes de confirmar). */
export type EntornoOperacion = { ok: true; modo: ModoOperacion; sandboxId: string; generacion?: number } | { ok: false; motivo: MotivoCierre };

/** G1 + G2 (puro): modo único y nunca producción. */
export function evaluarEntornoOperacion(env: Record<string, string | undefined>): EntornoOperacion {
  const declaraProduccion = [env.NOVALVION_ENV, env.PRICESMART_RUNTIME_ENVIRONMENT].some((v) => v !== undefined && v !== '' && v !== 'sandbox');
  if (declaraProduccion) return { ok: false, motivo: 'PRODUCCION' };
  const lab = labDemoGate(env).ok; const homologacion = homologationGate(env).ok;
  // Un proceso con identidad de HOMOLOGACIÓN (sandbox `homolog-*` o base `sandbox_api02_homolog_*`) no puede operar como laboratorio aunque alguien le añada las banderas del
  // laboratorio: el modo LAB omite la comprobación de la marca de restauración. El laboratorio desechable nunca usa esos nombres (`sandbox_api02_<hex>`, `api06a-*`).
  const identidadHomologacion = /^homolog-/.test(env.SANDBOX_ID ?? '') || /^sandbox_api02_homolog_/.test(env.DB_NAME ?? '') || /^sandbox_api02_homolog_/.test(env.DB_USER ?? '');
  if ((lab && homologacion) || (lab && identidadHomologacion)) return { ok: false, motivo: 'MODO_AMBIGUO' };
  if (!lab && !homologacion) return { ok: false, motivo: 'ENTORNO_NO_VERIFICADO' };
  const sandboxId = String(env.SANDBOX_ID ?? '');
  if (!sandboxId) return { ok: false, motivo: 'ENTORNO_NO_VERIFICADO' };
  return { ok: true, modo: lab ? 'LAB' : 'HOMOLOGACION', sandboxId };
}

type PoolLectura = { query: <T extends RowDataPacket[]>(sql: string) => Promise<[T, unknown]> };
/** G3: el pool es un pool sandbox verificado y la base a la que apunta declara el MISMO sandbox y la misma base que el proceso. */
export async function identidadBdVerificada(pool: PoolLectura, env: Record<string, string | undefined>, esPoolVerificado: (p: object) => boolean): Promise<boolean> {
  if (!esPoolVerificado(pool)) return false;
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT DATABASE() AS db, environment, sandbox_id FROM novalvion_environment WHERE id = 1');
    return rows.length === 1 && rows[0].db === env.DB_NAME && rows[0].environment === 'sandbox' && rows[0].sandbox_id === env.SANDBOX_ID;
  } catch { return false; }
}

export type DependenciasCompuerta = { pool: PoolLectura; esPoolVerificado: (p: object) => boolean; fs?: FsIndicador };
/**
 * Compuerta completa, evaluada en CADA solicitud (sin caché): G1–G3 para leer; además G5 (indicador LIBRE de root) para escribir en homologación.
 * En el laboratorio local (sin instalador) G5 no aplica: ese modo solo existe con las banderas y la clave del laboratorio desechable.
 */
export async function compuertaOperacion(acceso: 'LECTURA' | 'ESCRITURA', env: Record<string, string | undefined>, deps: DependenciasCompuerta): Promise<EntornoOperacion> {
  const entorno = evaluarEntornoOperacion(env);
  if (!entorno.ok) return entorno;
  if (!(await identidadBdVerificada(deps.pool, env, deps.esPoolVerificado))) return { ok: false, motivo: 'IDENTIDAD_BD' };
  if (acceso === 'ESCRITURA' && entorno.modo === 'HOMOLOGACION') {
    const i = leerIndicadorRestauracion(deps.fs);
    if (i.estado !== 'LIBRE') return { ok: false, motivo: 'ESCRITURA_BLOQUEADA' };
    return { ...entorno, generacion: i.generacion };
  }
  return entorno;
}

/** Texto de contexto para la auditoría: distingue la evidencia del laboratorio de la de homologación. */
export const contextoAuditoria = (e: { modo: ModoOperacion; sandboxId: string }) => `[PriceSmart ${e.modo === 'LAB' ? 'laboratorio' : 'homologación'} · ${e.sandboxId.slice(0, 48)}]`;

/** Tablas de PriceSmart ausentes o base inexistente → cerrado sin error visible (segunda barrera, nunca autorización). */
export const esSinTablas = (e: unknown) => ['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'].includes(String((e as { code?: string })?.code ?? ''));
