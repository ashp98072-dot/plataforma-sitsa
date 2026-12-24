/**
 * MIL-ACEL-CIERRE-02 B4 (L01, SOLO laboratorio): INVENTARIO INICIAL — artículos, ubicaciones, entradas, salidas, traslados, existencias, kárdex, trazabilidad, reverso, duplicados (clave idempotente)
 * y control de inventario NEGATIVO (siempre bloqueado). Método de valoración configurable (PROMEDIO | PEPS) con datos sintéticos; se bloquea al existir movimientos. NO define política de costeo
 * corporativa y NO genera partidas contables (sin posteo automático). No reutiliza ni modifica Flota/Compras/canecas/tarimas/RR. HH.: es un módulo de laboratorio independiente.
 * Orden de bloqueos: empresa → entidad → B1 (exigirGestionTx) → configuración → saldos por (artículo, ubicación) ascendente → capas (PEPS) por id.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export class ErrorInventario extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorInventario(m, c, s);
export const METODOS = ["PROMEDIO", "PEPS"] as const;
type Metodo = (typeof METODOS)[number];
const entero = (v: unknown, campo: string) => { const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };
const cantidad = (v: unknown, campo = "cantidad") => { const s = String(v ?? ""); if (!/^\d{1,12}(\.\d{1,3})?$/.test(s) || new Decimal(s).lte(0)) throw err(`${campo} inválida (positiva, hasta 3 decimales).`, "CANTIDAD_INVALIDA", 400); return new Decimal(s); };
const costo = (v: unknown) => { const s = String(v ?? ""); if (!/^\d{1,12}(\.\d{1,4})?$/.test(s)) throw err("costoUnitario inválido (no negativo, hasta 4 decimales).", "COSTO_INVALIDO", 400); return new Decimal(s); };
const fecha = (v: unknown) => { const s = String(v ?? ""); if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw err("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return s; };
const clave = (v: unknown) => { const s = String(v ?? ""); if (!/^[A-Za-z0-9._:-]{8,64}$/.test(s)) throw err("La clave de idempotencia es obligatoria (8–64 caracteres A-Z, 0-9, . _ : -).", "CLAVE_INVALIDA", 400); return s; };
const ref = (v: unknown) => { const s = String(v ?? "").trim(); if (s.length > 100) throw err("Referencia demasiado larga.", "CAMPO_INVALIDO", 400); return s || null; };
const r2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const labTx = async (c: PoolConnection) => { if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404); };
const consultaTx = async (c: PoolConnection, empresaId: number, a: AmbitoContable) => { const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId, entidadId: a.entidadId, accion: "consulta" }); if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403); };
const dup = (e: unknown) => (e as { errno?: number }).errno === 1062;

async function metodoTx(c: PoolConnection, e: number, ent: number, bloquear = false): Promise<Metodo> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT metodo FROM inv_config_lab WHERE empresa_id=? AND entidad_id=?${bloquear ? " FOR UPDATE" : ""}`, [e, ent]);
  return (r[0]?.metodo ?? "PROMEDIO") as Metodo;
}
export async function definirMetodoInventarioLab(empresaId: number, ambito: AmbitoContable, x: { metodo: unknown; version?: unknown }) {
  const metodo = String(x.metodo); if (!(METODOS as readonly string[]).includes(metodo)) throw err("Método inválido (PROMEDIO o PEPS).", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const [a] = await c.query<RowDataPacket[]>("SELECT metodo, version FROM inv_config_lab WHERE empresa_id=? AND entidad_id=? FOR UPDATE", [empresaId, ambito.entidadId]);
    if (a[0] && a[0].metodo === metodo) return { metodo, version: Number(a[0].version), repetido: true };
    if (a[0] && x.version != null && Number(x.version) !== Number(a[0].version)) throw err("La configuración cambió: recarga e intenta de nuevo.", "VERSION_DESACTUALIZADA");
    const [m] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    if (Number(m[0].n) > 0) throw err("El método de valoración no se cambia cuando ya existen movimientos.", "METODO_BLOQUEADO");
    if (a[0]) await c.execute("UPDATE inv_config_lab SET metodo=?, version=version+1, actualizado_por=? WHERE empresa_id=? AND entidad_id=?", [metodo, ambito.usuarioId, empresaId, ambito.entidadId]);
    else await c.execute("INSERT INTO inv_config_lab (empresa_id, entidad_id, metodo, actualizado_por) VALUES (?,?,?,?)", [empresaId, ambito.entidadId, metodo, ambito.usuarioId]);
    await c.execute("INSERT INTO inv_config_hist_lab (empresa_id, entidad_id, metodo_anterior, metodo_nuevo, usuario_id) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, a[0]?.metodo ?? null, metodo, ambito.usuarioId]);
    return { metodo, version: a[0] ? Number(a[0].version) + 1 : 1, repetido: false };
  });
}

function codDesc(x: Record<string, unknown>, unidad: boolean) {
  const codigo = String(x.codigo ?? "").trim().toUpperCase(); if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(codigo)) throw err("Código inválido (A-Z, 0-9, punto, guion; hasta 30).", "CAMPO_INVALIDO", 400);
  const descripcion = String(x.descripcion ?? "").replace(/\s+/g, " ").trim(); if (!descripcion || descripcion.length > 200) throw err("La descripción es obligatoria (hasta 200).", "CAMPO_INVALIDO", 400);
  const u = unidad ? String(x.unidad ?? "").trim().toUpperCase() : ""; if (unidad && !/^[A-Z0-9]{1,12}$/.test(u)) throw err("Unidad inválida (1–12, A-Z 0-9).", "CAMPO_INVALIDO", 400);
  return { codigo, descripcion, unidad: u };
}
export async function crearItemInventarioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const k = codDesc(x, true);
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    try { const [r] = await c.execute("INSERT INTO inv_item_lab (empresa_id, entidad_id, codigo, descripcion, unidad, creado_por) VALUES (?,?,?,?,?,?)", [empresaId, ambito.entidadId, k.codigo, k.descripcion, k.unidad, ambito.usuarioId]); return { id: Number((r as { insertId: number }).insertId), codigo: k.codigo }; }
    catch (e) { if (dup(e)) throw err("Ya existe un artículo con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; } });
}
export async function crearUbicacionInventarioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const k = codDesc(x, false);
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    try { const [r] = await c.execute("INSERT INTO inv_ubicacion_lab (empresa_id, entidad_id, codigo, descripcion, creado_por) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, k.codigo, k.descripcion, ambito.usuarioId]); return { id: Number((r as { insertId: number }).insertId), codigo: k.codigo }; }
    catch (e) { if (dup(e)) throw err("Ya existe una ubicación con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; } });
}
export async function cambiarEstadoCatalogoInventarioLab(empresaId: number, ambito: AmbitoContable, x: { tipo: unknown; id: unknown; estado: unknown }) {
  const tipo = String(x.tipo), id = entero(x.id, "id"), estado = String(x.estado);
  const [tabla, ok] = tipo === "ITEM" ? ["inv_item_lab", ["ACTIVO", "INACTIVO"]] : tipo === "UBICACION" ? ["inv_ubicacion_lab", ["ACTIVA", "INACTIVA"]] : [null, []];
  if (!tabla || !ok.includes(estado)) throw err("Tipo o estado inválido.", "CAMPO_INVALIDO", 400);
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const [r] = await c.execute(`UPDATE ${tabla} SET estado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?`, [estado, empresaId, ambito.entidadId, id]);
    if (!(r as { affectedRows: number }).affectedRows) throw err("No encontrado en esta entidad.", "NO_ENCONTRADO", 404); return { tipo, id, estado }; });
}

async function validarCatalogo(c: PoolConnection, e: number, ent: number, itemId: number, ubIds: number[]) {
  const [i] = await c.query<RowDataPacket[]>("SELECT estado FROM inv_item_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, itemId]);
  if (!i[0]) throw err("Artículo no encontrado en esta entidad.", "ITEM_NO_ENCONTRADO", 404); if (i[0].estado !== "ACTIVO") throw err("El artículo está inactivo.", "ITEM_INACTIVO");
  for (const u of ubIds) { const [r] = await c.query<RowDataPacket[]>("SELECT estado FROM inv_ubicacion_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [e, ent, u]); if (!r[0]) throw err("Ubicación no encontrada en esta entidad.", "UBICACION_NO_ENCONTRADA", 404); if (r[0].estado !== "ACTIVA") throw err("La ubicación está inactiva.", "UBICACION_INACTIVA"); }
}
/** Bloquea (y crea si falta) el saldo de cada ubicación, en orden ascendente para evitar interbloqueos. */
async function saldos(c: PoolConnection, e: number, ent: number, itemId: number, ubIds: number[]) {
  const out = new Map<number, { cantidad: Decimal; valor: Decimal }>();
  for (const u of [...new Set(ubIds)].sort((a, b) => a - b)) {
    await c.execute("INSERT IGNORE INTO inv_saldo_lab (empresa_id, entidad_id, item_id, ubicacion_id) VALUES (?,?,?,?)", [e, ent, itemId, u]);
    const [s] = await c.query<RowDataPacket[]>("SELECT cantidad, valor FROM inv_saldo_lab WHERE empresa_id=? AND entidad_id=? AND item_id=? AND ubicacion_id=? FOR UPDATE", [e, ent, itemId, u]);
    out.set(u, { cantidad: new Decimal(String(s[0].cantidad)), valor: new Decimal(String(s[0].valor)) });
  }
  return out;
}
type Mov = { tipo: string; sentido: "E" | "S"; itemId: number; ubicacionId: number; cantidad: Decimal; valor: Decimal; fecha: string; referencia: string | null; motivo?: string | null; clave: string | null; huella: string | null; grupoId?: number | null; reversoDe?: number | null; saldo: { cantidad: Decimal; valor: Decimal }; usuario: number };
async function insertarMov(c: PoolConnection, e: number, ent: number, m: Mov) {
  const cu = m.cantidad.isZero() ? new Decimal(0) : m.valor.div(m.cantidad).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  const [r] = await c.execute("INSERT INTO inv_mov_lab (empresa_id, entidad_id, tipo, sentido, item_id, ubicacion_id, cantidad, costo_unitario, valor, fecha, referencia, motivo, clave, huella, grupo_id, reverso_de, saldo_cantidad, saldo_valor, usuario_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [e, ent, m.tipo, m.sentido, m.itemId, m.ubicacionId, m.cantidad.toFixed(3), cu.toFixed(4), m.valor.toFixed(2), m.fecha, m.referencia, m.motivo ?? null, m.clave, m.huella, m.grupoId ?? null, m.reversoDe ?? null, m.saldo.cantidad.toFixed(3), m.saldo.valor.toFixed(2), m.usuario]);
  return Number((r as { insertId: number }).insertId);
}
async function guardarSaldo(c: PoolConnection, e: number, ent: number, itemId: number, u: number, s: { cantidad: Decimal; valor: Decimal }) {
  await c.execute("UPDATE inv_saldo_lab SET cantidad=?, valor=? WHERE empresa_id=? AND entidad_id=? AND item_id=? AND ubicacion_id=?", [s.cantidad.toFixed(3), s.valor.toFixed(2), e, ent, itemId, u]);
}
async function repetido(c: PoolConnection, e: number, ent: number, cl: string, h: string) {
  const [r] = await c.query<RowDataPacket[]>("SELECT id, huella FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=? AND clave=?", [e, ent, cl]);
  if (!r[0]) return null; if (r[0].huella !== h) throw err("La clave de idempotencia ya se usó con otro contenido.", "CLAVE_REUTILIZADA"); return Number(r[0].id);
}
/** Consume existencias: devuelve el valor consumido y las capas tocadas (PEPS). Bloquea inventario negativo. */
async function consumir(c: PoolConnection, e: number, ent: number, metodo: Metodo, itemId: number, u: number, qty: Decimal, s: { cantidad: Decimal; valor: Decimal }) {
  if (s.cantidad.lt(qty)) throw err(`Existencia insuficiente: hay ${s.cantidad.toFixed(3)} y se piden ${qty.toFixed(3)} (el inventario negativo no está permitido).`, "INVENTARIO_NEGATIVO");
  if (metodo === "PROMEDIO") { const valor = qty.eq(s.cantidad) ? s.valor : r2(qty.mul(s.valor).div(s.cantidad)); return { valor, capas: [] as { capaId: number; cantidad: Decimal; costo: Decimal }[] }; }
  const [ls] = await c.query<RowDataPacket[]>("SELECT id, cantidad_restante, costo_unitario FROM inv_capa_lab WHERE empresa_id=? AND entidad_id=? AND item_id=? AND ubicacion_id=? AND cantidad_restante>0 ORDER BY id FOR UPDATE", [e, ent, itemId, u]);
  let falta = qty, valor = new Decimal(0); const capas: { capaId: number; cantidad: Decimal; costo: Decimal }[] = [];
  for (const l of ls) { if (falta.lte(0)) break; const disp = new Decimal(String(l.cantidad_restante)), t = Decimal.min(disp, falta), cu = new Decimal(String(l.costo_unitario));
    await c.execute("UPDATE inv_capa_lab SET cantidad_restante=cantidad_restante-? WHERE id=?", [t.toFixed(3), l.id]); valor = valor.plus(r2(t.mul(cu))); capas.push({ capaId: Number(l.id), cantidad: t, costo: cu }); falta = falta.minus(t); }
  if (falta.gt(0)) throw err("Las capas de inventario no cubren la salida (inconsistencia).", "CAPAS_INCONSISTENTES", 500);
  if (valor.gt(s.valor)) valor = s.valor;   // el redondeo nunca deja el valor del saldo negativo
  if (qty.eq(s.cantidad)) valor = s.valor;
  return { valor, capas };
}
async function crearCapa(c: PoolConnection, e: number, ent: number, itemId: number, u: number, movId: number, qty: Decimal, cu: Decimal) {
  const [r] = await c.execute("INSERT INTO inv_capa_lab (empresa_id, entidad_id, item_id, ubicacion_id, mov_id, cantidad_inicial, cantidad_restante, costo_unitario) VALUES (?,?,?,?,?,?,?,?)", [e, ent, itemId, u, movId, qty.toFixed(3), qty.toFixed(3), cu.toFixed(4)]);
  return Number((r as { insertId: number }).insertId);
}

export async function entradaInventarioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const itemId = entero(x.itemId, "itemId"), ub = entero(x.ubicacionId, "ubicacionId"), qty = cantidad(x.cantidad), cu = costo(x.costoUnitario), f = fecha(x.fecha), cl = clave(x.clave), rf = ref(x.referencia);
  const h = huella({ t: "E", itemId, ub, q: qty.toFixed(3), cu: cu.toFixed(4), f, rf });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const prev = await repetido(c, empresaId, ambito.entidadId, cl, h); if (prev) return { movimientoId: prev, repetido: true };
    await validarCatalogo(c, empresaId, ambito.entidadId, itemId, [ub]);
    const metodo = await metodoTx(c, empresaId, ambito.entidadId), s = (await saldos(c, empresaId, ambito.entidadId, itemId, [ub])).get(ub)!;
    const valor = r2(qty.mul(cu)), nuevo = { cantidad: s.cantidad.plus(qty), valor: s.valor.plus(valor) };
    const id = await insertarMov(c, empresaId, ambito.entidadId, { tipo: "ENTRADA", sentido: "E", itemId, ubicacionId: ub, cantidad: qty, valor, fecha: f, referencia: rf, clave: cl, huella: h, saldo: nuevo, usuario: ambito.usuarioId });
    if (metodo === "PEPS") await crearCapa(c, empresaId, ambito.entidadId, itemId, ub, id, qty, cu);
    await guardarSaldo(c, empresaId, ambito.entidadId, itemId, ub, nuevo);
    return { movimientoId: id, valor: valor.toFixed(2), saldoCantidad: nuevo.cantidad.toFixed(3), saldoValor: nuevo.valor.toFixed(2), repetido: false };
  });
}
export async function salidaInventarioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const itemId = entero(x.itemId, "itemId"), ub = entero(x.ubicacionId, "ubicacionId"), qty = cantidad(x.cantidad), f = fecha(x.fecha), cl = clave(x.clave), rf = ref(x.referencia);
  const h = huella({ t: "S", itemId, ub, q: qty.toFixed(3), f, rf });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const prev = await repetido(c, empresaId, ambito.entidadId, cl, h); if (prev) return { movimientoId: prev, repetido: true };
    await validarCatalogo(c, empresaId, ambito.entidadId, itemId, [ub]);
    const metodo = await metodoTx(c, empresaId, ambito.entidadId), s = (await saldos(c, empresaId, ambito.entidadId, itemId, [ub])).get(ub)!;
    const k = await consumir(c, empresaId, ambito.entidadId, metodo, itemId, ub, qty, s), nuevo = { cantidad: s.cantidad.minus(qty), valor: s.valor.minus(k.valor) };
    const id = await insertarMov(c, empresaId, ambito.entidadId, { tipo: "SALIDA", sentido: "S", itemId, ubicacionId: ub, cantidad: qty, valor: k.valor, fecha: f, referencia: rf, clave: cl, huella: h, saldo: nuevo, usuario: ambito.usuarioId });
    for (const cp of k.capas) await c.execute("INSERT INTO inv_consumo_lab (mov_id, capa_id, cantidad, costo_unitario) VALUES (?,?,?,?)", [id, cp.capaId, cp.cantidad.toFixed(3), cp.costo.toFixed(4)]);
    await guardarSaldo(c, empresaId, ambito.entidadId, itemId, ub, nuevo);
    return { movimientoId: id, valor: k.valor.toFixed(2), saldoCantidad: nuevo.cantidad.toFixed(3), saldoValor: nuevo.valor.toFixed(2), repetido: false };
  });
}
export async function trasladoInventarioLab(empresaId: number, ambito: AmbitoContable, x: Record<string, unknown>) {
  const itemId = entero(x.itemId, "itemId"), o = entero(x.origenId, "origenId"), d = entero(x.destinoId, "destinoId"), qty = cantidad(x.cantidad), f = fecha(x.fecha), cl = clave(x.clave), rf = ref(x.referencia);
  if (o === d) throw err("El origen y el destino deben ser distintos.", "TRASLADO_MISMA_UBICACION", 400);
  const h = huella({ t: "T", itemId, o, d, q: qty.toFixed(3), f, rf });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion"); await labTx(c);
    const prev = await repetido(c, empresaId, ambito.entidadId, cl, h); if (prev) return { movimientoId: prev, repetido: true };
    await validarCatalogo(c, empresaId, ambito.entidadId, itemId, [o, d]);
    const metodo = await metodoTx(c, empresaId, ambito.entidadId), ss = await saldos(c, empresaId, ambito.entidadId, itemId, [o, d]), so = ss.get(o)!, sd = ss.get(d)!;
    const k = await consumir(c, empresaId, ambito.entidadId, metodo, itemId, o, qty, so), nuevoO = { cantidad: so.cantidad.minus(qty), valor: so.valor.minus(k.valor) }, nuevoD = { cantidad: sd.cantidad.plus(qty), valor: sd.valor.plus(k.valor) };
    const idS = await insertarMov(c, empresaId, ambito.entidadId, { tipo: "TRASLADO", sentido: "S", itemId, ubicacionId: o, cantidad: qty, valor: k.valor, fecha: f, referencia: rf, clave: cl, huella: h, saldo: nuevoO, usuario: ambito.usuarioId });
    for (const cp of k.capas) await c.execute("INSERT INTO inv_consumo_lab (mov_id, capa_id, cantidad, costo_unitario) VALUES (?,?,?,?)", [idS, cp.capaId, cp.cantidad.toFixed(3), cp.costo.toFixed(4)]);
    const idE = await insertarMov(c, empresaId, ambito.entidadId, { tipo: "TRASLADO", sentido: "E", itemId, ubicacionId: d, cantidad: qty, valor: k.valor, fecha: f, referencia: rf, clave: null, huella: null, grupoId: idS, saldo: nuevoD, usuario: ambito.usuarioId });
    if (metodo === "PEPS") for (const cp of k.capas) await crearCapa(c, empresaId, ambito.entidadId, itemId, d, idE, cp.cantidad, cp.costo);
    await guardarSaldo(c, empresaId, ambito.entidadId, itemId, o, nuevoO); await guardarSaldo(c, empresaId, ambito.entidadId, itemId, d, nuevoD);
    return { movimientoId: idS, movimientoEntradaId: idE, valor: k.valor.toFixed(2), saldoOrigen: nuevoO.cantidad.toFixed(3), saldoDestino: nuevoD.cantidad.toFixed(3), repetido: false };
  });
}

