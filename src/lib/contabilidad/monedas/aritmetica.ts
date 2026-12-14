/**
 * Aritmética decimal EXACTA para multimoneda (MIL-ACEL-08 §6): sin flotantes. Montos y tasas son cadenas decimales; internamente BigInt.
 * Una conversión es SIEMPRE explícita: el llamador indica monto, tasa y moneda destino; nada convierte por su cuenta.
 */
export type Redondeo = "HALF_UP" | "HALF_EVEN" | "DOWN";
export const REDONDEOS: readonly Redondeo[] = ["HALF_UP", "HALF_EVEN", "DOWN"];
export class ErrorAritmetica extends Error { constructor(m: string, readonly codigo: string) { super(m); } }
const ESCALA_TASA = 10;

/** Cadena decimal → { unidades escaladas, escala }. */
export function aEscalado(v: string, maxDec: number): bigint {
  const t = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new ErrorAritmetica("Número decimal inválido.", "NUMERO_INVALIDO");
  const neg = t.startsWith("-"), [e, f = ""] = (neg ? t.slice(1) : t).split(".");
  if (f.length > maxDec) throw new ErrorAritmetica(`Se admiten hasta ${maxDec} decimales.`, "DECIMALES_EXCEDIDOS");
  const m = BigInt(e + f.padEnd(maxDec, "0"));
  return neg ? -m : m;
}
export function deEscalado(x: bigint, dec: number): string {
  const neg = x < BigInt(0), a = neg ? -x : x, s = a.toString().padStart(dec + 1, "0");
  const ent = s.slice(0, s.length - dec), fr = s.slice(s.length - dec);
  return `${neg && a !== BigInt(0) ? "-" : ""}${ent}${dec > 0 ? "." + fr : ""}`;
}
/** Divide num/den (den>0) con el modo de redondeo indicado. */
export function dividirRedondeando(num: bigint, den: bigint, modo: Redondeo): bigint {
  if (den <= BigInt(0)) throw new ErrorAritmetica("Divisor inválido.", "NUMERO_INVALIDO");
  const neg = num < BigInt(0), n = neg ? -num : num;
  let q = n / den; const r = n % den, dos = r * BigInt(2);
  if (modo === "HALF_UP" && dos >= den) q += BigInt(1);
  else if (modo === "HALF_EVEN" && (dos > den || (dos === den && q % BigInt(2) === BigInt(1)))) q += BigInt(1);
  return neg ? -q : q;
}
export function validarModo(m: unknown): Redondeo {
  if (!REDONDEOS.includes(m as Redondeo)) throw new ErrorAritmetica("Modo de redondeo no admitido.", "REDONDEO_INVALIDO");
  return m as Redondeo;
}
/** monto (decOrigen decimales) × tasa (hasta 10 decimales) → monto destino con decDestino decimales, redondeado UNA sola vez. */
export function convertirMonto(monto: string, decOrigen: number, tasa: string, decDestino: number, modo: Redondeo): string {
  const m = aEscalado(monto, decOrigen), t = aEscalado(tasa, ESCALA_TASA);
  if (t <= BigInt(0)) throw new ErrorAritmetica("La tasa debe ser positiva.", "TASA_INVALIDA");
  // m/10^decOrigen × t/10^10 = x/10^decDestino  ⇒  x = m×t×10^decDestino / 10^(decOrigen+10)
  const num = m * t * BigInt(10) ** BigInt(decDestino), den = BigInt(10) ** BigInt(decOrigen + ESCALA_TASA);
  return deEscalado(dividirRedondeando(num, den, modo), decDestino);
}
/** Validación de redondeo: el equivalente declarado debe ser EXACTAMENTE el que resulta de la tasa y el modo indicados. */
export function equivalenteCoincide(monto: string, decOrigen: number, tasa: string, decDestino: number, modo: Redondeo, declarado: string): boolean {
  return aEscalado(declarado, decDestino) === aEscalado(convertirMonto(monto, decOrigen, tasa, decDestino, modo), decDestino);
}
/**
 * Diferencia cambiaria de una partida abierta en moneda original: original×(tasaLiquidación − tasaDocumento), redondeada una vez en la moneda funcional.
 * Para un ACTIVO (por cobrar) un alza de la tasa es ganancia; para un PASIVO (por pagar) es pérdida. Positivo = ganancia, negativo = pérdida.
 */
export function diferenciaCambio(original: string, decOrigen: number, tasaDocumento: string, tasaLiquidacion: string, decFuncional: number, naturaleza: "ACTIVO" | "PASIVO", modo: Redondeo): string {
  const a = convertirMonto(original, decOrigen, tasaDocumento, decFuncional, modo), b = convertirMonto(original, decOrigen, tasaLiquidacion, decFuncional, modo);
  const d = aEscalado(b, decFuncional) - aEscalado(a, decFuncional);
  return deEscalado(naturaleza === "ACTIVO" ? d : -d, decFuncional);
}
