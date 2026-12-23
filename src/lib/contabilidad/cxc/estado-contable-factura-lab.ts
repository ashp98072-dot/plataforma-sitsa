/**
 * MIL-CONSOL-20 P0-A (LABORATORIO) — Estado CONTABLE de cada factura de venta: ÚNICA fuente de verdad para distinguir
 *   · PENDIENTE_CERTIFICACION     Emitida sin certificación FEL vigente ni asiento: exposición comercial, NO obligación contabilizada.
 *   · CERTIFICACION_RECHAZADA     Emitida cuya última certificación fue RECHAZADA: igual que la anterior, con causa visible.
 *   · CERTIFICADA_SIN_ASIENTO     Emitida y certificada pero sin asiento: DIFERENCIA PENDIENTE DE REGULARIZAR (acción explícita, nunca automática).
 *   · CONTABILIZADA               Emitida con su evento FACTURA_EMITIDA vigente: es la cartera contabilizada que debe conciliar con el Mayor.
 *   · REVERTIDA_VIGENTE           Emitida cuyo evento ya fue revertido (anomalía visible, no se oculta).
 *   · ANULADA_REVERTIDA / ANULADA_SIN_ASIENTO / ANULADA_SIN_REVERSO   Anuladas, según su efecto contable.
 *   · MONEDA_EXTRANJERA           Emitida en moneda distinta de GTQ: su acreditación (valor histórico, evento FACTURA_EXTRANJERA_LAB) y su compuerta de cobro son propias (E12); aquí solo se identifica.
 * Solo LECTURA y una GUARDA: no crea asientos, no recalcula, no elimina documentos y no fija una política de reconocimiento definitiva
 * (la aprueba Contabilidad). La guarda `validarFacturaLiquidable` impide que cobros, anticipos, notas o compensaciones liquiden un documento
 * que no es una obligación contabilizada cuando el motor opera en laboratorio.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";

export const CLASES_CONTABLES = [
  "CONTABILIZADA", "PENDIENTE_CERTIFICACION", "CERTIFICACION_RECHAZADA", "CERTIFICADA_SIN_ASIENTO", "REVERTIDA_VIGENTE",
  "ANULADA_REVERTIDA", "ANULADA_SIN_ASIENTO", "ANULADA_SIN_REVERSO", "MONEDA_EXTRANJERA",
] as const;
export type ClaseContableFactura = (typeof CLASES_CONTABLES)[number];

const certificada = `(SELECT COUNT(*) FROM fel_documentos d WHERE d.empresa_id=f.empresa_id AND d.factura_id=f.id AND d.tipo_documento='FACTURA' AND d.estado='CERTIFICADO' AND d.ambiente<>'PROD')`;
const rechazada = `(SELECT COUNT(*) FROM fel_documentos d WHERE d.empresa_id=f.empresa_id AND d.factura_id=f.id AND d.tipo_documento='FACTURA' AND d.estado='RECHAZADO')`;
const evento = `(SELECT ev.id FROM cont_eventos ev WHERE ev.empresa_id=f.empresa_id AND ev.entidad_id=f.entidad_id AND ev.factura_id=f.id AND ev.tipo_evento='FACTURA_EMITIDA' LIMIT 1)`;
const reverso = `(SELECT COUNT(*) FROM cont_eventos rv WHERE rv.empresa_id=f.empresa_id AND rv.entidad_id=f.entidad_id AND rv.tipo_evento='REVERSO' AND rv.reverso_de_id=${evento})`;

/** Expresión correlacionada con `fact_facturas f`: la clase contable. La MISMA para listados, guarda y conciliación. */
export const SQL_CLASE_CONTABLE = `(CASE
  WHEN f.estado_admin='Emitida' AND f.moneda<>'GTQ' THEN 'MONEDA_EXTRANJERA'
  WHEN f.estado_admin='Anulada' THEN (CASE WHEN ${evento} IS NULL THEN 'ANULADA_SIN_ASIENTO' WHEN ${reverso}>0 THEN 'ANULADA_REVERTIDA' ELSE 'ANULADA_SIN_REVERSO' END)
  WHEN ${evento} IS NOT NULL THEN (CASE WHEN ${reverso}>0 THEN 'REVERTIDA_VIGENTE' ELSE 'CONTABILIZADA' END)
  WHEN ${certificada}>0 THEN 'CERTIFICADA_SIN_ASIENTO'
  WHEN ${rechazada}>0 THEN 'CERTIFICACION_RECHAZADA'
  ELSE 'PENDIENTE_CERTIFICACION' END)`;

const esquemaPendiente = (e: unknown) => ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((e as { code?: string })?.code ?? "");
export type Consulta = (sql: string, params: unknown[]) => Promise<RowDataPacket[]>;

