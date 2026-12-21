/**
 * I03 (MIL-CONSOL-10B, laboratorio): documentos de respaldo de Tesorería. Adjuntar, consultar, descargar o retirar un respaldo NUNCA genera, reimprime ni modifica la operación financiera:
 * solo escribe en tes_adjuntos_lab y su historial insert-only. Identidad = id + SHA-256 del contenido; autor y fecha de subida; permisos de consulta/descarga los exige la capa HTTP (tes_bancos);
 * aquí se valida el ámbito (el objeto debe existir en empresa+entidad), tamaño (≤ 2 MiB), tipo (PDF/PNG/JPEG por firma, no por la extensión) e integridad al descargar (el hash se recalcula).
 */
import { createHash } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes } from "./errores";
import { conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";

export const OBJETOS_ADJUNTO = { VOUCHER: "tes_vouchers_lab", DESEMBOLSO: "tes_desembolsos", INGRESO: "tes_ingresos_lab" } as const;
export const MAX_ADJUNTO = 2 * 1024 * 1024;
const FIRMAS: { mime: string; ok: (b: Buffer) => boolean }[] = [
  { mime: "application/pdf", ok: b => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/png", ok: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/jpeg", ok: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
];
export type Adjunto = { id: number; objetoTipo: string; objetoId: number; nombre: string; mime: string; tamano: number; sha256: string; estado: string; subidoPor: number; subidoEn: string };
const fila = (r: RowDataPacket): Adjunto => ({ id: Number(r.id), objetoTipo: String(r.objeto_tipo), objetoId: Number(r.objeto_id), nombre: String(r.nombre), mime: String(r.mime), tamano: Number(r.tamano), sha256: String(r.sha256), estado: String(r.estado), subidoPor: Number(r.subido_por), subidoEn: String(r.subido_en) });
const COLS = "id, objeto_tipo, objeto_id, nombre, mime, tamano, sha256, estado, subido_por, DATE_FORMAT(subido_en,'%Y-%m-%d %H:%i:%s') subido_en";

export async function subirAdjuntoLab(a: AmbitoTes, actor: ActorTes, d: { objetoTipo: unknown; objetoId: unknown; nombre: unknown; mime: unknown; contenido: Buffer }): Promise<Adjunto & { repetido: boolean }> {
  const tipo = String(d.objetoTipo) as keyof typeof OBJETOS_ADJUNTO; if (!(tipo in OBJETOS_ADJUNTO)) throw new ErrorTes("Tipo de objeto no admitido.", 400, "CAMPO_INVALIDO");
  const objetoId = entero(d.objetoId, "Objeto"), nombre = texto(d.nombre, "Nombre del archivo", 200)!.replace(/[\\/\u0000-\u001f]/g, "_");
  const buf = d.contenido; if (!Buffer.isBuffer(buf) || buf.length < 1) throw new ErrorTes("El archivo está vacío.", 400, "ADJUNTO_VACIO");
  if (buf.length > MAX_ADJUNTO) throw new ErrorTes("El archivo supera el máximo de 2 MiB.", 413, "ADJUNTO_GRANDE");
  const firma = FIRMAS.find(f => f.mime === d.mime); if (!firma) throw new ErrorTes("Tipo de archivo no admitido (PDF, PNG o JPEG).", 415, "ADJUNTO_TIPO");
  if (!firma.ok(buf)) throw new ErrorTes("El contenido no corresponde al tipo declarado.", 415, "ADJUNTO_FIRMA");
  const sha = createHash("sha256").update(buf).digest("hex");
  return conTxTes(a, actor, async c => {
    const [o] = await c.query<RowDataPacket[]>(`SELECT id FROM ${OBJETOS_ADJUNTO[tipo]} WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, objetoId]);
    if (!o.length) throw new ErrorTes("El documento al que se adjunta no existe en esta entidad.", 404, "OBJETO_NO_ENCONTRADO");
    const [dup] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_adjuntos_lab WHERE empresa_id=? AND entidad_id=? AND objeto_tipo=? AND objeto_id=? AND sha256=? AND estado='VIGENTE' FOR UPDATE`, [a.empresaId, a.entidadId, tipo, objetoId, sha]);
    if (dup.length) return { ...fila(dup[0]), repetido: true };
    const [r] = await c.query<import("mysql2").ResultSetHeader[]>("INSERT INTO tes_adjuntos_lab (empresa_id, entidad_id, objeto_tipo, objeto_id, nombre, mime, tamano, sha256, contenido, subido_por) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [a.empresaId, a.entidadId, tipo, objetoId, nombre, firma.mime, buf.length, sha, buf, actor.id]) as unknown as [import("mysql2").ResultSetHeader];
    await c.query("INSERT INTO tes_adjuntos_eventos_lab (empresa_id, entidad_id, adjunto_id, accion, usuario_id) VALUES (?,?,?,'SUBIR',?)", [a.empresaId, a.entidadId, r.insertId, actor.id]);
    const [n] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_adjuntos_lab WHERE id=?`, [r.insertId]);
    return { ...fila(n[0]), repetido: false };
  });
}

export async function listarAdjuntosLab(a: AmbitoTes, objetoTipo: string, objetoId: number, incluirRetirados = false): Promise<Adjunto[]> {
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_adjuntos_lab WHERE empresa_id=? AND entidad_id=? AND objeto_tipo=? AND objeto_id=? ${incluirRetirados ? "" : "AND estado='VIGENTE'"} ORDER BY id`, [a.empresaId, a.entidadId, objetoTipo, objetoId]);
  return r.map(fila);
}

export async function descargarAdjuntoLab(a: AmbitoTes, actor: ActorTes, id: number): Promise<{ adjunto: Adjunto; contenido: Buffer }> {
  const aid = entero(id, "Adjunto");
  return conTxTes(a, actor, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS}, contenido FROM tes_adjuntos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, aid]);
    if (!r.length) throw new ErrorTes("Adjunto no encontrado.", 404, "ADJUNTO_NO_ENCONTRADO");
    if (r[0].estado !== "VIGENTE") throw new ErrorTes("El adjunto fue retirado.", 409, "ADJUNTO_RETIRADO");
    const contenido = Buffer.from(r[0].contenido as Buffer);
    if (createHash("sha256").update(contenido).digest("hex") !== r[0].sha256) throw new ErrorTes("El contenido no coincide con su huella: integridad comprometida.", 500, "ADJUNTO_INTEGRIDAD");
    await c.query("INSERT INTO tes_adjuntos_eventos_lab (empresa_id, entidad_id, adjunto_id, accion, usuario_id) VALUES (?,?,?,'DESCARGAR',?)", [a.empresaId, a.entidadId, aid, actor.id]);
    return { adjunto: fila(r[0]), contenido };
  });
}

