import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { obtenerPoliticaTx } from "./politica";

export type EstadoChequera = "ACTIVA" | "SUSPENDIDA" | "AGOTADA" | "CERRADA";
export type Chequera = { id: number; cuentaBancariaId: number; serie: string; numeroInicial: number; numeroFinal: number; siguienteNumero: number; disponibles: number; estado: EstadoChequera; version: number };
export type NumeroCheque = { id: number; chequeraId: number; cuentaBancariaId: number; serie: string; numero: number; estado: "CONSUMIDO" | "ANULADO"; referencia: string | null; motivo: string | null };

const MAX_RANGO = 100_000;
const chq = (r: RowDataPacket): Chequera => {
  const ni = Number(r.numero_inicial), nf = Number(r.numero_final), sg = Number(r.siguiente_numero);
  return { id: Number(r.id), cuentaBancariaId: Number(r.cuenta_bancaria_id), serie: String(r.serie), numeroInicial: ni, numeroFinal: nf, siguienteNumero: sg, disponibles: Math.max(0, nf - sg + 1), estado: r.estado, version: Number(r.version) };
};
const num = (r: RowDataPacket): NumeroCheque => ({ id: Number(r.id), chequeraId: Number(r.chequera_id), cuentaBancariaId: Number(r.cuenta_bancaria_id), serie: String(r.serie), numero: Number(r.numero),
  estado: r.estado, referencia: r.referencia == null ? null : String(r.referencia), motivo: r.motivo == null ? null : String(r.motivo) });
const COLS = "id, cuenta_bancaria_id, serie, numero_inicial, numero_final, siguiente_numero, estado, version";
const NCOLS = "id, chequera_id, cuenta_bancaria_id, serie, numero, estado, referencia, motivo";
const numeroSeguro = (v: unknown, campo: string) => { const n = typeof v === "string" && /^[1-9]\d*$/.test(v) ? Number(v) : v; return entero(n, campo, Number.MAX_SAFE_INTEGER); };

export async function listarChequeras(a: AmbitoTes, cuentaBancariaId?: number): Promise<Chequera[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT ${COLS} FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? ${cuentaBancariaId ? "AND cuenta_bancaria_id=?" : ""} ORDER BY cuenta_bancaria_id, serie, numero_inicial`,
    cuentaBancariaId ? [a.empresaId, a.entidadId, cuentaBancariaId] : [a.empresaId, a.entidadId]);
  return rows.map(chq);
}

export async function crearChequera(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<Chequera> {
  const cuentaId = entero(d.cuentaBancariaId, "Cuenta bancaria");
  const serie = texto(d.serie, "Serie", 20, false) ?? "";
  const ni = numeroSeguro(d.numeroInicial, "Número inicial"), nf = numeroSeguro(d.numeroFinal, "Número final");
  if (nf < ni) throw new ErrorTes("El número final debe ser mayor o igual al inicial.", 400, "RANGO_INVALIDO");
  if (nf - ni + 1 > MAX_RANGO) throw new ErrorTes(`El rango no puede exceder ${MAX_RANGO} cheques.`, 400, "RANGO_INVALIDO");
  return conTxTes(a, actor, async c => {
    const cuenta = await bloquear(c, "SELECT id, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId]);
    if (!cuenta.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
    if (Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA");
    // El bloqueo de la cuenta serializa la validación de traslape (MariaDB no tiene restricción de rangos). Incluye chequeras CERRADAS: nunca se reutiliza un correlativo.
    const solapes = await bloquear(c, "SELECT id FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND serie=? AND numero_inicial<=? AND numero_final>=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaId, serie, nf, ni]);
    if (solapes.length) throw new ErrorTes("El rango se traslapa con otra chequera de la misma cuenta y serie.", 409, "RANGO_TRASLAPADO");
    const [r] = await c.query<ResultSetHeader>("INSERT INTO tes_chequeras (empresa_id, entidad_id, cuenta_bancaria_id, serie, numero_inicial, numero_final, siguiente_numero, estado, creado_por) VALUES (?,?,?,?,?,?,?,'ACTIVA',?)",
      [a.empresaId, a.entidadId, cuentaId, serie, ni, nf, ni, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "CHEQUERA", objetoId: r.insertId, accion: "CREAR", nuevo: "ACTIVA", detalle: { cuentaBancariaId: cuentaId, serie, numeroInicial: ni, numeroFinal: nf } });
    return { id: r.insertId, cuentaBancariaId: cuentaId, serie, numeroInicial: ni, numeroFinal: nf, siguienteNumero: ni, disponibles: nf - ni + 1, estado: "ACTIVA", version: 1 };
  });
}

const TRANSICIONES: Record<string, { desde: EstadoChequera[]; hacia: EstadoChequera; motivo: boolean }> = {
  SUSPENDER: { desde: ["ACTIVA"], hacia: "SUSPENDIDA", motivo: true },
  REACTIVAR: { desde: ["SUSPENDIDA"], hacia: "ACTIVA", motivo: false },
  CERRAR: { desde: ["ACTIVA", "SUSPENDIDA", "AGOTADA"], hacia: "CERRADA", motivo: true },
};
export async function cambiarEstadoChequera(a: AmbitoTes, actor: ActorTes, id: number, d: Record<string, unknown>): Promise<Chequera> {
  const idc = entero(id, "Chequera"), accion = String(d.accion ?? ""), t = TRANSICIONES[accion];
  if (!t) throw new ErrorTes("Acción inválida.", 400, "CAMPO_INVALIDO");
  const version = entero(d.version, "Versión");
  const motivo = texto(d.motivo, "Motivo", 500, t.motivo);
  return conTxTes(a, actor, async c => {
    const cur = await bloquear(c, `SELECT ${COLS}, cuenta_bancaria_id FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, idc]);
    if (!cur.length) throw ErroresTes.noEncontrado("Chequera");
    const antes = chq(cur[0]);
    if (antes.version !== version) throw ErroresTes.version();
    if (!t.desde.includes(antes.estado)) throw new ErrorTes(`No se puede ${accion.toLowerCase()} una chequera ${antes.estado}.`, 409, "TRANSICION_INVALIDA");
    await c.query("UPDATE tes_chequeras SET estado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [t.hacia, a.empresaId, a.entidadId, idc]);
    await registrarEvento(c, a, actor, { objeto: "CHEQUERA", objetoId: idc, accion, anterior: antes.estado, nuevo: t.hacia, motivo });
    return { ...antes, estado: t.hacia, version: antes.version + 1 };
  });
}