/** Clases de un lote de facturas de UNA empresa. Sin las tablas del motor/FEL (instalación sin laboratorio) devuelve vacío: «no determinado», nunca una clase inventada. */
export async function clasificarFacturasLote(consulta: Consulta, empresaId: number, ids: number[]): Promise<Map<number, ClaseContableFactura>> {
  const mapa = new Map<number, ClaseContableFactura>();
  if (!ids.length) return mapa;
  try {
    const filas = await consulta(`SELECT f.id, ${SQL_CLASE_CONTABLE} clase FROM fact_facturas f WHERE f.empresa_id=? AND f.id IN (${ids.map(() => "?").join(",")})`, [empresaId, ...ids]);
    for (const r of filas) mapa.set(Number(r.id), String(r.clase) as ClaseContableFactura);
  } catch (e) { if (!esquemaPendiente(e)) throw e; }
  return mapa;
}

export type ResultadoLiquidable = { ok: true } | { ok: false; codigo: "FACTURA_NO_CONTABILIZADA"; clase: ClaseContableFactura; mensaje: string } | { ok: false; codigo: "ESQUEMA_CONTABLE_INCOMPLETO"; clase: null; mensaje: string };
/**
 * MIL-ACEL-CIERRE-01 P0-A: bajo el perfil estricto una instalación sin las tablas del motor/FEL RECHAZA (falla cerrada); no se interpreta como «sin motor, todo permitido».
 * Única excepción: un perfil restringido identificado EXPLÍCITAMENTE por nombre exacto (instalaciones de prueba heredadas de CxC sin motor contable). No existe excepción general.
 */
export const PERFIL_RESTRINGIDO_CXC_LEGADO = "ci-cxc-legado-sin-motor";
const perfilRestringido = () => process.env.MIL_CXC_PERFIL_RESTRINGIDO_LAB === PERFIL_RESTRINGIDO_CXC_LEGADO;
const INCOMPLETO: ResultadoLiquidable = { ok: false, codigo: "ESQUEMA_CONTABLE_INCOMPLETO", clase: null, mensaje: "La instalación contable está incompleta (faltan tablas del motor o de FEL): se rechaza la operación por seguridad." };
const MENSAJE: Record<ClaseContableFactura, string> = {
  CONTABILIZADA: "", PENDIENTE_CERTIFICACION: "La factura está pendiente de certificación: no es una obligación contabilizada.",
  CERTIFICACION_RECHAZADA: "La certificación de la factura fue rechazada: no es una obligación contabilizada.",
  CERTIFICADA_SIN_ASIENTO: "La factura está certificada pero sin asiento: regularice su contabilización antes de liquidarla.", MONEDA_EXTRANJERA: "",
  REVERTIDA_VIGENTE: "El asiento de la factura está revertido.", ANULADA_REVERTIDA: "La factura está anulada.", ANULADA_SIN_ASIENTO: "La factura está anulada.", ANULADA_SIN_REVERSO: "La factura está anulada.",
};

/**
 * GUARDA transaccional (misma conexión que bloquea la factura): con el perfil activo y el motor en laboratorio, solo una factura CONTABILIZADA admite cobros, anticipos,
 * notas o compensaciones. Sin motor de laboratorio no aplica. Se ACTIVA con `MIL_CXC_EXIGIR_CONTABILIZADA_LAB=si` (perfil opt-in: por defecto los escritores conservan su comportamiento y la clase contable se informa igualmente en listados y conciliación).
 */
export async function validarFacturaLiquidable(c: PoolConnection, empresaId: number, entidadId: number, facturaId: number): Promise<ResultadoLiquidable> {
  if (process.env.MIL_CXC_EXIGIR_CONTABILIZADA_LAB !== "si") return { ok: true };   // perfil de laboratorio opt-in: las facturas migradas/legadas sin evento requieren una decisión de Contabilidad antes de activarlo por defecto
  try { await c.query("SELECT 1 FROM cont_motor_laboratorio LIMIT 0"); }
  catch (e) { if (esquemaPendiente(e)) return perfilRestringido() ? { ok: true } : INCOMPLETO; throw e; }
  if (!(await esLaboratorioTx(c))) return { ok: true };
  let clase: ClaseContableFactura | undefined;
  try {
    const [r] = await c.query<RowDataPacket[]>(`SELECT ${SQL_CLASE_CONTABLE} clase FROM fact_facturas f WHERE f.empresa_id=? AND f.entidad_id=? AND f.id=?`, [empresaId, entidadId, facturaId]);
    clase = r[0] ? (String(r[0].clase) as ClaseContableFactura) : undefined;
  } catch (e) { if (esquemaPendiente(e)) return perfilRestringido() ? { ok: true } : INCOMPLETO; throw e; }
  if (!clase || clase === "CONTABILIZADA" || clase === "MONEDA_EXTRANJERA") return { ok: true };   // inexistente: la existencia la rechaza el escritor con su propio error
  return { ok: false, codigo: "FACTURA_NO_CONTABILIZADA", clase, mensaje: MENSAJE[clase] };
}

