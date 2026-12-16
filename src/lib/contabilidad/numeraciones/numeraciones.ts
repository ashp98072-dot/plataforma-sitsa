/**
 * Numeraciones configurables (MIL-ACEL-19 P3, laboratorio). Series por empresa+entidad fiscal con prefijo, relleno y siguiente número; cada reserva queda registrada con su referencia
 * (idempotente: la misma referencia devuelve el mismo número). No decide políticas: huecos, reinicio por ejercicio y formatos legales son decisiones PENDIENTES.
 * `reservarNumeroTx` usa la conexión/transacción del llamador: si este deshace, el número vuelve a estar disponible (sin huecos por fallos). No toca las numeraciones existentes de los escritores.
 * Orden de bloqueos: empresa → entidad → B1 (gestión) → serie (FOR UPDATE) → uso.
 */
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";

export class ErrorNumeracion extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); this.name = "ErrorNumeracion"; } }
const MAX = BigInt("9007199254740991");
const cod = (v: unknown) => { const s = typeof v === "string" ? v.trim().toUpperCase() : ""; if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(s)) throw new ErrorNumeracion("Código inválido (A-Z, 0-9, punto, guion; hasta 30).", "CAMPO_INVALIDO", 400); return s; };
const nom = (v: unknown) => { const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""; if (s.length < 1 || s.length > 120) throw new ErrorNumeracion("Nombre inválido (1–120).", "CAMPO_INVALIDO", 400); return s; };
const pref = (v: unknown) => { const s = v == null ? "" : String(v).trim(); if (!/^[A-Za-z0-9._/-]{0,10}$/.test(s)) throw new ErrorNumeracion("Prefijo inválido (hasta 10: letras, dígitos, . _ / -).", "CAMPO_INVALIDO", 400); return s; };
const rell = (v: unknown) => { const n = v == null ? 0 : Number(v); if (!Number.isInteger(n) || n < 0 || n > 12) throw new ErrorNumeracion("Relleno inválido (0–12).", "CAMPO_INVALIDO", 400); return n; };
const ent = (v: unknown, campo: string) => { const s = String(v ?? ""); if (!/^[1-9]\d{0,15}$/.test(s) || BigInt(s) > MAX) throw new ErrorNumeracion(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return BigInt(s); };
const ref = (v: unknown) => { const s = typeof v === "string" ? v.trim() : ""; if (s.length < 3 || s.length > 60) throw new ErrorNumeracion("La referencia del documento es obligatoria (3–60).", "REFERENCIA_INVALIDA", 400); return s; };
const formato = (prefijo: string, relleno: number, n: bigint) => `${prefijo}${n.toString().padStart(relleno, "0")}`;

export type Serie = { id: number; codigo: string; nombre: string; prefijo: string; relleno: number; siguiente: string; activa: boolean; version: number; ejemplo: string };
const aSerie = (r: RowDataPacket): Serie => ({ id: Number(r.id), codigo: String(r.codigo), nombre: String(r.nombre), prefijo: String(r.prefijo), relleno: Number(r.relleno), siguiente: String(r.siguiente), activa: Number(r.activa) === 1, version: Number(r.version), ejemplo: formato(String(r.prefijo), Number(r.relleno), BigInt(String(r.siguiente))) });
const COLS = "id, codigo, nombre, prefijo, relleno, CAST(siguiente AS CHAR) siguiente, activa, version";

async function serieBloqueada(c: PoolConnection, e: number, a: number, id: number) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_numeraciones_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [e, a, id]);
  if (!r[0]) throw new ErrorNumeracion("Numeración no encontrada en esta entidad.", "NUMERACION_NO_ENCONTRADA", 404);
  return r[0];
}

