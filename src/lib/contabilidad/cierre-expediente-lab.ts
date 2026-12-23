/**
 * MIL-ACEL-CIERRE-01 P1-C (B12, SOLO laboratorio): EXPEDIENTE DE CIERRE. Reúne lista de verificación, conciliaciones/diferencias, responsables, evidencia, revisión y aprobación por personas distintas, e historial.
 * NO reemplaza al escritor de cierres: el cierre y la reapertura los ejecutan cerrarMes/cerrarEjercicio/revertirCierre (con su precierre, B1 y bloqueos). Si esos controles impiden cerrar, el expediente no cierra y no se evade nada.
 * Los ítems por defecto son SINTÉTICOS; la lista definitiva y las políticas de aprobación las define Contabilidad.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { cerrarEjercicio, cerrarMes, precierre, revertirCierre } from "@/lib/contabilidad/cierre-contable";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { balanceComprobacion } from "@/lib/contabilidad/reportes/reportes";

export class ErrorExpedienteCierre extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409, readonly detalle?: unknown) { super(message, status); } }
const err = (m: string, c: string, s = 409, d?: unknown) => new ErrorExpedienteCierre(m, c, s, d);
export const CHECKLIST_SINTETICA = [
  ["SYN-ASIENTOS", "Asientos del periodo registrados (sin borradores) — ítem sintético"], ["SYN-BANCOS", "Conciliación bancaria del periodo revisada — ítem sintético"],
  ["SYN-AUXILIARES", "Auxiliares de CxC y CxP conciliados con el Mayor — ítem sintético"], ["SYN-AJUSTES", "Ajustes y depreciaciones del periodo revisados — ítem sintético"], ["SYN-BALANCE", "Balance de comprobación revisado — ítem sintético"],
] as const;
const FECHA = /^[1-9]\d{3}-\d{2}-\d{2}$/, esFecha = (v: unknown): v is string => typeof v === "string" && FECHA.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const uid = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const texto = (v: unknown, campo: string, min: number, max: number) => { const t = typeof v === "string" ? v.trim() : ""; if (t.length < min || t.length > max) throw err(`${campo}: de ${min} a ${max} caracteres.`, "CAMPO_INVALIDO", 400); return t; };
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, estado: string | null, d: string | null) => c.execute("INSERT INTO cont_cierre_exp_hist_lab (expediente_id, empresa_id, entidad_id, accion, usuario_id, estado_nuevo, detalle) VALUES (?,?,?,?,?,?,?)", [id, e, ent, accion, u, estado, d]);
async function lab(c: PoolConnection) { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); }
async function cargar(c: PoolConnection, e: number, ent: number, id: number, bloquear = true) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT * FROM cont_cierre_exp_lab WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, ent, id]);
  if (!r[0]) throw err("Expediente no encontrado en esta entidad.", "EXPEDIENTE_NO_ENCONTRADO", 404); return r[0];
}
const idExp = (v: unknown) => uid(v, "expedienteId");

export async function abrirExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { tipo: unknown; desde: unknown; hasta: unknown; responsables?: unknown }) {
  const tipo = d.tipo === "ANUAL" ? "ANUAL" : d.tipo === "MENSUAL" ? "MENSUAL" : null; if (!tipo) throw err("Tipo inválido.", "CAMPO_INVALIDO", 400);
  if (!esFecha(d.desde) || !esFecha(d.hasta) || d.desde > d.hasta) throw err("Rango de fechas inválido.", "CAMPO_INVALIDO", 400);
  const resp = (d.responsables && typeof d.responsables === "object" ? d.responsables : {}) as Record<string, unknown>;
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    try {
      const [r] = await c.execute("INSERT INTO cont_cierre_exp_lab (empresa_id, entidad_id, tipo, desde, hasta, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, String(d.desde), String(d.hasta), ambito.usuarioId]) as unknown as [{ insertId: number }];
      const id = Number(r.insertId);
      for (const [codigo, descripcion] of CHECKLIST_SINTETICA) await c.execute("INSERT INTO cont_cierre_exp_item_lab (expediente_id, empresa_id, entidad_id, tipo, codigo, descripcion, responsable_id, estado) VALUES (?,?,?,'CHECKLIST',?,?,?,'PENDIENTE')", [id, empresaId, ambito.entidadId, codigo, descripcion, resp[codigo] != null ? uid(resp[codigo], `responsable ${codigo}`) : null]);
      await hist(c, empresaId, ambito.entidadId, id, "ABRIR", ambito.usuarioId, "BORRADOR", `${tipo} ${String(d.desde)}..${String(d.hasta)}`); return { expedienteId: id, estado: "BORRADOR" };
    } catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe un expediente vigente para ese periodo.", "EXPEDIENTE_DUPLICADO"); throw e; }
  });
}

/** Cumplir / marcar no aplica / reabrir un ítem de la lista. Solo el responsable asignado (o, sin responsable, quien tenga B1 de gestión). La evidencia es obligatoria para CUMPLIDO. */
export async function actualizarItemExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown; codigo: unknown; estado: unknown; evidencia?: unknown; responsableId?: unknown }) {
  const id = idExp(d.expedienteId), codigo = texto(d.codigo, "codigo", 1, 40);
  if (!["PENDIENTE", "CUMPLIDO", "NO_APLICA"].includes(String(d.estado))) throw err("Estado inválido.", "CAMPO_INVALIDO", 400);
  const estado = String(d.estado), evidencia = d.evidencia == null ? null : texto(d.evidencia, "evidencia", 5, 500);
  if ((estado === "CUMPLIDO" || estado === "NO_APLICA") && !evidencia) throw err("La evidencia (o el motivo) es obligatoria.", "EVIDENCIA_REQUERIDA", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id); if (x.estado !== "BORRADOR") throw err("El expediente está congelado (solo se edita en BORRADOR).", "EXPEDIENTE_CONGELADO");
    const [it] = await c.query<RowDataPacket[]>("SELECT id, tipo, responsable_id FROM cont_cierre_exp_item_lab WHERE expediente_id=? AND codigo=? FOR UPDATE", [id, codigo]);
    if (!it[0] || it[0].tipo !== "CHECKLIST") throw err("Ítem de lista no encontrado.", "ITEM_NO_ENCONTRADO", 404);
    if (d.responsableId != null) { await c.execute("UPDATE cont_cierre_exp_item_lab SET responsable_id=?, actualizado_por=? WHERE id=?", [uid(d.responsableId, "responsableId"), ambito.usuarioId, it[0].id]); await hist(c, empresaId, ambito.entidadId, id, "RESPONSABLE", ambito.usuarioId, null, `${codigo} → ${Number(d.responsableId)}`); if (d.estado === "PENDIENTE" && !evidencia) return { codigo, estado: "PENDIENTE" }; }
    else if (it[0].responsable_id != null && Number(it[0].responsable_id) !== ambito.usuarioId) throw err("El ítem tiene otro responsable asignado.", "NO_ES_RESPONSABLE", 403);
    await c.execute("UPDATE cont_cierre_exp_item_lab SET estado=?, evidencia=?, actualizado_por=? WHERE id=?", [estado, evidencia, ambito.usuarioId, it[0].id]);
    await hist(c, empresaId, ambito.entidadId, id, "ITEM", ambito.usuarioId, null, `${codigo}: ${estado}`); return { codigo, estado };
  });
}

