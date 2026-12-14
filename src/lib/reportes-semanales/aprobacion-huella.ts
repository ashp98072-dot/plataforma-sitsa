import { createHash } from "node:crypto";

/**
 * REP-SEM-08 (F6) — PARTE PURA de la aprobación: contenido congelado, huella canónica, impedimentos de aprobación y segregación de funciones. Sin base de datos: se prueba exhaustivamente
 * con casos sintéticos y mutaciones.
 *
 * La HUELLA (SHA-256 de la serialización canónica, versión 1) cubre TODO lo que, si cambiara, cambiaría lo que se aprueba y luego se factura: identidad del reporte (cliente, plantilla y su
 * versión, entidad fiscal, período), tratamiento de IVA y modo de cálculo de la plantilla (configuración económica), y por cada línea vigente: viaje, fecha, km y tamaño efectivos, modo, tarifa
 * (id y unitaria), importes calculado y final, ajuste/cortesía, moneda y moneda confirmada, estado de cálculo y ATRIBUCIÓN FISCAL del viaje. NO cubre presentación (títulos/columnas de Excel).
 */
export const VERSION_HUELLA = 1;

export type LineaCongelada = {
  lineaId: number; planId: number; planCodigo: string; fecha: string; km: number | null; tamano: string | null; modo: string | null; tarifaOrigen: string | null; tarifaId: number | null; tarifaUnitaria: string | null;
  montoCalculado: string | null; montoFinal: string | null; ajustada: boolean; cortesia: boolean; moneda: string; monedaConfirmada: string | null; estadoCalculo: string; precioIncluyeIva: boolean | null;
  /** Entidad fiscal atribuida al viaje por el proveedor fiscal (null = sin atribución). */
  entidadFiscalId: number | null;
};
export type ContenidoCongelado = {
  v: number;
  reporte: { id: number; empresaId: number; clienteId: number; plantillaId: number; plantillaVersion: number; ivaTratamiento: string; modoCalculoDefecto: string; entidadId: number; desde: string; hasta: string };
  lineas: LineaCongelada[];
  total: string;
};

/** Serialización canónica: claves ordenadas recursivamente, sin espacios; `undefined` se trata como ausente. Dos construcciones equivalentes dan la misma cadena. */
export function canonico(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonico(o[k])}`).join(",")}}`;
}
export const huellaContenido = (c: ContenidoCongelado): string => createHash("sha256").update(canonico(c)).digest("hex");
export const huellaSolicitud = (o: unknown): string => createHash("sha256").update(canonico(o)).digest("hex");

// --- impedimentos de aprobación ------------------------------------------------------------------------------------------------------------

export type CodigoImpedimento =
  | "SIN_LINEAS" | "VIAJE_NO_CERRADO" | "VIAJE_BLOQUEADO" | "VIAJE_CAMBIO_FECHA" | "IMPORTE_PENDIENTE" | "MONEDA_DESCONOCIDA" | "DIFERENCIA_SIN_RESOLVER" | "INFORMACION_DESFASADA"
  | "ENTIDAD_NO_ACREDITADA" | "ATRIBUCION_PENDIENTE" | "ENTIDAD_INCOMPATIBLE";
export type Impedimento = { codigo: CodigoImpedimento; mensaje: string; lineaId?: number; planCodigo?: string };

export type LineaEvaluable = {
  lineaId: number; planCodigo: string; montoFinal: string | null; estadoCalculo: string; monedaConfirmada: string | null;
  hayDiferencia: boolean; ajustada: boolean; desfasada: boolean; motivosDesfase: string[];
  /** Inconsistencias del viaje (código/severidad) tal como las calcula `inconsistenciasDeLinea`. */
  inconsistencias: { codigo: string; severidad: string }[];
  /** Entidad fiscal atribuida (null = sin atribución). */
  entidadFiscalId: number | null;
  /** La línea tiene eventos de ajuste/cortesía y TODOS cuentan con autorización independiente (true si no tiene ninguno). */
  ajustesAutorizados: boolean;
};
export type PoliticaAprobacion = { segregarPreparadorAprobador: boolean; ajustesAutorizacionIndependiente: boolean; ratificada: boolean; version: number; porDefecto: boolean };
/** Sin fila de política rige la PROPUESTA administrativa (ambas reglas activas), marcada como NO ratificada. */
export const POLITICA_PROPUESTA: PoliticaAprobacion = { segregarPreparadorAprobador: true, ajustesAutorizacionIndependiente: true, ratificada: false, version: 0, porDefecto: true };

