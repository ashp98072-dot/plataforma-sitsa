import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoTes } from "./nucleo";

/**
 * CIERRE POST-UAT-03 · Bloque 1 — Sincronización automática CxC↔Tesorería de las devoluciones de anticipo.
 *
 * El estado de la devolución en CxC se DERIVA de la evidencia persistida de Tesorería (estado del desembolso, conciliación vigente y eventos contables de emisión/reverso)
 * y se actualiza DENTRO de la transacción del hecho de Tesorería que lo provoca (emisión, anulación, conciliación, desconciliación). Reglas:
 *  - No crea asientos ni movimientos bancarios: solo cambia el estado de la devolución e inserta su historial (con el usuario que actuó y un motivo explícito).
 *  - Idempotente: la transición es condicional (`WHERE estado=?`); repetirla no hace nada ni duplica historial.
 *  - Nunca se invoca desde consultas GET.
 *  - Una devolución sin evidencia contable suficiente NO cambia de estado (el caso se deja visible, no se «arregla»).
 *  - ORDEN CANÓNICO ÚNICO de bloqueos (CxC y Tesorería): empresa/entidad → anticipo → devolución → (cuenta bancaria) → desembolso. Los puntos de entrada de Tesorería llaman a
 *    `prebloquearCadenaDevolucionTx` ANTES de bloquear cuenta/desembolso, de modo que ningún flujo toma desembolso → devolución. Las rutas de CxC re-leen la devolución con FOR UPDATE antes de actualizarla.
 */
export type CambioDevolucion = { devolucionId: number; de: string; a: string };
const ORIGEN = "CXC_DEVOLUCION_ANTICIPO";
const sinTabla = (e: unknown) => (e as { code?: string })?.code === "ER_NO_SUCH_TABLE" || (e as { code?: string })?.code === "ER_BAD_FIELD_ERROR";

