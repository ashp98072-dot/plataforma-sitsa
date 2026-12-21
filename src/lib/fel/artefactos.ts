import { createHash } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import type { ArtefactosProveedor } from "./provider";
import { ErrorFel } from "./tipos";

/**
 * FEL-3a — Conservación de los artefactos del documento CERTIFICADO (XML y PDF).
 *
 * Reglas:
 *  - Solo un documento CERTIFICADO (o ANULADO, que lo fue) conserva artefactos; jamás uno PENDIENTE/INCIERTO/RECHAZADO.
 *  - Solo inserción: un artefacto guardado no se actualiza ni se borra (la tabla lo impide con triggers). Reintentar con el MISMO contenido
 *    es idempotente; un contenido DISTINTO para el mismo (documento, tipo) se rechaza y se audita, no se sobrescribe.
 *  - Cada lectura recalcula el SHA-256 y lo compara con el almacenado: si no coincide (corrupción o manipulación) NO devuelve el contenido.
 *  - No se asume ningún formato de certificador (ver ArtefactosProveedor); los tipos aceptados y los topes son comprobaciones de cordura.
 */
export type TipoArtefacto = "XML" | "PDF";
export type OrigenArtefacto = "PROVEEDOR" | "MOCK";
export type ResumenArtefacto = { tipo: TipoArtefacto; bytes: number; sha256: string; origen: OrigenArtefacto; creadoEn: string };
export type EntradaArtefacto = { tipo: TipoArtefacto; contenido: Buffer };

export const MAX_BYTES_ARTEFACTO = 5 * 1024 * 1024;
export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export function artefactosDeProveedor(a: ArtefactosProveedor | undefined): EntradaArtefacto[] {
  const r: EntradaArtefacto[] = [];
  if (a?.xml !== undefined) r.push({ tipo: "XML", contenido: Buffer.from(a.xml, "utf8") });
  if (a?.pdf !== undefined) r.push({ tipo: "PDF", contenido: Buffer.from(a.pdf) });
  return r;
}

function validar(e: EntradaArtefacto) {
  if (e.tipo !== "XML" && e.tipo !== "PDF") throw new ErrorFel("SOLICITUD_INVALIDA", "Tipo de artefacto inválido.", 400);
  if (!e.contenido.length) throw new ErrorFel("SOLICITUD_INVALIDA", `El ${e.tipo} está vacío.`, 400);
  if (e.contenido.length > MAX_BYTES_ARTEFACTO) throw new ErrorFel("SOLICITUD_INVALIDA", `El ${e.tipo} excede ${MAX_BYTES_ARTEFACTO} bytes.`, 400);
  if (e.tipo === "PDF" && e.contenido.subarray(0, 5).toString("latin1") !== "%PDF-") throw new ErrorFel("SOLICITUD_INVALIDA", "El PDF no tiene firma %PDF-.", 400);
  if (e.tipo === "XML" && !/^\s*(<\?xml[^>]*\?>\s*)?</.test(e.contenido.subarray(0, 200).toString("utf8"))) throw new ErrorFel("SOLICITUD_INVALIDA", "El XML no comienza con una etiqueta.", 400);
}

/** Dentro de la transacción del llamador (que ya bloqueó el documento). Devuelve cuántos artefactos nuevos se guardaron. */
export async function guardarArtefactosTx(
  c: PoolConnection, empresaId: number, documentoId: number, entradas: EntradaArtefacto[], origen: OrigenArtefacto,
): Promise<{ guardados: number; repetidos: number }> {
  const [d] = await c.query<RowDataPacket[]>("SELECT estado FROM fel_documentos WHERE empresa_id=? AND id=?", [empresaId, documentoId]);
  if (!d.length) throw new ErrorFel("NO_ENCONTRADO", "Documento FEL no encontrado.", 404);
  if (d[0].estado !== "CERTIFICADO" && d[0].estado !== "ANULADO") throw new ErrorFel("ESTADO_NO_PERMITE", "Solo un documento certificado conserva artefactos.");
  // Todo o nada: se valida TODO antes de insertar algo (un PDF inválido no deja un XML guardado a medias; el reintento recupera ambos).
  const vistos = new Set<string>();
  for (const e of entradas) {
    validar(e);
    if (vistos.has(e.tipo)) throw new ErrorFel("SOLICITUD_INVALIDA", `Artefacto ${e.tipo} duplicado en la solicitud.`, 400);
    vistos.add(e.tipo);
  }
  const previos = new Map<string, string>();
  for (const e of entradas) {
    const [previo] = await c.query<RowDataPacket[]>("SELECT sha256 FROM fel_artefactos WHERE empresa_id=? AND documento_id=? AND tipo=? FOR UPDATE", [empresaId, documentoId, e.tipo]);
    if (previo.length) {
      if (previo[0].sha256 !== sha256(e.contenido)) throw new ErrorFel("CONFLICTO_IDEMPOTENCIA", `Ya existe un ${e.tipo} distinto para este documento; no se sobrescribe.`);
      previos.set(e.tipo, previo[0].sha256);
    }
  }
  let guardados = 0, repetidos = 0;
  for (const e of entradas) {
    if (previos.has(e.tipo)) { repetidos++; continue; }
    const hash = sha256(e.contenido);
    await c.query("INSERT INTO fel_artefactos (empresa_id, documento_id, tipo, contenido, bytes, sha256, origen) VALUES (?,?,?,?,?,?,?)", [empresaId, documentoId, e.tipo, e.contenido, e.contenido.length, hash, origen]);
    guardados++;
  }
  return { guardados, repetidos };
}

