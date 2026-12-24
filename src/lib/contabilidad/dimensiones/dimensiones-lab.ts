/**
 * MIL-ACEL-CIERRE-02 B2 (A07, SOLO laboratorio): DEPARTAMENTOS y PROYECTOS configurables (código, descripción, ámbito empresa+entidad, activo/inactivo, vigencia, responsable, historial).
 * Reutiliza los centros de costo contables mediante `centro_id` opcional (validado en la misma entidad). Las asociaciones a asientos / facturas CxC / facturas CxP son ETIQUETAS analíticas:
 * NO crean ni modifican partidas contables. No inventa estructuras organizacionales reales. Escritura: B1 de gestión; consulta: B1 de consulta; ambas con base de laboratorio.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorDimension extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorDimension(m, c, s);
export const TIPOS_DIMENSION = ["DEPARTAMENTO", "PROYECTO"] as const;
export const ORIGENES_DIMENSION = ["ASIENTO", "FACTURA_CXC", "FACTURA_CXP"] as const;
export type TipoDimension = (typeof TIPOS_DIMENSION)[number];
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const fecha = (v: unknown, campo: string) => { if (v == null || v === "") return null; const s = String(v); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw err(`${campo} inválida (AAAA-MM-DD).`, "CAMPO_INVALIDO", 400); return s; };
const tipoDe = (v: unknown): TipoDimension => { if (!(TIPOS_DIMENSION as readonly string[]).includes(String(v))) throw err("Tipo inválido (DEPARTAMENTO o PROYECTO).", "CAMPO_INVALIDO", 400); return v as TipoDimension; };
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, empresaId: number, a: AmbitoContable) => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
};
const hist = (c: PoolConnection, e: number, ent: number, id: number, accion: string, u: number, detalle: unknown) => c.execute("INSERT INTO cont_dimension_hist_lab (dimension_id, empresa_id, entidad_id, accion, usuario_id, detalle) VALUES (?,?,?,?,?,?)", [id, e, ent, accion, u, detalle == null ? null : JSON.stringify(detalle).slice(0, 1000)]);
const COLS = "id, tipo, codigo, descripcion, responsable_id, DATE_FORMAT(vigente_desde,'%Y-%m-%d') vigente_desde, DATE_FORMAT(vigente_hasta,'%Y-%m-%d') vigente_hasta, estado, centro_id, version";
const mapa = (x: RowDataPacket) => ({ id: Number(x.id), tipo: String(x.tipo) as TipoDimension, codigo: String(x.codigo), descripcion: String(x.descripcion), responsableId: x.responsable_id == null ? null : Number(x.responsable_id), vigenteDesde: x.vigente_desde ? String(x.vigente_desde) : null, vigenteHasta: x.vigente_hasta ? String(x.vigente_hasta) : null, estado: String(x.estado), centroId: x.centro_id == null ? null : Number(x.centro_id), version: Number(x.version) });
const dup = (e: unknown) => (e as { errno?: number }).errno === 1062;

async function validarCentro(c: PoolConnection, e: number, ent: number, centroId: number | null) {
  if (centroId == null) return;
  const [r] = await c.query<RowDataPacket[]>("SELECT activo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, centroId]);
  if (!r[0]) throw err("El centro de costo no existe en esta entidad.", "CENTRO_NO_ENCONTRADO", 404);
  if (Number(r[0].activo) !== 1) throw err("El centro de costo está inactivo.", "CENTRO_INACTIVO");
}
async function validarResponsable(c: PoolConnection, empresaId: number, entidadId: number, id: number | null) {
  if (id == null) return;
  const [r] = await c.query<RowDataPacket[]>("SELECT id FROM usuarios WHERE id=?", [id]);
  if (!r[0]) throw err("El responsable no existe.", "RESPONSABLE_NO_ENCONTRADO", 404);
  // CIERRE-03 P0-B: no basta con que exista; debe pertenecer a la empresa y tener acceso fiscal B1 expreso al ámbito (empresa+entidad).
  const [ue] = await c.query<RowDataPacket[]>("SELECT usuario_id FROM usuario_empresa WHERE empresa_id=? AND usuario_id=?", [empresaId, id]);
  const b = ue[0] ? await autorizarFiscalB1Tx(c, { usuarioId: id, empresaId, entidadId, accion: "consulta" }) : { permitido: false };
  if (!b.permitido) throw err("El responsable no tiene acceso autorizado a esta empresa y entidad.", "RESPONSABLE_SIN_ACCESO", 403);
}
function campos(x: Record<string, unknown>) {
  const codigo = String(x.codigo ?? "").trim().toUpperCase(); if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(codigo)) throw err("Código inválido (A-Z, 0-9, punto, guion; hasta 30).", "CAMPO_INVALIDO", 400);
  const descripcion = String(x.descripcion ?? "").replace(/\s+/g, " ").trim(); if (descripcion.length < 1 || descripcion.length > 200) throw err("La descripción es obligatoria (hasta 200).", "CAMPO_INVALIDO", 400);
  const desde = fecha(x.vigenteDesde, "vigenteDesde"), hasta = fecha(x.vigenteHasta, "vigenteHasta"); if (desde && hasta && desde > hasta) throw err("La vigencia termina antes de empezar.", "VIGENCIA_INVALIDA", 400);
  return { codigo, descripcion, desde, hasta, responsableId: x.responsableId == null || x.responsableId === "" ? null : entero(x.responsableId, "responsableId"), centroId: x.centroId == null || x.centroId === "" ? null : entero(x.centroId, "centroId") };
}

export async function crearDimensionLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const tipo = tipoDe(x.tipo), k = campos(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    await validarCentro(c, empresaId, ambito.entidadId, k.centroId); await validarResponsable(c, empresaId, ambito.entidadId, k.responsableId);
    try {
      const [r] = await c.execute("INSERT INTO cont_dimension_lab (empresa_id, entidad_id, tipo, codigo, descripcion, responsable_id, vigente_desde, vigente_hasta, centro_id, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, tipo, k.codigo, k.descripcion, k.responsableId, k.desde, k.hasta, k.centroId, ambito.usuarioId]);
      const id = Number((r as { insertId: number }).insertId); await hist(c, empresaId, ambito.entidadId, id, "CREAR", ambito.usuarioId, { tipo, codigo: k.codigo });
      return { id, tipo, codigo: k.codigo };
    } catch (e) { if (dup(e)) throw err("Ya existe una dimensión de ese tipo con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; }
  });
}

export async function editarDimensionLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const id = entero(x.dimensionId, "dimensionId"), version = entero(x.version, "version"), k = campos(x);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_dimension_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, id]);
    if (!a[0]) throw err("Dimensión no encontrada en esta entidad.", "DIMENSION_NO_ENCONTRADA", 404);
    if (Number(a[0].version) !== version) throw err("La dimensión cambió: recarga e intenta de nuevo.", "VERSION_DESACTUALIZADA");
    if (String(a[0].codigo) !== k.codigo) throw err("El código no se cambia (es la clave de las asociaciones).", "CODIGO_INMUTABLE");
    await validarCentro(c, empresaId, ambito.entidadId, k.centroId); await validarResponsable(c, empresaId, ambito.entidadId, k.responsableId);
    // Acortar la vigencia no puede dejar fuera orígenes ya asociados (se conserva la asociación histórica coherente).
    if (k.desde || k.hasta) {
      const [f] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_dimension_asoc_lab WHERE empresa_id=? AND entidad_id=? AND dimension_id=? AND activa=1", [empresaId, ambito.entidadId, id]);
      if (Number(f[0].n) > 0 && (a[0].vigente_desde !== k.desde || a[0].vigente_hasta !== k.hasta)) {
        const fuera = await origenesFueraDeVigencia(c, empresaId, ambito.entidadId, id, k.desde, k.hasta);
        if (fuera > 0) throw err(`La nueva vigencia deja fuera ${fuera} origen(es) ya asociado(s).`, "VIGENCIA_CONFLICTO");
      }
    }
    await c.execute("UPDATE cont_dimension_lab SET descripcion=?, responsable_id=?, vigente_desde=?, vigente_hasta=?, centro_id=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [k.descripcion, k.responsableId, k.desde, k.hasta, k.centroId, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, id, "EDITAR", ambito.usuarioId, { antes: mapa(a[0]), despues: { descripcion: k.descripcion, responsableId: k.responsableId, vigenteDesde: k.desde, vigenteHasta: k.hasta, centroId: k.centroId } });
    return { id, version: version + 1 };
  });
}

export async function cambiarEstadoDimensionLab(empresaId: number, ambito: AmbitoContable, x: { dimensionId: unknown; accion: unknown; version: unknown; motivo?: unknown }) {
  const id = entero(x.dimensionId, "dimensionId"), version = entero(x.version, "version"), accion = String(x.accion);
  if (accion !== "INACTIVAR" && accion !== "ACTIVAR") throw err("Acción inválida.", "CAMPO_INVALIDO", 400);
  const motivo = String(x.motivo ?? "").trim(); if (accion === "INACTIVAR" && motivo.length < 5) throw err("El motivo es obligatorio (mínimo 5 caracteres).", "MOTIVO_OBLIGATORIO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>("SELECT estado, version FROM cont_dimension_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, id]);
    if (!a[0]) throw err("Dimensión no encontrada en esta entidad.", "DIMENSION_NO_ENCONTRADA", 404);
    if (Number(a[0].version) !== version) throw err("La dimensión cambió: recarga e intenta de nuevo.", "VERSION_DESACTUALIZADA");
    const nuevo = accion === "INACTIVAR" ? "INACTIVA" : "ACTIVA"; if (a[0].estado === nuevo) return { id, estado: nuevo, repetido: true };
    await c.execute("UPDATE cont_dimension_lab SET estado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [nuevo, empresaId, ambito.entidadId, id]);
    await hist(c, empresaId, ambito.entidadId, id, accion, ambito.usuarioId, motivo ? { motivo } : null);
    return { id, estado: nuevo, version: version + 1, repetido: false };
  });
}

/** Fecha del origen (para validar vigencia) y existencia en la MISMA entidad. */
async function fechaOrigen(c: PoolConnection, e: number, ent: number, tipo: string, id: number): Promise<string> {
  const q = tipo === "ASIENTO" ? "SELECT DATE_FORMAT(fecha,'%Y-%m-%d') f FROM cont_asientos WHERE empresa_id=? AND entidad_id=? AND id=?"
    : tipo === "FACTURA_CXC" ? "SELECT DATE_FORMAT(COALESCE(fecha_emision, CURDATE()),'%Y-%m-%d') f FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?"
    : "SELECT DATE_FORMAT(fecha_documento,'%Y-%m-%d') f FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=?";
  const [r] = await c.query<RowDataPacket[]>(q, [e, ent, id]);
  if (!r[0]) throw err("El origen no existe en esta entidad.", "ORIGEN_NO_ENCONTRADO", 404);
  return String(r[0].f);
}
async function origenesFueraDeVigencia(c: PoolConnection, e: number, ent: number, dimId: number, desde: string | null, hasta: string | null) {
  const [as] = await c.query<RowDataPacket[]>("SELECT origen_tipo, origen_id FROM cont_dimension_asoc_lab WHERE empresa_id=? AND entidad_id=? AND dimension_id=? AND activa=1", [e, ent, dimId]);
  let fuera = 0;
  for (const o of as) { const f = await fechaOrigen(c, e, ent, String(o.origen_tipo), Number(o.origen_id)); if ((desde && f < desde) || (hasta && f > hasta)) fuera++; }
  return fuera;
}

