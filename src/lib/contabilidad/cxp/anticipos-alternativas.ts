/**
 * MIL-ACEL-13 §3 — Alternativas de contabilización de anticipos a proveedores (SOLO LABORATORIO, reglas SINTÉTICAS).
 *
 * Contabilidad aún no responde la decisión #15: NINGUNA alternativa está aprobada ni conectada a los escritores de anticipos (registrar / aplicar / devolver siguen sin generar asiento,
 * salvo el ingreso de Tesorería por devolución, que ya existe). Este módulo es un CATÁLOGO PURO (sin base de datos) que describe qué asiento produciría cada alternativa en cada operación y
 * calcula cómo se concilian el Mayor y el auxiliar de CxP bajo cada una. Sirve para (1) fijar el contrato con Contabilidad, (2) alimentar reglas sintéticas del motor en las pruebas de
 * laboratorio y (3) comprobar que el Mayor que produce el motor coincide con el modelo aritmético.
 *
 * Alternativas:
 *  - A0_SIN_ASIENTO (estado actual): el registro y la aplicación no tienen asiento; la devolución sí (Dr Bancos / Cr Proveedores). Mayor y auxiliar NO concilian: el Mayor de PROVEEDORES queda por
 *    encima del auxiliar en el monto de los anticipos registrados sin asiento (partida conciliatoria explicada, no un error de cálculo).
 *  - A1_CONTRA_PROVEEDORES: el anticipo es un saldo DEUDOR dentro de la cuenta de control PROVEEDORES. Registro: Dr Proveedores / Cr Bancos. La aplicación no necesita asiento (compensa dentro de la
 *    misma cuenta). Devolución: Dr Bancos / Cr Proveedores (la regla de ingreso ya vigente). Concilia contra el auxiliar NETO (facturas pendientes − anticipos disponibles). Viable con los roles actuales del motor.
 *  - A2_ACTIVO_SEPARADO: el anticipo vive en su propia cuenta de activo ANTICIPOS_PROVEEDORES. Registro: Dr Anticipos / Cr Bancos. Aplicación: Dr Proveedores / Cr Anticipos. Devolución: Dr Bancos / Cr Anticipos
 *    (cambia la regla de ingreso vigente, que hoy acredita PROVEEDORES). Cada cuenta concilia con su auxiliar por separado. NO es ejecutable en el motor actual: exige un rol nuevo (ANTICIPOS_PROVEEDORES) en el contrato
 *    cerrado de roles y en su CHECK de base de datos; aquí solo se modela aritméticamente.
 *
 * Dependencia para A1/A2 (decisión pendiente): si el pago del anticipo ya se hace por un desembolso de Tesorería (que tiene su propio asiento), el asiento de REGISTRO no debe duplicarlo.
 * Todo importe se maneja en centavos (BigInt): sin decimales flotantes. Solo GTQ; USD no se contabiliza en el libro actual.
 */
export type AlternativaAnticipo = "A0_SIN_ASIENTO" | "A1_CONTRA_PROVEEDORES" | "A2_ACTIVO_SEPARADO";
export const ALTERNATIVAS_ANTICIPO: readonly AlternativaAnticipo[] = ["A0_SIN_ASIENTO", "A1_CONTRA_PROVEEDORES", "A2_ACTIVO_SEPARADO"];
export type OperacionAnticipo = "REGISTRO" | "APLICACION" | "DEVOLUCION";
export type RolAnticipo = "PROVEEDORES" | "BANCOS" | "ANTICIPOS_PROVEEDORES";
export type LineaAsiento = { rol: RolAnticipo; lado: "DEBE" | "HABER" };

export const ESTADO_ALTERNATIVAS = "SINTETICA — ninguna aprobada por Contabilidad (decisión #15 pendiente)";
/** Roles que el motor actual NO tiene: una alternativa que los use no se puede ejecutar en el motor sin ampliar su contrato. */
export const ROLES_NO_DISPONIBLES_EN_MOTOR: readonly RolAnticipo[] = ["ANTICIPOS_PROVEEDORES"];