export async function retirarAdjuntoLab(a: AmbitoTes, actor: ActorTes, id: number, d: { motivo: unknown }): Promise<Adjunto> {
  const aid = entero(id, "Adjunto"), motivo = texto(d.motivo, "Motivo", 300)!;
  return conTxTes(a, actor, async c => {
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${COLS} FROM tes_adjuntos_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE`, [a.empresaId, a.entidadId, aid]);
    if (!r.length) throw new ErrorTes("Adjunto no encontrado.", 404, "ADJUNTO_NO_ENCONTRADO");
    if (r[0].estado !== "VIGENTE") throw new ErrorTes("El adjunto ya fue retirado.", 409, "ADJUNTO_RETIRADO");
    await c.query("UPDATE tes_adjuntos_lab SET estado='RETIRADO', retirado_por=?, retirado_en=NOW(3), motivo_retiro=? WHERE empresa_id=? AND entidad_id=? AND id=?", [actor.id, motivo, a.empresaId, a.entidadId, aid]);
    await c.query("INSERT INTO tes_adjuntos_eventos_lab (empresa_id, entidad_id, adjunto_id, accion, usuario_id, motivo) VALUES (?,?,?,'RETIRAR',?,?)", [a.empresaId, a.entidadId, aid, actor.id, motivo]);
    return { ...fila(r[0]), estado: "RETIRADO" };
  });
}

export async function historialAdjuntoLab(a: AmbitoTes, id: number) {
  const [r] = await getPool().query<RowDataPacket[]>("SELECT accion, usuario_id, motivo, DATE_FORMAT(en,'%Y-%m-%d %H:%i:%s') en FROM tes_adjuntos_eventos_lab WHERE empresa_id=? AND entidad_id=? AND adjunto_id=? ORDER BY id", [a.empresaId, a.entidadId, id]);
  return r.map(x => ({ accion: String(x.accion), usuarioId: Number(x.usuario_id), motivo: x.motivo == null ? null : String(x.motivo), en: String(x.en) }));
}
