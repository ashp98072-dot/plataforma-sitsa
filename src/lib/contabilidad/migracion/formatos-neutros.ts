/**
 * Definiciones de los formatos NEUTRALES de migración (MIL-ACEL-17 §A). Son PROVISIONALES y SINTÉTICOS: no reproducen ningún reporte de Milenium ni están aprobados por Contabilidad.
 * Cuando lleguen los archivos reales se escribirá un adaptador que los convierta a estas columnas; el motor no cambia.
 */
export const FORMATOS_NEUTROS = [
  "NEUTRO-CUENTAS-1", "NEUTRO-CENTROS-1", "NEUTRO-PERIODOS-1", "NEUTRO-CLIENTES-1", "NEUTRO-PROVEEDORES-1",
  "NEUTRO-SALDOS-BANCARIOS-1", "NEUTRO-SALDOS-CONTABLES-1", "NEUTRO-CHEQUES-PENDIENTES-1", "NEUTRO-CXP-ABIERTOS-1", "NEUTRO-CXC-ABIERTOS-1",
] as const;
export type FormatoNeutro = (typeof FORMATOS_NEUTROS)[number];
export interface CampoNeutro { nombre: string; obligatorio: boolean; descripcion: string; ejemplo: string }
export interface DefNeutro { id: FormatoNeutro; titulo: string; destino: "REAL" | "PREPARADO"; dependeDe: FormatoNeutro[]; nota: string; campos: CampoNeutro[] }
const c = (nombre: string, obligatorio: boolean, descripcion: string, ejemplo: string): CampoNeutro => ({ nombre, obligatorio, descripcion, ejemplo });
export const DEFINICIONES: Record<FormatoNeutro, DefNeutro> = {
  "NEUTRO-CUENTAS-1": { id: "NEUTRO-CUENTAS-1", titulo: "Catálogo de cuentas y jerarquía", destino: "REAL", dependeDe: [], nota: "Escribe cont_cuentas y la jerarquía de laboratorio. Una cuenta con hijas debe ser agrupadora (imputable=N).",
    campos: [c("codigo", true, "Código único dentro de la entidad", "1"), c("nombre", true, "Nombre", "ACTIVO"), c("tipo", true, "Activo, Pasivo, Patrimonio, Ingreso, Gasto o Costo (o su equivalencia mapeada)", "Activo"),
      c("codigo_padre", false, "Código de la cuenta agrupadora", ""), c("imputable", false, "S/N; por defecto S", "N")] },
  "NEUTRO-CENTROS-1": { id: "NEUTRO-CENTROS-1", titulo: "Centros de costo", destino: "REAL", dependeDe: [], nota: "Escribe cont_centros_costo (máximo 6 niveles).",
    campos: [c("codigo", true, "Código único", "OP"), c("nombre", true, "Nombre", "Operaciones"), c("codigo_padre", false, "Centro padre", ""), c("activo", false, "S/N; por defecto S", "S")] },
  "NEUTRO-PERIODOS-1": { id: "NEUTRO-PERIODOS-1", titulo: "Períodos contables", destino: "PREPARADO", dependeDe: [], nota: "Solo períodos ABIERTOS; el estado histórico de cierre exige evidencia y lo opera el escritor de períodos.",
    campos: [c("fecha_inicio", true, "AAAA-MM-DD", "2027-01-01"), c("fecha_fin", true, "AAAA-MM-DD", "2027-01-31"), c("estado", false, "Solo ABIERTO", "ABIERTO")] },
  "NEUTRO-CLIENTES-1": { id: "NEUTRO-CLIENTES-1", titulo: "Clientes", destino: "PREPARADO", dependeDe: [], nota: "Se prepara; la creación real la hace el contrato de CxC acordado con Codex.",
    campos: [c("codigo", true, "Código único", "C001"), c("nombre", true, "Nombre", "Cliente sintético"), c("nit", false, "NIT (CF = consumidor final)", "1234567"), c("estado", false, "ACTIVO/INACTIVO", "ACTIVO")] },
  "NEUTRO-PROVEEDORES-1": { id: "NEUTRO-PROVEEDORES-1", titulo: "Proveedores", destino: "PREPARADO", dependeDe: [], nota: "Se prepara; la promoción la hará el escritor de CxP cuando se apruebe.",
    campos: [c("codigo", true, "Código único", "P001"), c("nombre", true, "Nombre", "Proveedor sintético"), c("nit", false, "NIT", "7654321"), c("estado", false, "ACTIVO/INACTIVO", "ACTIVO")] },
  "NEUTRO-SALDOS-BANCARIOS-1": { id: "NEUTRO-SALDOS-BANCARIOS-1", titulo: "Saldos bancarios iniciales", destino: "PREPARADO", dependeDe: ["NEUTRO-CUENTAS-1"], nota: "Solo GTQ. Se conciliarán contra el extracto; no genera asiento.",
    campos: [c("cuenta", true, "Código de la cuenta contable bancaria (debe existir e ser imputable)", "110101"), c("fecha_corte", true, "AAAA-MM-DD", "2026-12-31"), c("saldo", true, "Saldo (puede ser negativo)", "1500.00"), c("moneda", false, "Solo GTQ", "GTQ")] },
  "NEUTRO-SALDOS-CONTABLES-1": { id: "NEUTRO-SALDOS-CONTABLES-1", titulo: "Saldos contables iniciales", destino: "REAL", dependeDe: ["NEUTRO-CUENTAS-1"], nota: "Un asiento BORRADOR por fecha de corte (no se contabiliza); debe cuadrar y las cuentas deben ser imputables.",
    campos: [c("cuenta", true, "Código de cuenta existente", "110101"), c("fecha_corte", true, "AAAA-MM-DD", "2026-12-31"), c("saldo_deudor", false, "Importe deudor", "1500.00"), c("saldo_acreedor", false, "Importe acreedor", "0")] },
  "NEUTRO-CHEQUES-PENDIENTES-1": { id: "NEUTRO-CHEQUES-PENDIENTES-1", titulo: "Cheques pendientes", destino: "PREPARADO", dependeDe: ["NEUTRO-CUENTAS-1", "NEUTRO-SALDOS-BANCARIOS-1"], nota: "La cuenta debe tener saldo bancario preparado en la entidad.",
    campos: [c("cuenta", true, "Cuenta bancaria", "110101"), c("numero", true, "Número de cheque", "1001"), c("fecha_emision", true, "AAAA-MM-DD", "2026-12-20"), c("monto", true, "Importe > 0", "250.00"),
      c("beneficiario", false, "Beneficiario", "Proveedor sintético"), c("estado", false, "NO_ENTREGADO o EMITIDO_NO_COBRADO (defecto)", "EMITIDO_NO_COBRADO")] },
  "NEUTRO-CXP-ABIERTOS-1": { id: "NEUTRO-CXP-ABIERTOS-1", titulo: "Documentos abiertos de CxP", destino: "PREPARADO", dependeDe: ["NEUTRO-PROVEEDORES-1"], nota: "El proveedor debe estar preparado. No contabiliza ni decide política de IVA/descuentos. Solo GTQ.",
    campos: [c("proveedor", true, "Código del proveedor preparado", "P001"), c("documento", true, "Número de documento", "F-100"), c("fecha", true, "AAAA-MM-DD", "2026-11-15"), c("vencimiento", false, "AAAA-MM-DD (≥ fecha)", "2026-12-15"),
      c("saldo", true, "Saldo abierto > 0", "800.00"), c("moneda", false, "Solo GTQ", "GTQ")] },
  "NEUTRO-CXC-ABIERTOS-1": { id: "NEUTRO-CXC-ABIERTOS-1", titulo: "Documentos abiertos de CxC", destino: "PREPARADO", dependeDe: ["NEUTRO-CLIENTES-1"], nota: "El cliente debe estar preparado (y promovido para promover el documento). Se promueve SOLO con el puerto propietario de CxC (MIL-ACEL-CXC-09): no crea facturas fiscales, no contabiliza y no es cartera operativa todavía. La identidad de migración es estable: CXCA:<cliente>|<documento>.",
    campos: [c("cliente", true, "Código del cliente preparado", "C001"), c("documento", true, "Número de documento", "F-200"), c("fecha", true, "AAAA-MM-DD", "2026-11-15"), c("vencimiento", true, "AAAA-MM-DD (≥ fecha); no se inventa un plazo", "2026-12-15"),
      c("saldo", true, "Saldo abierto > 0, máximo dos decimales", "500.00"), c("moneda", false, "Solo GTQ", "GTQ")] },
};
export const camposNeutros = (f: FormatoNeutro) => DEFINICIONES[f].campos;
export const columnasPlantilla = (f: FormatoNeutro) => DEFINICIONES[f].campos.map(x => x.nombre);
export const ejemploPlantilla = (f: FormatoNeutro) => DEFINICIONES[f].campos.map(x => x.ejemplo);
