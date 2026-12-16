/**
 * Centros de costo CONTABLES (MIL-ACEL-08 §5, laboratorio). Catálogo jerárquico por empresa+entidad fiscal, distribuciones porcentuales configurables y asignación de líneas de
 * partida a centros; reporte por centro conciliado contra el Estado de Resultados. No decide políticas empresariales: qué cuentas se distribuyen, con qué criterios y si se puede
 * reasignar en períodos cerrados son decisiones pendientes (aquí se BLOQUEA reasignar en período cerrado por prudencia). No modifica el catálogo de centros de Recursos Humanos.
 * Orden de bloqueos: empresa → entidad → autorización fiscal (exigirGestionTx) → centros (por id) → distribuciones → líneas de partida → asignaciones.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { calcularEstadoTx, conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";

export class ErrorCentros extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const MAX_NIVEL = 6;
const idv = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw new ErrorCentros(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const cod = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(s)) throw new ErrorCentros("Código inválido (A-Z, 0-9, punto, guion; hasta 30).", "CAMPO_INVALIDO", 400); return s; };
const nom = (v: unknown) => { const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; if (s.length < 1 || s.length > 150) throw new ErrorCentros("Nombre inválido (1–150).", "CAMPO_INVALIDO", 400); return s; };
const cent = (v: string | number): bigint => { const t = String(v), neg = t.startsWith("-"), [e, f = ""] = (neg ? t.slice(1) : t).split("."); const m = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -m : m; };
const dec = (c: bigint) => { const neg = c < BigInt(0); const a = neg ? -c : c; return `${neg ? "-" : ""}${a / BigInt(100)}.${String(a % BigInt(100)).padStart(2, "0")}`; };
/** Porcentaje con hasta 4 decimales, como entero en diezmilésimas. */
const pct = (v: unknown): number => { const s = String(v ?? ""); if (!/^\d{1,3}(\.\d{1,4})?$/.test(s)) throw new ErrorCentros("Porcentaje inválido (hasta 4 decimales).", "PORCENTAJE_INVALIDO", 400); const [e, f = ""] = s.split("."); const n = Number(e) * 10000 + Number((f + "0000").slice(0, 4)); if (n <= 0 || n > 1_000_000) throw new ErrorCentros("Cada porcentaje debe estar entre 0 y 100.", "PORCENTAJE_INVALIDO", 400); return n; };

async function escritor<T>(empresaId: number, ambito: AmbitoContable, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); return fn(c); });
}
async function lector<T>(empresaId: number, ambito: AmbitoContable, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  return conTx(async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!r.permitido) throw new ErrorCentros("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    return fn(c);
  });
}
const FILA = "id, codigo, nombre, padre_id padreId, nivel, activo, rrhh_centro_id rrhhCentroId";

