import { aCentavos, deCentavos } from "../reportes/calculo";

/**
 * Cálculo PURO de estados financieros (MIL-ACEL-05). Sin base de datos, sin redondeos: todo en centavos (bigint). La clasificación y las secciones son CONFIGURACIÓN
 * (cont_estado_clasificacion), no reglas contables definitivas: Contabilidad debe aprobarlas antes de homologar con Milenium.
 */
export const GRUPOS = ["ACTIVO", "PASIVO", "PATRIMONIO", "INGRESO", "GASTO"] as const;
export type Grupo = (typeof GRUPOS)[number];
export const CATEGORIAS_FLUJO = ["OPERACION", "INVERSION", "FINANCIAMIENTO"] as const;
export type CategoriaFlujo = (typeof CATEGORIAS_FLUJO)[number];

/** Una fila por cuenta con movimiento acumulado (anterior al rango y dentro del rango; el cierre contable se separa del resto). */
export type FilaCuenta = {
  cuentaId: number; codigo: string; nombre: string; grupo: Grupo; seccion: string; orden: number; esEfectivo: boolean;
  debeAnt: string; haberAnt: string; debePer: string; haberPer: string; debePerSinCierre: string; haberPerSinCierre: string;
};
export class EstadoInvalido extends Error { constructor(message: string, readonly codigo: string) { super(message); } }
type Linea = { cuentaId: number; codigo: string; nombre: string; seccion: string; importe: string };
export type Seccion = { seccion: string; lineas: Linea[]; total: string };

const c = (v: string) => aCentavos(v);
const natural = (g: Grupo, debe: bigint, haber: bigint) => (g === "ACTIVO" || g === "GASTO" ? debe - haber : haber - debe);
function secciones(filas: { f: FilaCuenta; imp: bigint }[]): { secs: Seccion[]; total: bigint } {
  const mapa = new Map<string, { orden: number; lineas: Linea[]; total: bigint }>();
  let total = BigInt(0);
  for (const { f, imp } of filas) {
    if (imp === BigInt(0)) continue;
    const s = mapa.get(f.seccion) ?? { orden: f.orden, lineas: [], total: BigInt(0) };
    s.orden = Math.min(s.orden, f.orden); s.lineas.push({ cuentaId: f.cuentaId, codigo: f.codigo, nombre: f.nombre, seccion: f.seccion, importe: deCentavos(imp) }); s.total += imp; mapa.set(f.seccion, s); total += imp;
  }
  const secs = [...mapa.entries()].sort(([an, a], [bn, b]) => a.orden - b.orden || an.localeCompare(bn)).map(([seccion, s]) => ({ seccion, lineas: s.lineas.sort((x, y) => x.codigo.localeCompare(y.codigo)), total: deCentavos(s.total) }));
  return { secs, total };
}
const acum = (f: FilaCuenta) => ({ debe: c(f.debeAnt) + c(f.debePer), haber: c(f.haberAnt) + c(f.haberPer) });

export function balanceGeneral(filas: FilaCuenta[]) {
  const por = (g: Grupo) => secciones(filas.filter(f => f.grupo === g).map(f => { const a = acum(f); return { f, imp: natural(g, a.debe, a.haber) }; }));
  const activo = por("ACTIVO"), pasivo = por("PASIVO"), patrimonio = por("PATRIMONIO");
  const ingresos = por("INGRESO").total, gastos = por("GASTO").total;
  const resultadoNoCerrado = ingresos - gastos;     // lo que aún no se ha trasladado a patrimonio (0 tras el cierre anual)
  const cuadra = activo.total === pasivo.total + patrimonio.total + resultadoNoCerrado;
  if (!cuadra) throw new EstadoInvalido("El balance no cuadra: Activo ≠ Pasivo + Patrimonio + Resultado. Revisa la clasificación de cuentas y los asientos.", "ESTADO_DESCUADRADO");
  return { activo: activo.secs, totalActivo: deCentavos(activo.total), pasivo: pasivo.secs, totalPasivo: deCentavos(pasivo.total), patrimonio: patrimonio.secs, totalPatrimonio: deCentavos(patrimonio.total),
    resultadoNoCerrado: deCentavos(resultadoNoCerrado), totalPasivoPatrimonio: deCentavos(pasivo.total + patrimonio.total + resultadoNoCerrado), cuadra };
}

/** Movimiento del rango SIN los asientos de cierre anual (si no, el resultado de un ejercicio cerrado aparecería en cero). */
export function estadoResultados(filas: FilaCuenta[]) {
  const por = (g: Grupo) => secciones(filas.filter(f => f.grupo === g).map(f => ({ f, imp: natural(g, c(f.debePerSinCierre), c(f.haberPerSinCierre)) })));
  const ingresos = por("INGRESO"), gastos = por("GASTO");
  return { ingresos: ingresos.secs, totalIngresos: deCentavos(ingresos.total), gastos: gastos.secs, totalGastos: deCentavos(gastos.total), resultado: deCentavos(ingresos.total - gastos.total) };
}

