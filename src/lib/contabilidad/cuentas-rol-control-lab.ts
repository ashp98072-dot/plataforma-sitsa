/**
 * A09 (MIL-CONSOL-10B, SOLO laboratorio): asignación CONTROLADA de cuentas por rol. Envuelve el mecanismo existente (cont_cuentas_rol) sin cambiarlo:
 *  - la cuenta debe existir en la entidad, estar activa, ser imputable (sin hijas ni marca de agrupadora) y no estar asignada a OTRO rol (asignaciones incompatibles);
 *  - cambio independiente: lo autoriza otra persona con autorización fiscal B1 de aprobación vigente AHORA;
 *  - motivo y vigencia obligatorios; historial insert-only con cuenta anterior/nueva; idempotente por clave+huella;
 *  - no asigna cuentas empresariales reales: sin base de laboratorio se rechaza.
 * `validarRolesDeOperacion` es la validación PREVIA: indica qué roles de la regla vigente no resuelven a una cuenta activa e imputable, sin escribir nada.
 */
import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { bloquearAmbito, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { consumirAutorizacionTx, huellaContenido } from "@/lib/contabilidad/autorizaciones-contenido-lab";
import { ROLES_CONTABLES } from "@/lib/contabilidad/cuentas-rol";
import { ROLES_MOTOR } from "@/lib/contabilidad/evento-snapshot";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { exigirPoliticaCombinadaTx } from "@/lib/contabilidad/politicas-autorizacion-lab";
import { CATALOGO, EVENTOS_BAJA_VARIANTES, EVENTOS_CXP } from "@/lib/contabilidad/operaciones/catalogo";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";

const ROLES = [...ROLES_CONTABLES, ...ROLES_MOTOR] as readonly string[];
const iso = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) ? v : (() => { throw new ErrorOperaciones("Vigencia inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); })();
const txt = (v: unknown, n: string, min: number, max: number) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < min || s.length > max) throw new ErrorOperaciones(`${n} inválido (${min}-${max} caracteres).`, "CAMPO_INVALIDO", 400); return s; };

export type EntradaRol = { rol: unknown; cuentaId: unknown; vigenteDesde: unknown; motivo: unknown; autorizadoPor?: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown; clave: unknown };
/** Huella del CONTENIDO (sin autorizador): es lo que liga la autorización de la segunda persona. */
export const huellaContenidoRol = (d: { rol: unknown; cuentaId: unknown; vigenteDesde: unknown; motivo: unknown }) => huellaContenido("A09_ROL", [String(d.rol), Number(d.cuentaId), String(d.vigenteDesde), typeof d.motivo === "string" ? d.motivo.trim() : d.motivo]);

export async function cuentaImputableTx(c: PoolConnection, empresaId: number, entidadId: number, cuentaId: number) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT cu.id, cu.activa, COALESCE(j.imputable,1) imputable,
      (SELECT COUNT(*) FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id=cu.empresa_id AND h.entidad_id=cu.entidad_id AND h.padre_id=cu.id) hijas
    FROM cont_cuentas cu LEFT JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=cu.empresa_id AND j.entidad_id=cu.entidad_id AND j.cuenta_id=cu.id
    WHERE cu.empresa_id=? AND cu.entidad_id=? AND cu.id=? FOR UPDATE`, [empresaId, entidadId, cuentaId]);
  if (!r[0]) throw new ErrorOperaciones("La cuenta no existe en esta entidad.", "CUENTA_INEXISTENTE", 404);
  if (Number(r[0].activa) !== 1) throw new ErrorOperaciones("La cuenta está inactiva.", "CUENTA_INACTIVA");
  if (Number(r[0].imputable) !== 1 || Number(r[0].hijas) > 0) throw new ErrorOperaciones("La cuenta es agrupadora (no imputable): no puede ser la cuenta de un rol.", "CUENTA_NO_IMPUTABLE");
}

export async function asignarRolControladoLab(empresaId: number, ambito: AmbitoContable, d: EntradaRol) {
  const rol = String(d.rol); if (!ROLES.includes(rol)) throw new ErrorOperaciones("Rol desconocido.", "ROL_DESCONOCIDO", 400);
  const cuentaId = Number(d.cuentaId); if (!Number.isSafeInteger(cuentaId) || cuentaId < 1) throw new ErrorOperaciones("Cuenta inválida.", "CAMPO_INVALIDO", 400);
  const autorizacionId = d.autorizacionId == null ? null : Number(d.autorizacionId);
  if (autorizacionId !== null && (!Number.isSafeInteger(autorizacionId) || autorizacionId < 1)) throw new ErrorOperaciones("Autorización inválida.", "CAMPO_INVALIDO", 400);
  let autorizadoPor = autorizacionId !== null ? 0 : Number(d.autorizadoPor); if (autorizacionId === null && (!Number.isSafeInteger(autorizadoPor) || autorizadoPor < 1)) throw new ErrorOperaciones("Autorizador inválido.", "CAMPO_INVALIDO", 400);
  const vigente = iso(d.vigenteDesde), motivo = txt(d.motivo, "Motivo", 5, 300), clave = txt(d.clave, "Clave de operación", 8, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clave)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400);
  const huella = createHash("sha256").update(JSON.stringify([rol, cuentaId, vigente, motivo, autorizacionId !== null ? `aut:${autorizacionId}` : autorizadoPor])).digest("hex");
  return conTx(async c => {
    await bloquearAmbito(c, empresaId, ambito, true);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_cuentas_rol_hist_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
    if (previa.length) { if (previa[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { historialId: Number(previa[0].id), repetido: true }; }
    if (autorizacionId !== null) autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, autorizacionId, "A09_ROL", huellaContenidoRol({ rol, cuentaId, vigenteDesde: vigente, motivo }), ambito.usuarioId);
    if (autorizadoPor === ambito.usuarioId) throw new ErrorOperaciones("El cambio de cuenta por rol lo autoriza otra persona distinta de quien lo prepara.", "AUTORIZACION_INDEPENDIENTE", 403);
    const b = await autorizarFiscalB1Tx(c, { usuarioId: autorizadoPor, empresaId, entidadId: ambito.entidadId, accion: "aprobacion" });
    if (!b.permitido) throw new ErrorOperaciones("Quien autoriza no tiene autorización fiscal vigente.", "AUTORIZADOR_SIN_B1", 403);
    await cuentaImputableTx(c, empresaId, ambito.entidadId, cuentaId);
    const [otro] = await c.query<RowDataPacket[]>("SELECT rol FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND cuenta_id=? AND rol<>? AND activa=1 FOR UPDATE", [empresaId, ambito.entidadId, cuentaId, rol]);
    if (otro.length) throw new ErrorOperaciones(`La cuenta ya está asignada al rol ${String(otro[0].rol)}: un mismo rol no puede compartir cuenta con otro (asignación incompatible).`, "ROL_INCOMPATIBLE");
    const [act] = await c.query<RowDataPacket[]>("SELECT cuenta_id, activa FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=? FOR UPDATE", [empresaId, ambito.entidadId, rol]);
    const anterior = act[0] && Number(act[0].activa) === 1 ? Number(act[0].cuenta_id) : null;
    if (anterior === cuentaId) throw new ErrorOperaciones("El rol ya tiene esa cuenta vigente.", "SIN_CAMBIO");
    await c.execute("INSERT INTO cont_cuentas_rol (empresa_id, entidad_id, rol, cuenta_id) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE cuenta_id=VALUES(cuenta_id), activa=1", [empresaId, ambito.entidadId, rol, cuentaId]);
    const [r] = await c.execute("INSERT INTO cont_cuentas_rol_hist_lab (empresa_id, entidad_id, rol, accion, cuenta_anterior_id, cuenta_nueva_id, vigente_desde, motivo, hecho_por, autorizado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, rol, anterior == null ? "ASIGNAR" : "CAMBIAR", anterior, cuentaId, vigente, motivo, ambito.usuarioId, autorizadoPor, clave, huella]) as unknown as [{ insertId: number }];
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cuenta_rol_controlada", detalle: JSON.stringify({ entidadId: ambito.entidadId, rol, anterior, cuentaId, vigente, autorizadoPor }) });
    return { historialId: Number(r.insertId), repetido: false };
  });
}

export type EntradaRevocacion = { rol: unknown; vigenteDesde: unknown; motivo: unknown; autorizacionId?: unknown; autorizacionesAdicionales?: unknown; clave: unknown };
/** Huella del CONTENIDO de una revocación (sin autorizador): liga la autorización de la segunda persona. */
export const huellaContenidoRevocacion = (d: { rol: unknown; vigenteDesde: unknown; motivo: unknown }) => huellaContenido("A09_REVOCACION", [String(d.rol), String(d.vigenteDesde), typeof d.motivo === "string" ? d.motivo.trim() : d.motivo]);

/**
 * A09 (MIL-CONSOL-12): REVOCACIÓN de la cuenta asignada a un rol. Desactiva la fila vigente de cont_cuentas_rol (no la borra) y deja historial insert-only (DESACTIVAR).
 * No toca asientos históricos. Mientras el rol esté revocado, todo escritor que lo necesite se detiene sin efectos parciales (resolverCuentaPorRol exige rol activo)
 * hasta que otra asignación autorizada lo restablezca. Toma el MISMO bloqueo de fila del rol que los escritores contables, por lo que se serializa con ellos.
 * La vigencia es un dato de registro: el mecanismo existente de roles no tiene versiones por fecha y la desactivación rige desde que se confirma.
 */
export async function revocarRolControladoLab(empresaId: number, ambito: AmbitoContable, d: EntradaRevocacion) {
  const rol = String(d.rol); if (!ROLES.includes(rol)) throw new ErrorOperaciones("Rol desconocido.", "ROL_DESCONOCIDO", 400);
  const autorizacionId = Number(d.autorizacionId);
  if (!Number.isSafeInteger(autorizacionId) || autorizacionId < 1) throw new ErrorOperaciones("Autorización inválida.", "CAMPO_INVALIDO", 400);
  const vigente = iso(d.vigenteDesde), motivo = txt(d.motivo, "Motivo", 5, 300), clave = txt(d.clave, "Clave de operación", 8, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clave)) throw new ErrorOperaciones("Clave de operación inválida.", "CAMPO_INVALIDO", 400);
  const huella = createHash("sha256").update(JSON.stringify(["REVOCAR", rol, vigente, motivo, `aut:${autorizacionId}`])).digest("hex");
  return conTx(async c => {
    await bloquearAmbito(c, empresaId, ambito, true);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    const [previa] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cont_cuentas_rol_hist_lab WHERE empresa_id=? AND entidad_id=? AND clave=? FOR UPDATE", [empresaId, ambito.entidadId, clave]);
    if (previa.length) { if (previa[0].huella !== huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return { historialId: Number(previa[0].id), repetido: true }; }
    const autorizadoPor = await consumirAutorizacionTx(c, empresaId, ambito.entidadId, autorizacionId, "A09_REVOCACION", huellaContenidoRevocacion({ rol, vigenteDesde: vigente, motivo }), ambito.usuarioId);
    // CIERRE-07 P1-A: política por TIPO de operación (revocación de una configuración sensible); sin política vigente no añade nada. Las adicionales (si se exigen) son de personas distintas.
    await exigirPoliticaCombinadaTx(c, empresaId, ambito.entidadId, "A09_REVOCACION", null, { primario: autorizadoPor, preparadorId: ambito.usuarioId, huella: huellaContenidoRevocacion({ rol, vigenteDesde: vigente, motivo }), extras: d.autorizacionesAdicionales });
    const b = await autorizarFiscalB1Tx(c, { usuarioId: autorizadoPor, empresaId, entidadId: ambito.entidadId, accion: "aprobacion" });
    if (!b.permitido) throw new ErrorOperaciones("Quien autoriza no tiene autorización fiscal vigente.", "AUTORIZADOR_SIN_B1", 403);
    const [act] = await c.query<RowDataPacket[]>("SELECT cuenta_id, activa FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=? FOR UPDATE", [empresaId, ambito.entidadId, rol]);
    if (!act[0] || Number(act[0].activa) !== 1) throw new ErrorOperaciones("El rol no tiene una cuenta vigente que revocar.", "ROL_SIN_ASIGNACION", 409);
    const anterior = Number(act[0].cuenta_id);
    await c.execute("UPDATE cont_cuentas_rol SET activa=0 WHERE empresa_id=? AND entidad_id=? AND rol=?", [empresaId, ambito.entidadId, rol]);
    const [r] = await c.execute("INSERT INTO cont_cuentas_rol_hist_lab (empresa_id, entidad_id, rol, accion, cuenta_anterior_id, cuenta_nueva_id, vigente_desde, motivo, hecho_por, autorizado_por, clave, huella) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, rol, "DESACTIVAR", anterior, null, vigente, motivo, ambito.usuarioId, autorizadoPor, clave, huella]) as unknown as [{ insertId: number }];
    await registrarAuditoriaTx(c, { empresaId, usuario: String(ambito.usuarioId), modulo: "contabilidad", accion: "cuenta_rol_revocada", detalle: JSON.stringify({ entidadId: ambito.entidadId, rol, anterior, vigente, autorizadoPor }) });
    return { historialId: Number(r.insertId), repetido: false };
  });
}

export async function historialRolLab(empresaId: number, ambito: AmbitoContable, rol: string) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [r] = await c.query<RowDataPacket[]>("SELECT id, accion, cuenta_anterior_id, cuenta_nueva_id, DATE_FORMAT(vigente_desde,'%Y-%m-%d') vigente_desde, motivo, hecho_por, autorizado_por FROM cont_cuentas_rol_hist_lab WHERE empresa_id=? AND entidad_id=? AND rol=? ORDER BY id", [empresaId, ambito.entidadId, rol]);
    return r.map(x => ({ id: Number(x.id), accion: String(x.accion), anterior: x.cuenta_anterior_id == null ? null : Number(x.cuenta_anterior_id), nueva: x.cuenta_nueva_id == null ? null : Number(x.cuenta_nueva_id), vigenteDesde: String(x.vigente_desde), motivo: String(x.motivo), hechoPor: Number(x.hecho_por), autorizadoPor: Number(x.autorizado_por) }));
  });
}

/** Validación previa a la operación (solo lectura): roles de la regla vigente de un tipo de evento que NO resuelven a una cuenta activa e imputable. */
export async function validarRolesDeOperacionLab(empresaId: number, ambito: AmbitoContable, tipoEvento: string) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [lin] = await c.query<RowDataPacket[]>(`SELECT DISTINCT l.rol FROM cont_regla_lineas l JOIN cont_reglas r ON r.id=l.regla_id
      WHERE r.empresa_id=? AND r.entidad_id=? AND r.tipo_evento=? AND r.estado IN ('APROBADA','SINTETICA') AND r.version=(SELECT MAX(r2.version) FROM cont_reglas r2 WHERE r2.empresa_id=r.empresa_id AND r2.entidad_id=r.entidad_id AND r2.tipo_evento=r.tipo_evento AND r2.estado IN ('APROBADA','SINTETICA'))`, [empresaId, ambito.entidadId, tipoEvento]);
    if (!lin.length) return { tipoEvento, reglaVigente: false, faltantes: [] as { rol: string; motivo: string }[], ok: false };
    const faltantes: { rol: string; motivo: string }[] = [];
    for (const { rol } of lin as { rol: string }[]) {
      const [a] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol=? AND activa=1", [empresaId, ambito.entidadId, rol]);
      if (!a[0]) { faltantes.push({ rol, motivo: "SIN_CUENTA" }); continue; }
      try { await cuentaImputableTx(c, empresaId, ambito.entidadId, Number(a[0].cuenta_id)); } catch (e) { faltantes.push({ rol, motivo: (e as { codigo?: string }).codigo ?? "CUENTA_INVALIDA" }); }
    }
    return { tipoEvento, reglaVigente: true, faltantes, ok: faltantes.length === 0 };
  });
}

/** Estado de configuración por rol (solo lectura): cuenta vigente, pendientes y cuentas candidatas válidas (activas, imputables). */
export async function estadoRolesLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [asig] = await c.query<RowDataPacket[]>("SELECT r.rol, r.cuenta_id, cu.codigo, cu.nombre FROM cont_cuentas_rol r JOIN cont_cuentas cu ON cu.id=r.cuenta_id AND cu.empresa_id=r.empresa_id AND cu.entidad_id=r.entidad_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.activa=1", [empresaId, ambito.entidadId]);
    const [cand] = await c.query<RowDataPacket[]>(`SELECT cu.id, cu.codigo, cu.nombre FROM cont_cuentas cu LEFT JOIN cont_cuentas_jerarquia_lab j ON j.empresa_id=cu.empresa_id AND j.entidad_id=cu.entidad_id AND j.cuenta_id=cu.id
      WHERE cu.empresa_id=? AND cu.entidad_id=? AND cu.activa=1 AND COALESCE(j.imputable,1)=1
        AND NOT EXISTS (SELECT 1 FROM cont_cuentas_jerarquia_lab h WHERE h.empresa_id=cu.empresa_id AND h.entidad_id=cu.entidad_id AND h.padre_id=cu.id) ORDER BY cu.codigo LIMIT 500`, [empresaId, ambito.entidadId]);
    const m = new Map(asig.map(a => [String(a.rol), a]));
    return {
      roles: (ROLES as string[]).map(rol => { const a = m.get(rol); return { rol, estado: a ? "CONFIGURADO" : "PENDIENTE", cuentaId: a ? Number(a.cuenta_id) : null, codigo: a ? String(a.codigo) : null, nombre: a ? String(a.nombre) : null }; }),
      cuentasValidas: cand.map(x => ({ id: Number(x.id), codigo: String(x.codigo), nombre: String(x.nombre) })),
    };
  });
}

/**
 * A09 (MIL-CONSOL-15B C): INVENTARIO de roles por operación, leído de las mismas semillas/reglas que usan los escritores contables.
 * Por cada operación: escritor propietario, roles requeridos (regla vigente de la entidad; si no existe, la semilla del catálogo), roles configurados y faltantes
 * (sin cuenta activa o con cuenta inactiva/no imputable), habilitación por entidad y evidencia de la última autorización del cambio de cuenta. Solo lectura; no asigna cuentas.
 */
export async function inventarioRolesOperacionesLab(empresaId: number, ambito: AmbitoContable) {
  const operaciones: { tipoEvento: string; escritor: string; semilla: string[] }[] = [
    ...CATALOGO.filter(p => p.adaptador).map(p => ({ tipoEvento: p.adaptador!.tipoEvento, escritor: `${p.modulo} · ${p.fuente}`, semilla: p.adaptador!.lineas.map(l => l.rol) })),
    ...EVENTOS_BAJA_VARIANTES.map(e => ({ tipoEvento: e.tipoEvento, escritor: "Activos fijos · bajas", semilla: e.lineas.map(l => l.rol) })),
    ...EVENTOS_CXP.map(e => ({ tipoEvento: e.tipoEvento, escritor: "Cuentas por pagar (CxP)", semilla: e.lineas.map(l => l.rol) })),
  ];
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const [cfg] = await c.query<RowDataPacket[]>("SELECT rol, cuenta_id, activa FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const asig = new Map(cfg.filter(x => Number(x.activa) === 1).map(x => [String(x.rol), Number(x.cuenta_id)]));
    const validez = new Map<string, string>();
    for (const [rol, cuenta] of asig) { try { await cuentaImputableTx(c, empresaId, ambito.entidadId, cuenta); validez.set(rol, "OK"); } catch (e) { validez.set(rol, (e as { codigo?: string }).codigo ?? "CUENTA_INVALIDA"); } }
    const [ev] = await c.query<RowDataPacket[]>("SELECT h.rol, h.accion, h.autorizado_por, h.hecho_por, DATE_FORMAT(h.vigente_desde,'%Y-%m-%d') vd FROM cont_cuentas_rol_hist_lab h JOIN (SELECT rol, MAX(id) mid FROM cont_cuentas_rol_hist_lab WHERE empresa_id=? AND entidad_id=? GROUP BY rol) u ON u.mid=h.id", [empresaId, ambito.entidadId]);
    const evid = new Map(ev.map(x => [String(x.rol), { accion: String(x.accion), autorizadoPor: Number(x.autorizado_por), hechoPor: Number(x.hecho_por), vigenteDesde: String(x.vd) }]));
    const [hab] = await c.query<RowDataPacket[]>("SELECT tipo_evento FROM cont_op_habilitadas WHERE empresa_id=? AND entidad_id=? AND habilitada=1", [empresaId, ambito.entidadId]).catch(() => [[] as RowDataPacket[]] as unknown as [RowDataPacket[]]);
    const habilitadas = new Set(hab.map(x => String(x.tipo_evento)));
    const [reg] = await c.query<RowDataPacket[]>(`SELECT r.tipo_evento, l.rol FROM cont_regla_lineas l JOIN cont_reglas r ON r.id=l.regla_id WHERE r.empresa_id=? AND r.entidad_id=? AND r.estado IN ('APROBADA','SINTETICA')
      AND r.version=(SELECT MAX(r2.version) FROM cont_reglas r2 WHERE r2.empresa_id=r.empresa_id AND r2.entidad_id=r.entidad_id AND r2.tipo_evento=r.tipo_evento AND r2.estado IN ('APROBADA','SINTETICA'))`, [empresaId, ambito.entidadId]);
    const deRegla = new Map<string, Set<string>>(); for (const x of reg) { const k = String(x.tipo_evento); (deRegla.get(k) ?? deRegla.set(k, new Set()).get(k)!).add(String(x.rol)); }
    const filas = operaciones.map(o => {
      const roles = [...(deRegla.get(o.tipoEvento) ?? new Set(o.semilla))].sort(), reglaVigente = deRegla.has(o.tipoEvento);
      const faltantes = roles.filter(r => !asig.has(r) || validez.get(r) !== "OK").map(r => ({ rol: r, motivo: !asig.has(r) ? "SIN_CUENTA" : validez.get(r)! }));
      return { tipoEvento: o.tipoEvento, escritor: o.escritor, reglaVigente, habilitada: habilitadas.has(o.tipoEvento), roles, configurados: roles.filter(r => asig.has(r) && validez.get(r) === "OK"), faltantes,
        listoParaOperar: reglaVigente && faltantes.length === 0, evidencia: roles.map(r => ({ rol: r, ...(evid.get(r) ?? null) })).filter(x => "autorizadoPor" in x) };
    });
    return { entidadId: ambito.entidadId, operaciones: filas, incompletas: filas.filter(f => f.faltantes.length > 0).length,
      aviso: "Inventario de solo lectura. No asigna cuentas ni inventa cuentas empresariales: las asignaciones de laboratorio requieren autorización de otra persona." };
  });
}