export async function crearNumeracion(empresaId: number, usuarioId: number, usuario: string, ambito: AmbitoContable, d: { codigo: unknown; nombre: unknown; prefijo?: unknown; relleno?: unknown; siguiente?: unknown }): Promise<Serie> {
  const codigo = cod(d.codigo), nombre = nom(d.nombre), prefijo = pref(d.prefijo), relleno = rell(d.relleno), siguiente = d.siguiente == null ? BigInt(1) : ent(d.siguiente, "Siguiente número");
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    try {
      const [r] = await c.execute<ResultSetHeader>("INSERT INTO cont_numeraciones_lab (empresa_id, entidad_id, codigo, nombre, prefijo, relleno, siguiente, creado_por) VALUES (?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, codigo, nombre, prefijo, relleno, siguiente.toString(), usuarioId]);
      await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "numeracion_crear", detalle: `Entidad #${ambito.entidadId}; serie ${codigo}.` });
      return aSerie(await serieBloqueada(c, empresaId, ambito.entidadId, Number(r.insertId)));
    } catch (e) { if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new ErrorNumeracion("Ya existe una numeración con ese código en la entidad.", "CODIGO_DUPLICADO"); throw e; }
  });
}

/** Cambia nombre, prefijo, relleno, estado o siguiente número. Nunca permite un siguiente que ya fue reservado (no se reutilizan números). El prefijo/relleno solo afectan reservas futuras. */
export async function actualizarNumeracion(empresaId: number, usuario: string, ambito: AmbitoContable, id: unknown, d: { nombre?: unknown; prefijo?: unknown; relleno?: unknown; activa?: unknown; siguiente?: unknown }): Promise<Serie> {
  const n = Number(id); if (!Number.isSafeInteger(n) || n < 1) throw new ErrorNumeracion("Numeración inválida.", "CAMPO_INVALIDO", 400);
  return conTx(async c => {
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    const s = await serieBloqueada(c, empresaId, ambito.entidadId, n);
    const sets: string[] = [], p: unknown[] = [];
    if (d.nombre !== undefined) { sets.push("nombre=?"); p.push(nom(d.nombre)); }
    if (d.prefijo !== undefined) { sets.push("prefijo=?"); p.push(pref(d.prefijo)); }
    if (d.relleno !== undefined) { sets.push("relleno=?"); p.push(rell(d.relleno)); }
    if (d.activa !== undefined) { if (typeof d.activa !== "boolean") throw new ErrorNumeracion("«activa» debe ser booleano.", "CAMPO_INVALIDO", 400); sets.push("activa=?"); p.push(d.activa ? 1 : 0); }
    if (d.siguiente !== undefined) {
      const sig = ent(d.siguiente, "Siguiente número");
      const [mx] = await c.query<RowDataPacket[]>("SELECT CAST(COALESCE(MAX(numero),0) AS CHAR) m FROM cont_numeraciones_uso_lab WHERE empresa_id=? AND entidad_id=? AND numeracion_id=?", [empresaId, ambito.entidadId, n]);
      if (sig <= BigInt(String(mx[0].m))) throw new ErrorNumeracion(`El siguiente número debe ser mayor que el último reservado (${mx[0].m}).`, "NUMERO_YA_USADO");
      sets.push("siguiente=?"); p.push(sig.toString());
    }
    if (!sets.length) return aSerie(s);
    await c.query(`UPDATE cont_numeraciones_lab SET ${sets.join(", ")}, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?`, [...p, empresaId, ambito.entidadId, n]);
    await registrarAuditoriaTx(c, { empresaId, usuario, modulo: "contabilidad", accion: "numeracion_actualizar", detalle: `Entidad #${ambito.entidadId}; serie ${String(s.codigo)}; campos ${Object.keys(d).join(",")}.` });
    return aSerie(await serieBloqueada(c, empresaId, ambito.entidadId, n));
  });
}

/**
 * PUERTO TRANSACCIONAL: reserva el siguiente número de la serie en la conexión del llamador (no abre ni cierra transacciones). Idempotente por referencia: repetirla devuelve el mismo número.
 * El llamador es responsable de haber autorizado la operación de negocio; aquí se exige B1 de gestión y serie activa de la misma entidad.
 */
