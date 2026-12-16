/**
 * Comparativo por PERÍODOS ACREDITADOS (MIL-ACEL-17 §B). Un período está acreditado solo si existe un estado guardado (snapshot) para ese rango y tipo y su verificación contra el libro
 * y la clasificación vigentes es VIGENTE. Los demás períodos se listan con su motivo y SIN cifras: no se infieren saldos históricos a partir de datos insuficientes y no se mezclan
 * cálculos en vivo con constancias. Los importes salen de lo guardado (no se recalculan).
 */
import { aCentavos, deCentavos } from "../reportes/calculo";
import { ErrorEstados, TIPOS_VIVO, leerEstado, listarEstados, planoEstado, verificarEstado } from "./estados";

export type MotivoNoAcreditado = "SIN_ESTADO_GUARDADO" | "DESACTUALIZADO" | "CONFIGURACION_CAMBIO";
export interface PeriodoComparativo { desde: string; hasta: string; acreditado: boolean; estadoId: number | null; huella: string | null; motivo: MotivoNoAcreditado | null }
export interface LineaComparativo { concepto: string; valores: (string | null)[]; variaciones: (string | null)[] }
const fecha = (v: unknown) => { if (typeof v !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new ErrorEstados("Fecha inválida (AAAA-MM-DD).", "FECHA_INVALIDA", 400); return v; };

export async function comparativoAcreditado(empresaId: number, entidadId: number, d: { tipo: unknown; periodos: unknown }) {
  if (!(TIPOS_VIVO as readonly string[]).includes(String(d.tipo))) throw new ErrorEstados("Tipo de estado inválido.", "TIPO_INVALIDO", 400);
  const tipo = String(d.tipo);
  if (!Array.isArray(d.periodos) || d.periodos.length < 2 || d.periodos.length > 12) throw new ErrorEstados("Indique entre 2 y 12 períodos.", "PERIODOS_INVALIDOS", 400);
  const rangos = d.periodos.map((p: { desde?: unknown; hasta?: unknown }) => { const desde = fecha(p?.desde), hasta = fecha(p?.hasta); if (desde > hasta) throw new ErrorEstados("«desde» no puede ser posterior a «hasta».", "FECHA_INVALIDA", 400); return { desde, hasta }; });
  const guardados = await listarEstados(empresaId, entidadId, { tipo });
  const periodos: PeriodoComparativo[] = [], planos: (Record<string, string> | null)[] = [];
  for (const r of rangos) {
    const g = guardados.find(x => String(x.desde) === r.desde && String(x.hasta) === r.hasta);   // más reciente primero
    if (!g) { periodos.push({ ...r, acreditado: false, estadoId: null, huella: null, motivo: "SIN_ESTADO_GUARDADO" }); planos.push(null); continue; }
    const v = await verificarEstado(empresaId, entidadId, Number(g.id));
    if (v.estado !== "VIGENTE") { periodos.push({ ...r, acreditado: false, estadoId: Number(g.id), huella: String(g.huella), motivo: v.estado as MotivoNoAcreditado }); planos.push(null); continue; }
    const s = await leerEstado(empresaId, entidadId, Number(g.id));
    periodos.push({ ...r, acreditado: true, estadoId: Number(g.id), huella: String(g.huella), motivo: null });
    planos.push(planoEstado(tipo, (s.datos as { resultado: object }).resultado));
  }
  const conceptos = [...new Set(planos.flatMap(p => (p ? Object.keys(p) : [])))].sort();
  const lineas: LineaComparativo[] = conceptos.map(concepto => {
    const valores = planos.map(p => (p && concepto in p ? deCentavos(aCentavos(p[concepto])) : null));
    let previo: string | null = null;
    const variaciones = valores.map((v, i) => { if (!planos[i]) return null; const x = previo != null && v != null ? deCentavos(aCentavos(v) - aCentavos(previo)) : null; if (v != null) previo = v; return x; });
    return { concepto, valores, variaciones };
  });
  const acreditados = periodos.filter(p => p.acreditado).length;
  return { tipo, periodos, lineas, acreditados, completo: acreditados === periodos.length,
    etiqueta: "Solo períodos con estado guardado y vigente; los demás se listan sin cifras. La variación es contra el período acreditado anterior de la lista." };
}
