/**
 * MIL-ACEL-CIERRE-07 P0-D / CIERRE-08 P0-B — Conciliaciones e incidentes que impiden un CIERRE ACREDITABLE (SOLO LECTURA, laboratorio). Opt-in (`cierreAcreditable`): no cambia el cierre ordinario.
 * Un resultado nulo o una configuración ausente NUNCA equivale a «conciliado». Cada área queda en exactamente uno de cinco estados:
 *   CONCILIADO · NO_APLICABLE (con evidencia de que no hay saldo ni movimientos) · CONFIGURACION_INCOMPLETA · DIFERENCIA_EXPLICADA (por movimientos en tránsito legítimamente acreditados) · INCIDENTE (diferencia real o evento sin su asiento).
 * Solo CONCILIADO, NO_APLICABLE y DIFERENCIA_EXPLICADA permiten cerrar; CONFIGURACION_INCOMPLETA e INCIDENTE fallan de forma segura. Residuo inexplicado: Q0 absoluto, sin tolerancias ni líneas base.
 * Reutiliza los lectores canónicos (cartera, proveedores, bancos, retenciones, fondos, operaciones); no crea auxiliares paralelos ni asientos.
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";
import { diferenciaCarteraMayor } from "@/lib/contabilidad/notas/diferencia-cartera-mayor";
import { bancosVsMayor, proveedoresVsMayor } from "@/lib/contabilidad/reportes/auxiliares-mayor";
import { canecasContabilizadasTx, fondosPendientesTx, mayorRolHastaTx, movimientosAdministrativosPosterioresTx, retencionesAsentadasTx } from "@/lib/contabilidad/cierre-agregados-lab";
import { esquemaObligatorio } from "@/lib/contabilidad/cierre-contable";

export type IncidenteCierre = { codigo: string; mensaje: string };
export type EstadoConciliacion = "CONCILIADO" | "NO_APLICABLE" | "CONFIGURACION_INCOMPLETA" | "DIFERENCIA_EXPLICADA" | "INCIDENTE";
export type Conciliacion = { area: string; estado: EstadoConciliacion; evidencia: Record<string, string | number | boolean | null>; detalle: string };
export type RangoCierre = { desde: string; hasta: string };
const RANGO_TOTAL: RangoCierre = { desde: "2000-01-01", hasta: "2099-12-31" };
const CERO = "0.00";
export const BLOQUEAN: EstadoConciliacion[] = ["CONFIGURACION_INCOMPLETA", "INCIDENTE"];
const CATEGORIAS_TRANSITO_LEGITIMO = new Set(["TRANSITOS_G04", "MOVIMIENTOS_G06_G08", "LIQUIDACIONES_DE_EGRESOS", "REVERSOS"]);

/** Lectura con la conexión del cierre si existe; si no, el lector canónico (B1 de consulta). */
const leer = <T,>(empresaId: number, ambito: AmbitoContable, conn: PoolConnection | undefined, fn: (c: PoolConnection) => Promise<T>) => conn ? fn(conn) : lector(empresaId, ambito, fn);
/**
 * CIERRE-10 P0-C: una tabla o columna OBLIGATORIA ausente en la instalación NO equivale a «sin movimientos»: bloquea la acreditación (409 ESQUEMA_ACREDITACION_INCOMPLETO).
 * Solo un perfil de pruebas explícitamente restringido (MIL_PERFIL_RESTRINGIDO_SIN_POLITICAS=SI) conserva la compatibilidad con esquemas reducidos.
 */
const sinTabla = <T,>(fn: () => Promise<T>, vacio: T, objeto = "tabla de acreditación"): Promise<T> => esquemaObligatorio(fn, vacio, objeto);

/** Cartera/Proveedores: sus lectores canónicos comparan el estado ACTUAL del auxiliar con el Mayor completo; si hay movimientos del rol posteriores al corte el saldo a la fecha NO es reconstruible: se bloquea y se documenta (no se inventa). */
const posteriorAlCorte = (empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn: PoolConnection | undefined, rol: string) => leer(empresaId, ambito, conn, async c => (await mayorRolHastaTx(c, empresaId, ambito.entidadId, rol, rg.hasta)).posterior + await movimientosAdministrativosPosterioresTx(c, empresaId, ambito.entidadId, rg.hasta, rol === "CLIENTES" ? "CARTERA" : "PROVEEDORES"));   // CIERRE-10: incluye movimientos administrativos sin asiento
const NO_RECONSTRUIBLE = (area: string, rol: string, hasta: string, n: number): Conciliacion => ({ area, estado: "CONFIGURACION_INCOMPLETA", evidencia: { corte: hasta, movimientosPosteriores: n, rol }, detalle: `SALDO_HISTORICO_NO_RECONSTRUIBLE: hay ${n} movimiento(s) del Mayor (${rol}) posteriores al ${hasta} y el lector canónico del auxiliar solo conserva su estado actual; no se acredita este alcance.` });

