/**
 * MIL-CONSOL-01 G: auditoría por lote y exportación del historial de lotes de migración (solo lectura).
 * No inventa políticas: reporta lo que ya está registrado (estados, actores, fechas, conteos, destino y promoción de preparados).
 * Aislado por empresa Y entidad fiscal (mismo `lector` que el resto de la migración: exige consulta B1).
 */
import type { RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "./importador";

export type FilaAuditoriaLote = {
  loteId: number; formato: string; estado: string; nombreOrigen: string | null; huella: string;
  totalFilas: number; aceptados: number; rechazados: number; duplicados: number;
  registros: { aceptado: number; rechazado: number; duplicado: number; conDestino: number };
  preparados: { total: number; promovidos: number; pendientes: number };
  creadoPor: number; creadoEn: string; importadoPor: number | null; importadoEn: string | null; revertidoPor: number | null; revertidoEn: string | null;
  coherente: boolean; observaciones: string[];
};

const f = (v: unknown) => (v == null ? null : String(v));
const n = (v: unknown) => Number(v ?? 0);

export const auditoriaLotes = (empresaId: number, ambito: AmbitoContable) => lector(empresaId, ambito, async c => {
  const [lotes] = await c.query<RowDataPacket[]>(
    `SELECT id, formato, estado, nombre_origen, huella, total_filas, aceptados, rechazados, duplicados, creado_por,
       DATE_FORMAT(creado_en,'%Y-%m-%d %H:%i:%s') creado, importado_por, DATE_FORMAT(importado_en,'%Y-%m-%d %H:%i:%s') importado,
       revertido_por, DATE_FORMAT(revertido_en,'%Y-%m-%d %H:%i:%s') revertido
     FROM cont_mig_lotes WHERE empresa_id=? AND entidad_id=? ORDER BY id`, [empresaId, ambito.entidadId]);
  const [regs] = await c.query<RowDataPacket[]>(
    `SELECT lote_id, SUM(estado='ACEPTADO') a, SUM(estado='RECHAZADO') r, SUM(estado='DUPLICADO') d, SUM(destino_id IS NOT NULL) dest
     FROM cont_mig_registros WHERE empresa_id=? AND entidad_id=? GROUP BY lote_id`, [empresaId, ambito.entidadId]);
  const [preps] = await c.query<RowDataPacket[]>(
    `SELECT lote_id, COUNT(*) t, SUM(promovido=1) p FROM cont_mig_preparados_lab WHERE empresa_id=? AND entidad_id=? GROUP BY lote_id`, [empresaId, ambito.entidadId]).catch(() => [[] as RowDataPacket[]]);
  const rg = new Map(regs.map(x => [n(x.lote_id), x])), pr = new Map(preps.map(x => [n(x.lote_id), x]));
  return lotes.map((l): FilaAuditoriaLote => {
    const id = n(l.id), g = rg.get(id), p = pr.get(id);
    const registros = { aceptado: n(g?.a), rechazado: n(g?.r), duplicado: n(g?.d), conDestino: n(g?.dest) };
    const obs: string[] = [];
    if (registros.aceptado !== n(l.aceptados) || registros.rechazado !== n(l.rechazados) || registros.duplicado !== n(l.duplicados)) obs.push("Los conteos del lote no coinciden con sus registros.");
    if (l.estado === "IMPORTADO" && !l.importado) obs.push("Lote IMPORTADO sin fecha de importación.");
    if (l.estado === "REVERTIDO" && !l.revertido) obs.push("Lote REVERTIDO sin fecha de reversión.");
    if (l.estado === "PREVISUALIZADO" && (l.importado || l.revertido)) obs.push("Lote PREVISUALIZADO con marcas de importación o reversión.");
    const total = n(p?.t), promovidos = n(p?.p);
    return { loteId: id, formato: String(l.formato), estado: String(l.estado), nombreOrigen: f(l.nombre_origen), huella: String(l.huella), totalFilas: n(l.total_filas), aceptados: n(l.aceptados), rechazados: n(l.rechazados), duplicados: n(l.duplicados),
      registros, preparados: { total, promovidos, pendientes: total - promovidos }, creadoPor: n(l.creado_por), creadoEn: String(l.creado), importadoPor: l.importado_por == null ? null : n(l.importado_por), importadoEn: f(l.importado), revertidoPor: l.revertido_por == null ? null : n(l.revertido_por), revertidoEn: f(l.revertido), coherente: obs.length === 0, observaciones: obs };
  });
});

const celda = (v: unknown) => { const s = v == null ? "" : String(v); const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
const COLS = ["lote", "formato", "estado", "nombre_origen", "huella", "total_filas", "aceptados", "rechazados", "duplicados", "reg_con_destino", "preparados", "promovidos", "pendientes", "creado_por", "creado_en", "importado_por", "importado_en", "revertido_por", "revertido_en", "coherente", "observaciones"];
export const csvAuditoriaLotes = (filas: FilaAuditoriaLote[]) => ["# Historial de lotes de migración (sintético de laboratorio; solo lectura)", COLS.join(","),
  ...filas.map(x => [x.loteId, x.formato, x.estado, x.nombreOrigen, x.huella, x.totalFilas, x.aceptados, x.rechazados, x.duplicados, x.registros.conDestino, x.preparados.total, x.preparados.promovidos, x.preparados.pendientes, x.creadoPor, x.creadoEn, x.importadoPor, x.importadoEn, x.revertidoPor, x.revertidoEn, x.coherente ? "SI" : "NO", x.observaciones.join(" | ")].map(celda).join(","))].join("\n") + "\n";