async function tomarNumero(a: AmbitoTes, actor: ActorTes, chequeraId: number, estado: "CONSUMIDO" | "ANULADO", d: Record<string, unknown>) {
  const id = entero(chequeraId, "Chequera");
  const clave = estado === "CONSUMIDO" ? texto(d.claveIdempotencia, "Clave de idempotencia", 64) : null;
  if (clave !== null && !/^[A-Za-z0-9._:-]{8,64}$/.test(clave)) throw new ErrorTes("Clave de idempotencia inválida.", 400, "CAMPO_INVALIDO");
  const referencia = texto(d.referencia, "Referencia", 60, false);
  const motivo = texto(d.motivo, "Motivo", 500, estado === "ANULADO");
  return conTxTes(a, actor, c => tomarNumeroTx(c, a, actor, id, estado, clave, referencia, motivo));
}

/** Variante para usar DENTRO de otra transacción de Tesorería (p. ej. emitir un cheque): mismo orden de bloqueos. */
export async function tomarNumeroTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, id: number, estado: "CONSUMIDO" | "ANULADO", clave: string | null, referencia: string | null, motivo: string | null) {
  const cur = await bloquear(c, `SELECT ${COLS} FROM tes_chequeras WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]);
  if (!cur.length) throw ErroresTes.noEncontrado("Chequera");
  const ch = chq(cur[0]);
  if (clave) {
    const previo = await bloquear(c, `SELECT ${NCOLS} FROM tes_cheque_numeros WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia=?`, [a.empresaId, a.entidadId, clave]);
    if (previo.length) {
      if (Number(previo[0].chequera_id) !== id || (previo[0].referencia ?? null) !== (referencia ?? null)) throw new ErrorTes("La clave ya se usó con otra solicitud.", 409, "IDEMPOTENCIA_CONFLICTO");
      return { numero: num(previo[0]), chequera: ch, repetido: true };
    }
  }
  const politica = await obtenerPoliticaTx(c, a);
  if (politica.numeracionCheque !== "AL_EMITIR") throw ErroresTes.politica();
  const cuenta = await bloquear(c, "SELECT activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, ch.cuentaBancariaId]);
  if (!cuenta.length || Number(cuenta[0].activa) !== 1) throw new ErrorTes("La cuenta bancaria está inactiva.", 409, "CUENTA_INACTIVA");
  if (ch.estado !== "ACTIVA") throw new ErrorTes(`La chequera está ${ch.estado}.`, 409, "CHEQUERA_NO_ACTIVA");
  if (ch.siguienteNumero > ch.numeroFinal) throw new ErrorTes("La chequera no tiene números disponibles.", 409, "CHEQUERA_AGOTADA");
  const numero = ch.siguienteNumero;
  const [r] = await c.query<ResultSetHeader>(
    `INSERT INTO tes_cheque_numeros (empresa_id, entidad_id, cuenta_bancaria_id, chequera_id, serie, numero, estado, referencia, clave_idempotencia, motivo, usuario_id, anulado_por, anulado_en)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,${estado === "ANULADO" ? "?, CURRENT_TIMESTAMP(3)" : "NULL, NULL"})`,
    estado === "ANULADO"
      ? [a.empresaId, a.entidadId, ch.cuentaBancariaId, id, ch.serie, numero, estado, referencia, clave, motivo, actor.id, actor.id]
      : [a.empresaId, a.entidadId, ch.cuentaBancariaId, id, ch.serie, numero, estado, referencia, clave, motivo, actor.id]);
  const agotada = numero === ch.numeroFinal;
  await c.query("UPDATE tes_chequeras SET siguiente_numero=siguiente_numero+1, estado=?, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [agotada ? "AGOTADA" : "ACTIVA", a.empresaId, a.entidadId, id]);
  await registrarEvento(c, a, actor, { objeto: "NUMERO", objetoId: r.insertId, accion: estado === "CONSUMIDO" ? "CONSUMIR" : "INUTILIZAR", nuevo: estado, motivo, detalle: { chequeraId: id, serie: ch.serie, numero, referencia } });
  if (agotada) await registrarEvento(c, a, actor, { objeto: "CHEQUERA", objetoId: id, accion: "AGOTAR", anterior: "ACTIVA", nuevo: "AGOTADA" });
  return { numero: { id: r.insertId, chequeraId: id, cuentaBancariaId: ch.cuentaBancariaId, serie: ch.serie, numero, estado, referencia, motivo } as NumeroCheque,
    chequera: { ...ch, siguienteNumero: numero + 1, disponibles: Math.max(0, ch.numeroFinal - numero), estado: agotada ? "AGOTADA" as const : "ACTIVA" as const, version: ch.version + 1 }, repetido: false };

}

/** Política provisional de laboratorio: el número se asigna AL EMITIR. Nunca se reutiliza ni se renumera. */
export const consumirNumero = (a: AmbitoTes, actor: ActorTes, chequeraId: number, d: Record<string, unknown>) => tomarNumero(a, actor, chequeraId, "CONSUMIDO", d);
/** Cheque dañado o inutilizado antes de emitirse: el correlativo queda ANULADO con motivo, sin cheque asociado. */
export const inutilizarNumero = (a: AmbitoTes, actor: ActorTes, chequeraId: number, d: Record<string, unknown>) => tomarNumero(a, actor, chequeraId, "ANULADO", d);

export async function anularNumero(a: AmbitoTes, actor: ActorTes, numeroId: number, d: Record<string, unknown>): Promise<NumeroCheque> {
  const id = entero(numeroId, "Número"), motivo = texto(d.motivo, "Motivo", 500)!;
  return conTxTes(a, actor, async c => {
    const cur = await bloquear(c, `SELECT ${NCOLS}, chequera_id FROM tes_cheque_numeros WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]);
    if (!cur.length) throw ErroresTes.noEncontrado("Número");
    if (cur[0].estado === "ANULADO") throw new ErrorTes("El número ya está anulado.", 409, "TRANSICION_INVALIDA");
    await c.query("UPDATE tes_cheque_numeros SET estado='ANULADO', motivo=?, anulado_por=?, anulado_en=CURRENT_TIMESTAMP(3) WHERE empresa_id=? AND entidad_id=? AND id=?", [motivo, actor.id, a.empresaId, a.entidadId, id]);
    await registrarEvento(c, a, actor, { objeto: "NUMERO", objetoId: id, accion: "ANULAR", anterior: "CONSUMIDO", nuevo: "ANULADO", motivo });
    return { ...num(cur[0]), estado: "ANULADO", motivo };
  });
}