const MENSAJES: Record<CodigoImpedimento, string> = {
  SIN_LINEAS: "El reporte no tiene viajes.",
  VIAJE_NO_CERRADO: "El viaje no está cerrado.",
  VIAJE_BLOQUEADO: "El viaje tiene un impedimento vigente (cancelado, facturado, en otro reporte o con vínculo inconsistente).",
  VIAJE_CAMBIO_FECHA: "La fecha del viaje cambió desde que se incorporó: revisa el período del reporte.",
  IMPORTE_PENDIENTE: "El viaje no tiene importe registrado.",
  MONEDA_DESCONOCIDA: "La moneda del viaje no está determinada o no está soportada.",
  DIFERENCIA_SIN_RESOLVER: "La línea tiene una diferencia económica sin resolver (ajuste o cortesía sin autorización independiente).",
  INFORMACION_DESFASADA: "La información económica está desfasada respecto de sus entradas o del catálogo: recalcula o ajusta en borrador.",
  ENTIDAD_NO_ACREDITADA: "La entidad fiscal del reporte no está acreditada.",
  ATRIBUCION_PENDIENTE: "El viaje no tiene atribución fiscal confirmada.",
  ENTIDAD_INCOMPATIBLE: "El viaje está atribuido a otra entidad fiscal distinta de la del reporte.",
};
const imp = (codigo: CodigoImpedimento, l?: { lineaId: number; planCodigo: string }): Impedimento => ({ codigo, mensaje: MENSAJES[codigo], ...(l ? { lineaId: l.lineaId, planCodigo: l.planCodigo } : {}) });

/** Moneda desconocida: sin determinar (y sin confirmar) o no soportada. */
const monedaDesconocida = (l: LineaEvaluable) => (l.estadoCalculo === "MONEDA_NO_DETERMINADA" && l.monedaConfirmada === null) || l.estadoCalculo === "MONEDA_NO_SOPORTADA";

export function evaluarImpedimentos(e: { entidadId: number; entidadAcreditada: boolean; lineas: readonly LineaEvaluable[]; politica: PoliticaAprobacion }): Impedimento[] {
  const out: Impedimento[] = [];
  if (e.lineas.length === 0) out.push(imp("SIN_LINEAS"));
  if (!e.entidadAcreditada) out.push(imp("ENTIDAD_NO_ACREDITADA"));
  for (const l of e.lineas) {
    const tiene = (c: string) => l.inconsistencias.some((i) => i.codigo === c);
    if (tiene("NO_CERRADO")) out.push(imp("VIAJE_NO_CERRADO", l));
    if (l.inconsistencias.some((i) => i.severidad === "BLOQUEO")) out.push(imp("VIAJE_BLOQUEADO", l));
    if (tiene("CAMBIO_FECHA")) out.push(imp("VIAJE_CAMBIO_FECHA", l));
    if (monedaDesconocida(l)) out.push(imp("MONEDA_DESCONOCIDA", l));
    else if (l.montoFinal === null) out.push(imp("IMPORTE_PENDIENTE", l));
    if (l.desfasada) out.push(imp("INFORMACION_DESFASADA", l));
    // Diferencia sin resolver: una diferencia calculado/final que no es un ajuste declarado, o (política activa) un ajuste/cortesía sin autorización independiente.
    if ((l.hayDiferencia && !l.ajustada && l.montoFinal !== null) || (e.politica.ajustesAutorizacionIndependiente && !l.ajustesAutorizados)) out.push(imp("DIFERENCIA_SIN_RESOLVER", l));
    if (l.entidadFiscalId === null) out.push(imp("ATRIBUCION_PENDIENTE", l));
    else if (l.entidadFiscalId !== e.entidadId) out.push(imp("ENTIDAD_INCOMPATIBLE", l));
  }
  return out;
}

// --- segregación de funciones ---------------------------------------------------------------------------------------------------------------

export type RolPreparacion = "CREO_REPORTE" | "MODIFICO_VIAJES" | "CALCULO" | "AJUSTO_IMPORTES" | "ENVIO_A_REVISION";
/** ¿Puede `aprobadorId` aprobar? Con la política activa, no si preparó o modificó el reporte en cualquiera de los roles de preparación. */
export function evaluarSegregacion(e: { politica: PoliticaAprobacion; aprobadorId: number; preparadores: ReadonlyMap<number, ReadonlySet<RolPreparacion>> }): { permitido: true } | { permitido: false; roles: RolPreparacion[] } {
  if (!e.politica.segregarPreparadorAprobador) return { permitido: true };
  const roles = e.preparadores.get(e.aprobadorId);
  return roles && roles.size > 0 ? { permitido: false, roles: [...roles].sort() } : { permitido: true };
}

/** Eventos de ajuste que requieren autorización independiente y aún no la tienen. */
export function ajustesSinAutorizar(eventos: readonly { id: number; lineaId: number; autorId: number }[], autorizados: ReadonlySet<number>): { id: number; lineaId: number }[] {
  return eventos.filter((x) => !autorizados.has(x.id)).map((x) => ({ id: x.id, lineaId: x.lineaId }));
}
