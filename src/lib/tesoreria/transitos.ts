import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { nombresUsuarios } from "@/lib/usuarios-nombres";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { contabilizarIngreso, reversarHecho, type ResultadoContTes } from "./contabilizacion";
import { ORIGENES_INGRESO } from "./ingresos-origenes";
import { centavos } from "./desembolsos";

/**
 * MIL-CONSOL-03 G04 — DEPÓSITOS Y TRASLADOS EN TRÁNSITO (laboratorio). Flujo: recepción de fondos con su ORIGEN identificado → registro en tránsito → preparación del depósito
 * (boleta) → confirmación INDEPENDIENTE (otra persona distinta de quien recibió y de quien preparó) → liquidación contra una línea de crédito del extracto → conciliación vigente;
 * desconciliar (vuelve a CONFIRMADO) y revertir (antes de liquidar). Historial en `tes_eventos` (objeto TRANSITO).
 *
 * NO ES UN INGRESO: no crea `tes_ingresos_lab` y rechaza un origen que ya exista como ingreso (INGRESO_YA_REGISTRADO), para no duplicar ni contabilizar de nuevo lo ya registrado.
 * Contabilización SOLO si la política de la entidad la habilita (y con reglas SINTÉTICAS de laboratorio; la política contable definitiva sigue PENDIENTE de Contabilidad):
 *   - registro:    Dr TRANSITO_BANCARIO / Cr <rol del origen> (CLIENTES, ANTICIPOS o PROVEEDORES, tomado de ORIGENES_INGRESO)  — evento TES_TRANSITO_<ORIGEN>, origen TES_TRANSITO#id
 *   - liquidación: Dr BANCOS / Cr TRANSITO_BANCARIO                                                                           — evento TES_TRANSITO_LIQUIDADO, origen TES_TRANSITO_LIQ#(id*100+n)
 * Sin regla vigente el motor rechaza y TODO se deshace (transacción única). Orden de bloqueos: empresa → entidad → cuenta bancaria → línea → tránsito → motor → bitácora.
 */
