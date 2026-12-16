import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { ErrorTes } from "./errores";
import { autorizarDesembolso, anularDesembolso, crearDesembolso, emitirTransferencia, solicitarDesembolso, type EstadoDesembolso } from "./desembolsos";
import { ORIGENES_DESEMBOLSO } from "./desembolsos-origenes";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * Puerto transaccional de Tesorería para desembolsos con ORIGEN externo (MIL-ACEL-16; contrato 16-01). Hoy: CXC_DEVOLUCION_ANTICIPO.
 * Reutiliza el escritor de desembolsos existente (crear/solicitar/autorizar/emitir/anular + motor + conciliación); NO es un segundo sistema de egresos.
 * Todas las funciones reciben la CONEXIÓN del llamador (CxC): no abren, confirman ni deshacen transacciones, no reintentan y propagan los conflictos SQL.
 * Orden de bloqueos: empresa → entidad → (B1, anticipo, devolución: llamador) → cuenta bancaria → desembolso → vínculo → motor/evento → asiento → bitácora.
 * Reglas y cuentas SINTÉTICAS; no hay política aprobada. La liquidación la hace SOLO la conciliación bancaria; este puerto la expone como evidencia (`liquidacion`).
 */
export type EntradaDesembolsoOrigen = {
  origenTipo: string; origenId: number; cuentaBancariaId: number; fecha: string; monto: string; moneda: string; referencia: string;
  beneficiarioRef: number; beneficiarioNombre: string; concepto: string;
};
export type EstadoDesembolsoOrigen = {
  desembolsoId: number; estado: EstadoDesembolso; estadoAnterior: EstadoDesembolso | null; version: number; numeroVoucher: string | null; referenciaPago: string | null; repetido: boolean;
  emision: { eventoId: number; asientoId: number } | null; liquidacion: { conciliacionId: number; fecha: string } | null; reverso: { eventoId: number; asientoId: number } | null;
};
type Vinculo = { desembolsoId: number; referencia: string; huella: string };

const normalizar = (s: string) => s.replace(/\s+/g, " ").trim();
const origenOk = (t: string) => { if (!ORIGENES_DESEMBOLSO[t]) throw new ErrorTes("Origen de desembolso no soportado.", 400, "ORIGEN_NO_SOPORTADO"); return ORIGENES_DESEMBOLSO[t]; };

