import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, bloquearAmbito, type AmbitoContable } from "../ambito";
import { autorizarFiscalB1Tx } from "../autorizacion-fiscal-b1";
import { balanceComprobacion, libroMayor } from "../reportes/reportes";
import { CATEGORIAS_FLUJO, EstadoInvalido, GRUPOS, aplanar, balanceGeneral, cambiosPatrimonio, compararImportes, estadoResultados, flujoEfectivo, type FilaCuenta, type Grupo, type LineaFlujo } from "./calculo";
import { aCentavos, deCentavos } from "../reportes/calculo";

/**
 * Estados financieros persistentes y consultables (MIL-ACEL-05 §2). Reutiliza el libro (cont_asientos/cont_asiento_detalle), el Balance de comprobación y el Mayor existentes.
 * La clasificación/presentación es CONFIGURACIÓN (cont_estado_clasificacion) y no un criterio contable aprobado. NO se declara homologación con Milenium.
 * Lectura en vivo = transacción READ ONLY con instantánea; generación persistente = bajo el bloqueo de empresa/entidad (los escritores de asientos esperan), de modo que el estado
 * guardado corresponde a un libro inmóvil. Los estados guardados son de solo inserción y se pueden VERIFICAR contra el libro vigente.
 */
export class ErrorEstados extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
export const TIPOS_VIVO = ["BALANCE_GENERAL", "ESTADO_RESULTADOS", "CAMBIOS_PATRIMONIO", "FLUJO_EFECTIVO"] as const;
export const TIPOS_PERSISTIBLES = [...TIPOS_VIVO, "BALANCE_COMPROBACION"] as const;
export type TipoEstado = (typeof TIPOS_PERSISTIBLES)[number];
const fecha = (v: unknown, campo: string) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorEstados(`${campo} inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return v; };
function rango(d: { desde: unknown; hasta: unknown }) { const desde = fecha(d.desde, "Fecha «desde»"), hasta = fecha(d.hasta, "Fecha «hasta»"); if (desde > hasta) throw new ErrorEstados("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400); return { desde, hasta }; }
/** Solo el contenido contable del balance de comprobación (sin metadatos de la solicitud, que cambian en cada lectura). */
const contenidoBC = (b: { filas: unknown; totales: unknown; totalesContinuidad: unknown }) => JSON.parse(JSON.stringify({ filas: b.filas, totales: b.totales, totalesContinuidad: b.totalesContinuidad }));
const sha = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");

export async function exigirEntidadYOrigen(c: PoolConnection, empresaId: number, entidadId: number, hasta: string) {
  const [e] = await c.query<RowDataPacket[]>("SELECT id, codigo, nombre FROM cont_entidades WHERE empresa_id=? AND id=? AND activa=1", [empresaId, entidadId]);
  if (e.length !== 1) throw new ErrorEstados("Entidad no disponible.", "ENTIDAD_NO_DISPONIBLE", 404);
  const [d] = await c.query<RowDataPacket[]>(`SELECT a.id FROM cont_asientos a LEFT JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
    WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha<=? GROUP BY a.id HAVING COUNT(d.id)<2 OR COALESCE(SUM(d.debe),0)<>COALESCE(SUM(d.haber),0) LIMIT 1`, [empresaId, entidadId, hasta]);
  if (d.length) throw new ErrorEstados("Hay partidas incompletas o descuadradas en el libro; no se pueden generar estados.", "ORIGEN_DESCUADRADO");
  return { codigo: String(e[0].codigo), nombre: String(e[0].nombre) };
}
async function configuracion(c: PoolConnection, empresaId: number, entidadId: number) {
  const [k] = await c.query<RowDataPacket[]>("SELECT cuenta_id, grupo, seccion, orden, es_efectivo, flujo_categoria FROM cont_estado_clasificacion WHERE empresa_id=? AND entidad_id=? ORDER BY cuenta_id", [empresaId, entidadId]);
  return { huella: sha(k.map(r => [r.cuenta_id, r.grupo, r.seccion, r.orden, r.es_efectivo, r.flujo_categoria])), filas: k.length };
}
export async function cargarFilas(c: PoolConnection, empresaId: number, entidadId: number, desde: string, hasta: string): Promise<FilaCuenta[]> {
  const s = (cond: string) => `CAST(COALESCE(SUM(CASE WHEN ${cond} THEN d.%L ELSE 0 END),0) AS CHAR)`;
  const col = (cond: string, l: "debe" | "haber") => s(cond).replace("%L", l);
  const [rows] = await c.query<RowDataPacket[]>(`SELECT cu.id, cu.codigo, cu.nombre, k.grupo, k.seccion, k.orden, k.es_efectivo,
      ${col("a.fecha < ?", "debe")} debeAnt, ${col("a.fecha < ?", "haber")} haberAnt,
      ${col("a.fecha >= ? AND a.fecha <= ?", "debe")} debePer, ${col("a.fecha >= ? AND a.fecha <= ?", "haber")} haberPer,
      ${col("a.fecha >= ? AND a.fecha <= ? AND ci.id IS NULL", "debe")} debePerSinCierre, ${col("a.fecha >= ? AND a.fecha <= ? AND ci.id IS NULL", "haber")} haberPerSinCierre,
      COUNT(a.id) movimientos
    FROM cont_cuentas cu
    LEFT JOIN cont_estado_clasificacion k ON k.empresa_id=cu.empresa_id AND k.entidad_id=cu.entidad_id AND k.cuenta_id=cu.id
    LEFT JOIN cont_asiento_detalle d ON d.empresa_id=cu.empresa_id AND d.entidad_id=cu.entidad_id AND d.cuenta_id=cu.id
    LEFT JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id AND a.estado='Registrado' AND a.fecha<=?
    LEFT JOIN cont_cierres ci ON ci.empresa_id=a.empresa_id AND ci.entidad_id=a.entidad_id AND (ci.asiento_cierre_id=a.id OR ci.asiento_reverso_id=a.id)
    WHERE cu.empresa_id=? AND cu.entidad_id=? GROUP BY cu.id, cu.codigo, cu.nombre, k.grupo, k.seccion, k.orden, k.es_efectivo ORDER BY cu.codigo`,
    [desde, desde, desde, hasta, desde, hasta, desde, hasta, desde, hasta, hasta, empresaId, entidadId]);
  const sin = rows.filter(r => !r.grupo && Number(r.movimientos) > 0).map(r => String(r.codigo));
  if (sin.length) throw new ErrorEstados(`Clasifica todas las cuentas con movimiento antes de calcular: ${sin.slice(0, 15).join(", ")}${sin.length > 15 ? "…" : ""}.`, "CUENTAS_SIN_CLASIFICAR");
  return rows.filter(r => r.grupo).map(r => ({ cuentaId: Number(r.id), codigo: String(r.codigo), nombre: String(r.nombre), grupo: r.grupo as Grupo, seccion: String(r.seccion), orden: Number(r.orden), esEfectivo: Number(r.es_efectivo) === 1,
    debeAnt: String(r.debeAnt), haberAnt: String(r.haberAnt), debePer: String(r.debePer), haberPer: String(r.haberPer), debePerSinCierre: String(r.debePerSinCierre), haberPerSinCierre: String(r.haberPerSinCierre) }));
}
async function cargarLineasFlujo(c: PoolConnection, empresaId: number, entidadId: number, desde: string, hasta: string): Promise<LineaFlujo[]> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT d.asiento_id, d.cuenta_id, cu.codigo, COALESCE(k.es_efectivo,0) es_efectivo, k.flujo_categoria, CAST(d.debe AS CHAR) debe, CAST(d.haber AS CHAR) haber
    FROM cont_asientos a JOIN cont_asiento_detalle d ON d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.asiento_id=a.id
    JOIN cont_cuentas cu ON cu.empresa_id=d.empresa_id AND cu.entidad_id=d.entidad_id AND cu.id=d.cuenta_id
    LEFT JOIN cont_estado_clasificacion k ON k.empresa_id=cu.empresa_id AND k.entidad_id=cu.entidad_id AND k.cuenta_id=cu.id
    WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha>=? AND a.fecha<=? ORDER BY d.asiento_id, d.id`, [empresaId, entidadId, desde, hasta]);
  return r.map(x => ({ asientoId: Number(x.asiento_id), cuentaId: Number(x.cuenta_id), codigo: String(x.codigo), esEfectivo: Number(x.es_efectivo) === 1, categoria: x.flujo_categoria as LineaFlujo["categoria"], debe: String(x.debe), haber: String(x.haber) }));
}
/** Cálculo de UN estado dentro de la transacción del llamador (instantánea de lectura o libro bloqueado). */
export async function calcularEstadoTx(c: PoolConnection, empresaId: number, entidadId: number, tipo: Exclude<TipoEstado, "BALANCE_COMPROBACION">, rg: { desde: string; hasta: string }) {
  const entidad = await exigirEntidadYOrigen(c, empresaId, entidadId, rg.hasta);
  const filas = await cargarFilas(c, empresaId, entidadId, rg.desde, rg.hasta);
  let resultado: object;
  if (tipo === "BALANCE_GENERAL") resultado = balanceGeneral(filas);
  else if (tipo === "ESTADO_RESULTADOS") resultado = estadoResultados(filas);
  else if (tipo === "CAMBIOS_PATRIMONIO") resultado = cambiosPatrimonio(filas);
  else {
    const efectivo = filas.filter(f => f.esEfectivo);
    const ini = efectivo.reduce((s, f) => s + aCentavos(f.debeAnt) - aCentavos(f.haberAnt), BigInt(0));
    const fin = efectivo.reduce((s, f) => s + aCentavos(f.debeAnt) + aCentavos(f.debePer) - aCentavos(f.haberAnt) - aCentavos(f.haberPer), BigInt(0));
    resultado = flujoEfectivo(await cargarLineasFlujo(c, empresaId, entidadId, rg.desde, rg.hasta), deCentavos(ini), deCentavos(fin));
  }
  const cfg = await configuracion(c, empresaId, entidadId);
  return { tipo, desde: rg.desde, hasta: rg.hasta, entidad, configHuella: cfg.huella, configurada: cfg.filas > 0, etiqueta: "Clasificación y presentación CONFIGURABLES de laboratorio: no homologadas con Milenium ni aprobadas por Contabilidad.", resultado };
}
export async function lectura<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await getPool().getConnection(); let st: "incierto" | "activo" | "limpio" = "incierto";
  try { await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"); await c.query("START TRANSACTION READ ONLY"); st = "activo"; const r = await fn(c); st = "incierto"; await c.commit(); st = "limpio"; return r; }
  catch (e) { if (st === "activo") { st = "incierto"; try { await c.rollback(); st = "limpio"; } catch { /* conexión descartada */ } } throw e; }
  finally { if (st === "limpio") c.release(); else c.destroy(); }
}
function tipoVivo(t: unknown) { if (!(TIPOS_VIVO as readonly string[]).includes(String(t))) throw new ErrorEstados("Tipo de estado inválido.", "TIPO_INVALIDO", 400); return t as Exclude<TipoEstado, "BALANCE_COMPROBACION">; }