/** Diferencia pendiente registrada a mano (con responsable y, opcionalmente, monto). Bloquea el envío a revisión hasta resolverse con evidencia. */
export async function registrarDiferenciaExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown; codigo: unknown; descripcion: unknown; monto?: unknown; responsableId: unknown }) {
  const id = idExp(d.expedienteId), codigo = `DIF-${texto(d.codigo, "codigo", 1, 30).replace(/[^A-Za-z0-9_-]/g, "")}`, descripcion = texto(d.descripcion, "descripcion", 5, 300);
  if (d.monto != null && !/^-?\d{1,16}(\.\d{1,2})?$/.test(String(d.monto))) throw err("Monto inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id); if (x.estado !== "BORRADOR") throw err("El expediente está congelado.", "EXPEDIENTE_CONGELADO");
    try { await c.execute("INSERT INTO cont_cierre_exp_item_lab (expediente_id, empresa_id, entidad_id, tipo, codigo, descripcion, responsable_id, estado, monto, actualizado_por) VALUES (?,?,?,'DIFERENCIA',?,?,?,'ABIERTA',?,?)", [id, empresaId, ambito.entidadId, codigo, descripcion, uid(d.responsableId, "responsableId"), d.monto == null ? null : String(d.monto), ambito.usuarioId]); }
    catch (e) { if ((e as { errno?: number }).errno === 1062) throw err("Ya existe una diferencia con ese código.", "DIFERENCIA_DUPLICADA"); throw e; }
    await hist(c, empresaId, ambito.entidadId, id, "DIFERENCIA", ambito.usuarioId, null, codigo); return { codigo, estado: "ABIERTA" };
  });
}
export async function resolverDiferenciaExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown; codigo: unknown; evidencia: unknown }) {
  const id = idExp(d.expedienteId), codigo = texto(d.codigo, "codigo", 1, 40), evidencia = texto(d.evidencia, "evidencia", 5, 500);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id); if (x.estado !== "BORRADOR") throw err("El expediente está congelado.", "EXPEDIENTE_CONGELADO");
    const [it] = await c.query<RowDataPacket[]>("SELECT id, auto, responsable_id, estado FROM cont_cierre_exp_item_lab WHERE expediente_id=? AND codigo=? AND tipo='DIFERENCIA' FOR UPDATE", [id, codigo]);
    if (!it[0]) throw err("Diferencia no encontrada.", "ITEM_NO_ENCONTRADO", 404);
    if (Number(it[0].auto) === 1) throw err("Las diferencias detectadas por el sistema se resuelven corrigiendo la causa y recapturando las conciliaciones.", "DIFERENCIA_AUTOMATICA");
    if (it[0].responsable_id != null && Number(it[0].responsable_id) !== ambito.usuarioId) throw err("La diferencia tiene otro responsable asignado.", "NO_ES_RESPONSABLE", 403);
    await c.execute("UPDATE cont_cierre_exp_item_lab SET estado='RESUELTA', evidencia=?, actualizado_por=? WHERE id=?", [evidencia, ambito.usuarioId, it[0].id]);
    await hist(c, empresaId, ambito.entidadId, id, "RESOLVER", ambito.usuarioId, null, codigo); return { codigo, estado: "RESUELTA" };
  });
}

