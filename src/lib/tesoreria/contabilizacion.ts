import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { contabilizarTx, reversarEventoTx, MotorContableError, MONEDA_LIBRO, esLaboratorioTx } from "@/lib/contabilidad/motor";
import { valorFuncionalAutorizadoTx } from "@/lib/contabilidad/diferencia-cambiaria";
import { AccesoContable } from "@/lib/contabilidad/ambito";
import { ErrorPeriodo } from "@/lib/contabilidad/periodos-contrato";
import { ErrorTes } from "./errores";
import { obtenerPoliticaTx } from "./politica";
import type { ActorTes, AmbitoTes } from "./nucleo";

/**
 * Adaptador de Tesorería hacia el motor contable (MIL-ACEL-04). Corre DENTRO de la transacción de Tesorería (conTxTes): operación económica + evento + asiento + auditoría
 * se confirman o deshacen juntos; no abre transacciones. Distingue cuatro hechos que NO se mezclan:
 *   - desembolso AUTORIZADO / entrega del cheque / pago informado: NO generan asiento;
 *   - EMITIDO (cheque o transferencia salió): evento TES_DESEMBOLSO_EMITIDO (origen TES_DESEMBOLSO#id)  → Dr PROVEEDORES / Cr TRANSITO_BANCARIO;
 *   - LIQUIDADO (el banco lo reflejó, conciliación): evento TES_DESEMBOLSO_LIQUIDADO (origen TES_CONCILIACION#id) → Dr TRANSITO_BANCARIO / Cr BANCOS;
 *   - anulación / conciliación deshecha: REVERSO vinculado del evento correspondiente.
 * Las reglas y cuentas son SINTÉTICAS en laboratorio; en modo PRODUCCION solo vale una regla APROBADA por Contabilidad (hoy no hay ninguna).
 * Política `contabilizacion` NULL = Tesorería no contabiliza (comportamiento previo).
 */
export const TIPO_EMITIDO = "TES_DESEMBOLSO_EMITIDO", TIPO_LIQUIDADO = "TES_DESEMBOLSO_LIQUIDADO";
export const REGLAS_TES_SINTETICAS = {
  [TIPO_EMITIDO]: [{ rol: "PROVEEDORES", lado: "DEBE" as const, concepto: "MONTO" }, { rol: "TRANSITO_BANCARIO", lado: "HABER" as const, concepto: "MONTO" }],
  [TIPO_LIQUIDADO]: [{ rol: "TRANSITO_BANCARIO", lado: "DEBE" as const, concepto: "MONTO" }, { rol: "BANCOS", lado: "HABER" as const, concepto: "MONTO" }],
};
/** Ingreso por devolución de proveedor (anticipo CxP): Dr BANCOS / Cr PROVEEDORES (sintético; la cuenta definitiva la aprueba Contabilidad). */
export const TIPO_INGRESO_DEVOLUCION = "TES_INGRESO_DEVOLUCION_CXP";
export const REGLA_INGRESO_SINTETICA = [{ rol: "BANCOS", lado: "DEBE" as const, concepto: "MONTO" }, { rol: "PROVEEDORES", lado: "HABER" as const, concepto: "MONTO" }];
export type ResultadoContTes = { eventoId: number; asientoId: number; reutilizado: boolean } | null;

/** El motor y el calendario hablan sus propios errores; aquí se traducen a los de Tesorería (sin filtrar detalles internos). */
function traducir(e: unknown): never {
  if (e instanceof MotorContableError) throw new ErrorTes(`Contabilización: ${e.message}`, e.status === 400 || e.status === 403 ? e.status : 409, `CONTAB_${e.codigo}`);
  if (e instanceof ErrorPeriodo) throw new ErrorTes(`Contabilización: ${e.message}`, 409, `CONTAB_${(e as { codigo?: string }).codigo ?? "PERIODO"}`);
  if (e instanceof AccesoContable) throw new ErrorTes(`Contabilización: ${e.message}`, 409, typeof (e as { codigo?: unknown }).codigo === "string" ? `CONTAB_${(e as unknown as { codigo: string }).codigo}` : "CONTAB_AMBITO");   // MIL-CONSOL-08: conserva el código de monedas (TASA_NO_ENCONTRADA, TASA_NO_AUTORIZADA…)
  const m = (e as { message?: string })?.message ?? "";
  if (e instanceof Error && e.constructor?.name === "AsientoInvalido") throw new ErrorTes(`Contabilización: ${m}`, 409, "CONTAB_ASIENTO_INVALIDO");
  if (e instanceof Error && e.constructor?.name === "EventoContableInvalido") throw new ErrorTes(`Contabilización: ${m}`, 409, "CONTAB_EVENTO_INVALIDO");
  if (e instanceof Error && e.constructor?.name === "ConfiguracionContableInvalida") throw new ErrorTes(`Contabilización: ${m}`, 409, "CONTAB_ROL_SIN_CUENTA");
  throw e;
}
export const ambitoC = (a: AmbitoTes, actor: ActorTes) => ({ entidadId: a.entidadId, usuarioId: actor.id, admin: false });
export async function usuario(c: PoolConnection, actor: ActorTes): Promise<string> {
  try { const [r] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [actor.id]); return String(r[0]?.username ?? `usuario-${actor.id}`); } catch { return `usuario-${actor.id}`; }
}
const dosDec = (m: string | number) => Number(m).toFixed(2);