const REGLAS: Record<AlternativaAnticipo, Record<OperacionAnticipo, LineaAsiento[]>> = {
  A0_SIN_ASIENTO: {
    REGISTRO: [], APLICACION: [],
    DEVOLUCION: [{ rol: "BANCOS", lado: "DEBE" }, { rol: "PROVEEDORES", lado: "HABER" }],
  },
  A1_CONTRA_PROVEEDORES: {
    REGISTRO: [{ rol: "PROVEEDORES", lado: "DEBE" }, { rol: "BANCOS", lado: "HABER" }],
    APLICACION: [],
    DEVOLUCION: [{ rol: "BANCOS", lado: "DEBE" }, { rol: "PROVEEDORES", lado: "HABER" }],
  },
  A2_ACTIVO_SEPARADO: {
    REGISTRO: [{ rol: "ANTICIPOS_PROVEEDORES", lado: "DEBE" }, { rol: "BANCOS", lado: "HABER" }],
    APLICACION: [{ rol: "PROVEEDORES", lado: "DEBE" }, { rol: "ANTICIPOS_PROVEEDORES", lado: "HABER" }],
    DEVOLUCION: [{ rol: "BANCOS", lado: "DEBE" }, { rol: "ANTICIPOS_PROVEEDORES", lado: "HABER" }],
  },
};

/** Líneas (rol/lado) que la alternativa genera para la operación; vacío = no hay asiento. Es la forma que recibe `definirReglaTx` (concepto MONTO). */
export const lineasDeAlternativa = (alt: AlternativaAnticipo, op: OperacionAnticipo): readonly LineaAsiento[] => REGLAS[alt][op];
export const requiereRolInexistente = (alt: AlternativaAnticipo) => ALTERNATIVAS_ANTICIPO.includes(alt) && (Object.values(REGLAS[alt]).flat() as LineaAsiento[]).some(l => ROLES_NO_DISPONIBLES_EN_MOTOR.includes(l.rol));

const aCentavos = (m: string): bigint => {
  if (!/^\d{1,12}\.\d{2}$/.test(m)) throw new Error(`Importe inválido: ${m}`);
  const [e, f] = m.split("."); return BigInt(e) * BigInt(100) + BigInt(f);
};
export const dec = (c: bigint) => `${c < BigInt(0) ? "-" : ""}${(c < BigInt(0) ? -c : c) / BigInt(100)}.${String((c < BigInt(0) ? -c : c) % BigInt(100)).padStart(2, "0")}`;

/** Hechos del escenario. `revertido` = la operación se reversó (el motor contabiliza el contra-asiento exacto y el auxiliar restaura la disponibilidad o el saldo). */
export type HechoEscenario =
  | { tipo: "OBLIGACION"; monto: string; revertido?: boolean }          // factura contabilizada: Cr Proveedores (la contrapartida es de gasto/compra y no interviene en la conciliación)
  | { tipo: "ANTICIPO_REGISTRO"; monto: string; revertido?: boolean }
  | { tipo: "ANTICIPO_APLICACION"; monto: string; revertido?: boolean }  // contra una obligación
  | { tipo: "ANTICIPO_DEVOLUCION"; monto: string; revertido?: boolean };

export type Saldos = { PROVEEDORES: bigint; BANCOS: bigint; ANTICIPOS_PROVEEDORES: bigint };   // naturaleza ACREEDORA positiva: haber − debe (en BANCOS y ANTICIPOS, negativo = saldo deudor normal)

/** Asientos (con signo de reverso incluido) que cada hecho vigente produce bajo la alternativa. Un hecho revertido produce asiento y contra-asiento: neto cero en el Mayor. */
export function asientosDeEscenario(alt: AlternativaAnticipo, hechos: readonly HechoEscenario[]): { hecho: HechoEscenario; rol: RolAnticipo; debe: bigint; haber: bigint; reverso: boolean }[] {
  const out: { hecho: HechoEscenario; rol: RolAnticipo; debe: bigint; haber: bigint; reverso: boolean }[] = [];
  for (const h of hechos) {
    const m = aCentavos(h.monto);
    const lineas: LineaAsiento[] = h.tipo === "OBLIGACION" ? [{ rol: "PROVEEDORES", lado: "HABER" }] : lineasDeAlternativa(alt, h.tipo === "ANTICIPO_REGISTRO" ? "REGISTRO" : h.tipo === "ANTICIPO_APLICACION" ? "APLICACION" : "DEVOLUCION") as LineaAsiento[];
    for (const l of lineas) {
      out.push({ hecho: h, rol: l.rol, debe: l.lado === "DEBE" ? m : BigInt(0), haber: l.lado === "HABER" ? m : BigInt(0), reverso: false });
      if (h.revertido) out.push({ hecho: h, rol: l.rol, debe: l.lado === "HABER" ? m : BigInt(0), haber: l.lado === "DEBE" ? m : BigInt(0), reverso: true });
    }
  }
  return out;
}