/** Reversa un movimiento (o ambos del traslado). Solo si las existencias/capas lo permiten; una sola vez por movimiento. B1 de aprobación. */
export async function reversarMovimientoInventarioLab(empresaId: number, ambito: AmbitoContable, x: { movimientoId: unknown; motivo: unknown; clave: unknown; fecha?: unknown }) {
  const movId = entero(x.movimientoId, "movimientoId"), cl = clave(x.clave), motivo = String(x.motivo ?? "").trim();
  if (motivo.length < 5 || motivo.length > 300) throw err("El motivo es obligatorio (5 a 300 caracteres).", "MOTIVO_OBLIGATORIO", 400);
  const h = huella({ t: "R", movId, motivo, f: x.fecha ?? null });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "aprobacion"); await labTx(c);
    const prev = await repetido(c, empresaId, ambito.entidadId, cl, h); if (prev) return { movimientoId: prev, repetido: true };
    const [o] = await c.query<RowDataPacket[]>("SELECT * FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, movId]);
    if (!o[0]) throw err("Movimiento no encontrado en esta entidad.", "MOVIMIENTO_NO_ENCONTRADO", 404);
    if (o[0].tipo === "REVERSO") throw err("Un reverso no se reversa.", "REVERSO_DE_REVERSO");
    const grupo = o[0].tipo === "TRASLADO" ? Number(o[0].grupo_id ?? o[0].id) : movId;
    const [ms] = o[0].tipo === "TRASLADO"
      ? await c.query<RowDataPacket[]>("SELECT * FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=? AND tipo='TRASLADO' AND (id=? OR grupo_id=?) ORDER BY id", [empresaId, ambito.entidadId, grupo, grupo])
      : await c.query<RowDataPacket[]>("SELECT * FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, movId]);
    const itemId = Number(o[0].item_id), metodo = await metodoTx(c, empresaId, ambito.entidadId), ss = await saldos(c, empresaId, ambito.entidadId, itemId, ms.map(m => Number(m.ubicacion_id)));
    for (const m of ms) { const [ya] = await c.query<RowDataPacket[]>("SELECT id FROM inv_mov_lab WHERE reverso_de=?", [m.id]); if (ya[0]) throw err("El movimiento ya fue reversado.", "YA_REVERSADO"); }
    const hoy = x.fecha ? fecha(x.fecha) : new Date().toISOString().slice(0, 10); let primero: number | null = null;
    // Se reversa primero la ENTRADA (necesita existencias) y después la SALIDA (restituye).
    for (const m of [...ms].sort((a, b) => (a.sentido === "E" ? -1 : 1) - (b.sentido === "E" ? -1 : 1))) {
      const u = Number(m.ubicacion_id), s = ss.get(u)!, qty = new Decimal(String(m.cantidad)), val = new Decimal(String(m.valor));
      let nuevo: { cantidad: Decimal; valor: Decimal }; const sentido = m.sentido === "E" ? "S" : "E";
      if (m.sentido === "E") {
        if (metodo === "PEPS") { const [cs] = await c.query<RowDataPacket[]>("SELECT id, cantidad_inicial, cantidad_restante FROM inv_capa_lab WHERE mov_id=? ORDER BY id FOR UPDATE", [m.id]);
          for (const cp of cs) if (!new Decimal(String(cp.cantidad_restante)).eq(String(cp.cantidad_inicial))) throw err("No se puede reversar: la capa ya fue consumida.", "CAPA_CONSUMIDA");
          for (const cp of cs) await c.execute("UPDATE inv_capa_lab SET cantidad_restante=0 WHERE id=?", [cp.id]); }
        if (s.cantidad.lt(qty) || s.valor.lt(val)) throw err("No se puede reversar: las existencias ya se usaron.", "EXISTENCIA_INSUFICIENTE_REVERSO");
        nuevo = { cantidad: s.cantidad.minus(qty), valor: s.valor.minus(val) };
      } else {
        if (metodo === "PEPS") { const [cn] = await c.query<RowDataPacket[]>("SELECT capa_id, cantidad FROM inv_consumo_lab WHERE mov_id=? ORDER BY id", [m.id]); for (const k of cn) await c.execute("UPDATE inv_capa_lab SET cantidad_restante=cantidad_restante+? WHERE id=?", [k.cantidad, k.capa_id]); }
        nuevo = { cantidad: s.cantidad.plus(qty), valor: s.valor.plus(val) };
      }
      const id = await insertarMov(c, empresaId, ambito.entidadId, { tipo: "REVERSO", sentido, itemId, ubicacionId: u, cantidad: qty, valor: val, fecha: hoy, referencia: m.referencia, motivo, clave: primero == null ? cl : null, huella: primero == null ? h : null, grupoId: primero, reversoDe: Number(m.id), saldo: nuevo, usuario: ambito.usuarioId });
      primero ??= id; ss.set(u, nuevo); await guardarSaldo(c, empresaId, ambito.entidadId, itemId, u, nuevo);
    }
    return { movimientoId: primero, reversados: ms.length, repetido: false };
  });
}