async function conciliacionCartera(empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn?: PoolConnection): Promise<Conciliacion> {
  const dc = await diferenciaCarteraMayor(empresaId, ambito);
  const ev = { auxiliar: dc.auxiliarCartera, mayor: dc.mayorClientes, diferencia: dc.diferencia, residuo: dc.residuoNoExplicado, facturasSinAsiento: dc.facturasSinAsiento.length, estadoLector: dc.estado };
  if (dc.estado === "SIN_CUENTA_CLIENTES") {
    const vacio = dc.auxiliarCartera === CERO && dc.facturasSinAsiento.length === 0 && dc.efectoNetoNotas === CERO;
    return vacio ? { area: "CARTERA", estado: "NO_APLICABLE", evidencia: ev, detalle: "Sin cuenta de Clientes y sin saldo, facturas ni notas de cartera: nada que conciliar." }
      : { area: "CARTERA", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay cartera, facturas o notas pero no una única cuenta del rol CLIENTES: no se puede conciliar." };
  }
  const postC = await posteriorAlCorte(empresaId, ambito, rg, conn, "CLIENTES"); if (postC > 0) return NO_RECONSTRUIBLE("CARTERA", "CLIENTES", rg.hasta, postC);
  if (dc.residuoNoExplicado !== CERO || dc.facturasSinAsiento.length) return { area: "CARTERA", estado: "INCIDENTE", evidencia: ev, detalle: `Residuo inexplicado ${dc.residuoNoExplicado} y/o ${dc.facturasSinAsiento.length} factura(s) sin su asiento.` };
  return { area: "CARTERA", estado: dc.estado === "CONCILIADO" ? "CONCILIADO" : "DIFERENCIA_EXPLICADA", evidencia: ev, detalle: "Cartera contra Mayor de Clientes sin residuo inexplicado." };
}

async function conciliacionProveedores(empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn?: PoolConnection): Promise<Conciliacion> {
  const pv = await proveedoresVsMayor(empresaId, ambito);
  const ev = { auxiliar: pv.auxiliarCxp, mayor: pv.mayorProveedores, diferencia: pv.diferencia, residuo: pv.residuoNoExplicado, facturasSinObligacion: pv.explicacion.facturasSinObligacion, pagosAdministrativosSinAsiento: pv.explicacion.pagosAdministrativosSinAsiento, desembolsosSinPagoCxp: pv.explicacion.desembolsosSinPagoCxp, devolucionesAnticipoSinAsientoOriginal: pv.explicacion.devolucionesAnticipoSinAsientoOriginal, alertas: pv.alertas.length, estadoLector: pv.estado };
  if (pv.estado === "SIN_CUENTA_PROVEEDORES") {
    const vacio = pv.auxiliarCxp === CERO && pv.pagos.pagos.length === 0 && pv.desembolsosSinPago.length === 0;
    return vacio ? { area: "PROVEEDORES", estado: "NO_APLICABLE", evidencia: ev, detalle: "Sin cuenta de Proveedores y sin saldo, pagos ni desembolsos a proveedor: nada que conciliar." }
      : { area: "PROVEEDORES", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay obligaciones, pagos o desembolsos pero no una única cuenta del rol PROVEEDORES." };
  }
  const postP = await posteriorAlCorte(empresaId, ambito, rg, conn, "PROVEEDORES"); if (postP > 0) return NO_RECONSTRUIBLE("PROVEEDORES", "PROVEEDORES", rg.hasta, postP);
  const real = pv.residuoNoExplicado !== CERO || pv.alertaIntegridad || pv.explicacion.facturasSinObligacion !== CERO || pv.explicacion.desembolsosSinPagoCxp !== CERO || pv.explicacion.devolucionesAnticipoSinAsientoOriginal !== CERO || pv.pagos.desembolsosSinAplicacion.length > 0;
  if (real) return { area: "PROVEEDORES", estado: "INCIDENTE", evidencia: ev, detalle: "Residuo inexplicado, pago sin asiento, factura sin obligación, desembolso sin aplicación en CxP o devolución de anticipo sin su asiento original." };
  return { area: "PROVEEDORES", estado: pv.estado === "CONCILIADO" ? "CONCILIADO" : "DIFERENCIA_EXPLICADA", evidencia: ev, detalle: "Proveedores contra Mayor sin residuo inexplicado ni incidentes de pagos." };
}

async function conciliacionBancos(empresaId: number, ambito: AmbitoContable, rg: RangoCierre): Promise<Conciliacion> {
  const bk = await bancosVsMayor(empresaId, ambito, rg);
  const ev = { desde: rg.desde, hasta: rg.hasta, auxiliar: bk.auxiliarNeto, mayor: bk.mayorNeto, diferencia: bk.diferencia, residuo: bk.residuoNoExplicado, auxiliarSinAsiento: bk.auxiliarSinAsiento, mayorSinLibro: bk.mayorSinLibroTotal, estadoLector: bk.estado };
  if (bk.estado === "SIN_CUENTAS_BANCOS") {
    const vacio = bk.porCuenta.length === 0 && bk.auxiliarNeto === CERO && bk.auxiliarSinAsiento === CERO;
    return vacio ? { area: "BANCOS", estado: "NO_APLICABLE", evidencia: ev, detalle: "Sin roles BANCOS/TRÁNSITO y sin movimientos de libro de bancos en el período." }
      : { area: "BANCOS", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay movimientos de libro de bancos pero faltan los roles BANCOS/TRANSITO_BANCARIO." };
  }
  if (bk.residuoNoExplicado !== CERO || bk.auxiliarSinAsiento !== CERO) return { area: "BANCOS", estado: "INCIDENTE", evidencia: ev, detalle: "Residuo inexplicado o movimientos del libro de bancos sin su asiento." };
  const ilegitimas = bk.mayorSinLibro.filter(x => !CATEGORIAS_TRANSITO_LEGITIMO.has(x.categoria));
  if (ilegitimas.length) return { area: "BANCOS", estado: "INCIDENTE", evidencia: { ...ev, categorias: ilegitimas.map(x => x.categoria).join(",") }, detalle: "Movimiento del Mayor de Bancos sin libro y sin origen de Tesorería acreditado (asiento manual u otro evento)." };
  return { area: "BANCOS", estado: bk.estado === "CONCILIADO" ? "CONCILIADO" : "DIFERENCIA_EXPLICADA", evidencia: ev, detalle: bk.estado === "CONCILIADO" ? "Libro de bancos igual al Mayor." : "Diferencia explicada solo por movimientos de Tesorería en tránsito, acreditados y reversos." };
}

export async function conciliacionRetenciones(empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn?: PoolConnection): Promise<Conciliacion> {
  return leer(empresaId, ambito, conn, async c => {
    const cb = await sinTabla(async () => (await c.query<RowDataPacket[]>("SELECT habilitada FROM cont_retc_contab_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]))[0], [] as RowDataPacket[], "cont_retc_contab_lab");
    const habilitada = Number(cb[0]?.habilitada ?? 0) === 1;
    const rt = await sinTabla(() => retencionesAsentadasTx(c, empresaId, ambito.entidadId, rg.hasta), { asentadasVigentes: CERO, cantidad: 0 }, "cont_retc_lab");
    const my = await mayorRolHastaTx(c, empresaId, ambito.entidadId, "RETENCIONES_PROVEEDOR_POR_PAGAR", rg.hasta, true);
    const mayor = my.configurada ? my.neto : CERO;
    const ev = { habilitada, corte: rg.hasta, mayor, asentadasVigentes: rt.asentadasVigentes, retencionesAsentadas: rt.cantidad, rolConfigurado: my.configurada };
    if (!my.configurada) return rt.cantidad === 0 && my.cuentas === 0 && !habilitada ? { area: "RETENCIONES", estado: "NO_APLICABLE", evidencia: ev, detalle: "Contabilización de retenciones deshabilitada, sin retenciones asentadas ni cuenta del rol." } : { area: "RETENCIONES", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay retenciones asentadas o la contabilización está habilitada, pero falta una única cuenta RETENCIONES_PROVEEDOR_POR_PAGAR." };
    if (mayor !== rt.asentadasVigentes) return { area: "RETENCIONES", estado: "INCIDENTE", evidencia: ev, detalle: "Retenciones asentadas vigentes a la fecha de corte distintas del saldo del Mayor de retenciones." };
    const vacio = mayor === CERO && rt.cantidad === 0 && my.movimientos === 0;
    return { area: "RETENCIONES", estado: vacio && !habilitada ? "NO_APLICABLE" : "CONCILIADO", evidencia: ev, detalle: vacio && !habilitada ? "Sin retenciones asentadas ni saldo." : "Retenciones asentadas vigentes a la fecha de corte iguales al Mayor." };
  });
}

export async function conciliacionFondos(empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn?: PoolConnection): Promise<Conciliacion> {
  return leer(empresaId, ambito, conn, async c => {
    const fl = await sinTabla(() => fondosPendientesTx(c, empresaId, ambito.entidadId, rg.hasta), { fondos: 0, pendientePorLiquidar: CERO, fondosConActividadPosterior: 0 }, "cont_fdl_lab / cont_fdl_hist_lab");
    const m = await mayorRolHastaTx(c, empresaId, ambito.entidadId, "FONDOS_POR_LIQUIDAR", rg.hasta);
    const ev = { corte: rg.hasta, fondos: fl.fondos, pendientePorLiquidar: fl.pendientePorLiquidar, mayor: m.neto, rolConfigurado: m.configurada, movimientosMayor: m.movimientos, fondosConActividadPosterior: fl.fondosConActividadPosterior };
    if (!m.configurada) return fl.fondos === 0 && m.cuentas === 0 ? { area: "FONDOS", estado: "NO_APLICABLE", evidencia: ev, detalle: "Sin fondos ni cuenta FONDOS_POR_LIQUIDAR." } : { area: "FONDOS", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay fondos o configuración ambigua del rol FONDOS_POR_LIQUIDAR." };
    if (fl.fondosConActividadPosterior > 0) return { area: "FONDOS", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "SALDO_HISTORICO_NO_RECONSTRUIBLE: hay fondos con actividad posterior a la fecha de corte y el registro de fondos solo conserva su estado actual; no se acredita este alcance." };
    if (m.neto !== fl.pendientePorLiquidar) return { area: "FONDOS", estado: "INCIDENTE", evidencia: ev, detalle: "Lo pendiente por liquidar de los fondos no coincide con el Mayor." };
    return { area: "FONDOS", estado: "CONCILIADO", evidencia: ev, detalle: "Fondos por liquidar iguales al Mayor." };
  });
}

export async function conciliacionInventario(empresaId: number, ambito: AmbitoContable, rg: RangoCierre, conn?: PoolConnection): Promise<Conciliacion> {
  return leer(empresaId, ambito, conn, async c => {
    const k = await sinTabla(() => canecasContabilizadasTx(c, empresaId, ambito.entidadId, rg.hasta), { recepciones: CERO, documentosRecepcion: 0, costo: CERO, documentosSalida: 0 }, "cont_op_atribuciones / canecas_capas_costo / canecas_salidas_fifo");
    const inv = await mayorRolHastaTx(c, empresaId, ambito.entidadId, "INVENTARIO_CANECAS", rg.hasta), cv = await mayorRolHastaTx(c, empresaId, ambito.entidadId, "COSTO_VENTAS_CANECAS", rg.hasta);
    const esperadoInv = (Math.round(Number(k.recepciones) * 100) - Math.round(Number(k.costo) * 100)) / 100;
    const ev = { corte: rg.hasta, recepcionesContabilizadas: k.recepciones, documentosRecepcion: k.documentosRecepcion, costoContabilizado: k.costo, documentosSalida: k.documentosSalida, mayorInventario: inv.neto, mayorCosto: cv.neto, rolInventario: inv.configurada, rolCosto: cv.configurada };
    if (!inv.configurada || !cv.configurada) return k.documentosRecepcion === 0 && k.documentosSalida === 0 && inv.movimientos === 0 && cv.movimientos === 0 ? { area: "INVENTARIO_COSTOS", estado: "NO_APLICABLE", evidencia: ev, detalle: "Sin documentos de canecas contabilizados ni movimientos en inventario/costo." } : { area: "INVENTARIO_COSTOS", estado: "CONFIGURACION_INCOMPLETA", evidencia: ev, detalle: "Hay canecas contabilizadas o movimientos en inventario/costo, pero falta una única cuenta INVENTARIO_CANECAS y/o COSTO_VENTAS_CANECAS." };
    if (Math.abs(Number(inv.neto) - esperadoInv) >= 0.005 || Math.abs(Number(cv.neto) - Number(k.costo)) >= 0.005) return { area: "INVENTARIO_COSTOS", estado: "INCIDENTE", evidencia: ev, detalle: "Inventario/costo del Mayor a la fecha de corte distinto de lo contabilizado por los documentos de canecas." };
    return { area: "INVENTARIO_COSTOS", estado: "CONCILIADO", evidencia: ev, detalle: "Inventario y costo del Mayor iguales a lo contabilizado por documentos (costo acreditado de capas/FIFO sintético; FIFO no es política aprobada)." };
  });
}

/** Estado de cada conciliación del alcance del período, sin colapsar «sin configuración» en «conciliado». */
export async function estadoConciliaciones(empresaId: number, ambito: AmbitoContable, rg: RangoCierre = RANGO_TOTAL, conn?: PoolConnection): Promise<Conciliacion[]> {
  return [await conciliacionCartera(empresaId, ambito, rg, conn), await conciliacionProveedores(empresaId, ambito, rg, conn), await conciliacionBancos(empresaId, ambito, rg), await conciliacionRetenciones(empresaId, ambito, rg, conn), await conciliacionFondos(empresaId, ambito, rg, conn), await conciliacionInventario(empresaId, ambito, rg, conn)];
}

export async function incidentesCierreAcreditable(empresaId: number, ambito: AmbitoContable, rg: RangoCierre = RANGO_TOTAL, conn?: PoolConnection): Promise<IncidenteCierre[]> {
  const out: IncidenteCierre[] = [];
  const conc = await estadoConciliaciones(empresaId, ambito, rg, conn);
  for (const x of conc) if (BLOQUEAN.includes(x.estado)) out.push({ codigo: `${x.area}_${x.estado}`, mensaje: `${x.area}: ${x.detalle}` });
  const car = await diferenciaCarteraMayor(empresaId, ambito);
  for (const f of car.facturasSinAsiento) {
    if (f.clase === "CERTIFICADA_SIN_ASIENTO") out.push({ codigo: "FACTURA_CERTIFICADA_SIN_ASIENTO", mensaje: `Factura ${f.facturaId} certificada SIN asiento (saldo ${f.saldo}).` });
    else out.push({ codigo: "FACTURA_PENDIENTE_CERTIFICACION", mensaje: `Factura ${f.facturaId} con certificación ${f.clase === "CERTIFICACION_RECHAZADA" ? "rechazada" : "pendiente"} sin resolver (saldo ${f.saldo}).` });
  }
  const pv = await proveedoresVsMayor(empresaId, ambito);
  for (const p of pv.pagos.pagos) {
    if (p.clase === "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION") out.push({ codigo: "PAGO_CXP_SIN_ASIENTO", mensaje: `Pago CxP ${p.pagoId} (Q${p.monto}) sin desembolso ni asiento.` });
    if (p.clase === "PAGO_VINCULADO_INCONSISTENTE") out.push({ codigo: "PAGO_CXP_INCONSISTENTE", mensaje: `Pago CxP ${p.pagoId} (Q${p.monto}) con desembolso vinculado inconsistente.` });
  }
  for (const d of pv.pagos.desembolsosSinAplicacion) out.push({ codigo: "DESEMBOLSO_SIN_APLICACION_CXP", mensaje: `Desembolso ${d.desembolsoId} (Q${d.monto}) a proveedor sin aplicación en CxP.` });
  if (pv.explicacion.devolucionesAnticipoSinAsientoOriginal !== CERO) out.push({ codigo: "ANTICIPO_DEVOLUCION_SIN_ASIENTO_ORIGINAL", mensaje: `Devoluciones de anticipo por Q${pv.explicacion.devolucionesAnticipoSinAsientoOriginal} sin asiento del anticipo original.` });
  const sinAsiento = await lector(empresaId, ambito, async c => { const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM cont_eventos WHERE empresa_id=? AND entidad_id=? AND asiento_id IS NULL", [empresaId, ambito.entidadId]); return Number(r[0].n); });
  if (sinAsiento > 0) out.push({ codigo: "EVENTO_SIN_ASIENTO", mensaje: `${sinAsiento} evento(s) financiero(s) sin su asiento requerido.` });
  return out;
}