/** Asocia un origen a la dimensión (una dimensión de cada tipo por origen; cambiarla retira la anterior y deja historial). No genera partidas. */
export async function asociarOrigenDimensionLab(empresaId: number, ambito: AmbitoContable, x: { dimensionId: unknown; origenTipo: unknown; origenId: unknown }) {
  const dimId = entero(x.dimensionId, "dimensionId"), origenId = entero(x.origenId, "origenId"), origenTipo = String(x.origenTipo);
  if (!(ORIGENES_DIMENSION as readonly string[]).includes(origenTipo)) throw err("Origen inválido (ASIENTO, FACTURA_CXC o FACTURA_CXP).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [d] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_dimension_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [empresaId, ambito.entidadId, dimId]);
    if (!d[0]) throw err("Dimensión no encontrada en esta entidad.", "DIMENSION_NO_ENCONTRADA", 404);
    if (d[0].estado !== "ACTIVA") throw err("La dimensión está inactiva.", "DIMENSION_INACTIVA");
    const f = await fechaOrigen(c, empresaId, ambito.entidadId, origenTipo, origenId);
    if ((d[0].vigente_desde && f < String(d[0].vigente_desde)) || (d[0].vigente_hasta && f > String(d[0].vigente_hasta))) throw err("La fecha del origen está fuera de la vigencia de la dimensión.", "FUERA_DE_VIGENCIA");
    const [p] = await c.query<RowDataPacket[]>("SELECT id, dimension_id FROM cont_dimension_asoc_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? AND tipo=? AND activa=1 FOR UPDATE", [empresaId, ambito.entidadId, origenTipo, origenId, d[0].tipo]);
    if (p[0] && Number(p[0].dimension_id) === dimId) return { dimensionId: dimId, origenTipo, origenId, repetido: true };
    if (p[0]) { await c.execute("UPDATE cont_dimension_asoc_lab SET activa=0, retirado_por=?, retirado_en=NOW(3) WHERE id=?", [ambito.usuarioId, p[0].id]); await hist(c, empresaId, ambito.entidadId, Number(p[0].dimension_id), "RETIRAR_ORIGEN", ambito.usuarioId, { origenTipo, origenId, reemplazadaPor: dimId }); }
    await c.execute("INSERT INTO cont_dimension_asoc_lab (empresa_id, entidad_id, dimension_id, tipo, origen_tipo, origen_id, asociado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, dimId, d[0].tipo, origenTipo, origenId, ambito.usuarioId]);
    await hist(c, empresaId, ambito.entidadId, dimId, "ASOCIAR_ORIGEN", ambito.usuarioId, { origenTipo, origenId });
    return { dimensionId: dimId, origenTipo, origenId, repetido: false };
  });
}