/** Captura las conciliaciones del sistema (precierre existente y cuadre del Balance de comprobación) como diferencias automáticas; las que dejan de existir pasan a RESUELTA. */
export async function capturarConciliacionesExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown }) {
  const id = idExp(d.expedienteId);
  const x = await conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c); return cargar(c, empresaId, ambito.entidadId, id, false); });
  if (x.estado !== "BORRADOR") throw err("El expediente está congelado.", "EXPEDIENTE_CONGELADO");
  const desde = String(typeof x.desde === "string" ? x.desde : new Date(x.desde).toISOString().slice(0, 10)).slice(0, 10), hasta = String(typeof x.hasta === "string" ? x.hasta : new Date(x.hasta).toISOString().slice(0, 10)).slice(0, 10);
  const pre = await precierre(empresaId, ambito.entidadId, { tipo: x.tipo, desde, hasta });
  const bal = await balanceComprobacion(empresaId, ambito.entidadId, { desde, hasta });
  const hallazgos: { codigo: string; descripcion: string; monto: string | null }[] = pre.bloqueantes.map(b => ({ codigo: `AUTO-${b.codigo}`.slice(0, 40), descripcion: b.mensaje.slice(0, 300), monto: null }));
  const dif = String((bal.totales as { diferencia?: string }).diferencia ?? "0.00"); if (Number(dif) !== 0) hallazgos.push({ codigo: "AUTO-BALANCE_DESCUADRADO", descripcion: `El Balance de comprobación no cuadra: diferencia ${dif}.`, monto: dif });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const y = await cargar(c, empresaId, ambito.entidadId, id); if (y.estado !== "BORRADOR") throw err("El expediente está congelado.", "EXPEDIENTE_CONGELADO");
    const [prev] = await c.query<RowDataPacket[]>("SELECT codigo FROM cont_cierre_exp_item_lab WHERE expediente_id=? AND auto=1 AND estado='ABIERTA' FOR UPDATE", [id]);
    for (const h of hallazgos) await c.execute("INSERT INTO cont_cierre_exp_item_lab (expediente_id, empresa_id, entidad_id, tipo, codigo, descripcion, estado, monto, auto, actualizado_por) VALUES (?,?,?,'DIFERENCIA',?,?,'ABIERTA',?,1,?) ON DUPLICATE KEY UPDATE descripcion=VALUES(descripcion), monto=VALUES(monto), estado='ABIERTA', evidencia=NULL", [id, empresaId, ambito.entidadId, h.codigo, h.descripcion, h.monto, ambito.usuarioId]);
    const vigentes = new Set(hallazgos.map(h => h.codigo));
    for (const p of prev) if (!vigentes.has(String(p.codigo))) await c.execute("UPDATE cont_cierre_exp_item_lab SET estado='RESUELTA', evidencia='Resuelta: la conciliación del sistema ya no la detecta.' WHERE expediente_id=? AND codigo=?", [id, p.codigo]);
    await hist(c, empresaId, ambito.entidadId, id, "CAPTURAR", ambito.usuarioId, null, `${hallazgos.length} diferencia(s) del sistema; precierre puedeCerrar=${pre.puedeCerrar}`);
    return { diferenciasDelSistema: hallazgos.length, puedeCerrarSegunPrecierre: pre.puedeCerrar, balance: { diferencia: dif } };
  });
}