export function cambiosPatrimonio(filas: FilaCuenta[]) {
  const pat = filas.filter(f => f.grupo === "PATRIMONIO");
  const cuentas = pat.map(f => ({ cuentaId: f.cuentaId, codigo: f.codigo, nombre: f.nombre, seccion: f.seccion, inicial: natural("PATRIMONIO", c(f.debeAnt), c(f.haberAnt)), movimiento: natural("PATRIMONIO", c(f.debePerSinCierre), c(f.haberPerSinCierre)) }))
    .filter(x => x.inicial !== BigInt(0) || x.movimiento !== BigInt(0));
  const ing = (g: Grupo, k: "debeAnt" | "haberAnt") => filas.filter(f => f.grupo === g).reduce((s, f) => s + c(f[k]), BigInt(0));
  const resultadoInicial = (ing("INGRESO", "haberAnt") - ing("INGRESO", "debeAnt")) - (ing("GASTO", "debeAnt") - ing("GASTO", "haberAnt"));
  const resultadoPeriodo = c(estadoResultados(filas).resultado);
  const inicialPat = cuentas.reduce((s, x) => s + x.inicial, BigInt(0)), mov = cuentas.reduce((s, x) => s + x.movimiento, BigInt(0));
  const totalInicial = inicialPat + resultadoInicial, totalFinal = totalInicial + mov + resultadoPeriodo;
  const bg = balanceGeneral(filas);
  if (totalFinal !== c(bg.totalPatrimonio) + c(bg.resultadoNoCerrado)) throw new EstadoInvalido("El estado de cambios en el patrimonio no concilia con el balance general.", "ESTADO_DESCUADRADO");
  return { cuentas: cuentas.map(x => ({ ...x, inicial: deCentavos(x.inicial), movimiento: deCentavos(x.movimiento), final: deCentavos(x.inicial + x.movimiento) })), resultadoEjerciciosAnterioresNoCerrado: deCentavos(resultadoInicial),
    resultadoPeriodo: deCentavos(resultadoPeriodo), totalInicial: deCentavos(totalInicial), totalFinal: deCentavos(totalFinal), concilia: true };
}

/** Línea de asiento con su clasificación, para el flujo de efectivo por contrapartida. */
export type LineaFlujo = { asientoId: number; cuentaId: number; codigo: string; esEfectivo: boolean; categoria: CategoriaFlujo | null; debe: string; haber: string };
/**
 * Método directo por contrapartida: en cada asiento que toca efectivo, cada línea NO efectivo aporta (haber − debe) a su categoría. Como el asiento cuadra, la suma de esas
 * aportaciones es exactamente la variación de efectivo del asiento. Una línea sin categoría detiene el cálculo (no se reparte "a ojo").
 */
export function flujoEfectivo(lineas: LineaFlujo[], efectivoInicial: string, efectivoFinal: string) {
  const por = new Map<number, LineaFlujo[]>();
  for (const l of lineas) por.set(l.asientoId, [...(por.get(l.asientoId) ?? []), l]);
  const cat: Record<CategoriaFlujo, bigint> = { OPERACION: BigInt(0), INVERSION: BigInt(0), FINANCIAMIENTO: BigInt(0) };
  const sinCategoria = new Set<string>(); let variacion = BigInt(0);
  for (const ls of por.values()) {
    if (!ls.some(l => l.esEfectivo)) continue;
    variacion += ls.filter(l => l.esEfectivo).reduce((s, l) => s + c(l.debe) - c(l.haber), BigInt(0));
    for (const l of ls.filter(x => !x.esEfectivo)) {
      if (!l.categoria) { sinCategoria.add(l.codigo); continue; }
      cat[l.categoria] += c(l.haber) - c(l.debe);
    }
  }
  if (sinCategoria.size) throw new EstadoInvalido(`Cuentas sin categoría de flujo con efectivo como contrapartida: ${[...sinCategoria].sort().join(", ")}.`, "FLUJO_SIN_CATEGORIA");
  const neto = cat.OPERACION + cat.INVERSION + cat.FINANCIAMIENTO;
  if (neto !== variacion) throw new EstadoInvalido("El flujo no concilia con la variación de efectivo.", "ESTADO_DESCUADRADO");
  if (c(efectivoInicial) + neto !== c(efectivoFinal)) throw new EstadoInvalido("Efectivo inicial + flujo neto ≠ efectivo final del balance.", "ESTADO_DESCUADRADO");
  return { operacion: deCentavos(cat.OPERACION), inversion: deCentavos(cat.INVERSION), financiamiento: deCentavos(cat.FINANCIAMIENTO), neto: deCentavos(neto), efectivoInicial, efectivoFinal, concilia: true };
}

/** Comparación línea a línea entre dos cálculos de la misma forma (secciones con líneas). Porcentaje con dos decimales o null si la base es cero. */
export function compararImportes(a: Record<string, string>, b: Record<string, string>) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(k => {
    const x = c(a[k] ?? "0"), y = c(b[k] ?? "0"), dif = y - x;
    const pct = x === BigInt(0) ? null : `${(Number(dif * BigInt(10000) / (x < BigInt(0) ? -x : x)) / 100).toFixed(2)}`;
    return { clave: k, a: deCentavos(x), b: deCentavos(y), diferencia: deCentavos(dif), porcentaje: pct };
  });
}
export const aplanar = (secs: Seccion[], prefijo = "") => Object.fromEntries(secs.flatMap(s => s.lineas.map(l => [`${prefijo}${s.seccion}|${l.codigo} ${l.nombre}`, l.importe])));
