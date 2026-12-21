/**
 * D12 (MIL-CONSOL-10B C) — Metadatos de numeración fiscal tal como los entrega el certificador (simulado en laboratorio).
 * SOLO LECTURA. La unicidad (empresa, emisor, ambiente, serie, número) y (empresa, ambiente, autorización) ya la imponen
 * uq_fel_doc_serie_numero / uq_fel_doc_autorizacion y el CHECK de estado↔identidad. Este módulo NO asigna ni genera números
 * (los asigna el certificador) y NO define reglas de correlativo continuo: informa por serie cuántos documentos, rango
 * numérico observado y huecos OBSERVADOS, para que contabilidad/fiscal decida (decisión de negocio pendiente).
 */
import type { RowDataPacket } from "mysql2";
import { getPool } from "@/lib/db";

export type ResumenSerie = {
  emisorId: number; ambiente: string; serie: string; documentos: number; anulados: number;
  numeroMin: number | null; numeroMax: number | null; huecosObservados: number; numerosNoNumericos: number;
};

export async function resumenNumeracionFiscal(empresaId: number, entidadId: number): Promise<ResumenSerie[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT emisor_id, ambiente, serie, numero, estado FROM fel_documentos
      WHERE empresa_id = ? AND entidad_id = ? AND estado IN ('CERTIFICADO','ANULADO') AND serie IS NOT NULL AND numero IS NOT NULL
      ORDER BY emisor_id, ambiente, serie, id`, [empresaId, entidadId]);
  const grupos = new Map<string, ResumenSerie & { nums: Set<number> }>();
  for (const r of rows) {
    const k = `${r.emisor_id}|${r.ambiente}|${r.serie}`;
    let g = grupos.get(k);
    if (!g) { g = { emisorId: Number(r.emisor_id), ambiente: String(r.ambiente), serie: String(r.serie), documentos: 0, anulados: 0, numeroMin: null, numeroMax: null, huecosObservados: 0, numerosNoNumericos: 0, nums: new Set() }; grupos.set(k, g); }
    g.documentos++;
    if (r.estado === "ANULADO") g.anulados++;
    if (/^\d{1,15}$/.test(String(r.numero))) g.nums.add(Number(r.numero)); else g.numerosNoNumericos++;
  }
  return [...grupos.values()].map(({ nums, ...g }) => {
    if (nums.size) {
      const ord = [...nums].sort((a, b) => a - b);
      g.numeroMin = ord[0]; g.numeroMax = ord[ord.length - 1];
      g.huecosObservados = (g.numeroMax - g.numeroMin + 1) - ord.length;
    }
    return g;
  });
}
