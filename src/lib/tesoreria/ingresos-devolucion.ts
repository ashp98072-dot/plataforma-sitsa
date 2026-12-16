import { ErrorTes } from "./errores";
import type { PoolConnection } from "mysql2/promise";
import type { ActorTes, AmbitoTes } from "./nucleo";
import { registrarIngresoTx, reversarIngresoTx, type EntradaIngreso, type ResultadoIngreso } from "./ingresos";

/**
 * Ingreso de Tesorería por DEVOLUCIÓN de un anticipo a proveedor (contrato MIL-CONT-07A con CxP, laboratorio). Es un caso del escritor genérico `ingresos.ts` (MIL-ACEL-14):
 * mismo protocolo, misma idempotencia y mismo orden de bloqueos; solo admite el origen CXP_DEVOLUCION_ANTICIPO (cualquier otro se rechaza con ORIGEN_NO_SOPORTADO).
 * Las reglas y cuentas son SINTÉTICAS en laboratorio; en producción solo valdría una regla APROBADA por Contabilidad (hoy no existe).
 */
export const ORIGEN_DEVOLUCION_CXP = "CXP_DEVOLUCION_ANTICIPO";
export type EntradaIngresoDevolucion = EntradaIngreso;
export type { ResultadoIngreso };
const solo = (t: string) => { if (t !== ORIGEN_DEVOLUCION_CXP) throw new ErrorTes("Origen de ingreso no soportado.", 400, "ORIGEN_NO_SOPORTADO"); };
export async function registrarIngresoDevolucionTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, e: EntradaIngresoDevolucion): Promise<ResultadoIngreso> { solo(e.origenTipo); return registrarIngresoTx(c, a, actor, e); }
export async function reversarIngresoDevolucionTx(c: PoolConnection, a: AmbitoTes, actor: ActorTes, d: { origenTipo: string; origenId: number; motivo: string; fecha?: string | null }) { solo(d.origenTipo); return reversarIngresoTx(c, a, actor, d); }
