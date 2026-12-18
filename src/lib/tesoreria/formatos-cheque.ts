import { createHash } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { ErrorTes } from "./errores";
import { bloquear, conTxTes, entero, registrarEvento, texto, type ActorTes, type AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-05 H12 — FORMATOS DE IMPRESIÓN DE CHEQUES POR BANCO (laboratorio). No se inventa ningún formato bancario: la persona autorizada define las coordenadas a partir de una
 * muestra real del banco (referencia obligatoria), OTRA persona lo aprueba y solo uno queda vigente por cuenta. Sin formato aprobado se sigue usando el SINTÉTICO (con su leyenda).
 * Un formato aprobado es inmutable (huella); para cambiarlo se retira y se crea una versión nueva. El diseño exacto de cada banco sigue PENDIENTE de muestras y aprobación de Contabilidad.
 */
export const CAMPOS_FORMATO = ["numero", "fecha", "beneficiario", "monto", "monto_letras", "concepto", "voucher", "banco"] as const;
export const CAMPOS_OBLIGATORIOS = ["numero", "fecha", "beneficiario", "monto", "monto_letras"] as const;
export type CampoFormato = { campo: (typeof CAMPOS_FORMATO)[number]; x: number; y: number; tam: number; alinear: "izquierda" | "derecha" | "centro"; ancho?: number };
export type LayoutCheque = { ancho: number; alto: number; campos: CampoFormato[] };
export type FormatoCheque = { id: number; cuentaBancariaId: number; nombre: string; version: number; estado: "BORRADOR" | "APROBADO" | "RETIRADO"; layout: LayoutCheque; huella: string; muestraRef: string; creadoPor: number; aprobadoPor: number | null };
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Valida y normaliza el diseño: campos conocidos, sin repetidos, dentro de la hoja, tamaños razonables, campos obligatorios presentes. */
export function validarLayout(l: unknown): LayoutCheque {
  const o = l as Partial<LayoutCheque> | null;
  if (!o || typeof o !== "object" || !num(o.ancho) || !num(o.alto) || o.ancho! < 200 || o.ancho! > 1000 || o.alto! < 100 || o.alto! > 600) throw new ErrorTes("Tamaño de hoja inválido (ancho 200–1000, alto 100–600 puntos).", 400, "LAYOUT_INVALIDO");
  if (!Array.isArray(o.campos) || o.campos.length < 1 || o.campos.length > 20) throw new ErrorTes("El formato requiere entre 1 y 20 campos.", 400, "LAYOUT_INVALIDO");
  const vistos = new Set<string>(), campos: CampoFormato[] = [];
  for (const c of o.campos as CampoFormato[]) {
    if (!c || !(CAMPOS_FORMATO as readonly string[]).includes(c.campo) || vistos.has(c.campo)) throw new ErrorTes(`Campo inválido o repetido: ${String(c?.campo)}.`, 400, "LAYOUT_INVALIDO");
    if (!num(c.x) || !num(c.y) || c.x < 0 || c.y < 0 || c.x > o.ancho! || c.y > o.alto!) throw new ErrorTes(`El campo ${c.campo} queda fuera de la hoja.`, 400, "LAYOUT_INVALIDO");
    if (!num(c.tam) || c.tam < 6 || c.tam > 16) throw new ErrorTes(`Tamaño de letra inválido en ${c.campo} (6–16).`, 400, "LAYOUT_INVALIDO");
    if (!["izquierda", "derecha", "centro"].includes(c.alinear)) throw new ErrorTes(`Alineación inválida en ${c.campo}.`, 400, "LAYOUT_INVALIDO");
    if (c.ancho != null && (!num(c.ancho) || c.ancho <= 0 || c.x + c.ancho > o.ancho!)) throw new ErrorTes(`Ancho inválido en ${c.campo}.`, 400, "LAYOUT_INVALIDO");
    vistos.add(c.campo); campos.push({ campo: c.campo, x: c.x, y: c.y, tam: c.tam, alinear: c.alinear, ...(c.ancho != null ? { ancho: c.ancho } : {}) });
  }
  for (const r of CAMPOS_OBLIGATORIOS) if (!vistos.has(r)) throw new ErrorTes(`Falta el campo obligatorio ${r}.`, 400, "LAYOUT_INVALIDO");
  return { ancho: o.ancho!, alto: o.alto!, campos };
}
export const huellaLayout = (l: LayoutCheque) => createHash("sha256").update(JSON.stringify(l)).digest("hex");
const SEL = "id, cuenta_bancaria_id, nombre, version, estado, layout, huella, muestra_ref, creado_por, aprobado_por";
const fila = (x: RowDataPacket): FormatoCheque => ({ id: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), nombre: x.nombre, version: Number(x.version), estado: x.estado, layout: JSON.parse(x.layout), huella: x.huella, muestraRef: x.muestra_ref, creadoPor: Number(x.creado_por), aprobadoPor: x.aprobado_por == null ? null : Number(x.aprobado_por) });
const cargar = async (c: PoolConnection, a: AmbitoTes, id: number) => { const [r] = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_formatos_cheque_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, id]); if (!r.length) throw new ErrorTes("El formato no existe en esta entidad.", 404, "FORMATO_NO_ENCONTRADO"); return r[0]; };

