/**
 * MIL-CONSOL-02 P4 — CONTRATO de contabilización de notas de crédito/débito (NC/ND). Es un contrato PURO y configurable: NO escribe nada,
 * NO registra partidas y NO define la política contable. Contabilidad (D-xx pendiente) debe elegir una alternativa por dimensión; mientras la
 * política esté SIN_APROBAR (valor por defecto) `puedeContabilizar` rechaza y los efectos de notas siguen afectando SOLO la cartera.
 * La diferencia resultante entre el auxiliar de cartera y el Mayor se identifica explícitamente (diferencia-cartera-mayor.ts) y NO se oculta ni se ajusta.
 */
import Decimal from "decimal.js";
import type { RolContable } from "@/lib/contabilidad/cuentas-rol";

export type Dimension = "baseImponible" | "cuentaIngresoNc" | "saldoAFavor" | "periodo" | "periodoCerrado" | "documentosHistoricos" | "reversion";

export type Alternativa = { id: string; titulo: string; efecto: string; requiere?: string };
export const ALTERNATIVAS: Record<Dimension, { pregunta: string; opciones: Alternativa[] }> = {
  baseImponible: { pregunta: "¿El monto de la nota incluye IVA o es la base imponible?", opciones: [
    { id: "MONTO_INCLUYE_IVA", titulo: "El monto es el total con IVA", efecto: "base = monto / (1 + tasa); IVA = monto − base", requiere: "tasa de IVA configurada por entidad (A10/D13 pendientes)" },
    { id: "MONTO_ES_BASE", titulo: "El monto es la base imponible", efecto: "IVA = base × tasa; total = base + IVA", requiere: "tasa de IVA configurada por entidad (A10/D13 pendientes)" },
  ] },
  cuentaIngresoNc: { pregunta: "¿A qué cuenta se debita una NC por la base (y se acredita una ND)?", opciones: [
    { id: "VENTAS_DEL_ROL", titulo: "Directamente la cuenta de ventas del rol (servicios o bienes)", efecto: "Dr VENTAS_SERVICIOS/VENTAS_BIENES por la base (NC)" },
    { id: "DEVOLUCIONES_VENTAS", titulo: "Cuenta de devoluciones y descuentos sobre ventas (contra-ingreso)", efecto: "Dr DEVOLUCIONES_VENTAS por la base (NC)", requiere: "rol DEVOLUCIONES_VENTAS configurado por entidad" },
  ] },
  saldoAFavor: { pregunta: "¿Qué ocurre cuando la NC supera el saldo de la factura?", opciones: [
    { id: "RECHAZAR", titulo: "Rechazar (comportamiento actual: SALDO_INSUFICIENTE)", efecto: "No se contabiliza ni se aplica el efecto" },
    { id: "SALDO_A_FAVOR_ANTICIPOS", titulo: "Reconocer el exceso como saldo a favor del cliente", efecto: "El exceso se acredita a ANTICIPOS (no a CLIENTES)", requiere: "rol ANTICIPOS y su aplicación posterior" },
  ] },
  periodo: { pregunta: "¿En qué fecha contable se asienta el efecto?", opciones: [
    { id: "FECHA_NOTA", titulo: "Fecha de emisión de la nota", efecto: "Período de la nota" },
    { id: "FECHA_EFECTO", titulo: "Fecha en que se aplica el efecto en cartera", efecto: "Período de aplicación" },
  ] },
  periodoCerrado: { pregunta: "¿Qué se hace si el período correspondiente está cerrado?", opciones: [
    { id: "RECHAZAR", titulo: "Rechazar hasta reabrir el período", efecto: "No se asienta" },
    { id: "PRIMER_PERIODO_ABIERTO", titulo: "Asentar en el primer período abierto", efecto: "La fecha contable se traslada; se documenta el desfase" },
  ] },
  documentosHistoricos: { pregunta: "¿Cómo se tratan las notas sobre documentos migrados o de períodos anteriores a la apertura?", opciones: [
    { id: "MISMA_POLITICA", titulo: "Misma política que los documentos nuevos", efecto: "Se asienta contra el Mayor de apertura" },
    { id: "SOLO_CARTERA", titulo: "Solo cartera (sin asiento) para lo migrado", efecto: "El auxiliar y el Mayor difieren por diseño; se documenta" },
    { id: "AUTORIZACION_ESPECIAL", titulo: "Requiere autorización contable por caso", efecto: "Cada nota histórica espera una aprobación explícita" },
  ] },
  reversion: { pregunta: "¿Con qué fecha se asienta la reversión de un efecto?", opciones: [
    { id: "FECHA_ORIGINAL", titulo: "Contra-asiento con la fecha del asiento original", efecto: "Altera un período posiblemente cerrado: requiere período abierto" },
    { id: "FECHA_REVERSION", titulo: "Contra-asiento con la fecha de la reversión", efecto: "El efecto neto queda en el período de la reversión" },
  ] },
};

