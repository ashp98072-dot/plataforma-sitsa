import { createHash } from "node:crypto";
import { z } from "zod";
import { ROLES_CONTABLES } from "./cuentas-rol";

/** Roles propios del motor (MIL-ACEL-04): viven en cont_cuentas_rol_motor porque cont_cuentas_rol está limitada por CHECK a los ocho roles de Facturación. */
export const ROLES_MOTOR = ["PROVEEDORES", "BANCOS", "GASTOS_OPERATIVOS", "OBLIGACIONES_OPERATIVAS", "RECEPCIONES_POR_FACTURAR", "INVENTARIO_CANECAS", "GASTO_DEPRECIACION", "DEPRECIACION_ACUMULADA", "ACTIVOS_FIJOS", "RESULTADO_BAJA_ACTIVOS", "RETENCIONES_PROVEEDOR_POR_PAGAR", "ANTICIPOS_PROVEEDORES", "GANANCIA_CAMBIARIA", "PERDIDA_CAMBIARIA", "FONDOS_POR_LIQUIDAR", "COSTO_VENTAS_CANECAS"] as const;   // MIL-CONSOL-06 D: roles SINTÉTICOS de resultado cambiario (sql/mil-cont-diferencia-cambiaria-lab.sql)   // MIL-ACEL-10: los ocho últimos son roles SINTÉTICOS de laboratorio (sql/lab-2026-12-operaciones-migrate.sql). MIL-ACEL-14: ANTICIPOS_PROVEEDORES (alternativa A2, decisión #15 pendiente) solo es asignable donde se aplicó sql/lab-2026-12-anticipos-proveedores-rol-migrate.sql: sin ella el CHECK de cont_cuentas_rol lo rechaza
export const ROLES_SNAPSHOT = [...ROLES_CONTABLES, ...ROLES_MOTOR] as const;
export type RolSnapshot = typeof ROLES_SNAPSHOT[number];

const id = z.number().int().positive().max(2147483647);
const codigo = z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/);
const importe = z.string().regex(/^\d{1,12}\.\d{2}$/);
/** Contrato cerrado: no admite texto libre, secretos, rutas ni números bancarios. */
export const snapshotContableSchema = z.object({
  version: z.literal(1),
  versionCalculo: codigo,
  origen: z.object({ tipo: codigo, id }).strict(),
  cuentas: z.array(z.object({ cuentaId: id, rol: z.enum(ROLES_SNAPSHOT) }).strict()).max(500),
  importes: z.array(z.object({ concepto: codigo, monto: importe }).strict()).max(500),
  impuestos: z.array(z.object({ concepto: codigo, monto: importe }).strict()).max(100),
}).strict();
export type SnapshotContable = z.infer<typeof snapshotContableSchema>;
export function crearSnapshotContable(input: unknown): SnapshotContable { return snapshotContableSchema.parse(input); }

/** Orden de claves canónico; el orden de arrays sigue siendo funcional. Solo datos JSON validados. */
export function serializarCanonico(input: unknown): string {
  if (input === null || typeof input === "string" || typeof input === "boolean") return JSON.stringify(input);
  if (typeof input === "number" && Number.isFinite(input)) return JSON.stringify(input);
  if (Array.isArray(input)) return `[${input.map(serializarCanonico).join(",")}]`;
  if (typeof input === "object" && input && Object.getPrototypeOf(input) === Object.prototype) {
    return `{${Object.keys(input).sort().map(k => `${JSON.stringify(k)}:${serializarCanonico((input as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  throw new TypeError("Solo se admiten valores JSON canónicos.");
}
export function huellaContable(input: unknown): string {
  return createHash("sha256").update(serializarCanonico({ version: 1, contenido: input })).digest("hex");
}
export const TIPOS_EVENTO = ["FACTURA_EMITIDA", "COBRO_CONFIRMADO", "RETENCION_NO_EMITIDA"] as const;
export type TipoEvento = typeof TIPOS_EVENTO[number];
/** Tipos generalizados (MIL-ACEL-04): cualquier código en mayúsculas que NO sea uno de los de factura; los valida el CHECK de cont_eventos y las reglas versionadas. */
export const TIPO_GENERAL = z.string().regex(/^[A-Z][A-Z0-9_]{2,39}$/).refine(t => !(TIPOS_EVENTO as readonly string[]).includes(t), "Tipo reservado para eventos de factura.");
export const ORIGEN_TIPO = z.string().regex(/^[A-Z][A-Z0-9_]{2,39}$/);
export function claveEventoContable(tipo: TipoEvento, origenId: number): string {
  z.enum(TIPOS_EVENTO).parse(tipo); id.parse(origenId);
  return `${tipo}:${origenId}`;
}
/** Clave de idempotencia de un evento generalizado: tipo + origen tipado. Un mismo hecho económico produce siempre la misma clave. */
export function claveEventoGeneral(tipo: string, origenTipo: string, origenId: number): string {
  TIPO_GENERAL.parse(tipo); ORIGEN_TIPO.parse(origenTipo); z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(origenId);
  return `${tipo}:${origenTipo}:${origenId}`;
}
