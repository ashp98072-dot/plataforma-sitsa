import Decimal from "decimal.js";
import { clasificarMoneda, esGtqExplicito } from "./moneda";

/**
 * REP-SEM F4a — MOTOR PURO de cálculo económico de una línea de reporte. Sin base de datos, sin reloj, sin efectos: la misma entrada da siempre la misma salida.
 *
 * Reglas (decisiones D1, D2, D5, D6, D9 de la auditoría):
 *  - Fuente económica: SOLO tarifas de `rep_tarifas` (se reciben ya leídas). Nunca se «adivina» una tarifa de Programación.
 *  - Vigencia por FECHA DE SERVICIO del viaje, intervalo semiabierto [desde, hasta_excl) como `rep_tarifas`.
 *  - Precedencia DETERMINISTA por especificidad: (ruta+tamaño) > (ruta) > (tamaño) > (general del cliente). Si en el nivel ganador hay más de una
 *    tarifa aplicable ⇒ AMBIGUA y NO se elige ninguna. Nada depende del orden de entrada.
 *  - Aritmética SOLO con Decimal (cadenas decimales), nunca `number`. Redondeo half-up a 2 decimales UNA sola vez, después de multiplicar.
 *  - Un monto 0 (o que redondea a 0.00) NO se produce automáticamente: estado MONTO_CERO. Las cortesías son un flujo manual autorizado aparte.
 *  - Km: enteros no negativos (Flota guarda el odómetro como INT); un valor no entero se rechaza, nunca se trunca ni se redondea. Km ausente ⇒ SIN_KM, jamás 0.
 *  - El motor NO decide IVA, ni cargos adicionales, ni ajustes manuales: solo importe calculado en GTQ.
 */

/** Clon LOCAL: no altera la configuración global de decimal.js que usa Facturación. */
const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export type ModoTarifa = "FIJA" | "POR_KM";

/** Una fila de `rep_tarifas` (monto como cadena decimal; `rutaId` 0 y `tamano` '' son los comodines del modelo). */
export type TarifaCandidata = {
  id: number;
  empresaId: number;
  clienteId: number;
  rutaId: number;
  tamano: string;
  modo: ModoTarifa;
  monto: string;
  moneda: string;
  /** YYYY-MM-DD, inclusivo. */
  vigenteDesde: string;
  /** YYYY-MM-DD, EXCLUSIVO (abierto = 9999-12-31). */
  vigenteHastaExcl: string;
};

export type EntradaCalculo = {
  empresaId: number;
  clienteId: number;
  /** null = el viaje no tiene ruta identificable (solo aplican tarifas generales del cliente). */
  rutaId: number | null;
  /** null = tamaño no definido (solo aplican tarifas sin tamaño). */
  tamano: string | null;
  /** YYYY-MM-DD: fecha de servicio del viaje (D2). */
  fechaServicio: string;
  /** Moneda tal como está en el viaje (solo una moneda REGISTRADA equivalente a GTQ cuenta; null/vacío = NO determinada, nunca GTQ). */
  monedaViaje: string | null;
  /** Km efectivos (entero no negativo en cadena) o null si no hay. */
  km: string | null;
  modo: ModoTarifa;
};

export type CodigoSinMonto =
  | "SIN_TARIFA"
  | "SIN_KM"
  | "AMBIGUA"
  | "MONEDA_NO_SOPORTADA"
  | "MONEDA_NO_DETERMINADA"
  | "MONTO_CERO"
  | "ENTRADA_INVALIDA";

export type NivelEspecificidad = "RUTA_Y_TAMANO" | "RUTA" | "TAMANO" | "GENERAL";

export type ResultadoCalculo =
  | {
      estado: "TARIFADA";
      modo: ModoTarifa;
      tarifaId: number;
      nivel: NivelEspecificidad;
      /** Tarifa aplicada tal cual (hasta 4 decimales). */
      tarifaUnitaria: string;
      km: string | null;
      /** 2 decimales, > 0. */
      montoCalculado: string;
      moneda: "GTQ";
      advertencias: string[];
    }
  | { estado: CodigoSinMonto; mensaje: string; /** ids de tarifas en conflicto (solo AMBIGUA) */ tarifaIds?: number[]; /** pista cuando existen tarifas pero de otro tamaño/ruta */ pista?: string };

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
export function fechaIsoValida(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = FECHA.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(y, mo - 1, d));
  return f.getUTCFullYear() === y && f.getUTCMonth() === mo - 1 && f.getUTCDate() === d;
}