export type PoliticaNotas = {
  version: string;
  estado: "SIN_APROBAR" | "APROBADA";
  /** Evidencia de la aprobación de Contabilidad (documento firmado). Las respuestas preliminares D-01…D-07 NO cuentan como aprobación. */
  aprobacion?: { documento: string; aprobadoPor: string; fecha: string };
  decisiones: Partial<Record<Dimension, string>>;
};
export const POLITICA_SIN_APROBAR: PoliticaNotas = { version: "NOTAS-CONTRATO-1", estado: "SIN_APROBAR", decisiones: {} };

export type Bloqueo = { codigo: "POLITICA_NO_APROBADA" | "DECISION_PENDIENTE" | "DECISION_INVALIDA" | "SIN_EVIDENCIA_DE_APROBACION"; mensaje: string; dimensiones?: Dimension[] };

export function puedeContabilizar(p: PoliticaNotas): { permitido: true } | { permitido: false; bloqueos: Bloqueo[] } {
  const bloqueos: Bloqueo[] = [];
  if (p.estado !== "APROBADA") bloqueos.push({ codigo: "POLITICA_NO_APROBADA", mensaje: "La política contable de notas no está aprobada por Contabilidad: los efectos solo afectan la cartera." });
  if (p.estado === "APROBADA" && (!p.aprobacion?.documento || !p.aprobacion.aprobadoPor || !/^\d{4}-\d{2}-\d{2}$/.test(p.aprobacion.fecha ?? ""))) bloqueos.push({ codigo: "SIN_EVIDENCIA_DE_APROBACION", mensaje: "Una política APROBADA exige documento, aprobador y fecha." });
  const faltan = (Object.keys(ALTERNATIVAS) as Dimension[]).filter(d => p.decisiones[d] === undefined);
  if (faltan.length) bloqueos.push({ codigo: "DECISION_PENDIENTE", mensaje: `Faltan decisiones: ${faltan.join(", ")}.`, dimensiones: faltan });
  const invalidas = (Object.keys(p.decisiones) as Dimension[]).filter(d => d in ALTERNATIVAS && p.decisiones[d] !== undefined && !ALTERNATIVAS[d].opciones.some(o => o.id === p.decisiones[d]));
  if (invalidas.length) bloqueos.push({ codigo: "DECISION_INVALIDA", mensaje: `Alternativa no reconocida en: ${invalidas.join(", ")}.`, dimensiones: invalidas });
  return bloqueos.length ? { permitido: false, bloqueos } : { permitido: true };
}

export type NotaParaPartida = { tipo: "NC" | "ND"; monto: string; clasificacion: "SERVICIO" | "BIENES"; /** Tasa en %, p. ej. «12»: viene de la configuración fiscal por entidad; NUNCA se asume. */ tasaIvaPorcentaje: string; saldoFactura?: string };
export type LineaPropuesta = { rol: RolContable; debe: string; haber: string };
export type Propuesta = { base: string; iva: string; total: string; lineas: LineaPropuesta[]; balanceada: boolean; advertencias: string[]; /** SIEMPRE false: el contrato propone, no registra. */ registrable: false };