export async function consultarEstado(empresaId: number, entidadId: number, d: { tipo: unknown; desde: unknown; hasta: unknown }) {
  const tipo = tipoVivo(d.tipo), rg = rango(d);
  return lectura(c => calcularEstadoTx(c, empresaId, entidadId, tipo, rg));
}
/** Línea → importe de un estado (mismos conceptos para comparar periodos). Compartido por la comparación en vivo y por el comparativo de períodos acreditados. */
export function planoEstado(tipo: string, resultado: object): Record<string, string> {
  const r = resultado as Record<string, unknown>;
  if (tipo === "BALANCE_GENERAL") return { ...aplanar(r.activo as never, "ACTIVO·"), ...aplanar(r.pasivo as never, "PASIVO·"), ...aplanar(r.patrimonio as never, "PATRIMONIO·"), "TOTAL|Resultado no cerrado": String(r.resultadoNoCerrado), "TOTAL|Total activo": String(r.totalActivo), "TOTAL|Total pasivo + patrimonio": String(r.totalPasivoPatrimonio) };
  if (tipo === "ESTADO_RESULTADOS") return { ...aplanar(r.ingresos as never, "INGRESO·"), ...aplanar(r.gastos as never, "GASTO·"), "TOTAL|Resultado": String(r.resultado) };
  if (tipo === "CAMBIOS_PATRIMONIO") return { "TOTAL|Patrimonio inicial": String(r.totalInicial), "TOTAL|Resultado del período": String(r.resultadoPeriodo), "TOTAL|Patrimonio final": String(r.totalFinal) };
  return { "FLUJO|Operación": String(r.operacion), "FLUJO|Inversión": String(r.inversion), "FLUJO|Financiamiento": String(r.financiamiento), "FLUJO|Variación neta": String(r.neto) };
}
/** Comparación entre dos rangos (p. ej. mes contra mes, año contra año) del MISMO estado, línea a línea. Ambos cálculos salen de la misma instantánea. */
export async function compararEstado(empresaId: number, entidadId: number, d: { tipo: unknown; a: { desde: unknown; hasta: unknown }; b: { desde: unknown; hasta: unknown } }) {
  const tipo = tipoVivo(d.tipo), ra = rango(d.a), rb = rango(d.b);
  return lectura(async c => {
    const A = await calcularEstadoTx(c, empresaId, entidadId, tipo, ra), B = await calcularEstadoTx(c, empresaId, entidadId, tipo, rb);
    const plano = (x: { resultado: object }) => planoEstado(tipo, x.resultado);
    return { tipo, a: { desde: ra.desde, hasta: ra.hasta }, b: { desde: rb.desde, hasta: rb.hasta }, lineas: compararImportes(plano(A), plano(B)) };
  });
}
/** Auxiliar de una cuenta: el Mayor existente con el ORIGEN económico (evento, documento) de cada asiento. */
export async function auxiliarCuenta(empresaId: number, entidadId: number, d: { cuentaId: unknown; desde: unknown; hasta: unknown }) {
  const cuentaId = Number(d.cuentaId); if (!Number.isSafeInteger(cuentaId) || cuentaId < 1) throw new ErrorEstados("Cuenta inválida.", "CAMPO_INVALIDO", 400);
  const rg = rango(d);
  const mayor = await libroMayor(empresaId, entidadId, cuentaId, rg);
  const ids = [...new Set(mayor.movimientos.map((m: { asientoId: number }) => m.asientoId))];
  const origenes = new Map<number, { tipoEvento: string; origenTipo: string | null; origenId: number | null }>();
  if (ids.length) {
    const [ev] = await getPool().query<RowDataPacket[]>(`SELECT asiento_id, tipo_evento, origen_tipo, COALESCE(origen_id, factura_id) AS origen_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND asiento_id IN (${ids.map(() => "?").join(",")})`, [empresaId, entidadId, ...ids]).catch(() => [[] as RowDataPacket[]]);
    for (const e of ev) origenes.set(Number(e.asiento_id), { tipoEvento: String(e.tipo_evento), origenTipo: e.origen_tipo ? String(e.origen_tipo) : (e.tipo_evento ? "FACTURA" : null), origenId: e.origen_id == null ? null : Number(e.origen_id) });
  }
  return { ...mayor, movimientos: mayor.movimientos.map((m: { asientoId: number }) => ({ ...m, origen: origenes.get(m.asientoId) ?? null })) };
}