async function vinculo(c: PoolConnection, a: AmbitoTes, tipo: string, id: number, bloqueo = false): Promise<Vinculo | null> {
  const [r] = await c.query<RowDataPacket[]>(`SELECT desembolso_id, referencia, huella FROM tes_desembolso_origen_lab WHERE empresa_id=? AND entidad_id=? AND origen_tipo=? AND origen_id=?${bloqueo ? " FOR UPDATE" : ""}`, [a.empresaId, a.entidadId, tipo, id]);
  return r.length ? { desembolsoId: Number(r[0].desembolso_id), referencia: String(r[0].referencia), huella: String(r[0].huella) } : null;
}
async function estadoDe(c: PoolConnection, a: AmbitoTes, v: Vinculo, extra: { repetido: boolean; anterior: EstadoDesembolso | null }, tipoEvento: string): Promise<EstadoDesembolsoOrigen> {
  const [d] = await c.query<RowDataPacket[]>("SELECT estado, version, numero_voucher, referencia_pago FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, v.desembolsoId]);
  let emision: EstadoDesembolsoOrigen["emision"] = null, reverso: EstadoDesembolsoOrigen["reverso"] = null;
  try {
    const [ev] = await c.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND origen_tipo='TES_DESEMBOLSO' AND origen_id=? AND reverso_de_id IS NULL", [a.empresaId, a.entidadId, tipoEvento, v.desembolsoId]);
    if (ev.length) {
      emision = { eventoId: Number(ev[0].id), asientoId: Number(ev[0].asiento_id) };
      const [rv] = await c.query<RowDataPacket[]>("SELECT id, asiento_id FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND reverso_de_id=?", [a.empresaId, a.entidadId, ev[0].id]);
      if (rv.length) reverso = { eventoId: Number(rv[0].id), asientoId: Number(rv[0].asiento_id) };
    }
  } catch (e) { if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string }).code ?? "")) throw e; }
  const [k] = await c.query<RowDataPacket[]>("SELECT k.id, DATE_FORMAT(l.fecha,'%Y-%m-%d') AS fecha FROM tes_conciliaciones k JOIN tes_extracto_lineas l ON l.empresa_id=k.empresa_id AND l.entidad_id=k.entidad_id AND l.id=k.linea_id WHERE k.empresa_id=? AND k.entidad_id=? AND k.desembolso_id=? AND k.activa=1", [a.empresaId, a.entidadId, v.desembolsoId]);
  return {
    desembolsoId: v.desembolsoId, estado: d[0].estado, estadoAnterior: extra.anterior, version: Number(d[0].version), numeroVoucher: d[0].numero_voucher ?? null, referenciaPago: d[0].referencia_pago ?? null, repetido: extra.repetido,
    emision, liquidacion: k.length && d[0].estado === "LIQUIDADO" ? { conciliacionId: Number(k[0].id), fecha: String(k[0].fecha) } : null, reverso,
  };
}
async function conocido(c: PoolConnection, a: AmbitoTes, tipo: string, origenId: unknown) {
  const o = origenOk(tipo), id = entero(origenId, "Origen");
  const v = await vinculo(c, a, tipo, id);
  if (!v) throw new ErrorTes("No existe un desembolso para ese origen.", 404, "NO_ENCONTRADO");
  return { o, id, v };
}
const estadoActual = async (c: PoolConnection, a: AmbitoTes, did: number) => String((await bloquear(c, "SELECT estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, did]))[0].estado) as EstadoDesembolso;

export async function prepararDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: EntradaDesembolsoOrigen): Promise<EstadoDesembolsoOrigen> {
  const o = origenOk(e.origenTipo), origenId = entero(e.origenId, "Origen"), cuentaId = entero(e.cuentaBancariaId, "Cuenta bancaria"), cliente = entero(e.beneficiarioRef, "Beneficiario");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.fecha)) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  if (!/^\d{1,12}\.\d{2}$/.test(e.monto) || Number(e.monto) <= 0) throw new ErrorTes("Monto inválido (dos decimales, mayor que cero).", 400, "CAMPO_INVALIDO");
  if (e.moneda !== "GTQ" && e.moneda !== "USD") throw new ErrorTes("Moneda no soportada.", 400, "CAMPO_INVALIDO");
  if (typeof e.referencia !== "string") throw new ErrorTes("La referencia es obligatoria.", 400, "CAMPO_INVALIDO");
  const referencia = normalizar(e.referencia);
  if (!referencia) throw new ErrorTes("La referencia es obligatoria.", 400, "CAMPO_INVALIDO");
  if (referencia.length > 120) throw new ErrorTes("La referencia bancaria no puede exceder 120 caracteres.", 400, "CAMPO_INVALIDO");
  const nombre = texto(e.beneficiarioNombre, "Beneficiario", 200)!, concepto = texto(e.concepto, "Concepto", 500)!;
  const huella = createHash("sha256").update(JSON.stringify([a.empresaId, a.entidadId, e.origenTipo, origenId, cuentaId, e.fecha, e.monto, e.moneda, referencia, cliente])).digest("hex");
  return conTxTes(a, actor, async () => {
    const cuenta = await bloquear(c, "SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    const previo = await vinculo(c, a, e.origenTipo, origenId, true);
    if (previo) {
      if (previo.huella !== huella) throw new ErrorTes("Este origen ya tiene un desembolso con contenido distinto.", 409, "DESEMBOLSO_ORIGEN_DISTINTO");
      return estadoDe(c, a, previo, { repetido: true, anterior: null }, o.tipoEvento);
    }
    if (!cuenta.length) throw new ErrorTes("Cuenta bancaria no disponible en la entidad.", 404, "CUENTA_NO_DISPONIBLE");
    if (Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA");
    if (cuenta[0].moneda !== e.moneda) throw new ErrorTes("La moneda del desembolso no coincide con la de la cuenta bancaria (no se convierte).", 409, "MONEDA_DISTINTA");
    const d = await crearDesembolso(a, actor, { cuentaBancariaId: cuentaId, instrumento: "TRANSFERENCIA", monto: e.monto, moneda: e.moneda, fechaDocumento: e.fecha, beneficiarioTipo: "OTRO", beneficiarioRef: cliente, beneficiarioNombre: nombre, concepto, claveIdempotencia: `${e.origenTipo}:${origenId}` }, c);
    const s = await solicitarDesembolso(a, actor, d.id, { version: d.version }, c);
    await c.execute<ResultSetHeader>("INSERT INTO tes_desembolso_origen_lab (empresa_id, entidad_id, origen_tipo, origen_id, desembolso_id, referencia, huella, creado_por) VALUES (?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, e.origenTipo, origenId, s.id, referencia, huella, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "DESEMBOLSO", objetoId: s.id, accion: "VINCULAR_ORIGEN", detalle: { origen: { tipo: e.origenTipo, id: origenId }, monto: e.monto, moneda: e.moneda } });
    return estadoDe(c, a, { desembolsoId: s.id, referencia, huella }, { repetido: false, anterior: null }, o.tipoEvento);
  }, c);
}

export async function autorizarDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; version: number }): Promise<EstadoDesembolsoOrigen> {
  const { o, v } = await conocido(c, a, d.origenTipo, d.origenId);
  const antes = await estadoActual(c, a, v.desembolsoId);
  if (antes === "AUTORIZADO" || antes === "EMITIDO" || antes === "LIQUIDADO") return estadoDe(c, a, v, { repetido: true, anterior: antes }, o.tipoEvento);
  await autorizarDesembolso(a, actor, v.desembolsoId, { version: d.version }, c);
  return estadoDe(c, a, v, { repetido: false, anterior: antes }, o.tipoEvento);
}

export async function emitirDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; version: number; referenciaPago?: string }): Promise<EstadoDesembolsoOrigen> {
  const { o, v } = await conocido(c, a, d.origenTipo, d.origenId);
  if (d.referenciaPago != null && normalizar(d.referenciaPago) !== v.referencia) throw new ErrorTes("La referencia de emisión no coincide con la del origen.", 409, "REFERENCIA_DISTINTA");
  const antes = await estadoActual(c, a, v.desembolsoId);
  if (antes === "EMITIDO" || antes === "LIQUIDADO") return estadoDe(c, a, v, { repetido: true, anterior: antes }, o.tipoEvento);
  await emitirTransferencia(a, actor, v.desembolsoId, { version: d.version, referenciaPago: v.referencia }, c);
  return estadoDe(c, a, v, { repetido: false, anterior: antes }, o.tipoEvento);
}

export async function anularDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; version: number; motivo: string; fechaReverso?: string }): Promise<EstadoDesembolsoOrigen> {
  const { o, v } = await conocido(c, a, d.origenTipo, d.origenId);
  const antes = await estadoActual(c, a, v.desembolsoId);
  if (antes === "ANULADO") return estadoDe(c, a, v, { repetido: true, anterior: antes }, o.tipoEvento);
  await anularDesembolso(a, actor, v.desembolsoId, { version: d.version, motivo: d.motivo, fechaReverso: d.fechaReverso }, c);
  return estadoDe(c, a, v, { repetido: false, anterior: antes }, o.tipoEvento);
}

export async function consultarDesembolsoOrigenTx(c: PoolConnection, a: AmbitoTes, d: { origenTipo: string; origenId: number }): Promise<EstadoDesembolsoOrigen | null> {
  const o = origenOk(d.origenTipo), v = await vinculo(c, a, d.origenTipo, entero(d.origenId, "Origen"));
  return v ? estadoDe(c, a, v, { repetido: false, anterior: null }, o.tipoEvento) : null;
}