export async function crearFormatoCheque(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<FormatoCheque> {
  const cuenta = entero(d.cuentaBancariaId, "Cuenta bancaria"), nombre = texto(d.nombre, "Nombre", 80)!.replace(/\s+/g, " ").trim(), muestra = texto(d.muestraRef, "Referencia de la muestra del banco", 200)!.replace(/\s+/g, " ").trim();
  if (nombre.length < 3) throw new ErrorTes("El nombre debe tener al menos 3 caracteres.", 400, "CAMPO_INVALIDO");
  if (muestra.length < 5) throw new ErrorTes("Indica la referencia de la muestra real del banco (mín. 5 caracteres): no se inventan formatos.", 400, "MUESTRA_REQUERIDA");
  const layout = validarLayout(d.layout), huella = huellaLayout(layout);
  return conTxTes(a, actor, async c => {
    await bloquear(c, "SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuenta]).then(r => { if (!r.length) throw new ErrorTes("La cuenta bancaria no existe en esta entidad.", 404, "CUENTA_NO_DISPONIBLE"); });
    const [v] = await c.query<RowDataPacket[]>("SELECT COALESCE(MAX(version),0) m FROM tes_formatos_cheque_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND nombre=?", [a.empresaId, a.entidadId, cuenta, nombre]);
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO tes_formatos_cheque_lab (empresa_id, entidad_id, cuenta_bancaria_id, nombre, version, layout, huella, muestra_ref, creado_por) VALUES (?,?,?,?,?,?,?,?,?)", [a.empresaId, a.entidadId, cuenta, nombre, Number(v[0].m) + 1, JSON.stringify(layout), huella, muestra, actor.id]);
    await registrarEvento(c, a, actor, { objeto: "FORMATO", objetoId: r.insertId, accion: "CREAR", anterior: null, nuevo: "BORRADOR", detalle: { cuenta, nombre, huella } });
    return fila(await cargar(c, a, r.insertId));
  });
}
export async function aprobarFormatoCheque(a: AmbitoTes, actor: ActorTes, id: number): Promise<FormatoCheque> {
  const fid = entero(id, "Formato");
  return conTxTes(a, actor, async c => {
    const f = await cargar(c, a, fid);
    if (f.estado !== "BORRADOR") throw new ErrorTes(`Solo se aprueba un formato en BORRADOR (está ${f.estado}).`, 409, "FORMATO_ESTADO_INVALIDO");
    if (Number(f.creado_por) === actor.id) throw new ErrorTes("Lo aprueba otra persona distinta de quien lo creó.", 403, "AUTORIZACION_INDEPENDIENTE");
    if (huellaLayout(JSON.parse(f.layout)) !== f.huella) throw new ErrorTes("El diseño no coincide con su huella.", 409, "FORMATO_ALTERADO");
    const [vig] = await c.query<RowDataPacket[]>("SELECT id FROM tes_formatos_cheque_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='APROBADO' FOR UPDATE", [a.empresaId, a.entidadId, f.cuenta_bancaria_id]);
    if (vig.length) throw new ErrorTes("La cuenta ya tiene un formato aprobado: retíralo antes de aprobar otro.", 409, "FORMATO_APROBADO_VIGENTE");
    await c.query("UPDATE tes_formatos_cheque_lab SET estado='APROBADO', aprobado_por=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, a.empresaId, a.entidadId, fid]);
    await registrarEvento(c, a, actor, { objeto: "FORMATO", objetoId: fid, accion: "APROBAR", anterior: "BORRADOR", nuevo: "APROBADO", detalle: { huella: f.huella } });
    return fila(await cargar(c, a, fid));
  });
}
export async function retirarFormatoCheque(a: AmbitoTes, actor: ActorTes, id: number, motivo: unknown): Promise<FormatoCheque> {
  const fid = entero(id, "Formato"), m = texto(motivo, "Motivo", 300)!.replace(/\s+/g, " ").trim();
  if (m.length < 10) throw new ErrorTes("El motivo debe tener al menos 10 caracteres.", 400, "MOTIVO_REQUERIDO");
  return conTxTes(a, actor, async c => {
    const f = await cargar(c, a, fid);
    if (f.estado === "RETIRADO") throw new ErrorTes("El formato ya está retirado.", 409, "FORMATO_ESTADO_INVALIDO");
    await c.query("UPDATE tes_formatos_cheque_lab SET estado='RETIRADO', motivo_retiro=? WHERE empresa_id=? AND entidad_id=? AND id=?", [m, a.empresaId, a.entidadId, fid]);
    await registrarEvento(c, a, actor, { objeto: "FORMATO", objetoId: fid, accion: "RETIRAR", anterior: f.estado, nuevo: "RETIRADO", motivo: m, detalle: {} });
    return fila(await cargar(c, a, fid));
  });
}
/** Formato aprobado vigente de la cuenta (o null → se usa el sintético). Lo usa el escritor de impresión dentro de su transacción. */
export async function formatoAprobadoTx(c: PoolConnection, a: AmbitoTes, cuentaBancariaId: number): Promise<FormatoCheque | null> {
  // Sin el esquema de laboratorio (bases que no lo instalaron) rige el formato sintético; cualquier otro error SÍ se propaga.
  const r = await c.query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_formatos_cheque_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='APROBADO' LIMIT 1`, [a.empresaId, a.entidadId, cuentaBancariaId]).then(x => x[0], (e: { code?: string }) => { if (e?.code === "ER_NO_SUCH_TABLE") return [] as RowDataPacket[]; throw e; });
  if (!r.length) return null;
  const f = fila(r[0]); if (huellaLayout(f.layout) !== f.huella) throw new ErrorTes("El formato aprobado fue alterado: no se imprime.", 409, "FORMATO_ALTERADO");
  return f;
}
export async function listarFormatosCheque(a: AmbitoTes): Promise<FormatoCheque[]> {
  const { getPool } = await import("@/lib/db");
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${SEL} FROM tes_formatos_cheque_lab WHERE empresa_id=? AND entidad_id=? ORDER BY cuenta_bancaria_id, nombre, version`, [a.empresaId, a.entidadId]);
  return r.map(fila);
}