// ─────────────── configuración de clasificación ───────────────
export type ItemClasificacion = { cuentaId: number; grupo: Grupo; seccion: string; orden?: number; esEfectivo?: boolean; flujoCategoria?: string | null };
export async function leerClasificacion(empresaId: number, entidadId: number) {
  return lectura(async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT cu.id cuentaId, cu.codigo, cu.nombre, cu.tipo, cu.activa, k.grupo, k.seccion, k.orden, k.es_efectivo esEfectivo, k.flujo_categoria flujoCategoria
      FROM cont_cuentas cu LEFT JOIN cont_estado_clasificacion k ON k.empresa_id=cu.empresa_id AND k.entidad_id=cu.entidad_id AND k.cuenta_id=cu.id WHERE cu.empresa_id=? AND cu.entidad_id=? ORDER BY cu.codigo`, [empresaId, entidadId]);
    return { cuentas: r.map(x => ({ ...x, esEfectivo: Number(x.esEfectivo) === 1 })), huella: (await configuracion(c, empresaId, entidadId)).huella };
  });
}
export async function conTx<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await getPool().getConnection(); let st: "incierto" | "activo" | "limpio" = "incierto";
  try { await c.beginTransaction(); st = "activo"; const r = await fn(c); st = "incierto"; await c.commit(); st = "limpio"; return r; }
  catch (e) { if (st === "activo") { st = "incierto"; try { await c.rollback(); st = "limpio"; } catch { /* descartar */ } } throw e; }
  finally { if (st === "limpio") c.release(); else c.destroy(); }
}
/** CIERRE-08: ejecuta `fn` en la conexión/transacción del llamador cuando existe (mismo mutex de empresa/entidad, sin autobloqueo) o en una transacción propia. */
export const enConexion = <T>(conn: PoolConnection | undefined, fn: (c: PoolConnection) => Promise<T>): Promise<T> => conn ? fn(conn) : conTx(fn);
export async function exigirGestionTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, accion: "gestion" | "aprobacion" = "gestion") {
  await bloquearAmbito(c, empresaId, ambito, true);
  const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion });
  if (!r.permitido) throw new ErrorEstados("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
}
export async function guardarClasificacion(empresaId: number, usuario: string, ambito: AmbitoContable, items: unknown) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 2000) throw new ErrorEstados("Envía entre 1 y 2000 cuentas.", "CAMPO_INVALIDO", 400);
  const vistos = new Set<number>();
  const lim = items.map(i => {
    const x = i as Record<string, unknown>, cuentaId = Number(x.cuentaId), seccion = typeof x.seccion === "string" ? x.seccion.trim() : "";
    if (!Number.isSafeInteger(cuentaId) || cuentaId < 1 || vistos.has(cuentaId) || !(GRUPOS as readonly string[]).includes(String(x.grupo)) || !seccion || seccion.length > 60) throw new ErrorEstados("Clasificación inválida o duplicada.", "CAMPO_INVALIDO", 400);
    vistos.add(cuentaId);
    const efectivo = x.esEfectivo === true, cat = x.flujoCategoria == null || x.flujoCategoria === "" ? null : String(x.flujoCategoria);
    if (cat !== null && !(CATEGORIAS_FLUJO as readonly string[]).includes(cat)) throw new ErrorEstados("Categoría de flujo inválida.", "CAMPO_INVALIDO", 400);
    if (efectivo && (x.grupo !== "ACTIVO" || cat !== null)) throw new ErrorEstados("Una cuenta de efectivo es ACTIVO y no lleva categoría de flujo.", "CAMPO_INVALIDO", 400);
    const orden = x.orden == null ? 0 : Number(x.orden); if (!Number.isInteger(orden) || orden < 0 || orden > 100000) throw new ErrorEstados("Orden inválido.", "CAMPO_INVALIDO", 400);
    return { cuentaId, grupo: String(x.grupo), seccion, orden, efectivo, cat };
  });
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito);
    const [cu] = await c.query<RowDataPacket[]>(`SELECT id FROM cont_cuentas WHERE empresa_id=? AND entidad_id=? AND id IN (${lim.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, ambito.entidadId, ...lim.map(l => l.cuentaId)]);
    if (cu.length !== lim.length) throw new ErrorEstados("Alguna cuenta no pertenece a esta entidad.", "CUENTA_FUERA_DE_AMBITO", 404);
    for (const l of lim.sort((a, b) => a.cuentaId - b.cuentaId)) await c.execute(`INSERT INTO cont_estado_clasificacion (empresa_id, entidad_id, cuenta_id, grupo, seccion, orden, es_efectivo, flujo_categoria, actualizado_por) VALUES (?,?,?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE grupo=VALUES(grupo), seccion=VALUES(seccion), orden=VALUES(orden), es_efectivo=VALUES(es_efectivo), flujo_categoria=VALUES(flujo_categoria), actualizado_por=VALUES(actualizado_por)`,
      [empresaId, ambito.entidadId, l.cuentaId, l.grupo, l.seccion, l.orden, l.efectivo ? 1 : 0, l.cat, ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "estados_clasificacion", detalle: `Entidad #${ambito.entidadId}; ${lim.length} cuentas clasificadas.` });
    return { guardadas: lim.length, huella: (await configuracion(c, empresaId, ambito.entidadId)).huella };
  });
}