async function transicionar(c: PoolConnection, a: AmbitoTes, usuarioId: number, id: number, de: string, a2: string, motivo: string): Promise<boolean> {
  const [r] = await c.query<RowDataPacket[]>("SELECT estado, version FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, id]);
  if (!r.length || r[0].estado !== de) return false;
  const version = Number(r[0].version) + 1;
  await c.execute("UPDATE fact_anticipo_devolucion_lab SET estado=?, version=? WHERE empresa_id=? AND entidad_id=? AND id=? AND estado=?", [a2, version, a.empresaId, a.entidadId, id, de]);
  await c.execute("INSERT INTO fact_anticipo_devolucion_historial_lab(empresa_id,entidad_id,devolucion_id,version,estado,usuario_id,motivo) VALUES(?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, id, version, a2, usuarioId, motivo]);
  return true;
}

/** Deriva y aplica el estado de la devolución de anticipo ligada al desembolso (si la hay). Devuelve los cambios hechos (vacío si no hay devolución o ya está al día). */
export async function sincronizarDevolucionDeDesembolsoTx(c: PoolConnection, a: AmbitoTes, usuarioId: number, desembolsoId: number, causa: string, motivoExacto?: string): Promise<CambioDevolucion[]> {
  // FASE 1 (solo lecturas, con el desembolso bloqueado): la ausencia de tablas (esquemas parciales, p. ej. solo Tesorería) significa «no hay devolución que sincronizar».
  let plan: Plan | null;
  try { plan = await planificar(c, a, desembolsoId, causa, motivoExacto); } catch (e) { if (sinTabla(e)) return []; throw e; }
  if (!plan) return [];
  // FASE 2 (escrituras): cualquier error —incluida una excepción de esquema— se PROPAGA y revierte la transacción completa; nunca se ignora tras modificar un estado sin su historial.
  const cambios: CambioDevolucion[] = [];
  for (const [de, hacia] of plan.pasos) if (await transicionar(c, a, usuarioId, plan.id, de, hacia, plan.motivo)) cambios.push({ devolucionId: plan.id, de, a: hacia });
  return cambios;
}
type Plan = { id: number; motivo: string; pasos: [string, string][] };
async function planificar(c: PoolConnection, a: AmbitoTes, desembolsoId: number, causa: string, motivoExacto?: string): Promise<Plan | null> {
  let o: RowDataPacket[];
  try { [o] = await c.query<RowDataPacket[]>("SELECT origen_id FROM tes_desembolso_origen_lab WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? AND origen_tipo=?", [a.empresaId, a.entidadId, desembolsoId, ORIGEN]); }
  catch (e) { if (sinTabla(e)) return null; throw e; }
  if (!o.length) return null;
  const id = Number(o[0].origen_id), motivo = motivoExacto ?? `Sincronización automática desde Tesorería (${causa})`;   // con motivoExacto (anulación) se conserva el motivo declarado por la persona
  const [d] = await c.query<RowDataPacket[]>("SELECT estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, desembolsoId]);   // bloqueo (reentrante si el llamador ya lo tiene): la evidencia bancaria leída no puede cambiar hasta el fin de la transacción
  if (!d.length) return null;
  const [k] = await c.query<RowDataPacket[]>("SELECT id FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? AND desembolso_id=? AND activa=1", [a.empresaId, a.entidadId, desembolsoId]).catch(e => { if (sinTabla(e)) return [[] as RowDataPacket[]] as never; throw e; });
  const [em] = await c.query<RowDataPacket[]>(
    `SELECT ev.id, EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=ev.empresa_id AND r.entidad_id=ev.entidad_id AND r.reverso_de_id=ev.id) revertido
       FROM cont_eventos ev WHERE ev.empresa_id=? AND ev.entidad_id=? AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=? AND ev.tipo_evento='TES_DESEMBOLSO_DEVOLUCION_CLIENTE' AND ev.reverso_de_id IS NULL ORDER BY ev.id LIMIT 1`, [a.empresaId, a.entidadId, desembolsoId]);
  const emitidoVigente = em.length > 0 && Number(em[0].revertido) === 0, emisionRevertida = em.length > 0 && Number(em[0].revertido) === 1;
  const [dv] = await c.query<RowDataPacket[]>("SELECT estado FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, id]);
  if (!dv.length) return null;
  const est = String(d[0].estado), actual = String(dv[0].estado), pasos: [string, string][] = [];
  if (est === "LIQUIDADO" && k.length && emitidoVigente) { if (actual === "RESERVADA") pasos.push(["RESERVADA", "EMITIDA"]); if (actual === "RESERVADA" || actual === "EMITIDA") pasos.push(["EMITIDA", "LIQUIDADA"]); }
  else if (est === "EMITIDO" && !k.length && emitidoVigente) { if (actual === "RESERVADA") pasos.push(["RESERVADA", "EMITIDA"]); else if (actual === "LIQUIDADA") pasos.push(["LIQUIDADA", "EMITIDA"]); }
  else if (est === "ANULADO") { if (actual === "RESERVADA" && !em.length) pasos.push(["RESERVADA", "CANCELADA"]); else if (actual === "EMITIDA" && emisionRevertida) pasos.push(["EMITIDA", "REVERTIDA"]); }
  return pasos.length ? { id, motivo, pasos } : null;
}

/** Recorre las devoluciones aún no finales de la entidad y aplica la derivación (para operaciones ya liquidadas/anuladas en Tesorería antes de existir la propagación). Solo desde POST. */
export async function sincronizarDevolucionesPendientesTx(c: PoolConnection, a: AmbitoTes, usuarioId: number): Promise<CambioDevolucion[]> {
  let ids: RowDataPacket[];
  try { [ids] = await c.query<RowDataPacket[]>("SELECT o.desembolso_id FROM tes_desembolso_origen_lab o JOIN fact_anticipo_devolucion_lab d ON d.empresa_id=o.empresa_id AND d.entidad_id=o.entidad_id AND d.id=o.origen_id WHERE o.empresa_id=? AND o.entidad_id=? AND o.origen_tipo=? AND d.estado IN ('RESERVADA','EMITIDA','LIQUIDADA') ORDER BY o.desembolso_id", [a.empresaId, a.entidadId, ORIGEN]); }
  catch (e) { if (sinTabla(e)) return []; throw e; }
  await prebloquearCadenaDevolucionTx(c, a, ids.map(r => Number(r.desembolso_id)));   // orden canónico: devolución antes que desembolso
  const todos: CambioDevolucion[] = [];
  for (const r of ids) todos.push(...await sincronizarDevolucionDeDesembolsoTx(c, a, usuarioId, Number(r.desembolso_id), "puesta al día"));
  return todos;
}

/**
 * Toma, en el orden canónico (anticipo → devolución, ascendente), los bloqueos de las devoluciones de anticipo ligadas a los desembolsos dados. Debe llamarse al inicio de la
 * transacción de Tesorería, antes de bloquear cuenta bancaria o desembolso. Sin devoluciones vinculadas (o sin esas tablas) no hace nada. Las lecturas previas no bloquean:
 * los vínculos desembolso↔origen son inmutables una vez creados.
 */
export async function prebloquearCadenaDevolucionTx(c: PoolConnection, a: AmbitoTes, desembolsoIds: number[]): Promise<void> {
  const ids = [...new Set(desembolsoIds.filter(n => Number.isSafeInteger(n) && n > 0))];
  if (!ids.length) return;
  let filas: RowDataPacket[];
  try {
    [filas] = await c.query<RowDataPacket[]>(`SELECT d.id devolucion_id, d.anticipo_id FROM tes_desembolso_origen_lab o JOIN fact_anticipo_devolucion_lab d ON d.empresa_id=o.empresa_id AND d.entidad_id=o.entidad_id AND d.id=o.origen_id
      WHERE o.empresa_id=? AND o.entidad_id=? AND o.origen_tipo=? AND o.desembolso_id IN (${ids.map(() => "?").join(",")}) ORDER BY d.anticipo_id, d.id`, [a.empresaId, a.entidadId, ORIGEN, ...ids]);
  } catch (e) { if (sinTabla(e)) return; throw e; }
  for (const f of filas) {
    await c.query("SELECT id FROM fact_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, Number(f.anticipo_id)]);
    await c.query("SELECT id FROM fact_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, Number(f.devolucion_id)]);
  }
}