export function mayorDeEscenario(alt: AlternativaAnticipo, hechos: readonly HechoEscenario[]): Saldos {
  const s: Saldos = { PROVEEDORES: BigInt(0), BANCOS: BigInt(0), ANTICIPOS_PROVEEDORES: BigInt(0) };
  for (const a of asientosDeEscenario(alt, hechos)) s[a.rol] += a.haber - a.debe;
  return s;
}

/** Auxiliar de CxP del escenario (no depende de la alternativa contable): facturas pendientes y anticipos disponibles. */
export function auxiliarDeEscenario(hechos: readonly HechoEscenario[]): { facturasPendientes: bigint; anticiposDisponibles: bigint } {
  let facturas = BigInt(0), anticipos = BigInt(0);
  for (const h of hechos) {
    if (h.revertido) continue;                    // un hecho revertido no deja efecto en el auxiliar
    const m = aCentavos(h.monto);
    if (h.tipo === "OBLIGACION") facturas += m;
    else if (h.tipo === "ANTICIPO_REGISTRO") anticipos += m;
    else if (h.tipo === "ANTICIPO_APLICACION") { facturas -= m; anticipos -= m; }
    else anticipos -= m;
  }
  return { facturasPendientes: facturas, anticiposDisponibles: anticipos };
}

export type Conciliacion = {
  alternativa: AlternativaAnticipo;
  mayorProveedores: string; mayorAnticipos: string;
  auxiliarFacturas: string; auxiliarAnticipos: string; auxiliarNeto: string;
  /** A0/A1: PROVEEDORES contra el auxiliar NETO. A2: PROVEEDORES contra facturas y ANTICIPOS contra el disponible (se suman las dos diferencias en valor absoluto). */
  diferencia: string; concilia: boolean;
  /** Partida que explica la diferencia, si la hay (no se oculta: se muestra). */
  explicacion: string | null;
};

export function conciliarEscenario(alt: AlternativaAnticipo, hechos: readonly HechoEscenario[]): Conciliacion {
  const m = mayorDeEscenario(alt, hechos), x = auxiliarDeEscenario(hechos);
  const neto = x.facturasPendientes - x.anticiposDisponibles;
  let dif: bigint, explicacion: string | null = null;
  if (alt === "A2_ACTIVO_SEPARADO") {
    const dP = m.PROVEEDORES - x.facturasPendientes, dA = -m.ANTICIPOS_PROVEEDORES - x.anticiposDisponibles;   // el saldo deudor de ANTICIPOS es −(haber − debe)
    dif = (dP < BigInt(0) ? -dP : dP) + (dA < BigInt(0) ? -dA : dA);
  } else {
    dif = m.PROVEEDORES - neto;
    if (dif !== BigInt(0) && alt === "A0_SIN_ASIENTO") explicacion = `El Mayor de Proveedores supera al auxiliar neto en ${dec(dif)}: anticipos registrados sin asiento (el anticipo no redujo el Mayor).`;
  }
  return {
    alternativa: alt, mayorProveedores: dec(m.PROVEEDORES), mayorAnticipos: dec(-m.ANTICIPOS_PROVEEDORES),
    auxiliarFacturas: dec(x.facturasPendientes), auxiliarAnticipos: dec(x.anticiposDisponibles), auxiliarNeto: dec(neto),
    diferencia: dec(dif), concilia: dif === BigInt(0), explicacion,
  };
}