// ─────────────── estados persistentes ───────────────
/** Genera y GUARDA un estado (solo inserción). Mismo contenido ⇒ mismo registro (idempotente). Falla completa si el libro no cuadra o falta clasificación. */
export async function generarEstado(empresaId: number, usuario: string, ambito: AmbitoContable, d: { tipo: unknown; desde: unknown; hasta: unknown }) {
  if (!(TIPOS_PERSISTIBLES as readonly string[]).includes(String(d.tipo))) throw new ErrorEstados("Tipo de estado inválido.", "TIPO_INVALIDO", 400);
  const tipo = d.tipo as TipoEstado, rg = rango(d);
  return conTx(async c => { await exigirGestionTx(c, empresaId, ambito); return generarEstadoTx(c, empresaId, usuario, ambito, tipo, rg); });
}
/** Núcleo de la generación: el llamador YA posee la transacción con empresa/entidad bloqueadas y la autorización comprobada (p. ej. el cierre mensual). */
export async function generarEstadoTx(c: PoolConnection, empresaId: number, usuario: string, ambito: AmbitoContable, tipo: TipoEstado, rg: { desde: string; hasta: string }) {
  {
    let datos: Record<string, unknown>, configHuella: string;
    if (tipo === "BALANCE_COMPROBACION") {
      await exigirEntidadYOrigen(c, empresaId, ambito.entidadId, rg.hasta);
      const b = await balanceComprobacion(empresaId, ambito.entidadId, rg);   // lectura reutilizada; el bloqueo de empresa/entidad que mantenemos impide cambios concurrentes
      if (!b.totales.cuadra) throw new ErrorEstados("El balance de comprobación no cuadra.", "ESTADO_DESCUADRADO");
      datos = { tipo, desde: rg.desde, hasta: rg.hasta, resultado: contenidoBC(b) }; configHuella = sha("sin-configuracion");
    } else {
      const e = await calcularEstadoTx(c, empresaId, ambito.entidadId, tipo, rg);
      configHuella = e.configHuella; datos = { ...e };
    }
    const huella = sha({ empresaId, entidadId: ambito.entidadId, tipo, desde: rg.desde, hasta: rg.hasta, configHuella, resultado: datos.resultado });
    const [prev] = await c.query<RowDataPacket[]>("SELECT id FROM cont_estado_snapshots WHERE empresa_id=? AND entidad_id=? AND tipo=? AND desde=? AND hasta=? AND huella=?", [empresaId, ambito.entidadId, tipo, rg.desde, rg.hasta, huella]);
    if (prev.length) return { id: Number(prev[0].id), reutilizado: true, huella };
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_estado_snapshots (empresa_id, entidad_id, tipo, desde, hasta, config_huella, huella, datos, creado_por) VALUES (?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, tipo, rg.desde, rg.hasta, configHuella, huella, JSON.stringify(datos), ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "estado_generado", detalle: `Entidad #${ambito.entidadId}; ${tipo} ${rg.desde}..${rg.hasta}; estado #${r.insertId}.` });
    return { id: Number(r.insertId), reutilizado: false, huella };
  }
}

