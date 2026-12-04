// PRICESMART CIERRE-04 — alertas operativas (puras, sin servidor ni base de datos) calculadas SOLO con lo que la bandeja de Operaciones ya recibe (`PriceSmartBandejaUi`).
// Sin ruta nueva ni cambio de contrato. Los umbrales son valores OPERATIVOS configurables (no reglas de negocio de PriceSmart): se pasan como parámetro y quedan visibles en cada alerta.
import type { PriceSmartBandejaUi } from "./pricesmart-bandeja-ui";

export type Severidad = "CRITICA" | "ALTA" | "MEDIA" | "BAJA";
export type TipoAlerta = "REINTENTOS_AGOTADOS" | "EVENTO_BLOQUEADO" | "CANCELACION_SIN_RESOLVER" | "REINTENTOS_ALTOS" | "REINTENTO_VENCIDO" | "ORDEN_PENDIENTE";
export type Alerta = { clave: string; tipo: TipoAlerta; severidad: Severidad; referencia: string; mensaje: string; desde: string | null };
export type Umbrales = { reintentosAltos: number; reintentoVencidoMs: number; cancelacionAltaMs: number; cancelacionCriticaMs: number };
export const UMBRALES_POR_DEFECTO: Umbrales = { reintentosAltos: 3, reintentoVencidoMs: 10 * 60_000, cancelacionAltaMs: 4 * 3_600_000, cancelacionCriticaMs: 24 * 3_600_000 };
export type ResumenAlertas = { total: number; porSeveridad: Record<Severidad, number>; reconocidas: number; alertas: Alerta[] };

const ORDEN: Record<Severidad, number> = { CRITICA: 0, ALTA: 1, MEDIA: 2, BAJA: 3 };
export const ETIQUETA_SEVERIDAD: Record<Severidad, string> = { CRITICA: "Crítica", ALTA: "Alta", MEDIA: "Media", BAJA: "Informativa" };
export const CLASE_SEVERIDAD: Record<Severidad, string> = {
  CRITICA: "bg-red-500/15 text-red-500", ALTA: "bg-orange-500/15 text-orange-500", MEDIA: "bg-amber-500/15 text-amber-500", BAJA: "bg-sky-500/15 text-sky-500",
};
const ms = (iso: string | null): number | null => { if (iso == null) return null; const t = Date.parse(iso); return Number.isFinite(t) ? t : null; };
const horas = (d: number) => `${Math.floor(d / 3_600_000)} h`;