export async function retirarOrigenDimensionLab(empresaId: number, ambito: AmbitoContable, x: { dimensionId: unknown; origenTipo: unknown; origenId: unknown }) {
  const dimId = entero(x.dimensionId, "dimensionId"), origenId = entero(x.origenId, "origenId"), origenTipo = String(x.origenTipo);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [p] = await c.query<RowDataPacket[]>("SELECT id FROM cont_dimension_asoc_lab WHERE empresa_id=? AND entidad_id=? AND dimension_id=? AND origen_tipo=? AND origen_id=? AND activa=1 FOR UPDATE", [empresaId, ambito.entidadId, dimId, origenTipo, origenId]);
    if (!p[0]) return { retirado: false };
    await c.execute("UPDATE cont_dimension_asoc_lab SET activa=0, retirado_por=?, retirado_en=NOW(3) WHERE id=?", [ambito.usuarioId, p[0].id]);
    await hist(c, empresaId, ambito.entidadId, dimId, "RETIRAR_ORIGEN", ambito.usuarioId, { origenTipo, origenId });
    return { retirado: true };
  });
}

/** Listado con filtros (tipo, estado, vigente en una fecha, texto) y totales analíticos de los asientos asociados (informativos; no son un estado financiero). */
export async function listarDimensionesLab(empresaId: number, ambito: AmbitoContable, f: { tipo?: unknown; estado?: unknown; vigenteEn?: unknown; q?: unknown } = {}) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const w: string[] = ["d.empresa_id=?", "d.entidad_id=?"], p: unknown[] = [empresaId, ambito.entidadId];
    if (f.tipo) { w.push("d.tipo=?"); p.push(tipoDe(f.tipo)); }
    if (f.estado) { if (f.estado !== "ACTIVA" && f.estado !== "INACTIVA") throw err("Estado inválido.", "CAMPO_INVALIDO", 400); w.push("d.estado=?"); p.push(f.estado); }
    const en = fecha(f.vigenteEn, "vigenteEn"); if (en) { w.push("(d.vigente_desde IS NULL OR d.vigente_desde<=?)", "(d.vigente_hasta IS NULL OR d.vigente_hasta>=?)"); p.push(en, en); }
    if (f.q) { w.push("(d.codigo LIKE ? OR d.descripcion LIKE ?)"); const t = `%${String(f.q).slice(0, 60).replace(/[%_]/g, "")}%`; p.push(t, t); }
    const [r] = await c.query<RowDataPacket[]>(`SELECT d.id, d.tipo, d.codigo, d.descripcion, d.responsable_id, DATE_FORMAT(d.vigente_desde,'%Y-%m-%d') vigente_desde, DATE_FORMAT(d.vigente_hasta,'%Y-%m-%d') vigente_hasta, d.estado, d.centro_id, d.version,
      (SELECT COUNT(*) FROM cont_dimension_asoc_lab a WHERE a.dimension_id=d.id AND a.activa=1 AND a.origen_tipo='ASIENTO') asientos,
      (SELECT COUNT(*) FROM cont_dimension_asoc_lab a WHERE a.dimension_id=d.id AND a.activa=1 AND a.origen_tipo='FACTURA_CXC') facturas_cxc,
      (SELECT COUNT(*) FROM cont_dimension_asoc_lab a WHERE a.dimension_id=d.id AND a.activa=1 AND a.origen_tipo='FACTURA_CXP') facturas_cxp,
      (SELECT COALESCE(SUM(t.debe),0) FROM cont_dimension_asoc_lab a JOIN cont_asiento_detalle t ON t.asiento_id=a.origen_id AND t.empresa_id=a.empresa_id AND t.entidad_id=a.entidad_id JOIN cont_asientos s ON s.id=t.asiento_id AND s.empresa_id=t.empresa_id AND s.entidad_id=t.entidad_id AND s.estado='Registrado' WHERE a.dimension_id=d.id AND a.activa=1 AND a.origen_tipo='ASIENTO') total_debe
      FROM cont_dimension_lab d WHERE ${w.join(" AND ")} ORDER BY d.tipo, d.codigo`, p);
    const [h] = await c.query<RowDataPacket[]>("SELECT dimension_id, accion, usuario_id, detalle, creado_en FROM cont_dimension_hist_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id DESC LIMIT 200", [empresaId, ambito.entidadId]);
    return { entidadId: ambito.entidadId, aviso: "Departamentos y proyectos de laboratorio: no representan la estructura organizacional real. Las asociaciones son etiquetas analíticas y no generan partidas.",
      dimensiones: r.map(x => ({ ...mapa(x), asientos: Number(x.asientos), facturasCxc: Number(x.facturas_cxc), facturasCxp: Number(x.facturas_cxp), totalDebeAsociado: Number(x.total_debe).toFixed(2) })),
      historial: h.map(x => ({ dimensionId: Number(x.dimension_id), accion: String(x.accion), usuarioId: Number(x.usuario_id), detalle: x.detalle ? String(x.detalle) : null, creadoEn: new Date(x.creado_en).toISOString() })) };
  });
}
