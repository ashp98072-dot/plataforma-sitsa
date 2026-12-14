import { ErrorTes } from "./errores";

/**
 * Contrato de contabilización — lado Tesorería (MIL-ACEL-03, LABORATORIO). PURO: no escribe en base de datos ni toca el núcleo contable de Codex
 * (`eventos.ts`, `evento-snapshot.ts`, `cont_eventos`), que sigue siendo su responsabilidad hasta que se acuerde la transferencia (docs/MIL-ACEL/MIL-ACEL-03-02).
 * Define el evento económico, una REGLA SINTÉTICA con ROLES ficticios (nunca cuentas reales de Milenium) y construye la partida balanceada que el núcleo registrará.
 * Una regla SINTETICA solo se acepta con `laboratorio: true`; en producción exige una regla APROBADA por Contabilidad (hoy no existe ninguna).
 */
export type TipoEventoTes = "TES_DESEMBOLSO_EMITIDO" | "TES_DESEMBOLSO_LIQUIDADO" | "TES_DESEMBOLSO_REVERSADO";
export type EventoTes = { tipo: TipoEventoTes; origen: { tabla: "tes_desembolsos"; id: number }; empresaId: number; entidadId: number; fecha: string; moneda: string; monto: string };
export type Rol = "SINT_PASIVO_PROVEEDOR" | "SINT_BANCO" | "SINT_BANCO_TRANSITO";
export type ReglaContable = { tipo: TipoEventoTes; version: number; estado: "SINTETICA" | "PROPUESTA" | "APROBADA"; lineas: { rol: Rol; lado: "DEBE" | "HABER"; factor: 1 | -1 }[] };
export type LineaPartida = { rol: Rol; debe: string; haber: string };

/** Partidas sintéticas: emitir mueve de banco a "banco en tránsito"; liquidar (conciliar) pasa de tránsito a banco real. Reversar invierte la emisión. NO es política contable definitiva. */
export const REGLAS_SINTETICAS: Record<TipoEventoTes, ReglaContable> = {
  TES_DESEMBOLSO_EMITIDO: { tipo: "TES_DESEMBOLSO_EMITIDO", version: 1, estado: "SINTETICA", lineas: [{ rol: "SINT_PASIVO_PROVEEDOR", lado: "DEBE", factor: 1 }, { rol: "SINT_BANCO_TRANSITO", lado: "HABER", factor: 1 }] },
  TES_DESEMBOLSO_LIQUIDADO: { tipo: "TES_DESEMBOLSO_LIQUIDADO", version: 1, estado: "SINTETICA", lineas: [{ rol: "SINT_BANCO_TRANSITO", lado: "DEBE", factor: 1 }, { rol: "SINT_BANCO", lado: "HABER", factor: 1 }] },
  TES_DESEMBOLSO_REVERSADO: { tipo: "TES_DESEMBOLSO_REVERSADO", version: 1, estado: "SINTETICA", lineas: [{ rol: "SINT_BANCO_TRANSITO", lado: "DEBE", factor: 1 }, { rol: "SINT_PASIVO_PROVEEDOR", lado: "HABER", factor: 1 }] },
};
const centavos = (m: string) => { if (!/^\d{1,12}(\.\d{1,2})?$/.test(m)) throw new ErrorTes("Monto inválido para la partida.", 400, "CAMPO_INVALIDO"); const [e, f = ""] = m.split("."); return BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); };
const dec = (c: bigint) => `${c / BigInt(100)}.${String(c % BigInt(100)).padStart(2, "0")}`;

export function armarPartida(e: EventoTes, regla: ReglaContable = REGLAS_SINTETICAS[e.tipo], opciones: { laboratorio?: boolean } = {}): { lineas: LineaPartida[]; clave: string } {
  if (regla.tipo !== e.tipo) throw new ErrorTes("La regla no corresponde al tipo de evento.", 400, "REGLA_INCORRECTA");
  if (regla.estado === "SINTETICA" && !opciones.laboratorio) throw new ErrorTes("Una regla sintética solo se acepta en laboratorio; producción exige una regla APROBADA por Contabilidad.", 409, "REGLA_NO_APROBADA");
  if (regla.estado === "PROPUESTA") throw new ErrorTes("Una regla PROPUESTA aún no puede contabilizar.", 409, "REGLA_NO_APROBADA");
  const m = centavos(e.monto);
  if (m <= BigInt(0)) throw new ErrorTes("El monto de la partida debe ser positivo.", 400, "CAMPO_INVALIDO");
  const lineas = regla.lineas.map(l => ({ rol: l.rol, debe: l.lado === "DEBE" ? dec(m) : "0.00", haber: l.lado === "HABER" ? dec(m) : "0.00" }));
  const debe = lineas.reduce((s, l) => s + centavos(l.debe), BigInt(0)), haber = lineas.reduce((s, l) => s + centavos(l.haber), BigInt(0));
  if (debe !== haber) throw new ErrorTes("La regla produce una partida descuadrada.", 409, "PARTIDA_DESCUADRADA");
  return { lineas, clave: `${e.tipo}:${e.origen.tabla}:${e.origen.id}:v${regla.version}` };   // clave de idempotencia determinista por origen y versión de regla
}