export async function reservarNumeroTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, codigoSerie: unknown, referencia: unknown): Promise<{ numero: string; texto: string; repetido: boolean; serie: string }> {
  const codigo = cod(codigoSerie), r = ref(referencia);
  await exigirGestionTx(c, empresaId, ambito, "gestion");
  const [pre] = await c.query<RowDataPacket[]>("SELECT id FROM cont_numeraciones_lab WHERE empresa_id=? AND entidad_id=? AND codigo=?", [empresaId, ambito.entidadId, codigo]);
  if (!pre[0]) throw new ErrorNumeracion("Numeración no encontrada en esta entidad.", "NUMERACION_NO_ENCONTRADA", 404);
  const s = await serieBloqueada(c, empresaId, ambito.entidadId, Number(pre[0].id));
  const [ya] = await c.query<RowDataPacket[]>("SELECT CAST(numero AS CHAR) numero, texto FROM cont_numeraciones_uso_lab WHERE empresa_id=? AND entidad_id=? AND numeracion_id=? AND referencia=?", [empresaId, ambito.entidadId, Number(s.id), r]);
  if (ya[0]) return { numero: String(ya[0].numero), texto: String(ya[0].texto), repetido: true, serie: codigo };
  if (Number(s.activa) !== 1) throw new ErrorNumeracion("La numeración está inactiva.", "NUMERACION_INACTIVA");
  const n = BigInt(String(s.siguiente)); if (n >= MAX) throw new ErrorNumeracion("La numeración llegó a su límite.", "NUMERACION_AGOTADA");
  const texto = formato(String(s.prefijo), Number(s.relleno), n);
  await c.execute("INSERT INTO cont_numeraciones_uso_lab (empresa_id, entidad_id, numeracion_id, numero, texto, referencia, usuario_id) VALUES (?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, Number(s.id), n.toString(), texto, r, ambito.usuarioId]);
  await c.execute("UPDATE cont_numeraciones_lab SET siguiente=siguiente+1, version=version+1 WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, ambito.entidadId, Number(s.id)]);
  return { numero: n.toString(), texto, repetido: false, serie: codigo };
}
export async function reservarNumero(empresaId: number, ambito: AmbitoContable, codigoSerie: unknown, referencia: unknown) { return conTx(c => reservarNumeroTx(c, empresaId, ambito, codigoSerie, referencia)); }

async function lector<T>(empresaId: number, ambito: AmbitoContable, fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  return conTx(async c => {
    const r = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!r.permitido) throw new ErrorNumeracion("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    return fn(c);
  });
}
export async function listarNumeraciones(empresaId: number, ambito: AmbitoContable): Promise<Serie[]> {
  return lector(empresaId, ambito, async c => (await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM cont_numeraciones_lab WHERE empresa_id=? AND entidad_id=? ORDER BY codigo`, [empresaId, ambito.entidadId]))[0].map(aSerie));
}
export async function usosDeNumeracion(empresaId: number, ambito: AmbitoContable, id: unknown, limite = 200) {
  const n = Number(id); if (!Number.isSafeInteger(n) || n < 1) throw new ErrorNumeracion("Numeración inválida.", "CAMPO_INVALIDO", 400);
  return lector(empresaId, ambito, async c => {
    const [r] = await c.query<RowDataPacket[]>("SELECT CAST(numero AS CHAR) numero, texto, referencia, usuario_id, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado FROM cont_numeraciones_uso_lab WHERE empresa_id=? AND entidad_id=? AND numeracion_id=? ORDER BY numero DESC LIMIT ?", [empresaId, ambito.entidadId, n, Math.min(Math.max(limite, 1), 500)]);
    return r.map(x => ({ numero: String(x.numero), texto: String(x.texto), referencia: String(x.referencia), usuarioId: Number(x.usuario_id), creado: String(x.creado) }));
  });
}