export async function contabilizarDesembolso(c: PoolConnection, a: AmbitoTes, actor: ActorTes, h: { tipo: string; origen: { tipo: "TES_DESEMBOLSO" | "TES_CONCILIACION"; id: number }; fecha: string; moneda: string; monto: string | number }): Promise<ResultadoContTes> {
  const politica = await obtenerPoliticaTx(c, a);
  if (!politica.contabilizacion) return null;
  // B06 P0: el evento GENÉRICO de emisión (Dr PROVEEDORES) solo se acredita para un desembolso a un PROVEEDOR identificado de la empresa. Un beneficiario OTRO/EMPLEADO sin
  // origen vinculado NO tiene clasificación contable aprobada: se rechaza (la transacción de emisión completa se revierte) en lugar de cargarlo a Proveedores.
  if (h.tipo === TIPO_EMITIDO && h.origen.tipo === "TES_DESEMBOLSO") {
    const [d] = await c.query<RowDataPacket[]>("SELECT beneficiario_tipo, beneficiario_ref FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=?", [a.empresaId, a.entidadId, h.origen.id]);
    const ok = d.length > 0 && d[0].beneficiario_tipo === "PROVEEDOR" && d[0].beneficiario_ref != null;
    if (!ok) throw new ErrorTes("El desembolso no tiene clasificación contable acreditada (beneficiario PROVEEDOR identificado u origen vinculado). Contabilidad debe aprobar la regla para este tipo de beneficiario; no se contabiliza contra Proveedores por omisión.", 409, "DESEMBOLSO_SIN_CLASIFICACION_CONTABLE");
  }
  try {
    return await contabilizarTx(c, a.empresaId, await usuario(c, actor), ambitoC(a, actor), { tipo: h.tipo, origen: h.origen, fecha: h.fecha, moneda: h.moneda, importes: { MONTO: dosDec(h.monto) } }, { laboratorio: politica.contabilizacion === "LABORATORIO" });
  } catch (e) { return traducir(e); }
}

/** Revierte el evento del hecho si existe y aún no está revertido. Funciona aunque la política ya no contabilice (un evento previo no puede quedar huérfano). */
export async function reversarHecho(c: PoolConnection, a: AmbitoTes, actor: ActorTes, h: { tipo: string; origen: { tipo: string; id: number }; motivo: string; fecha?: string | null }): Promise<ResultadoContTes> {
  let ev: RowDataPacket[];
  try {
    [ev] = await c.query<RowDataPacket[]>("SELECT id, DATE_FORMAT(fecha_contable,'%Y-%m-%d') f FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND tipo_evento=? AND origen_tipo=? AND origen_id=? FOR UPDATE", [a.empresaId, a.entidadId, h.tipo, h.origen.tipo, h.origen.id]);
  } catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE" || (e as { code?: string }).code === "ER_BAD_FIELD_ERROR") return null; throw e; }
  if (!ev.length) return null;
  const hoy = new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10);
  const fecha = h.fecha ?? (hoy > ev[0].f ? hoy : ev[0].f);
  try { return { ...(await reversarEventoTx(c, a.empresaId, await usuario(c, actor), ambitoC(a, actor), { eventoId: Number(ev[0].id), fecha, motivo: h.motivo })) }; } catch (e) { return traducir(e); }
}

/** Evento TES_INGRESO_DEVOLUCION_CXP del ingreso (origen = la devolución de CxP). Idempotente: el motor reconoce el hecho ya contabilizado. */
export async function contabilizarIngreso(c: PoolConnection, a: AmbitoTes, actor: ActorTes, h: { tipoEvento?: string; origenTipo: string; origenId: number; fecha: string; moneda: string; monto: string }): Promise<ResultadoContTes> {
  const politica = await obtenerPoliticaTx(c, a);
  if (!politica.contabilizacion) return null;
  try {
    // MIL-CONSOL-08: el ingreso en moneda extranjera se VALORA a la tasa exacta y autorizada de su fecha (el motor sigue aceptando solo la funcional; sin tasa autorizada se rechaza).
    let moneda = h.moneda, monto = dosDec(h.monto);
    // ALCANCE (MIL-CONSOL-08): solo el cobro de facturas de clientes (CXC_COBRO / TES_INGRESO_COBRO_CXC), con política LABORATORIO y guarda efectiva de laboratorio. Anticipos de clientes, devoluciones de proveedores y
    // cualquier otro origen conservan su comportamiento anterior (el motor rechaza la moneda extranjera) aunque la entidad tenga tasas configuradas.
    const valorable = h.origenTipo === "CXC_COBRO" && h.tipoEvento === "TES_INGRESO_COBRO_CXC" && politica.contabilizacion === "LABORATORIO" && await esLaboratorioTx(c);
    if (moneda !== MONEDA_LIBRO && valorable) {
      // Sin configuración monetaria (moneda funcional / regla de diferencia) NO se valora: el motor conserva su rechazo seguro MONEDA_NO_SOPORTADA. Con configuración pero sin tasa autorizada se rechaza con el código de la tasa.
      try { const v = await valorFuncionalAutorizadoTx(c, a.empresaId, ambitoC(a, actor), { monto, moneda, fecha: h.fecha }); moneda = v.monedaFuncional; monto = v.valor; }
      catch (x) { if ((x as { errno?: number }).errno === 1146) { /* esquema de monedas no instalado: sin configuración */ } else if (!(x instanceof AccesoContable) || !["REGLA_NO_DEFINIDA", "CONFIG_FALTANTE", "MONEDAS_IGUALES"].includes(String((x as { codigo?: string }).codigo))) throw x; }
    }
    return await contabilizarTx(c, a.empresaId, await usuario(c, actor), ambitoC(a, actor), { tipo: h.tipoEvento ?? TIPO_INGRESO_DEVOLUCION, origen: { tipo: h.origenTipo, id: h.origenId }, fecha: h.fecha, moneda, importes: { MONTO: monto } }, { laboratorio: politica.contabilizacion === "LABORATORIO" });
  } catch (e) { return traducir(e); }
}