export async function listarNumeros(a: AmbitoTes, chequeraId: number, limite = 200): Promise<NumeroCheque[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT ${NCOLS} FROM tes_cheque_numeros WHERE empresa_id=? AND entidad_id=? AND chequera_id=? ORDER BY numero DESC LIMIT ?`,
    [a.empresaId, a.entidadId, entero(chequeraId, "Chequera"), Math.min(Math.max(1, limite), 500)]);
  return rows.map(num);
}

export type EventoTes = { id: number; objeto: string; objetoId: number; accion: string; anterior: string | null; nuevo: string | null; usuarioId: number; motivo: string | null; creadoEn: string };
export async function listarEventos(a: AmbitoTes, f: { objeto?: string; objetoId?: number; limite?: number } = {}): Promise<EventoTes[]> {
  const cond = ["empresa_id=?", "entidad_id=?"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.objeto) { cond.push("objeto=?"); p.push(f.objeto); }
  if (f.objetoId) { cond.push("objeto_id=?"); p.push(f.objetoId); }
  p.push(Math.min(Math.max(1, f.limite ?? 100), 500));
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT id, objeto, objeto_id, accion, estado_anterior, estado_nuevo, usuario_id, motivo, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS creado FROM tes_eventos WHERE ${cond.join(" AND ")} ORDER BY id DESC LIMIT ?`, p);
  return rows.map(r => ({ id: Number(r.id), objeto: r.objeto, objetoId: Number(r.objeto_id), accion: r.accion, anterior: r.estado_anterior, nuevo: r.estado_nuevo, usuarioId: Number(r.usuario_id), motivo: r.motivo, creadoEn: r.creado }));
}