const d2 = (x: Decimal) => x.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Propuesta de partida para REVISIÓN de Contabilidad. Con decisiones incompletas lanza; con una política aprobada tampoco registra nada. */
export function proponerPartida(p: PoliticaNotas, n: NotaParaPartida): Propuesta {
  const monto = new Decimal(n.monto), tasa = new Decimal(n.tasaIvaPorcentaje);
  if (!monto.gt(0) || tasa.lt(0)) throw new Error("Monto o tasa inválidos.");
  const d = p.decisiones; const falta = (["baseImponible", "cuentaIngresoNc"] as Dimension[]).filter(x => !d[x]);
  if (falta.length) throw new Error(`DECISION_PENDIENTE: ${falta.join(", ")}`);
  let base: Decimal, iva: Decimal, total: Decimal;
  if (d.baseImponible === "MONTO_INCLUYE_IVA") { total = d2(monto); base = d2(total.div(tasa.div(100).plus(1))); iva = total.minus(base); }
  else if (d.baseImponible === "MONTO_ES_BASE") { base = d2(monto); iva = d2(base.mul(tasa).div(100)); total = base.plus(iva); }
  else throw new Error("DECISION_INVALIDA: baseImponible");
  const ingreso: RolContable = d.cuentaIngresoNc === "DEVOLUCIONES_VENTAS" ? "DEVOLUCIONES_VENTAS" : n.clasificacion === "BIENES" ? "VENTAS_BIENES" : "VENTAS_SERVICIOS";
  if (d.cuentaIngresoNc !== "DEVOLUCIONES_VENTAS" && d.cuentaIngresoNc !== "VENTAS_DEL_ROL") throw new Error("DECISION_INVALIDA: cuentaIngresoNc");
  const adv: string[] = [];
  const f = (x: Decimal) => x.toFixed(2);
  const lineas: LineaPropuesta[] = [];
  if (n.tipo === "NC") {
    // NC: Dr ingreso (base) + Dr IVA por pagar; Cr clientes (total). Un exceso sobre el saldo solo se acredita a ANTICIPOS si Contabilidad lo decide.
    let aClientes = total, aFavor = new Decimal(0);
    if (n.saldoFactura !== undefined && total.gt(n.saldoFactura)) {
      if (d.saldoAFavor === "SALDO_A_FAVOR_ANTICIPOS") { aClientes = new Decimal(n.saldoFactura); aFavor = total.minus(aClientes); adv.push("El exceso sobre el saldo se reconoce como saldo a favor (ANTICIPOS)."); }
      else adv.push("La NC supera el saldo de la factura: con la política actual (RECHAZAR/sin decidir) no se aplicaría.");
    }
    lineas.push({ rol: ingreso, debe: f(base), haber: "0.00" }, { rol: "IVA_POR_PAGAR", debe: f(iva), haber: "0.00" }, { rol: "CLIENTES", debe: "0.00", haber: f(aClientes) });
    if (aFavor.gt(0)) lineas.push({ rol: "ANTICIPOS", debe: "0.00", haber: f(aFavor) });
  } else {
    lineas.push({ rol: "CLIENTES", debe: f(total), haber: "0.00" }, { rol: ingreso === "DEVOLUCIONES_VENTAS" ? "VENTAS_SERVICIOS" : ingreso, debe: "0.00", haber: f(base) }, { rol: "IVA_POR_PAGAR", debe: "0.00", haber: f(iva) });
    if (ingreso === "DEVOLUCIONES_VENTAS") adv.push("Una ND no usa la cuenta de devoluciones: acredita la cuenta de ventas del rol.");
  }
  const dd = lineas.reduce((t, l) => t.plus(l.debe), new Decimal(0)), hh = lineas.reduce((t, l) => t.plus(l.haber), new Decimal(0));
  return { base: f(base), iva: f(iva), total: f(total), lineas, balanceada: dd.eq(hh), advertencias: adv, registrable: false };
}