export async function listarEstados(empresaId: number, entidadId: number, f: { tipo?: string } = {}) {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT id, tipo, DATE_FORMAT(desde,'%Y-%m-%d') desde, DATE_FORMAT(hasta,'%Y-%m-%d') hasta, huella, creado_por creadoPor, creado_en creadoEn FROM cont_estado_snapshots
    WHERE empresa_id=? AND entidad_id=? ${f.tipo ? "AND tipo=?" : ""} ORDER BY id DESC LIMIT 200`, f.tipo ? [empresaId, entidadId, f.tipo] : [empresaId, entidadId]);
  return r;
}
export async function leerEstado(empresaId: number, entidadId: number, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT id, tipo, DATE_FORMAT(desde,'%Y-%m-%d') desde, DATE_FORMAT(hasta,'%Y-%m-%d') hasta, config_huella configHuella, huella, datos, creado_por creadoPor, creado_en creadoEn FROM cont_estado_snapshots WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidadId, id]);
  if (r.length !== 1) throw new ErrorEstados("Estado no encontrado.", "NO_ENCONTRADO", 404);
  const x = r[0] as RowDataPacket;
  return { id: Number(x.id), tipo: String(x.tipo), desde: String(x.desde), hasta: String(x.hasta), configHuella: String(x.configHuella), huella: String(x.huella), creadoPor: Number(x.creadoPor), creadoEn: x.creadoEn as string, datos: typeof x.datos === "string" ? JSON.parse(x.datos) : x.datos };
}
/** Integridad: recalcula contra el libro y la configuración VIGENTES. VIGENTE = idéntico; DESACTUALIZADO = el libro cambió (p. ej. un reverso o ajuste dentro del rango); CONFIGURACION_CAMBIO = cambió la clasificación. */
export async function verificarEstado(empresaId: number, entidadId: number, id: number) {
  const s = await leerEstado(empresaId, entidadId, id);
  const tipo = s.tipo as TipoEstado, rg = { desde: String(s.desde), hasta: String(s.hasta) };
  let huellaActual: string, configActual: string;
  if (tipo === "BALANCE_COMPROBACION") {
    const b = await balanceComprobacion(empresaId, entidadId, rg);
    huellaActual = sha({ empresaId, entidadId, tipo, ...rg, configHuella: sha("sin-configuracion"), resultado: contenidoBC(b) }); configActual = sha("sin-configuracion");
  } else {
    const e = await lectura(c => calcularEstadoTx(c, empresaId, entidadId, tipo, rg));
    configActual = e.configHuella; huellaActual = sha({ empresaId, entidadId, tipo, ...rg, configHuella: e.configHuella, resultado: e.resultado });
  }
  const estado = huellaActual === s.huella ? "VIGENTE" : configActual !== s.configHuella ? "CONFIGURACION_CAMBIO" : "DESACTUALIZADO";
  return { id, tipo, ...rg, estado, huellaGuardada: String(s.huella), huellaActual };
}
export { EstadoInvalido };