async function centro(c: PoolConnection, e: number, a: number, id: number, bloquear = true) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${FILA} FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND id=?${bloquear ? " FOR UPDATE" : ""}`, [e, a, id]);
  if (!r.length) throw new ErrorCentros("Centro de costo no encontrado en esta entidad.", "CENTRO_NO_ENCONTRADO", 404);
  return r[0];
}
async function validarRrhh(c: PoolConnection, empresaId: number, id: unknown) {
  if (id == null) return null;
  const n = idv(id, "Centro de RR. HH.");
  try { const [r] = await c.query<RowDataPacket[]>("SELECT id FROM centros_costo WHERE empresa_id=? AND id=?", [empresaId, n]); if (!r.length) throw new ErrorCentros("El centro de Recursos Humanos no existe en esta empresa.", "RRHH_NO_ENCONTRADO", 404); }
  catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") throw new ErrorCentros("El catálogo de Recursos Humanos no está disponible.", "RRHH_NO_DISPONIBLE"); throw e; }
  return n;
}
/** Nivel del nodo y profundidad máxima de su subárbol (para validar un cambio de padre sin ciclos). */
async function subarbol(c: PoolConnection, e: number, a: number, raiz: number) {
  const [todos] = await c.query<RowDataPacket[]>("SELECT id, padre_id FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [e, a]);
  const hijos = new Map<number, number[]>(); for (const r of todos) if (r.padre_id != null) hijos.set(Number(r.padre_id), [...(hijos.get(Number(r.padre_id)) ?? []), Number(r.id)]);
  const ids = new Set<number>([raiz]); let prof = 0, nivel = [raiz];
  while (nivel.length) { const sig = nivel.flatMap(i => hijos.get(i) ?? []); if (sig.length) prof++; sig.forEach(i => ids.add(i)); nivel = sig; }
  return { ids, prof };
}

export async function crearCentro(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; padreId?: unknown; rrhhCentroId?: unknown }) {
  const codigo = cod(d.codigo), nombre = nom(d.nombre);
  return escritor(empresaId, ambito, async c => {
    let nivel = 1, padre: number | null = null;
    if (d.padreId != null) { const p = await centro(c, empresaId, ambito.entidadId, idv(d.padreId, "Padre")); if (!Number(p.activo)) throw new ErrorCentros("El centro padre está inactivo.", "PADRE_INACTIVO"); if (Number(p.nivel) >= MAX_NIVEL) throw new ErrorCentros(`La jerarquía admite hasta ${MAX_NIVEL} niveles.`, "NIVEL_EXCEDIDO"); nivel = Number(p.nivel) + 1; padre = Number(p.id); }
    const rrhh = await validarRrhh(c, empresaId, d.rrhhCentroId);
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_centros_costo (empresa_id, entidad_id, codigo, nombre, padre_id, nivel, rrhh_centro_id, creado_por) VALUES (?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, padre, nivel, rrhh, usuarioId]);
      return { id: Number(r.insertId), codigo, nombre, padreId: padre, nivel, activo: true };
    } catch (e) { if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorCentros("Ya existe un centro con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; }
  });
}

export async function actualizarCentro(empresaId: number, ambito: AmbitoContable, id: unknown, d: { nombre?: unknown; padreId?: unknown; activo?: unknown }) {
  const centroId = idv(id, "Centro");
  return escritor(empresaId, ambito, async c => {
    const actual = await centro(c, empresaId, ambito.entidadId, centroId);
    const nombre = d.nombre === undefined ? String(actual.nombre) : nom(d.nombre);
    let padre = actual.padreId == null ? null : Number(actual.padreId), nivel = Number(actual.nivel);
    if (d.padreId !== undefined) {
      const sub = await subarbol(c, empresaId, ambito.entidadId, centroId);
      if (d.padreId === null) { padre = null; nivel = 1; }
      else {
        const np = await centro(c, empresaId, ambito.entidadId, idv(d.padreId, "Padre"));
        if (sub.ids.has(Number(np.id))) throw new ErrorCentros("Un centro no puede colgar de sí mismo ni de uno de sus descendientes.", "CICLO");
        if (!Number(np.activo)) throw new ErrorCentros("El centro padre está inactivo.", "PADRE_INACTIVO");
        nivel = Number(np.nivel) + 1; padre = Number(np.id);
      }
      if (nivel + sub.prof > MAX_NIVEL) throw new ErrorCentros(`La jerarquía admite hasta ${MAX_NIVEL} niveles.`, "NIVEL_EXCEDIDO");
    }
    let activo = Number(actual.activo);
    if (d.activo !== undefined) {
      if (typeof d.activo !== "boolean") throw new ErrorCentros("«activo» debe ser booleano.", "CAMPO_INVALIDO", 400);
      if (!d.activo) {
        const [h] = await c.query<RowDataPacket[]>("SELECT id FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? AND padre_id=? AND activo=1 LIMIT 1 FOR UPDATE", [empresaId, ambito.entidadId, centroId]);
        if (h.length) throw new ErrorCentros("Desactiva primero los centros hijos activos.", "HIJOS_ACTIVOS");
        const [dl] = await c.query<RowDataPacket[]>(`SELECT 1 FROM cont_cc_distribucion_lineas l JOIN cont_cc_distribuciones d ON d.empresa_id=l.empresa_id AND d.entidad_id=l.entidad_id AND d.id=l.distribucion_id AND d.activa=1
          WHERE l.empresa_id=? AND l.entidad_id=? AND l.centro_id=? LIMIT 1`, [empresaId, ambito.entidadId, centroId]);
        if (dl.length) throw new ErrorCentros("El centro participa en una distribución activa; desactívala primero.", "EN_DISTRIBUCION_ACTIVA");
      }
      activo = d.activo ? 1 : 0;
    }
    await c.execute("UPDATE cont_centros_costo SET nombre=?, padre_id=?, activo=? WHERE empresa_id=? AND entidad_id=? AND id=?", [nombre, padre, activo, empresaId, ambito.entidadId, centroId]);
    // los niveles de los descendientes siguen al cambio de padre
    if (padre !== actual.padreId && d.padreId !== undefined) {
      const sub = await subarbol(c, empresaId, ambito.entidadId, centroId); const delta = nivel - Number(actual.nivel);
      if (delta !== 0) await c.query(`UPDATE cont_centros_costo SET nivel = nivel + ? WHERE empresa_id=? AND entidad_id=? AND id IN (${[...sub.ids].filter(i => i !== centroId).join(",") || "0"})`, [delta, empresaId, ambito.entidadId]);
      await c.query("UPDATE cont_centros_costo SET nivel=? WHERE empresa_id=? AND entidad_id=? AND id=?", [nivel, empresaId, ambito.entidadId, centroId]);
    }
    return { id: centroId, nombre, padreId: padre, nivel, activo: activo === 1 };
  });
}

export async function listarCentros(empresaId: number, ambito: AmbitoContable) {
  return lector(empresaId, ambito, async c => (await c.query<RowDataPacket[]>(`SELECT ${FILA} FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? ORDER BY nivel, codigo`, [empresaId, ambito.entidadId]))[0].map(r => ({ id: Number(r.id), codigo: String(r.codigo), nombre: String(r.nombre), padreId: r.padreId == null ? null : Number(r.padreId), nivel: Number(r.nivel), activo: Number(r.activo) === 1, rrhhCentroId: r.rrhhCentroId == null ? null : Number(r.rrhhCentroId) })));
}

export async function definirDistribucion(empresaId: number, usuarioId: number, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; lineas: unknown }) {
  const codigo = cod(d.codigo), nombre = nom(d.nombre);
  if (!Array.isArray(d.lineas) || d.lineas.length < 1 || d.lineas.length > 100) throw new ErrorCentros("Envía entre 1 y 100 líneas de distribución.", "CAMPO_INVALIDO", 400);
  const lineas = d.lineas.map(x => ({ centroId: idv((x as { centroId?: unknown }).centroId, "Centro"), p: pct((x as { porcentaje?: unknown }).porcentaje) }));
  if (new Set(lineas.map(l => l.centroId)).size !== lineas.length) throw new ErrorCentros("Un centro no puede repetirse en la distribución.", "CENTRO_REPETIDO", 400);
  if (lineas.reduce((s, l) => s + l.p, 0) !== 1_000_000) throw new ErrorCentros("Los porcentajes deben sumar exactamente 100.", "PORCENTAJES_NO_SUMAN_100", 400);
  return escritor(empresaId, ambito, async c => {
    for (const l of [...lineas].sort((a, b) => a.centroId - b.centroId)) { const ct = await centro(c, empresaId, ambito.entidadId, l.centroId); if (!Number(ct.activo)) throw new ErrorCentros(`El centro ${ct.codigo} está inactivo.`, "CENTRO_INACTIVO"); }
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_cc_distribuciones (empresa_id, entidad_id, codigo, nombre, creado_por) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, usuarioId]);
      for (const l of lineas) await c.execute("INSERT INTO cont_cc_distribucion_lineas (empresa_id, entidad_id, distribucion_id, centro_id, porcentaje) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, r.insertId, l.centroId, (l.p / 10000).toFixed(4)]);
      return { id: Number(r.insertId), codigo };
    } catch (e) { if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorCentros("Ya existe una distribución con ese código.", "CODIGO_DUPLICADO"); throw e; }
  });
}
export async function cambiarDistribucionActiva(empresaId: number, ambito: AmbitoContable, id: unknown, activa: boolean) {
  const did = idv(id, "Distribución");
  return escritor(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cc_distribuciones WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, did]);
    if (!r.length) throw new ErrorCentros("Distribución no encontrada en esta entidad.", "DISTRIBUCION_NO_ENCONTRADA", 404);
    await c.execute("UPDATE cont_cc_distribuciones SET activa=? WHERE empresa_id=? AND entidad_id=? AND id=?", [activa ? 1 : 0, empresaId, ambito.entidadId, did]);
    return { id: did, activa };
  });
}

/** Reparte `total` (centavos) según porcentajes en diezmilésimas por mayor residuo (empate: menor centro). La suma de las partes es EXACTAMENTE `total`. */
export function repartir(total: bigint, partes: { centroId: number; p: number }[]): { centroId: number; monto: bigint }[] {
  const base = partes.map(x => ({ centroId: x.centroId, monto: (total * BigInt(x.p)) / BigInt(1_000_000), resto: (total * BigInt(x.p)) % BigInt(1_000_000) }));
  let falta = total - base.reduce((s, x) => s + x.monto, BigInt(0));
  for (const x of [...base].sort((a, b) => (a.resto === b.resto ? a.centroId - b.centroId : a.resto > b.resto ? -1 : 1))) { if (falta <= BigInt(0)) break; x.monto += BigInt(1); falta -= BigInt(1); }
  return base.map(({ centroId, monto }) => ({ centroId, monto }));
}

/** Asigna (reemplazando) la línea de partida a centros: por una distribución configurada o por montos explícitos. Falla si los montos no suman el importe de la línea. */
export async function asignarLinea(empresaId: number, usuarioId: number, ambito: AmbitoContable, detalleId: unknown, d: { distribucionId?: unknown; asignaciones?: unknown }) {
  const did = idv(detalleId, "Línea");
  if ((d.distribucionId == null) === (d.asignaciones == null)) throw new ErrorCentros("Indica una distribución O montos explícitos.", "CAMPO_INVALIDO", 400);
  return escritor(empresaId, ambito, async c => {
    const [ln] = await c.query<RowDataPacket[]>(`SELECT d.id, d.debe, d.haber, a.fecha, a.estado FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id
      WHERE d.empresa_id=? AND d.entidad_id=? AND d.id=? FOR UPDATE`, [empresaId, ambito.entidadId, did]);
    if (!ln.length) throw new ErrorCentros("Línea de partida no encontrada en esta entidad.", "LINEA_NO_ENCONTRADA", 404);
    if (ln[0].estado !== "Registrado") throw new ErrorCentros("Solo se asignan líneas de partidas registradas.", "PARTIDA_NO_REGISTRADA");
    try {
      const [p] = await c.query<RowDataPacket[]>("SELECT 1 FROM cont_periodos WHERE empresa_id=? AND entidad_id=? AND estado='CERRADO' AND fecha_inicio<=? AND fecha_fin>=? LIMIT 1", [empresaId, ambito.entidadId, ln[0].fecha, ln[0].fecha]);
      if (p.length) throw new ErrorCentros("El período de la partida está cerrado: la reasignación está bloqueada (política pendiente).", "PERIODO_CERRADO");
    } catch (e) { if ((e as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw e; }
    const total = cent(Number(ln[0].debe) > 0 ? String(ln[0].debe) : String(ln[0].haber));
    let partes: { centroId: number; monto: bigint }[]; let distribucion: number | null = null;
    if (d.distribucionId != null) {
      distribucion = idv(d.distribucionId, "Distribución");
      const [dist] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_cc_distribuciones WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, distribucion]);
      if (!dist.length) throw new ErrorCentros("Distribución no encontrada en esta entidad.", "DISTRIBUCION_NO_ENCONTRADA", 404);
      if (!Number(dist[0].activa)) throw new ErrorCentros("La distribución está inactiva.", "DISTRIBUCION_INACTIVA");
      const [ls] = await c.query<RowDataPacket[]>("SELECT centro_id, porcentaje FROM cont_cc_distribucion_lineas WHERE empresa_id=? AND entidad_id=? AND distribucion_id=? ORDER BY centro_id", [empresaId, ambito.entidadId, distribucion]);
      partes = repartir(total, ls.map(x => ({ centroId: Number(x.centro_id), p: Math.round(Number(x.porcentaje) * 10000) })));
    } else {
      if (!Array.isArray(d.asignaciones) || d.asignaciones.length < 1 || d.asignaciones.length > 100) throw new ErrorCentros("Envía entre 1 y 100 asignaciones.", "CAMPO_INVALIDO", 400);
      partes = d.asignaciones.map(x => { const m = String((x as { monto?: unknown }).monto ?? ""); if (!/^\d{1,12}\.\d{2}$/.test(m) || cent(m) <= BigInt(0)) throw new ErrorCentros("Monto inválido (dos decimales, mayor que cero).", "MONTO_INVALIDO", 400); return { centroId: idv((x as { centroId?: unknown }).centroId, "Centro"), monto: cent(m) }; });
      if (new Set(partes.map(x => x.centroId)).size !== partes.length) throw new ErrorCentros("Un centro no puede repetirse.", "CENTRO_REPETIDO", 400);
      if (partes.reduce((s, x) => s + x.monto, BigInt(0)) !== total) throw new ErrorCentros(`Los montos deben sumar exactamente el importe de la línea (${dec(total)}).`, "MONTOS_NO_SUMAN", 400);
    }
    partes = partes.filter(x => x.monto > BigInt(0));
    for (const x of [...partes].sort((a, b) => a.centroId - b.centroId)) { const ct = await centro(c, empresaId, ambito.entidadId, x.centroId); if (!Number(ct.activo)) throw new ErrorCentros(`El centro ${ct.codigo} está inactivo.`, "CENTRO_INACTIVO"); }
    await c.query("DELETE FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id=?", [empresaId, ambito.entidadId, did]);
    for (const x of partes) await c.execute("INSERT INTO cont_cc_asignaciones (empresa_id, entidad_id, detalle_id, centro_id, monto, distribucion_id, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, did, x.centroId, dec(x.monto), distribucion, usuarioId]);
    return { detalleId: did, total: dec(total), asignaciones: partes.map(x => ({ centroId: x.centroId, monto: dec(x.monto) })) };
  });
}

/** Un reverso contable invierte las líneas de su original: copia las asignaciones para que el reporte por centro neutralice el efecto (línea a línea por cuenta e importe). */
export async function copiarAsignacionesAReverso(empresaId: number, usuarioId: number, ambito: AmbitoContable, asientoOrigenId: unknown, asientoReversoId: unknown) {
  const o = idv(asientoOrigenId, "Partida original"), r = idv(asientoReversoId, "Partida de reverso");
  return escritor(empresaId, ambito, async c => {
    const lin = async (a: number) => (await c.query<RowDataPacket[]>("SELECT id, cuenta_id, debe, haber FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? ORDER BY id FOR UPDATE", [empresaId, ambito.entidadId, a]))[0];
    const [lo, lr] = [await lin(o), await lin(r)];
    if (!lo.length || !lr.length) throw new ErrorCentros("Partida no encontrada en esta entidad.", "PARTIDA_NO_ENCONTRADA", 404);
    const usados = new Set<number>(); let copiadas = 0;
    for (const a of lo) {
      const im = Number(a.debe) > 0 ? Number(a.debe) : Number(a.haber);
      const par = lr.find(x => !usados.has(Number(x.id)) && x.cuenta_id === a.cuenta_id && (Number(a.debe) > 0 ? Number(x.haber) === im : Number(x.debe) === im));
      if (!par) continue; usados.add(Number(par.id));
      const [as] = await c.query<RowDataPacket[]>("SELECT centro_id, monto, distribucion_id FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id=? FOR UPDATE", [empresaId, ambito.entidadId, a.id]);
      await c.query("DELETE FROM cont_cc_asignaciones WHERE empresa_id=? AND entidad_id=? AND detalle_id=?", [empresaId, ambito.entidadId, par.id]);
      for (const x of as) { await c.execute("INSERT INTO cont_cc_asignaciones (empresa_id, entidad_id, detalle_id, centro_id, monto, distribucion_id, creado_por) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, par.id, x.centro_id, x.monto, x.distribucion_id, usuarioId]); copiadas++; }
    }
    return { copiadas };
  });
}

/**
 * Estado de resultados POR CENTRO: ingresos y gastos asignados (naturaleza de la cuenta según su clasificación), acumulados por jerarquía, más la fila «sin asignar», y conciliación del total
 * contra el Estado de Resultados oficial del mismo rango (que excluye las partidas de cierre). `conciliado` es falso si algo no cuadra.
 */
export async function reportePorCentro(empresaId: number, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown }) {
  const f = (v: unknown) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v)) throw new ErrorCentros("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return v; };
  const desde = f(d.desde), hasta = f(d.hasta); if (desde > hasta) throw new ErrorCentros("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400);
  return lector(empresaId, ambito, async c => {
    const [cs] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre, padre_id, nivel, activo FROM cont_centros_costo WHERE empresa_id=? AND entidad_id=? ORDER BY nivel, codigo", [empresaId, ambito.entidadId]);
    const [lineas] = await c.query<RowDataPacket[]>(`SELECT d.id detalle, k.grupo, d.debe, d.haber FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
      JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id AND k.grupo IN ('INGRESO','GASTO')
      LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
      WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha>=? AND a.fecha<=? AND ci.id IS NULL`, [empresaId, ambito.entidadId, desde, hasta]);
    const [asig] = await c.query<RowDataPacket[]>(`SELECT s.detalle_id, s.centro_id, s.monto FROM cont_cc_asignaciones s WHERE s.empresa_id=? AND s.entidad_id=? AND s.detalle_id IN (${lineas.length ? lineas.map(l => Number(l.detalle)).join(",") : "0"})`, [empresaId, ambito.entidadId]);
    const porLinea = new Map<number, RowDataPacket[]>(); for (const a of asig) porLinea.set(Number(a.detalle_id), [...(porLinea.get(Number(a.detalle_id)) ?? []), a]);
    const acc = new Map<number | "SIN", { ing: bigint; gas: bigint }>(); const z = () => ({ ing: BigInt(0), gas: BigInt(0) });
    const suma = (k: number | "SIN", grupo: string, debito: boolean, m: bigint) => { const x = acc.get(k) ?? z(); const nat = grupo === "INGRESO" ? (debito ? -m : m) : (debito ? m : -m); if (grupo === "INGRESO") x.ing += nat; else x.gas += nat; acc.set(k, x); };
    for (const l of lineas) {
      const debito = Number(l.debe) > 0, total = cent(debito ? String(l.debe) : String(l.haber)), asignadas = porLinea.get(Number(l.detalle)) ?? [];
      if (!asignadas.length) { suma("SIN", String(l.grupo), debito, total); continue; }
      for (const a of asignadas) suma(Number(a.centro_id), String(l.grupo), debito, cent(String(a.monto)));
    }
    const propios = new Map<number, { ing: bigint; gas: bigint }>(cs.map(x => [Number(x.id), acc.get(Number(x.id)) ?? z()]));
    const hijos = new Map<number, number[]>(); for (const x of cs) if (x.padre_id != null) hijos.set(Number(x.padre_id), [...(hijos.get(Number(x.padre_id)) ?? []), Number(x.id)]);
    const acumulado = (id: number): { ing: bigint; gas: bigint } => { const p = propios.get(id)!; return (hijos.get(id) ?? []).reduce((s, h) => { const a = acumulado(h); return { ing: s.ing + a.ing, gas: s.gas + a.gas }; }, { ...p }); };
    const filas = cs.map(x => { const p = propios.get(Number(x.id))!, t = acumulado(Number(x.id)); return { centroId: Number(x.id), codigo: String(x.codigo), nombre: String(x.nombre), padreId: x.padre_id == null ? null : Number(x.padre_id), nivel: Number(x.nivel), activo: Number(x.activo) === 1,
      propio: { ingresos: dec(p.ing), gastos: dec(p.gas), resultado: dec(p.ing - p.gas) }, acumulado: { ingresos: dec(t.ing), gastos: dec(t.gas), resultado: dec(t.ing - t.gas) } }; });
    const sin = acc.get("SIN") ?? z();
    const totalAsig = [...propios.values()].reduce((s, x) => s + x.ing - x.gas, BigInt(0));
    const oficial = (await calcularEstadoTx(c, empresaId, ambito.entidadId, "ESTADO_RESULTADOS", { desde, hasta })).resultado as unknown as { resultado: string };
    const total = totalAsig + sin.ing - sin.gas;
    return { desde, hasta, centros: filas, sinAsignar: { ingresos: dec(sin.ing), gastos: dec(sin.gas), resultado: dec(sin.ing - sin.gas) }, totalAsignado: dec(totalAsig), totalReporte: dec(total), resultadoEstado: oficial.resultado, conciliado: dec(total) === dec(cent(oficial.resultado)),
      etiqueta: "Distribución y criterios de laboratorio: no son una política empresarial aprobada." };
  });
}

export async function listarDistribuciones(empresaId: number, ambito: AmbitoContable) {
  return lector(empresaId, ambito, async c => {
    const [ds] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre, activa FROM cont_cc_distribuciones WHERE empresa_id=? AND entidad_id=? ORDER BY codigo", [empresaId, ambito.entidadId]);
    const [ls] = await c.query<RowDataPacket[]>("SELECT l.distribucion_id, l.centro_id, l.porcentaje, k.codigo FROM cont_cc_distribucion_lineas l JOIN cont_centros_costo k ON k.empresa_id=l.empresa_id AND k.entidad_id=l.entidad_id AND k.id=l.centro_id WHERE l.empresa_id=? AND l.entidad_id=? ORDER BY l.distribucion_id, k.codigo", [empresaId, ambito.entidadId]);
    return ds.map(d => ({ id: Number(d.id), codigo: String(d.codigo), nombre: String(d.nombre), activa: Number(d.activa) === 1,
      lineas: ls.filter(l => Number(l.distribucion_id) === Number(d.id)).map(l => ({ centroId: Number(l.centro_id), codigo: String(l.codigo), porcentaje: String(l.porcentaje) })) }));
  });
}

/** Líneas de ingreso/gasto de partidas REGISTRADAS del rango (sin partidas de cierre) con su importe y lo ya asignado a centros. Base de la pantalla de asignación. */
export async function lineasAsignables(empresaId: number, ambito: AmbitoContable, d: { desde: unknown; hasta: unknown }) {
  const f = (v: unknown) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v)) throw new ErrorCentros("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return v; };
  const desde = f(d.desde), hasta = f(d.hasta); if (desde > hasta) throw new ErrorCentros("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400);
  return lector(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT d.id detalle, a.numero, DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha, cu.codigo cuenta, cu.nombre cuenta_nombre, k.grupo, d.debe, d.haber,
        (SELECT COALESCE(SUM(s.monto),0) FROM cont_cc_asignaciones s WHERE s.detalle_id=d.id) asignado
      FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
      JOIN cont_cuentas cu ON cu.empresa_id=d.empresa_id AND cu.entidad_id=d.entidad_id AND cu.id=d.cuenta_id
      JOIN cont_estado_clasificacion k ON k.empresa_id=d.empresa_id AND k.entidad_id=d.entidad_id AND k.cuenta_id=d.cuenta_id AND k.grupo IN ('INGRESO','GASTO')
      LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
      WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha BETWEEN ? AND ? AND ci.id IS NULL ORDER BY a.fecha, a.id, d.id LIMIT 500`, [empresaId, ambito.entidadId, desde, hasta]);
    return r.map(x => { const debito = Number(x.debe) > 0, importe = dec(cent(String(debito ? x.debe : x.haber))); return { detalleId: Number(x.detalle), asiento: String(x.numero), fecha: String(x.fecha), cuenta: `${x.cuenta} ${x.cuenta_nombre}`, grupo: String(x.grupo), lado: debito ? "DEBE" : "HABER", importe, asignado: dec(cent(String(x.asignado))), completa: cent(String(x.asignado)) === cent(importe) }; });
  });
}