/** Una alerta por elemento (la más grave). Lo ya reconocido por una persona no alerta, pero se cuenta en `reconocidas`. Entrada inválida/deshabilitada ⇒ sin alertas. */
export function calcularAlertas(b: PriceSmartBandejaUi, ahoraMs: number, u: Umbrales = UMBRALES_POR_DEFECTO): ResumenAlertas {
  const vacio: ResumenAlertas = { total: 0, porSeveridad: { CRITICA: 0, ALTA: 0, MEDIA: 0, BAJA: 0 }, reconocidas: 0, alertas: [] };
  if (!b || b.enabled !== true) return vacio;
  const alertas: Alerta[] = []; let reconocidas = 0;
  for (const p of b.pendientes ?? []) {
    if (p.reconocidoEn != null) { reconocidas++; continue; }
    const base = { clave: `vinc:${p.id}`, referencia: p.referencia, desde: p.proximoIntento };
    if (p.estado === "AGOTADA") { alertas.push({ ...base, tipo: "REINTENTOS_AGOTADOS", severidad: "CRITICA", mensaje: `Reintentos agotados tras ${p.intentos} intento(s); requiere acción de una persona.` }); continue; }
    if (p.estado === "BLOQUEADA") { alertas.push({ ...base, tipo: "EVENTO_BLOQUEADO", severidad: "ALTA", mensaje: "Vinculación bloqueada: requiere revisión de una persona." }); continue; }
    const prox = ms(p.proximoIntento);
    if (prox != null && ahoraMs - prox > u.reintentoVencidoMs) { alertas.push({ ...base, tipo: "REINTENTO_VENCIDO", severidad: "MEDIA", mensaje: `El reintento programado venció hace ${Math.max(1, Math.floor((ahoraMs - prox) / 60_000))} min (¿trabajador detenido o interruptor apagado?).` }); continue; }
    if (p.intentos >= u.reintentosAltos) { alertas.push({ ...base, tipo: "REINTENTOS_ALTOS", severidad: "MEDIA", mensaje: `${p.intentos} intentos sin vincular.` }); continue; }
    alertas.push({ ...base, tipo: "ORDEN_PENDIENTE", severidad: "BAJA", mensaje: `Reintentando (${p.intentos} intento(s)).` });
  }
  for (const o of b.origen ?? []) {
    if (!o.cancelacionPendiente) continue;
    const t = ms(o.cancelacionSolicitadaEn); const edad = t == null ? null : Math.max(0, ahoraMs - t);
    const severidad: Severidad = edad != null && edad >= u.cancelacionCriticaMs ? "CRITICA" : edad != null && edad >= u.cancelacionAltaMs ? "ALTA" : "MEDIA";
    alertas.push({ clave: `canc:${o.solicitudId}`, tipo: "CANCELACION_SIN_RESOLVER", severidad, referencia: `Solicitud #${o.solicitudId}`, desde: o.cancelacionSolicitadaEn,
      mensaje: edad == null ? "Cancelación pedida por PriceSmart sin resolver." : `Cancelación pedida por PriceSmart sin resolver hace ${horas(edad)}.` });
  }
  alertas.sort((a, b2) => ORDEN[a.severidad] - ORDEN[b2.severidad] || (ms(a.desde) ?? Infinity) - (ms(b2.desde) ?? Infinity) || a.clave.localeCompare(b2.clave));
  const porSeveridad = { CRITICA: 0, ALTA: 0, MEDIA: 0, BAJA: 0 }; for (const a of alertas) porSeveridad[a.severidad]++;
  return { total: alertas.length, porSeveridad, reconocidas, alertas };
}

/** Texto de diagnóstico para copiar/pegar a soporte: solo referencias, tipos, severidades y contadores (sin datos personales, tokens ni cuerpos de solicitud). */
export function textoDiagnostico(r: ResumenAlertas, ahoraIso: string): string {
  const l = [`Diagnóstico PriceSmart (${ahoraIso})`, `Alertas: ${r.total} (crítica ${r.porSeveridad.CRITICA}, alta ${r.porSeveridad.ALTA}, media ${r.porSeveridad.MEDIA}, informativa ${r.porSeveridad.BAJA}) · reconocidas: ${r.reconocidas}`];
  for (const a of r.alertas) l.push(`- [${a.severidad}] ${a.tipo} ${a.referencia}${a.desde ? ` desde ${a.desde}` : ""}`);
  return l.join("\n");
}

/** Frescura del panel: ¿los datos mostrados son confiables? Desactualizado si el último refresco falló o si el último éxito es más viejo que `maxEdadMs` (3 refrescos de 60 s por defecto). */
export type Frescura = { desactualizado: boolean; ultimaActualizacionMs: number | null; motivo: "NUNCA" | "FALLO_REFRESCO" | "ANTIGUO" | null };
export const MAX_EDAD_PANEL_MS = 180_000;
export function evaluarFrescura(ultimaOkMs: number | null, fallo: boolean, ahoraMs: number, maxEdadMs = MAX_EDAD_PANEL_MS): Frescura {
  if (ultimaOkMs == null) return { desactualizado: true, ultimaActualizacionMs: null, motivo: "NUNCA" };
  if (fallo) return { desactualizado: true, ultimaActualizacionMs: ultimaOkMs, motivo: "FALLO_REFRESCO" };
  if (ahoraMs - ultimaOkMs > maxEdadMs) return { desactualizado: true, ultimaActualizacionMs: ultimaOkMs, motivo: "ANTIGUO" };
  return { desactualizado: false, ultimaActualizacionMs: ultimaOkMs, motivo: null };
}
