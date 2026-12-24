import { TIPO_INGRESO_DEVOLUCION } from "./contabilizacion";

/**
 * Catálogo de ORÍGENES de ingreso de Tesorería (MIL-ACEL-14). Un ingreso se identifica por (empresa, entidad, origenTipo, origenId); cada origen fija el tipo de evento contable
 * y su regla SINTÉTICA de laboratorio (la cuenta definitiva la aprueba Contabilidad). Añadir un origen exige: entrada aquí + ampliar `ck_tesing_origen` (SQL de laboratorio T7).
 *   - CXP_DEVOLUCION_ANTICIPO: devolución de un anticipo a proveedor (Dr BANCOS / Cr PROVEEDORES).
 *   - CXC_COBRO: cobro de una factura de cliente (Dr BANCOS / Cr CLIENTES). CONTRATO: CxC (Codex) aporta origenId = id de su cobro; Tesorería no conoce facturas.
 *   - CXC_ANTICIPO_CLIENTE: anticipo recibido de un cliente (Dr BANCOS / Cr ANTICIPOS, pasivo). La aplicación contra facturas es contabilidad/auxiliar de CxC, no un ingreso.
 */
export type OrigenIngreso = { tipoEvento: string; regla: { rol: string; lado: "DEBE" | "HABER"; concepto: string }[] };
const banco = (rol: string) => [{ rol: "BANCOS", lado: "DEBE" as const, concepto: "MONTO" }, { rol, lado: "HABER" as const, concepto: "MONTO" }];
export const TIPO_INGRESO_COBRO_CXC = "TES_INGRESO_COBRO_CXC", TIPO_INGRESO_ANTICIPO_CXC = "TES_INGRESO_ANTICIPO_CXC";
export const ORIGENES_INGRESO: Record<string, OrigenIngreso> = {
  CXP_DEVOLUCION_ANTICIPO: { tipoEvento: TIPO_INGRESO_DEVOLUCION, regla: banco("PROVEEDORES") },
  CXC_COBRO: { tipoEvento: TIPO_INGRESO_COBRO_CXC, regla: banco("CLIENTES") },
  CXC_ANTICIPO_CLIENTE: { tipoEvento: TIPO_INGRESO_ANTICIPO_CXC, regla: banco("ANTICIPOS") },
};

/**
 * MIL-ACEL-CIERRE-06 (J02/J03, SOLO laboratorio): ORÍGENES de ingreso por DEVOLUCIÓN DEL SOBRANTE de un fondo/viático liquidado. Catálogo APARTE del de producción (ORIGENES_INGRESO no cambia; el tránsito no los admite).
 * ALTERNATIVAS SINTÉTICAS pendientes de aprobación: ANTICIPO (Dr BANCOS / Cr FONDOS_POR_LIQUIDAR) o GASTO_DIRECTO (Dr BANCOS / Cr GASTOS_OPERATIVOS). origenId = id del fondo (un fondo = una devolución).
 */
export const ORIGENES_INGRESO_FONDOS_LAB: Record<string, OrigenIngreso> = {
  FDL_DEVOLUCION_ANTICIPO: { tipoEvento: "TES_INGRESO_DEVOLUCION_FONDO_ANTICIPO", regla: banco("FONDOS_POR_LIQUIDAR") },
  FDL_DEVOLUCION_GASTO: { tipoEvento: "TES_INGRESO_DEVOLUCION_FONDO_GASTO", regla: banco("GASTOS_OPERATIVOS") },
};
/** Búsqueda de origen de ingreso: producción + laboratorio de fondos. */
export const origenIngreso = (tipo: string): OrigenIngreso | undefined => ORIGENES_INGRESO[tipo] ?? ORIGENES_INGRESO_FONDOS_LAB[tipo];