/** Cadena decimal estricta (sin notación científica, sin signo +, sin espacios). */
const DECIMAL_ESTRICTO = /^-?\d{1,12}(\.\d{1,6})?$/;
const KM_ENTERO = /^\d{1,9}$/;

export function redondear2(d: Decimal): Decimal {
  return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

const invalida = (mensaje: string): ResultadoCalculo => ({ estado: "ENTRADA_INVALIDA", mensaje });

function nivelDe(t: TarifaCandidata): NivelEspecificidad {
  const ruta = t.rutaId !== 0;
  const tam = t.tamano !== "";
  return ruta && tam ? "RUTA_Y_TAMANO" : ruta ? "RUTA" : tam ? "TAMANO" : "GENERAL";
}
const PESO: Record<NivelEspecificidad, number> = { RUTA_Y_TAMANO: 3, RUTA: 2, TAMANO: 1, GENERAL: 0 };

/** Tarifas aplicables a la entrada (mismo empresa/cliente/modo/moneda, vigentes en la fecha, ruta y tamaño compatibles). */
export function tarifasAplicables(e: EntradaCalculo, candidatas: readonly TarifaCandidata[]): TarifaCandidata[] {
  return candidatas.filter((t) => {
    if (t.empresaId !== e.empresaId || t.clienteId !== e.clienteId) return false;
    if (t.modo !== e.modo) return false;
    if (!esGtqExplicito(t.moneda)) return false;
    if (!(t.vigenteDesde <= e.fechaServicio && e.fechaServicio < t.vigenteHastaExcl)) return false;
    if (t.rutaId !== 0 && t.rutaId !== e.rutaId) return false;
    if (t.tamano !== "" && t.tamano !== e.tamano) return false;
    return true;
  });
}

export function calcularLinea(e: EntradaCalculo, candidatas: readonly TarifaCandidata[]): ResultadoCalculo {
  if (!Number.isInteger(e.empresaId) || !Number.isInteger(e.clienteId) || e.empresaId <= 0 || e.clienteId <= 0) return invalida("Empresa o cliente inválidos.");
  if (!fechaIsoValida(e.fechaServicio)) return invalida("La fecha de servicio no es una fecha válida (AAAA-MM-DD).");
  if (e.modo !== "FIJA" && e.modo !== "POR_KM") return invalida("Modo de cálculo no soportado.");
  if (e.rutaId !== null && (!Number.isInteger(e.rutaId) || e.rutaId <= 0)) return invalida("Ruta inválida.");
  if (e.km !== null && !KM_ENTERO.test(e.km)) return invalida("Los km deben ser un entero no negativo (no se truncan ni se redondean).");
  const mon = clasificarMoneda(e.monedaViaje);
  if (mon.tipo === "NO_DETERMINADA") return { estado: "MONEDA_NO_DETERMINADA", mensaje: "El viaje no tiene moneda registrada: no se asume GTQ. Regístrala en Programación para calcular." };
  if (mon.tipo === "OTRA") return { estado: "MONEDA_NO_SOPORTADA", mensaje: "Solo se calcula en GTQ; el viaje tiene otra moneda." };

  const aplicables = tarifasAplicables(e, candidatas);
  if (aplicables.length === 0) {
    const mismaRuta = candidatas.some((t) => t.empresaId === e.empresaId && t.clienteId === e.clienteId && t.modo === e.modo && t.rutaId !== 0 && t.rutaId === e.rutaId);
    return { estado: "SIN_TARIFA", mensaje: "No hay una tarifa vigente en la fecha de servicio para este cliente, ruta y tamaño.", ...(mismaRuta ? { pista: e.tamano === null ? "TAMANO_NO_DEFINIDO" : "OTRO_TAMANO" } : {}) };
  }
  const mejor = Math.max(...aplicables.map((t) => PESO[nivelDe(t)]));
  const ganadoras = aplicables.filter((t) => PESO[nivelDe(t)] === mejor);
  if (ganadoras.length > 1) {
    return { estado: "AMBIGUA", mensaje: "Hay más de una tarifa aplicable con la misma especificidad; no se elige ninguna.", tarifaIds: ganadoras.map((t) => t.id).sort((a, b) => a - b) };
  }
  const t = ganadoras[0];
  if (!DECIMAL_ESTRICTO.test(t.monto) || new D(t.monto).lte(0)) return invalida(`La tarifa #${t.id} no tiene un monto válido (> 0).`);
  const tarifa = new D(t.monto);
  const advertencias: string[] = [];

  let monto: Decimal;
  if (e.modo === "POR_KM") {
    if (e.km === null) return { estado: "SIN_KM", mensaje: "El cálculo por km requiere los km del viaje; no se asumen." };
    monto = redondear2(tarifa.times(new D(e.km)));
  } else {
    monto = redondear2(tarifa);
    if (!tarifa.eq(monto)) advertencias.push("TARIFA_FIJA_REDONDEADA");
  }
  if (monto.lte(0)) return { estado: "MONTO_CERO", mensaje: "El importe calculado es 0.00: no se genera automáticamente (las cortesías requieren autorización expresa)." };
  return { estado: "TARIFADA", modo: e.modo, tarifaId: t.id, nivel: nivelDe(t), tarifaUnitaria: tarifa.toFixed(4), km: e.km, montoCalculado: monto.toFixed(2), moneda: "GTQ", advertencias };
}

/** Totales de un reporte: Σ de importes finales ya redondeados de las líneas vigentes (nunca se recalcula sobre el gran total). Las líneas sin monto no suman ni valen 0. */
export function totalesReporte(lineas: readonly { montoFinal: string | null }[]): { total: string; conMonto: number; sinMonto: number } {
  let total = new D(0);
  let conMonto = 0;
  for (const l of lineas) {
    if (l.montoFinal === null) continue;
    if (!DECIMAL_ESTRICTO.test(l.montoFinal)) throw new RangeError("Importe de línea inválido.");
    total = total.plus(new D(l.montoFinal));
    conMonto++;
  }
  return { total: redondear2(total).toFixed(2), conMonto, sinMonto: lineas.length - conMonto };
}

/** D5: una diferencia entre el importe calculado y el final (o entre tarifas) queda identificada; su resolución exige motivo, autorización e historial (F4c). */
export function clasificarDiferencia(calculado: string | null, final: string | null): { hayDiferencia: boolean; delta: string | null } {
  if (calculado === null || final === null) return { hayDiferencia: calculado !== final, delta: null };
  const d = new D(final).minus(new D(calculado));
  return { hayDiferencia: !d.isZero(), delta: d.toFixed(2) };
}

const PRIORIDAD_SIN_MONTO: CodigoSinMonto[] = ["ENTRADA_INVALIDA", "MONEDA_NO_DETERMINADA", "MONEDA_NO_SOPORTADA", "AMBIGUA", "MONTO_CERO", "SIN_KM", "SIN_TARIFA"];

/**
 * Cálculo cuando el MODO no está predeterminado: se evalúan FIJA y POR_KM sobre el catálogo del cliente. Si solo una modalidad es aplicable se usa; si lo son ambas (o una es ambigua) el
 * resultado es AMBIGUA (no se elige); si ninguna produce monto, se informa el motivo más específico. Nunca se inventa un modo.
 */
export function calcularLineaAuto(e: Omit<EntradaCalculo, "modo">, candidatas: readonly TarifaCandidata[]): ResultadoCalculo {
  const fija = calcularLinea({ ...e, modo: "FIJA" }, candidatas);
  const porKm = calcularLinea({ ...e, modo: "POR_KM" }, candidatas);
  if (fija.estado === "TARIFADA" && porKm.estado === "TARIFADA") return { estado: "AMBIGUA", mensaje: "Hay una tarifa FIJA y otra POR_KM aplicables; no se elige ninguna.", tarifaIds: [fija.tarifaId, porKm.tarifaId].sort((a, b) => a - b) };
  if (fija.estado === "TARIFADA" || porKm.estado === "TARIFADA") {
    const ok = fija.estado === "TARIFADA" ? fija : porKm as Extract<ResultadoCalculo, { estado: "TARIFADA" }>;
    const otra = fija.estado === "TARIFADA" ? porKm : fija;
    // La otra modalidad aplicaría pero no puede calcularse (SIN_KM) o es ambigua: también es una ambigüedad de modo.
    if (otra.estado === "SIN_KM" || otra.estado === "AMBIGUA") {
      const ids = [ok.tarifaId, ...(("tarifaIds" in otra && otra.tarifaIds) || [])].sort((a, b) => a - b);
      return { estado: "AMBIGUA", mensaje: "Aplican tarifas de dos modalidades (FIJA y POR_KM) y no se puede elegir entre ellas.", tarifaIds: ids };
    }
    return ok;
  }
  const candidatos = [fija, porKm] as Extract<ResultadoCalculo, { estado: CodigoSinMonto }>[];
  for (const c of PRIORIDAD_SIN_MONTO) { const r = candidatos.find((x) => x.estado === c); if (r) return r; }
  return fija;
}