export async function existenciasInventarioLab(empresaId: number, ambito: AmbitoContable, f: { itemId?: unknown; ubicacionId?: unknown } = {}) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const w = ["s.empresa_id=?", "s.entidad_id=?"], p: unknown[] = [empresaId, ambito.entidadId];
    if (f.itemId) { w.push("s.item_id=?"); p.push(entero(f.itemId, "itemId")); } if (f.ubicacionId) { w.push("s.ubicacion_id=?"); p.push(entero(f.ubicacionId, "ubicacionId")); }
    const [r] = await c.query<RowDataPacket[]>(`SELECT s.item_id, i.codigo item_codigo, i.descripcion, i.unidad, s.ubicacion_id, u.codigo ub_codigo, s.cantidad, s.valor,
      (SELECT COALESCE(SUM(IF(m.sentido='E',m.cantidad,-m.cantidad)),0) FROM inv_mov_lab m WHERE m.empresa_id=s.empresa_id AND m.entidad_id=s.entidad_id AND m.item_id=s.item_id AND m.ubicacion_id=s.ubicacion_id) lib_cant,
      (SELECT COALESCE(SUM(IF(m.sentido='E',m.valor,-m.valor)),0) FROM inv_mov_lab m WHERE m.empresa_id=s.empresa_id AND m.entidad_id=s.entidad_id AND m.item_id=s.item_id AND m.ubicacion_id=s.ubicacion_id) lib_val
      FROM inv_saldo_lab s JOIN inv_item_lab i ON i.empresa_id=s.empresa_id AND i.entidad_id=s.entidad_id AND i.id=s.item_id JOIN inv_ubicacion_lab u ON u.empresa_id=s.empresa_id AND u.entidad_id=s.entidad_id AND u.id=s.ubicacion_id
      WHERE ${w.join(" AND ")} ORDER BY i.codigo, u.codigo`, p);
    const metodo = await metodoTx(c, empresaId, ambito.entidadId);
    const filas = r.map(x => ({ itemId: Number(x.item_id), itemCodigo: String(x.item_codigo), descripcion: String(x.descripcion), unidad: String(x.unidad), ubicacionId: Number(x.ubicacion_id), ubicacionCodigo: String(x.ub_codigo), cantidad: new Decimal(String(x.cantidad)).toFixed(3), valor: new Decimal(String(x.valor)).toFixed(2),
      costoPromedio: new Decimal(String(x.cantidad)).isZero() ? "0.0000" : new Decimal(String(x.valor)).div(String(x.cantidad)).toFixed(4), conciliadoConLibro: new Decimal(String(x.lib_cant)).eq(String(x.cantidad)) && new Decimal(String(x.lib_val)).eq(String(x.valor)) }));
    return { entidadId: ambito.entidadId, metodo, aviso: "Inventario inicial de laboratorio con datos sintéticos: no es una política de costeo corporativa ni genera partidas contables.", existencias: filas, totalValor: filas.reduce((s, x) => s.plus(x.valor), new Decimal(0)).toFixed(2) };
  });
}
export async function kardexInventarioLab(empresaId: number, ambito: AmbitoContable, f: { itemId: unknown; ubicacionId?: unknown; desde?: unknown; hasta?: unknown; page?: unknown }) {
  const itemId = entero(f.itemId, "itemId"), page = Math.max(1, Math.floor(Number(f.page ?? 1)) || 1), SIZE = 100;
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const w = ["empresa_id=?", "entidad_id=?", "item_id=?"], p: unknown[] = [empresaId, ambito.entidadId, itemId];
    if (f.ubicacionId) { w.push("ubicacion_id=?"); p.push(entero(f.ubicacionId, "ubicacionId")); } if (f.desde) { w.push("fecha>=?"); p.push(fecha(f.desde)); } if (f.hasta) { w.push("fecha<=?"); p.push(fecha(f.hasta)); }
    const [t] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM inv_mov_lab WHERE ${w.join(" AND ")}`, p);
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, tipo, sentido, ubicacion_id, cantidad, costo_unitario, valor, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, referencia, motivo, grupo_id, reverso_de, saldo_cantidad, saldo_valor, usuario_id, creado_en FROM inv_mov_lab WHERE ${w.join(" AND ")} ORDER BY id LIMIT ? OFFSET ?`, [...p, SIZE, (page - 1) * SIZE]);
    return { itemId, page, pageSize: SIZE, total: Number(t[0].n), movimientos: r.map(x => ({ id: Number(x.id), tipo: String(x.tipo), sentido: String(x.sentido), ubicacionId: Number(x.ubicacion_id), cantidad: new Decimal(String(x.cantidad)).toFixed(3), costoUnitario: new Decimal(String(x.costo_unitario)).toFixed(4), valor: new Decimal(String(x.valor)).toFixed(2), fecha: String(x.fecha), referencia: x.referencia ? String(x.referencia) : null, motivo: x.motivo ? String(x.motivo) : null, grupoId: x.grupo_id == null ? null : Number(x.grupo_id), reversoDe: x.reverso_de == null ? null : Number(x.reverso_de), saldoCantidad: new Decimal(String(x.saldo_cantidad)).toFixed(3), saldoValor: new Decimal(String(x.saldo_valor)).toFixed(2), usuarioId: Number(x.usuario_id), creadoEn: new Date(x.creado_en).toISOString() })) };
  });
}
export async function catalogoInventarioLab(empresaId: number, ambito: AmbitoContable) {
  return conTx(async c => {
    await consultaTx(c, empresaId, ambito); await labTx(c);
    const [i] = await c.query<RowDataPacket[]>("SELECT id, codigo, descripcion, unidad, estado, version FROM inv_item_lab WHERE empresa_id=? AND entidad_id=? ORDER BY codigo", [empresaId, ambito.entidadId]);
    const [u] = await c.query<RowDataPacket[]>("SELECT id, codigo, descripcion, estado, version FROM inv_ubicacion_lab WHERE empresa_id=? AND entidad_id=? ORDER BY codigo", [empresaId, ambito.entidadId]);
    const [m] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM inv_mov_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const [cf] = await c.query<RowDataPacket[]>("SELECT metodo, version FROM inv_config_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    return { entidadId: ambito.entidadId, metodo: String(cf[0]?.metodo ?? "PROMEDIO"), configVersion: cf[0] ? Number(cf[0].version) : 0, metodoBloqueado: Number(m[0].n) > 0, items: i.map(x => ({ id: Number(x.id), codigo: String(x.codigo), descripcion: String(x.descripcion), unidad: String(x.unidad), estado: String(x.estado), version: Number(x.version) })), ubicaciones: u.map(x => ({ id: Number(x.id), codigo: String(x.codigo), descripcion: String(x.descripcion), estado: String(x.estado), version: Number(x.version) })) };
  });
}