export async function listarArtefactos(empresaId: number, documentoId: number): Promise<ResumenArtefacto[]> {
  const [rows] = await getPool().query<RowDataPacket[]>("SELECT tipo, bytes, sha256, origen, DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') AS creado FROM fel_artefactos WHERE empresa_id=? AND documento_id=? ORDER BY tipo", [empresaId, documentoId]);
  return rows.map(r => ({ tipo: r.tipo, bytes: Number(r.bytes), sha256: r.sha256, origen: r.origen, creadoEn: r.creado }));
}

/** Devuelve el contenido SOLO si su SHA-256 recalculado coincide con el guardado y con el tamaño registrado. */
export async function obtenerArtefacto(empresaId: number, documentoId: number, tipo: TipoArtefacto): Promise<{ contenido: Buffer; sha256: string; bytes: number }> {
  const [rows] = await getPool().query<RowDataPacket[]>("SELECT contenido, bytes, sha256 FROM fel_artefactos WHERE empresa_id=? AND documento_id=? AND tipo=?", [empresaId, documentoId, tipo]);
  if (!rows.length) throw new ErrorFel("NO_ENCONTRADO", `El documento no tiene ${tipo} conservado.`, 404);
  const contenido = Buffer.from(rows[0].contenido as Buffer);
  if (contenido.length !== Number(rows[0].bytes) || sha256(contenido) !== rows[0].sha256) throw new ErrorFel("INTEGRIDAD_ARTEFACTO", `El ${tipo} conservado no coincide con su huella: no se entrega.`, 409);
  return { contenido, sha256: rows[0].sha256, bytes: contenido.length };
}

export type InformeIntegridad = { tipo: TipoArtefacto; ok: boolean; sha256Guardado: string; sha256Calculado: string; bytesGuardado: number; bytesReal: number };
export async function verificarIntegridad(empresaId: number, documentoId: number): Promise<InformeIntegridad[]> {
  const [rows] = await getPool().query<RowDataPacket[]>("SELECT tipo, contenido, bytes, sha256 FROM fel_artefactos WHERE empresa_id=? AND documento_id=? ORDER BY tipo", [empresaId, documentoId]);
  return rows.map(r => { const b = Buffer.from(r.contenido as Buffer), h = sha256(b); return { tipo: r.tipo, ok: h === r.sha256 && b.length === Number(r.bytes), sha256Guardado: r.sha256, sha256Calculado: h, bytesGuardado: Number(r.bytes), bytesReal: b.length }; });
}

/** Documentos CERTIFICADO de una empresa que aún no conservan el XML (candidatos a recuperación). */
export async function certificadosSinXml(empresaId: number, limite = 100, entidadId?: number): Promise<number[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT d.id FROM fel_documentos d WHERE d.empresa_id=? AND d.estado='CERTIFICADO'${entidadId != null ? " AND d.entidad_id=?" : ""}
       AND NOT EXISTS (SELECT 1 FROM fel_artefactos a WHERE a.empresa_id=d.empresa_id AND a.documento_id=d.id AND a.tipo='XML') ORDER BY d.id LIMIT ?`, entidadId != null ? [empresaId, entidadId, Math.min(Math.max(1, limite), 500)] : [empresaId, Math.min(Math.max(1, limite), 500)]);
  return rows.map(r => Number(r.id));
}
