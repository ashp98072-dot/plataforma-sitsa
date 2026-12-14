import type { EstadoFacturacion, EstadoKm, ViajeRepSem } from "./viajes-consulta";

/** REP-SEM-04 (F2) — lógica PURA de presentación (sin React ni red), para probarla de forma aislada. */

export function textoKm(km: ViajeRepSem["km"]): { principal: string; detalle: string | null; tono: "ok" | "aviso" | "neutro" } {
  switch (km.estado as EstadoKm) {
    case "REGISTRADO":
      return { principal: `${formatearNumero(km.recorridos as number)} km`, detalle: `Salida ${formatearNumero(km.salida as number)} · Llegada ${formatearNumero(km.llegada as number)}`, tono: "ok" };
    case "INCOMPLETO":
      return { principal: "Km incompletos", detalle: km.salida !== null ? `Solo salida ${formatearNumero(km.salida)}` : `Solo llegada ${formatearNumero(km.llegada as number)}`, tono: "aviso" };
    case "INCONSISTENTE":
      return { principal: "Km inconsistentes", detalle: `Salida ${formatearNumero(km.salida as number)} · Llegada ${formatearNumero(km.llegada as number)}`, tono: "aviso" };
    case "MULTIPLE":
      return { principal: "Varios registros de Flota", detalle: "No se usan kilómetros hasta corregir los registros duplicados.", tono: "aviso" };
    case "NO_DISPONIBLE":
      return { principal: "Km no disponibles", detalle: "Esta instalación no vincula kilómetros a viajes.", tono: "neutro" };
    default:
      return { principal: "Sin registro", detalle: "No se registraron kilómetros.", tono: "neutro" };
  }
}

/** Fecha ISO (AAAA-MM-DD, interna) → DD/MM/AAAA para mostrar. Valores no ISO se devuelven tal cual (no se inventa nada). */
export function fechaVisible(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? "");
}

export function formatearNumero(n: number): string {
  return new Intl.NumberFormat("es-GT", { maximumFractionDigits: 1 }).format(n);
}

export function etiquetaReporte(r: ViajeRepSem["reporte"]): { texto: string; tono: "ok" | "aviso" | "neutro" } {
  if (r.estado === "EN_REPORTE") return { texto: r.estadoReporte ? `En reporte #${r.reporteId} (${r.estadoReporte.toLowerCase()})` : `En reporte #${r.reporteId}`, tono: "aviso" };
  if (r.estado === "SIN_REPORTE") return { texto: "Sin reporte", tono: "ok" };
  return { texto: "No verificable", tono: "neutro" };
}

export function tonoFacturacion(f: EstadoFacturacion): "ok" | "aviso" | "neutro" {
  if (f === "Facturado" || f === "En borrador de factura" || f === "Vínculo inconsistente") return "aviso";
  if (f === "Pendiente de facturación") return "ok";
  return "neutro";
}

export function resumenSeleccion(seleccion: ViajeRepSem[]): { total: number; cerrados: number; noCerrados: number } {
  const cerrados = seleccion.filter((v) => v.cerrado).length;
  return { total: seleccion.length, cerrados, noCerrados: seleccion.length - cerrados };
}

export function rangoMostrado(page: number, pageSize: number, total: number): string {
  if (total === 0) return "0 de 0";
  const desde = (page - 1) * pageSize + 1;
  const hasta = Math.min(page * pageSize, total);
  return `${desde}–${hasta} de ${total}`;
}

/** Semana lunes–domingo que contiene `hoy` (AAAA-MM-DD), con `desplazamiento` semanas (−1 = la anterior). Aritmética en UTC: sin husos. */
export function semanaDe(hoy: string, desplazamiento = 0): { desde: string; hasta: string } {
  const [a, m, d] = hoy.split("-").map(Number);
  const base = new Date(Date.UTC(a, m - 1, d));
  const diaSemana = (base.getUTCDay() + 6) % 7; // lunes = 0
  const lunes = new Date(base.getTime() + (-diaSemana + desplazamiento * 7) * 86_400_000);
  const domingo = new Date(lunes.getTime() + 6 * 86_400_000);
  const f = (x: Date) => x.toISOString().slice(0, 10);
  return { desde: f(lunes), hasta: f(domingo) };
}

/** «Hoy» en Guatemala (UTC−6, sin horario de verano) como AAAA-MM-DD. */
export function hoyGuatemala(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 6 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Estado de acceso de la pantalla según la lista de empresas AUTORIZADAS que devuelve el servidor.
 * `cargando`: aún no hay respuesta · `error`: no se pudo saber (no se asume bloqueo) · `bloqueado`: la empresa actual no figura
 * (sin acceso, sin permiso explícito, sin autorización fiscal, revocada o puerto no integrado; el motivo no se revela) · `permitido`.
 */
export type EstadoAcceso = "cargando" | "error" | "bloqueado" | "permitido";
export function estadoAcceso(empresas: { slug: string }[] | null | "error", slug: string): EstadoAcceso {
  if (empresas === null) return "cargando";
  if (empresas === "error") return "error";
  return empresas.some((e) => e.slug === slug) ? "permitido" : "bloqueado";
}