export const TIPO_TRANSITO_LIQUIDADO = "TES_TRANSITO_LIQUIDADO";
/** Auxiliar que respalda cada origen (tabla y columna de monto fijas; nunca provienen del cliente). */
const AUXILIAR_DEL_ORIGEN: Record<string, { tabla: string; monto: string; nombre: string }> = {
  CXC_COBRO: { tabla: "fact_cobros", monto: "monto_total", nombre: "cobros de cartera" },
  CXC_ANTICIPO_CLIENTE: { tabla: "fact_anticipo_lab", monto: "monto", nombre: "anticipos de clientes" },
  CXP_DEVOLUCION_ANTICIPO: { tabla: "cxp_anticipo_devolucion_lab", monto: "monto", nombre: "devoluciones de anticipos a proveedores" },
};
export const TIPO_TRANSITO: Record<string, string> = { CXC_COBRO: "TES_TRANSITO_CXC_COBRO", CXC_ANTICIPO_CLIENTE: "TES_TRANSITO_CXC_ANTICIPO", CXP_DEVOLUCION_ANTICIPO: "TES_TRANSITO_CXP_DEVOLUCION" };
export const reglaTransitoRecibido = (origenTipo: string) => [{ rol: "TRANSITO_BANCARIO", lado: "DEBE" as const, concepto: "MONTO" }, { rol: ORIGENES_INGRESO[origenTipo].regla[1].rol, lado: "HABER" as const, concepto: "MONTO" }];
export const REGLA_TRANSITO_LIQUIDADO = [{ rol: "BANCOS", lado: "DEBE" as const, concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER" as const, concepto: "MONTO" }];
export const MAX_LIQUIDACIONES = 98;

export type EstadoTransito = "RECIBIDO" | "PREPARADO" | "CONFIRMADO" | "LIQUIDADO" | "REVERTIDO";
export type Transito = { id: number; cuentaBancariaId: number; origenTipo: string; origenId: number; origenDetalle: string; fechaRecepcion: string; monto: string; moneda: string; referencia: string | null; boleta: string | null;
  estado: EstadoTransito; recibidoPor: number; preparadoPor: number | null; confirmadoPor: number | null; liquidadoPor: number | null; lineaId: number | null; liquidaciones: number; version: number; motivoReverso: string | null };
export type ResultadoTransito = { transito: Transito; reutilizado: boolean; contabilizacion: ResultadoContTes };

const SEL = "id, cuenta_bancaria_id, origen_tipo, origen_id, origen_detalle, DATE_FORMAT(fecha_recepcion,'%Y-%m-%d') fecha, monto, moneda, referencia, boleta, estado, recibido_por, preparado_por, confirmado_por, liquidado_por, linea_id, liquidaciones, version, motivo_reverso";
const fila = (x: RowDataPacket): Transito => ({ id: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), origenTipo: x.origen_tipo, origenId: Number(x.origen_id), origenDetalle: x.origen_detalle, fechaRecepcion: x.fecha, monto: String(x.monto), moneda: x.moneda,
  referencia: x.referencia ?? null, boleta: x.boleta ?? null, estado: x.estado, recibidoPor: Number(x.recibido_por), preparadoPor: x.preparado_por == null ? null : Number(x.preparado_por), confirmadoPor: x.confirmado_por == null ? null : Number(x.confirmado_por),
  liquidadoPor: x.liquidado_por == null ? null : Number(x.liquidado_por), lineaId: x.linea_id == null ? null : Number(x.linea_id), liquidaciones: Number(x.liquidaciones), version: Number(x.version), motivoReverso: x.motivo_reverso ?? null });
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
const origenLiq = (id: number, n: number) => id * 100 + n;

async function cargar(c: PoolConnection, a: AmbitoTes, id: number): Promise<Transito> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]);
  if (!r.length) throw ErroresTes.noEncontrado("Tránsito");
  return fila(r[0]);
}
async function leer(c: PoolConnection, a: AmbitoTes, id: number): Promise<Transito> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND id=?`, [a.empresaId, a.entidadId, id]);
  return fila(r[0]);
}
const estadoInvalido = (t: Transito, accion: string) => new ErrorTes(`No se puede ${accion} un tránsito en estado ${t.estado}.`, 409, "TRANSITO_ESTADO_INVALIDO");

export async function registrarTransito(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<ResultadoTransito> {
  const origenTipo = String(d.origenTipo ?? ""); if (!ORIGENES_INGRESO[origenTipo]) throw new ErrorTes("Origen de fondos no soportado.", 400, "ORIGEN_NO_SOPORTADO");
  const origenId = entero(d.origenId, "Origen"), cuentaId = entero(d.cuentaBancariaId, "Cuenta bancaria"), detalle = norm(texto(d.origenDetalle, "Identificación del origen", 200)!);
  if (detalle.length < 5) throw new ErrorTes("Identifica el origen de los fondos (mínimo 5 caracteres).", 400, "CAMPO_INVALIDO");
  const fecha = String(d.fecha ?? ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) !== fecha) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  const monto = String(d.monto ?? ""); if (!/^\d{1,12}\.\d{2}$/.test(monto) || centavos(monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  const moneda = String(d.moneda ?? ""); if (moneda !== "GTQ" && moneda !== "USD") throw new ErrorTes("Moneda no soportada.", 400, "CAMPO_INVALIDO");
  const referencia = d.referencia == null || d.referencia === "" ? null : norm(texto(d.referencia, "Referencia", 120)!) || null;
  const huella = hash([a.empresaId, a.entidadId, origenTipo, origenId, cuentaId, fecha, monto, moneda, referencia]);
  return conTxTes(a, actor, async c => {
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    const prev = await bloquear(c, "SELECT id, huella, estado FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, origenTipo, origenId]);
    if (prev.length) {
      if (prev[0].huella !== huella) throw new ErrorTes("Este origen ya tiene un tránsito con contenido distinto.", 409, "TRANSITO_DISTINTO");
      if (prev[0].estado === "REVERTIDO") throw new ErrorTes("El tránsito de este origen fue revertido; no se puede registrar de nuevo.", 409, "TRANSITO_REVERTIDO");
      return { transito: await leer(c, a, Number(prev[0].id)), reutilizado: true, contabilizacion: null };
    }
    const ing = await bloquear(c, "SELECT id FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, origenTipo, origenId]);
    if (ing.length) throw new ErrorTes("Ese origen ya está registrado como ingreso de Tesorería: no se duplica ni se vuelve a contabilizar.", 409, "INGRESO_YA_REGISTRADO");
    // CONTROL DE AUXILIARES: el tránsito acredita una cuenta de control de terceros (Clientes, Anticipos o Proveedores). Solo se acepta si el origen EXISTE en su auxiliar
    // (cobro, anticipo de cliente o devolución de anticipo de proveedor), en esta empresa/entidad, con el mismo monto y moneda: así el Mayor y el auxiliar se mueven juntos.
    const aux = AUXILIAR_DEL_ORIGEN[origenTipo];
    const orig = await bloquear(c, `SELECT ${aux.monto} AS m, moneda FROM ${aux.tabla} WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, origenId]);
    if (!orig.length) throw new ErrorTes(`El origen ${origenTipo}#${origenId} no existe en su auxiliar (${aux.nombre}): no se puede mover la cuenta de control sin auxiliar.`, 409, "ORIGEN_SIN_AUXILIAR");
    if (Number(orig[0].m).toFixed(2) !== Number(monto).toFixed(2) || String(orig[0].moneda) !== moneda) throw new ErrorTes("El monto o la moneda no coinciden con el registro del auxiliar de origen.", 409, "ORIGEN_MONTO_DISTINTO");
    const cuenta = await bloquear(c, "SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, cuentaId]);
    if (!cuenta.length || Number(cuenta[0].activa) !== 1) throw new ErrorTes("Cuenta bancaria no disponible en la entidad.", 404, "CUENTA_NO_DISPONIBLE");
    if (cuenta[0].moneda !== moneda) throw new ErrorTes("La moneda no coincide con la de la cuenta bancaria (no se convierte).", 409, "MONEDA_DISTINTA");
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_transitos_lab (empresa_id, entidad_id, cuenta_bancaria_id, origen_tipo, origen_id, origen_detalle, fecha_recepcion, monto, moneda, referencia, huella, recibido_por) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, cuentaId, origenTipo, origenId, detalle, fecha, monto, moneda, referencia, huella, actor.id]);
    const id = Number(r.insertId);
    const cont = await contabilizarIngreso(c, a, actor, { tipoEvento: TIPO_TRANSITO[origenTipo], origenTipo: "TES_TRANSITO", origenId: id, fecha, moneda, monto });
    if (cont) await c.execute("UPDATE tes_transitos_lab SET evento_id=? WHERE id=?", [cont.eventoId, id]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: id, accion: "RECIBIR", nuevo: "RECIBIDO", detalle: { origen: { tipo: origenTipo, id: origenId, detalle }, monto, moneda, cuentaBancariaId: cuentaId } });
    return { transito: await leer(c, a, id), reutilizado: false, contabilizacion: cont };
  });
}