async function pendientes(c: PoolConnection, id: number) {
  const [r] = await c.query<RowDataPacket[]>("SELECT tipo, codigo, estado, evidencia, responsable_id FROM cont_cierre_exp_item_lab WHERE expediente_id=? ORDER BY codigo", [id]);
  return { items: r, faltan: r.filter(i => (i.tipo === "CHECKLIST" && i.estado === "PENDIENTE") || (i.tipo === "DIFERENCIA" && i.estado === "ABIERTA")).map(i => String(i.codigo)) };
}
export async function enviarRevisionExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown }) {
  const id = idExp(d.expedienteId);
  await capturarConciliacionesExpedienteLab(empresaId, ambito, { expedienteId: id });   // la revisión parte de conciliaciones recién capturadas
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id); if (x.estado !== "BORRADOR") throw err("Solo un expediente en BORRADOR se envía a revisión.", "ESTADO_INVALIDO");
    const p = await pendientes(c, id); if (p.faltan.length) throw err("Hay ítems pendientes o diferencias abiertas.", "EXPEDIENTE_INCOMPLETO", 409, p.faltan);
    const huella = sha(p.items.map(i => [i.codigo, i.estado, i.evidencia]));
    await c.execute("UPDATE cont_cierre_exp_lab SET estado='EN_REVISION', enviado_por=?, huella_revision=?, version=version+1 WHERE id=?", [ambito.usuarioId, huella, id]);
    await hist(c, empresaId, ambito.entidadId, id, "ENVIAR", ambito.usuarioId, "EN_REVISION", huella.slice(0, 16)); return { estado: "EN_REVISION", huella };
  });
}
/** Revisión independiente: otra persona (distinta de quien envió) con B1 de aprobación. Rechazar devuelve a BORRADOR con motivo. */
export async function revisarExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown; decision: unknown; motivo?: unknown }) {
  const id = idExp(d.expedienteId), aprobar = d.decision === "APROBAR"; if (!aprobar && d.decision !== "RECHAZAR") throw err("Decisión inválida.", "CAMPO_INVALIDO", 400);
  const motivo = aprobar ? null : texto(d.motivo, "motivo", 5, 300);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id); if (x.estado !== "EN_REVISION") throw err("El expediente no está en revisión.", "ESTADO_INVALIDO");
    if (Number(x.enviado_por) === ambito.usuarioId) throw err("La revisión debe hacerla una persona distinta de quien envió el expediente.", "REVISION_NO_INDEPENDIENTE", 403);
    const p = await pendientes(c, id); if (aprobar && sha(p.items.map(i => [i.codigo, i.estado, i.evidencia])) !== x.huella_revision) throw err("El contenido cambió desde el envío.", "EXPEDIENTE_ALTERADO");
    const nuevo = aprobar ? "APROBADO" : "BORRADOR";
    await c.execute("UPDATE cont_cierre_exp_lab SET estado=?, aprobado_por=?, version=version+1 WHERE id=?", [nuevo, aprobar ? ambito.usuarioId : null, id]);
    await hist(c, empresaId, ambito.entidadId, id, aprobar ? "APROBAR" : "RECHAZAR", ambito.usuarioId, nuevo, motivo); return { estado: nuevo };
  });
}
/** Cierre: solo un expediente APROBADO, y SIEMPRE a través del escritor existente (que vuelve a validar el precierre y exige B1 de aprobación). Si hay bloqueos nuevos, la aprobación se invalida. */
export async function cerrarExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown }) {
  const id = idExp(d.expedienteId), usuario = `u${ambito.usuarioId}`;
  const x = await conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await lab(c);
    const r = await cargar(c, empresaId, ambito.entidadId, id); if (!["APROBADO", "CERRANDO"].includes(String(r.estado))) throw err("Solo un expediente APROBADO se cierra.", "ESTADO_INVALIDO");
    await c.execute("UPDATE cont_cierre_exp_lab SET estado='CERRANDO' WHERE id=?", [id]); return r;
  });
  const f = (v: unknown) => (typeof v === "string" ? v : new Date(v as Date).toISOString()).slice(0, 10), rg = { desde: f(x.desde), hasta: f(x.hasta) };
  const pre = await precierre(empresaId, ambito.entidadId, { tipo: x.tipo, ...rg });
  if (pre.bloqueantes.length) {
    await conTx(async c => { await c.execute("UPDATE cont_cierre_exp_lab SET estado='BORRADOR', aprobado_por=NULL, enviado_por=NULL, huella_revision=NULL, version=version+1 WHERE id=? AND estado='CERRANDO'", [id]); await hist(c, empresaId, ambito.entidadId, id, "INVALIDAR", ambito.usuarioId, "BORRADOR", `precierre con ${pre.bloqueantes.length} bloqueo(s)`); });
    throw err("El precierre tiene hallazgos nuevos: la aprobación quedó invalidada.", "CIERRE_BLOQUEADO", 409, pre.bloqueantes);
  }
  let cierre: { id: number | string; reutilizado?: boolean };
  try { cierre = (x.tipo === "ANUAL" ? await cerrarEjercicio(empresaId, usuario, ambito, rg) : await cerrarMes(empresaId, usuario, ambito, rg)) as never; }
  catch (e) { await conTx(async c => { await c.execute("UPDATE cont_cierre_exp_lab SET estado='APROBADO' WHERE id=? AND estado='CERRANDO'", [id]); await hist(c, empresaId, ambito.entidadId, id, "CIERRE_FALLIDO", ambito.usuarioId, "APROBADO", String((e as Error).message).slice(0, 300)); }); throw e; }
  return conTx(async c => {
    await c.execute("UPDATE cont_cierre_exp_lab SET estado='CERRADO', cierre_id=?, version=version+1 WHERE id=? AND estado IN ('CERRANDO','CERRADO')", [Number(cierre.id), id]);
    await hist(c, empresaId, ambito.entidadId, id, "CERRAR", ambito.usuarioId, "CERRADO", `cierre #${cierre.id}`); return { estado: "CERRADO", cierreId: Number(cierre.id), reutilizado: cierre.reutilizado === true };
  });
}
export async function reabrirExpedienteLab(empresaId: number, ambito: AmbitoContable, d: { expedienteId: unknown; motivo: unknown }) {
  const id = idExp(d.expedienteId), motivo = texto(d.motivo, "motivo", 5, 300);
  const x = await conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await lab(c); const r = await cargar(c, empresaId, ambito.entidadId, id, false); if (r.estado !== "CERRADO" || !r.cierre_id) throw err("Solo un expediente CERRADO se reabre.", "ESTADO_INVALIDO"); return r; });
  const rev = await revertirCierre(empresaId, `u${ambito.usuarioId}`, ambito, Number(x.cierre_id), motivo);   // el escritor existente decide (cierres posteriores, B1, laboratorio)
  return conTx(async c => { await c.execute("UPDATE cont_cierre_exp_lab SET estado='REABIERTO', version=version+1 WHERE id=?", [id]); await hist(c, empresaId, ambito.entidadId, id, "REABRIR", ambito.usuarioId, "REABIERTO", motivo); return { estado: "REABIERTO", reversoId: (rev as { asientoReversoId?: number | null }).asientoReversoId ?? null }; });
}
export async function consultarExpedienteLab(empresaId: number, ambito: AmbitoContable, expedienteId: unknown) {
  const id = idExp(expedienteId);
  return conTx(async c => {
    if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw err("Sin autorización fiscal vigente.", "SIN_AUTORIZACION_FISCAL", 403); await lab(c);
    const x = await cargar(c, empresaId, ambito.entidadId, id, false);
    const [items] = await c.query<RowDataPacket[]>("SELECT tipo, codigo, descripcion, responsable_id, estado, CAST(monto AS CHAR) monto, evidencia, auto FROM cont_cierre_exp_item_lab WHERE expediente_id=? ORDER BY tipo, codigo", [id]);
    const [h] = await c.query<RowDataPacket[]>("SELECT accion, usuario_id, estado_nuevo, detalle, creado_en FROM cont_cierre_exp_hist_lab WHERE expediente_id=? ORDER BY id", [id]);
    return { expediente: { id, tipo: x.tipo, estado: x.estado, enviadoPor: x.enviado_por, aprobadoPor: x.aprobado_por, cierreId: x.cierre_id }, items, historial: h };
  });
}
export async function listarExpedientesLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    if (!(await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" })).permitido) throw err("Sin autorización fiscal vigente.", "SIN_AUTORIZACION_FISCAL", 403); await lab(c);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, tipo, desde, hasta, estado, cierre_id FROM cont_cierre_exp_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]); return { expedientes: r };
  });
}