const celdaCsv = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export function csvReportePorCentro(r: Awaited<ReturnType<typeof reportePorCentro>>) {
  const fila = (x: string[]) => x.map(celdaCsv).join(",");
  return [`# ${r.etiqueta}`, `# reporte=centros-de-costo desde=${r.desde} hasta=${r.hasta} conciliado=${r.conciliado ? "SI" : "NO"}`, "codigo,nombre,ingresos_propios,gastos_propios,resultado_propio,ingresos_acumulados,gastos_acumulados,resultado_acumulado",
    ...r.centros.map(x => fila([x.codigo, x.nombre, x.propio.ingresos, x.propio.gastos, x.propio.resultado, x.acumulado.ingresos, x.acumulado.gastos, x.acumulado.resultado])),
    fila(["(sin asignar)", "", r.sinAsignar.ingresos, r.sinAsignar.gastos, r.sinAsignar.resultado, "", "", ""]), fila(["TOTAL REPORTE", "", "", "", r.totalReporte, "", "", ""]), fila(["RESULTADO ESTADO", "", "", "", r.resultadoEstado, "", "", ""])].join("\n") + "\n";
}

/** Excel del estado de resultados por centro de costo (importes como números exactos de centavos; el aviso de laboratorio va en la hoja). */
export async function xlsxReportePorCentro(r: Awaited<ReturnType<typeof reportePorCentro>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Resultados por centro");
  ws.addRow(["Estado de resultados por centro de costo"]).font = { bold: true, size: 14 }; ws.addRow([`Período: ${r.desde} a ${r.hasta}`]); ws.addRow([r.etiqueta]); ws.addRow([`Conciliado con el Estado de resultados: ${r.conciliado ? "SÍ" : "NO"}`]); ws.addRow([]);
  const h = ws.addRow(["Código", "Nombre", "Ingresos propios", "Gastos propios", "Resultado propio", "Ingresos acumulados", "Gastos acumulados", "Resultado acumulado"]); h.font = { bold: true };
  const n = (v: string) => Number(v);
  const fila = (x: (string | number)[]) => { const row = ws.addRow(x); for (let i = 3; i <= 8; i++) row.getCell(i).numFmt = "#,##0.00"; return row; };
  for (const x of r.centros) fila([x.codigo, x.nombre, n(x.propio.ingresos), n(x.propio.gastos), n(x.propio.resultado), n(x.acumulado.ingresos), n(x.acumulado.gastos), n(x.acumulado.resultado)]);
  fila(["(sin asignar)", "Líneas sin centro", n(r.sinAsignar.ingresos), n(r.sinAsignar.gastos), n(r.sinAsignar.resultado), "", "", ""]).font = { italic: true };
  fila(["TOTAL REPORTE", "", "", "", n(r.totalReporte), "", "", ""]).font = { bold: true }; fila(["RESULTADO DEL ESTADO", "", "", "", n(r.resultadoEstado), "", "", ""]).font = { bold: true };
  ws.getColumn(1).width = 16; ws.getColumn(2).width = 36; for (let i = 3; i <= 8; i++) ws.getColumn(i).width = 20;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