export async function prepararTransito(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<ResultadoTransito> {
  const tid = entero(id, "Tránsito"), boleta = norm(texto(d.boleta, "Boleta de depósito", 80)!);
  return conTxTes(a, actor, async c => {
    const t = await cargar(c, a, tid);
    if (t.estado === "PREPARADO" && t.boleta === boleta && t.preparadoPor === actor.id) return { transito: t, reutilizado: true, contabilizacion: null };
    if (t.estado !== "RECIBIDO") throw estadoInvalido(t, "preparar");
    await c.execute("UPDATE tes_transitos_lab SET estado='PREPARADO', preparado_por=?, preparado_en=NOW(), boleta=?, version=version+1 WHERE id=?", [actor.id, boleta, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: tid, accion: "PREPARAR", anterior: "RECIBIDO", nuevo: "PREPARADO", detalle: { boleta } });
    return { transito: await leer(c, a, tid), reutilizado: false, contabilizacion: null };
  });
}

/** Confirmación INDEPENDIENTE: quien confirma no puede ser quien recibió ni quien preparó (también lo impone la base de datos). */
export async function confirmarTransito(a: AmbitoTes, actor: ActorTes, id: number): Promise<ResultadoTransito> {
  const tid = entero(id, "Tránsito");
  return conTxTes(a, actor, async c => {
    const t = await cargar(c, a, tid);
    if (t.estado === "CONFIRMADO" && t.confirmadoPor === actor.id) return { transito: t, reutilizado: true, contabilizacion: null };
    if (t.estado !== "PREPARADO") throw estadoInvalido(t, "confirmar");
    if (actor.id === t.recibidoPor || actor.id === t.preparadoPor) throw new ErrorTes("La confirmación debe hacerla una persona distinta de quien recibió y de quien preparó el depósito.", 403, "SEGREGACION");
    await c.execute("UPDATE tes_transitos_lab SET estado='CONFIRMADO', confirmado_por=?, confirmado_en=NOW(), version=version+1 WHERE id=?", [actor.id, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: tid, accion: "CONFIRMAR", anterior: "PREPARADO", nuevo: "CONFIRMADO" });
    return { transito: await leer(c, a, tid), reutilizado: false, contabilizacion: null };
  });
}

/** Liquidación bancaria: el crédito del extracto (misma cuenta, monto exacto, aún PENDIENTE) respalda el tránsito; la línea queda CONCILIADA. Con política contable habilita Dr BANCOS / Cr TRANSITO_BANCARIO. */
export async function liquidarTransito(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<ResultadoTransito> {
  const tid = entero(id, "Tránsito"), lineaId = entero(d.lineaId, "Línea del extracto");
  return conTxTes(a, actor, async c => {
    const previo = await leer(c, a, tid).catch(() => null); if (!previo) throw ErroresTes.noEncontrado("Tránsito");
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, previo.cuentaBancariaId]);
    const lin = await bloquear(c, "SELECT id, cuenta_bancaria_id, monto, estado, DATE_FORMAT(fecha,'%Y-%m-%d') fecha FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, lineaId]);
    const t = await cargar(c, a, tid);
    if (t.estado === "LIQUIDADO" && t.lineaId === lineaId) return { transito: t, reutilizado: true, contabilizacion: null };
    if (t.estado !== "CONFIRMADO") throw estadoInvalido(t, "liquidar");
    if (t.liquidaciones >= MAX_LIQUIDACIONES) throw new ErrorTes("Se alcanzó el máximo de liquidaciones del tránsito.", 409, "LIMITE_LIQUIDACIONES");
    if (!lin.length || Number(lin[0].cuenta_bancaria_id) !== t.cuentaBancariaId) throw new ErrorTes("La línea no pertenece a la cuenta bancaria del tránsito.", 404, "LINEA_NO_DISPONIBLE");
    if (lin[0].estado !== "PENDIENTE") throw new ErrorTes("La línea del extracto ya está conciliada.", 409, "LINEA_CONCILIADA");
    if (centavos(String(lin[0].monto)) !== centavos(t.monto)) throw new ErrorTes("El crédito del extracto debe coincidir exactamente con el monto en tránsito (no hay tolerancia de diferencias).", 409, "MONTO_DISTINTO");
    const n = t.liquidaciones + 1;
    const cont = await contabilizarIngreso(c, a, actor, { tipoEvento: TIPO_TRANSITO_LIQUIDADO, origenTipo: "TES_TRANSITO_LIQ", origenId: origenLiq(tid, n), fecha: String(lin[0].fecha), moneda: t.moneda, monto: t.monto });
    await c.execute("UPDATE tes_extracto_lineas SET estado='CONCILIADA' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, lineaId]);
    await c.execute("UPDATE tes_transitos_lab SET estado='LIQUIDADO', linea_id=?, liquidado_por=?, liquidado_en=NOW(), liquidaciones=?, evento_liquidacion_id=?, version=version+1 WHERE id=?", [lineaId, actor.id, n, cont?.eventoId ?? null, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: tid, accion: "LIQUIDAR", anterior: "CONFIRMADO", nuevo: "LIQUIDADO", detalle: { lineaId, monto: t.monto, liquidacion: n } });
    return { transito: await leer(c, a, tid), reutilizado: false, contabilizacion: cont };
  });
}

/** Desconciliación: revierte (vinculado) el evento de liquidación, libera la línea y devuelve el tránsito a CONFIRMADO. El historial se conserva. */
export async function desconciliarTransito(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<ResultadoTransito> {
  const tid = entero(id, "Tránsito"), motivo = norm(texto(d.motivo, "Motivo", 300)!);
  if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const previo = await leer(c, a, tid).catch(() => null); if (!previo) throw ErroresTes.noEncontrado("Tránsito");
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, previo.cuentaBancariaId]);
    if (previo.lineaId) await bloquear(c, "SELECT id FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, previo.lineaId]);
    const t = await cargar(c, a, tid);
    if (t.estado !== "LIQUIDADO") throw estadoInvalido(t, "desconciliar");
    const rev = await reversarHecho(c, a, actor, { tipo: TIPO_TRANSITO_LIQUIDADO, origen: { tipo: "TES_TRANSITO_LIQ", id: origenLiq(tid, t.liquidaciones) }, motivo });
    await c.execute("UPDATE tes_extracto_lineas SET estado='PENDIENTE' WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, t.lineaId]);
    await c.execute("UPDATE tes_transitos_lab SET estado='CONFIRMADO', linea_id=NULL, liquidado_por=NULL, liquidado_en=NULL, evento_liquidacion_id=NULL, version=version+1 WHERE id=?", [tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: tid, accion: "DESCONCILIAR", anterior: "LIQUIDADO", nuevo: "CONFIRMADO", motivo, detalle: { lineaId: t.lineaId, liquidacion: t.liquidaciones, reverso: rev?.eventoId ?? null } });
    return { transito: await leer(c, a, tid), reutilizado: false, contabilizacion: rev };
  });
}

/** Reversión antes de liquidar: revierte el evento de tránsito (si lo hubo) y deja el tránsito REVERTIDO (terminal). Un tránsito liquidado debe desconciliarse primero. */
export async function revertirTransito(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<ResultadoTransito> {
  const tid = entero(id, "Tránsito"), motivo = norm(texto(d.motivo, "Motivo", 300)!);
  if (motivo.length < 5) throw new ErrorTes("El motivo debe tener al menos 5 caracteres.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const t = await cargar(c, a, tid);
    if (t.estado === "REVERTIDO") return { transito: t, reutilizado: true, contabilizacion: null };
    if (t.estado === "LIQUIDADO") throw new ErrorTes("El tránsito está liquidado: desconcíliálo antes de revertirlo.", 409, "TRANSITO_LIQUIDADO");
    const rev = await reversarHecho(c, a, actor, { tipo: TIPO_TRANSITO[t.origenTipo], origen: { tipo: "TES_TRANSITO", id: tid }, motivo });
    await c.execute("UPDATE tes_transitos_lab SET estado='REVERTIDO', motivo_reverso=?, revertido_en=NOW(), evento_reverso_id=?, version=version+1 WHERE id=?", [motivo, rev?.eventoId ?? null, tid]);
    await registrarEvento(c, a, actor, { objeto: "TRANSITO", objetoId: tid, accion: "REVERTIR", anterior: t.estado, nuevo: "REVERTIDO", motivo });
    return { transito: await leer(c, a, tid), reutilizado: false, contabilizacion: rev };
  });
}

export async function listarTransitos(a: AmbitoTes, f: { estado?: string; cuentaBancariaId?: number } = {}): Promise<Transito[]> {
  if (f.estado && !["RECIBIDO", "PREPARADO", "CONFIRMADO", "LIQUIDADO", "REVERTIDO"].includes(f.estado)) throw new ErrorTes("Estado inválido.", 400, "CAMPO_INVALIDO");
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.estado) { w.push("estado=?"); p.push(f.estado); }
  if (f.cuentaBancariaId) { w.push("cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_transitos_lab WHERE ${w.join(" AND ")} ORDER BY id DESC LIMIT 500`, p);
  return r.map(fila);
}

export async function historialTransito(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>(
    "SELECT id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, detalle, creado_en FROM tes_eventos WHERE empresa_id=? AND entidad_id=? AND objeto='TRANSITO' AND objeto_id=? ORDER BY id", [a.empresaId, a.entidadId, entero(id, "Tránsito")]);
  const nombres = await nombresUsuarios(getPool(), r.map(z => Number(z.usuario_id)));
  return r.map(x => ({ id: Number(x.id), accion: String(x.accion), anterior: x.estado_anterior ?? null, nuevo: x.estado_nuevo ?? null, usuarioId: Number(x.usuario_id), usuario: nombres.get(Number(x.usuario_id)) ?? null, motivo: x.motivo ?? null, detalle: typeof x.detalle === "string" ? JSON.parse(x.detalle) : x.detalle ?? null, en: String(x.creado_en) }));
}

/** Resumen por cuenta y moneda: EN TRÁNSITO = RECIBIDO + PREPARADO + CONFIRMADO (aún sin respaldo del banco); LIQUIDADO y REVERTIDO se muestran aparte. Solo lectura. */
export async function resumenTransitos(a: AmbitoTes, f: { cuentaBancariaId?: number } = {}) {
  const w = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.cuentaBancariaId) { w.push("cuenta_bancaria_id=?"); p.push(f.cuentaBancariaId); }
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT cuenta_bancaria_id, moneda, estado, COUNT(*) n, COALESCE(SUM(monto),0) total FROM tes_transitos_lab WHERE ${w.join(" AND ")} GROUP BY cuenta_bancaria_id, moneda, estado ORDER BY cuenta_bancaria_id, moneda, estado`, p);
  const mapa = new Map<string, { cuentaBancariaId: number; moneda: string; enTransito: bigint; liquidado: bigint; revertido: bigint; cantidadEnTransito: number }>();
  for (const x of r) {
    const k = `${x.cuenta_bancaria_id}|${x.moneda}`, m = mapa.get(k) ?? { cuentaBancariaId: Number(x.cuenta_bancaria_id), moneda: String(x.moneda), enTransito: BigInt(0), liquidado: BigInt(0), revertido: BigInt(0), cantidadEnTransito: 0 };
    const c = BigInt(centavos(String(x.total)));
    if (x.estado === "LIQUIDADO") m.liquidado += c; else if (x.estado === "REVERTIDO") m.revertido += c; else { m.enTransito += c; m.cantidadEnTransito += Number(x.n); }
    mapa.set(k, m);
  }
  const dec = (v: bigint) => `${v / BigInt(100)}.${String(v % BigInt(100)).padStart(2, "0")}`;
  return [...mapa.values()].map(m => ({ cuentaBancariaId: m.cuentaBancariaId, moneda: m.moneda, enTransito: dec(m.enTransito), cantidadEnTransito: m.cantidadEnTransito, liquidado: dec(m.liquidado), revertido: dec(m.revertido) }));
}

const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvTransitos = (ts: Transito[]) => ["# Depósitos y traslados en tránsito (laboratorio; política contable pendiente)", "id,cuenta_bancaria,origen,origen_id,identificacion,fecha,monto,moneda,estado,boleta,recibido_por,preparado_por,confirmado_por,linea_extracto",
  ...ts.map(t => [t.id, t.cuentaBancariaId, t.origenTipo, t.origenId, t.origenDetalle, t.fechaRecepcion, t.monto, t.moneda, t.estado, t.boleta ?? "", t.recibidoPor, t.preparadoPor ?? "", t.confirmadoPor ?? "", t.lineaId ?? ""].map(v => celda(String(v))).join(","))].join("\n");
