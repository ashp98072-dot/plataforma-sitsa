/**
 * MIL-CONSOL-02 Bloque B — Reporte de ANTICIPOS DE CLIENTES (SOLO LECTURA): por anticipo y por cliente muestra lo anticipado, lo aplicado a facturas
 * (sin las aplicaciones reversadas), el saldo disponible y la trazabilidad (anticipo → aplicaciones → facturas), y lo concilia contra el saldo
 * ACREEDOR del Mayor en la cuenta con rol ANTICIPOS. La diferencia se muestra tal cual: no se ajusta ni se oculta. Exige consulta fiscal B1; aislado por entidad.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";

/** Tratamiento de cada devolución según la evidencia persistida (UAT-03 P0-01): RESERVA no toca el Mayor; EMITIDA y LIQUIDADA sí (UNA sola vez, en la emisión); SIN_EVIDENCIA = estado EMITIDA/LIQUIDADA sin asiento de emisión vigente; SIN_EFECTO = cancelada, revertida o emisión reversada. */
export type TratamientoDevolucion = "RESERVA" | "EMITIDA" | "LIQUIDADA" | "SIN_EVIDENCIA" | "SIN_EFECTO";
export type DevolucionFila = { devolucionId: number; estado: string; fecha: string; monto: string; tratamiento: TratamientoDevolucion; desembolsoId: number | null; estadoDesembolso: string | null; eventoEmisionId: number | null; asientoEmisionId: number | null };
export type AnticipoFila = { anticipoId: number; clienteId: number; cliente: string | null; fecha: string; referencia: string; moneda: string; anticipado: string; aplicado: string;
  /** Aplicaciones a documentos MIGRADOS vigentes (también debitan Anticipos en el Mayor). */ aplicadoMigrado: string;
  /** Reservas administrativas pendientes de emisión: reducen lo disponible, NO el Mayor. */ reservadoPendiente: string;
  /** Devoluciones emitidas (desembolso emitido, aún no liquidado en banco) y liquidadas: ambas debitaron Anticipos en la EMISIÓN; la liquidación no vuelve a descontar. */ devueltoEmitido: string; devueltoLiquidado: string; devolucionesSinEvidencia: string;
  /** Saldo CONTABLE = anticipado − aplicado − migrado − devuelto (lo que debe coincidir con el Mayor). */ saldo: string;
  /** Saldo disponible OPERATIVO = saldo contable − reservas pendientes − devoluciones sin evidencia (conservador). */ disponibleOperativo: string;
  aplicaciones: { aplicacionId: number; facturaId: number; fecha: string; monto: string }[]; devoluciones: DevolucionFila[] };
export type ClienteAnticipos = { clienteId: number; cliente: string | null; moneda: string; anticipado: string; aplicado: string; saldo: string; devuelto: string; disponibleOperativo: string };
export type ReporteAnticipos = { corte: string | null; filas: AnticipoFila[]; porCliente: ClienteAnticipos[]; auxiliarSaldo: string; alertas: string[]; mayorAnticipos: string | null; diferencia: string | null;
  estado: "CONCILIADO" | "DIFERENCIA" | "SIN_EVIDENCIA_CONTABLE" | "SIN_CUENTA_ANTICIPOS" | "SOLO_GTQ_CONCILIABLE"; aviso: string };
const d = (v: unknown) => new Decimal(String(v ?? 0));

/** Clasificación de una devolución AL CORTE a partir de evidencia persistida (puro, probado sin base). Sin evidencia de asiento, una devolución EMITIDA/LIQUIDADA NO se da por descontada.
 *  `historial` (transiciones con fecha) permite reconstruir reservas canceladas; `conciliaciones` (conciliado/deshecho) permite saber si estaba liquidada al corte. Sin historial NO se reconstruye: devuelve `reconstruible:false`. */
export type EntradaClasificacion = { estado: string; fecha: string; tieneEvento: boolean; asientoFecha: string | null; reversoFecha: string | null; conciliaciones: { desde: string; hasta: string | null }[]; historial: { estado: string; fecha: string }[] | null };
export function clasificarDevolucionDetalle(x: EntradaClasificacion, hasta?: string): { tratamiento: TratamientoDevolucion; reconstruible: boolean } {
  const alCorte = (f: string | null) => f != null && (!hasta || f <= hasta);
  const emitida = x.tieneEvento && alCorte(x.asientoFecha), reversada = alCorte(x.reversoFecha);
  const liquidada = x.conciliaciones.some(k => alCorte(k.desde) && (k.hasta == null || (hasta != null && k.hasta > hasta)));
  if (emitida && !reversada) return { tratamiento: liquidada ? "LIQUIDADA" : "EMITIDA", reconstruible: true };
  if (emitida && reversada) return { tratamiento: "SIN_EFECTO", reconstruible: true };
  if (x.historial && x.historial.length) {   // estado AL CORTE según la última transición registrada hasta el corte
    const hs = x.historial.filter(h => alCorte(h.fecha)), ult = hs[hs.length - 1];
    if (!ult) return { tratamiento: "SIN_EFECTO", reconstruible: true };   // aún no existía
    if (ult.estado === "CANCELADA" || ult.estado === "REVERTIDA") return { tratamiento: "SIN_EFECTO", reconstruible: true };
    if (ult.estado === "EMITIDA" || ult.estado === "LIQUIDADA") return { tratamiento: "SIN_EVIDENCIA", reconstruible: true };
    return { tratamiento: "RESERVA", reconstruible: true };
  }
  if (x.tieneEvento && x.asientoFecha != null && hasta && x.asientoFecha > hasta && x.fecha <= hasta) return { tratamiento: "RESERVA", reconstruible: false };
  if (x.estado === "RESERVADA" && alCorte(x.fecha)) return { tratamiento: "RESERVA", reconstruible: !hasta };
  if ((x.estado === "EMITIDA" || x.estado === "LIQUIDADA") && alCorte(x.fecha)) return { tratamiento: "SIN_EVIDENCIA", reconstruible: true };
  return { tratamiento: "SIN_EFECTO", reconstruible: !hasta || !["CANCELADA", "REVERTIDA"].includes(x.estado) };
}
export const clasificarDevolucion = (x: EntradaClasificacion, hasta?: string): TratamientoDevolucion => clasificarDevolucionDetalle(x, hasta).tratamiento;
export const reporteAnticipos = (empresaId: number, ambito: AmbitoContable, filtros: { hasta?: string; clienteId?: number } = {}): Promise<ReporteAnticipos> => lector(empresaId, ambito, async c => {
  const { hasta, clienteId } = filtros;
  if (hasta && !(/^\d{4}-\d{2}-\d{2}$/.test(hasta) && new Date(`${hasta}T00:00:00Z`).toISOString().slice(0, 10) === hasta)) throw new AccesoContable("Fecha de corte inválida.", 400);
  const e = ambito.entidadId;
  const [an] = await c.query<RowDataPacket[]>(
    `SELECT a.id, a.cliente_id, cl.nombre cliente, DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha, a.referencia, a.moneda moneda, a.monto
       FROM fact_anticipo_lab a LEFT JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id
      WHERE a.empresa_id=? AND a.entidad_id=? AND (? IS NULL OR a.fecha<=?) AND (? IS NULL OR a.cliente_id=?)
        AND NOT EXISTS (SELECT 1 FROM tes_ingresos_lab i WHERE i.empresa_id=a.empresa_id AND i.entidad_id=a.entidad_id AND i.origen_tipo='CXC_ANTICIPO_CLIENTE' AND i.origen_id=a.id AND i.estado='REVERTIDO'
          AND (? IS NULL OR COALESCE((SELECT DATE_FORMAT(ar.fecha,'%Y-%m-%d') FROM cont_eventos er JOIN cont_asientos ar ON ar.empresa_id=er.empresa_id AND ar.entidad_id=er.entidad_id AND ar.id=er.asiento_id AND ar.estado='Registrado'
                                         WHERE er.empresa_id=i.empresa_id AND er.entidad_id=i.entidad_id AND er.id=i.evento_reverso_id), DATE_FORMAT(i.revertido_en,'%Y-%m-%d')) <= ?)) ORDER BY a.fecha, a.id`,
    [empresaId, e, hasta ?? null, hasta ?? null, clienteId ?? null, clienteId ?? null, hasta ?? null, hasta ?? null]);   // el anticipo deja de existir solo desde la FECHA CONTABLE de la reversión del ingreso (asiento de reverso; si no hay, la fecha de reversión registrada)
  // Aplicación vigente al corte: no reversada, o reversada DESPUÉS del corte (evidencia: reversado_en).
  const [ap] = await c.query<RowDataPacket[]>(
    `SELECT id, anticipo_id, factura_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, monto FROM fact_anticipo_aplicacion_lab
      WHERE empresa_id=? AND entidad_id=? AND (reversado_en IS NULL OR (? IS NOT NULL AND DATE(reversado_en)>?)) AND (? IS NULL OR fecha<=?) ORDER BY fecha, id`, [empresaId, e, hasta ?? null, hasta ?? null, hasta ?? null, hasta ?? null]);
  const sinTabla = (x: unknown) => { if ((x as { code?: string })?.code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]] as const; throw x; };
  const [mig] = await c.query<RowDataPacket[]>(
    `SELECT anticipo_id, SUM(monto) t FROM cxc_abierto_anticipo_lab WHERE empresa_id=? AND entidad_id=? AND (reversado_en IS NULL OR (? IS NOT NULL AND DATE(reversado_en)>?)) AND (? IS NULL OR fecha<=?) GROUP BY anticipo_id`,
    [empresaId, e, hasta ?? null, hasta ?? null, hasta ?? null, hasta ?? null]).catch(sinTabla);
  // Devoluciones con SU evidencia persistida: vínculo desembolso↔origen, evento de emisión (TES_DESEMBOLSO_DEVOLUCION_CLIENTE) con asiento Registrado y su posible reverso.
  const [dv] = await c.query<RowDataPacket[]>(
    `SELECT d.id, d.anticipo_id, d.estado, d.monto, DATE_FORMAT(d.fecha,'%Y-%m-%d') fecha, o.desembolso_id, ds.estado ds_estado, ev.id evento_id, ev.asiento_id, DATE_FORMAT(ae.fecha,'%Y-%m-%d') asiento_fecha,
            rv.id reverso_id, DATE_FORMAT(ar.fecha,'%Y-%m-%d') reverso_fecha
       FROM fact_anticipo_devolucion_lab d
       LEFT JOIN tes_desembolso_origen_lab o ON o.empresa_id=d.empresa_id AND o.entidad_id=d.entidad_id AND o.origen_tipo='CXC_DEVOLUCION_ANTICIPO' AND o.origen_id=d.id
       LEFT JOIN tes_desembolsos ds ON ds.empresa_id=o.empresa_id AND ds.entidad_id=o.entidad_id AND ds.id=o.desembolso_id
       LEFT JOIN cont_eventos ev ON ev.empresa_id=o.empresa_id AND ev.entidad_id=o.entidad_id AND ev.tipo_evento='TES_DESEMBOLSO_DEVOLUCION_CLIENTE' AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=o.desembolso_id AND ev.reverso_de_id IS NULL
       LEFT JOIN cont_asientos ae ON ae.empresa_id=ev.empresa_id AND ae.entidad_id=ev.entidad_id AND ae.id=ev.asiento_id AND ae.estado='Registrado'
       LEFT JOIN cont_eventos rv ON rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id
       LEFT JOIN cont_asientos ar ON ar.empresa_id=rv.empresa_id AND ar.entidad_id=rv.entidad_id AND ar.id=rv.asiento_id AND ar.estado='Registrado'
      WHERE d.empresa_id=? AND d.entidad_id=? ORDER BY d.id`, [empresaId, e]).catch(sinTabla);
  // Conciliaciones (vigentes y deshechas) con sus fechas: permiten saber si la devolución estaba liquidada AL CORTE aunque hoy la conciliación esté deshecha.
  const [cn] = await c.query<RowDataPacket[]>("SELECT desembolso_id, DATE_FORMAT(conciliado_en,'%Y-%m-%d') d, DATE_FORMAT(deshecho_en,'%Y-%m-%d') h FROM tes_conciliaciones WHERE empresa_id=? AND entidad_id=? ORDER BY id", [empresaId, e]).catch(sinTabla);
  const [hs] = await c.query<RowDataPacket[]>("SELECT devolucion_id, estado, DATE_FORMAT(creado_en,'%Y-%m-%d') f FROM fact_anticipo_devolucion_historial_lab WHERE empresa_id=? AND entidad_id=? ORDER BY devolucion_id, version, id", [empresaId, e]).catch(sinTabla);
  const alertas: string[] = [], limitaciones = new Set<string>();
  for (const a of an) if (a.moneda == null) alertas.push(`El anticipo #${a.id} no tiene moneda registrada: se muestra como SIN_MONEDA, no se convierte a GTQ y no entra en el auxiliar en GTQ.`);
  const filas: AnticipoFila[] = an.map(a => {
    const aplicaciones = ap.filter(x => Number(x.anticipo_id) === Number(a.id)).map(x => ({ aplicacionId: Number(x.id), facturaId: Number(x.factura_id), fecha: String(x.fecha), monto: d(x.monto).toFixed(2) }));
    const aplicado = aplicaciones.reduce((t, x) => t.plus(x.monto), new Decimal(0));
    const migrado = d(mig.find(x => Number(x.anticipo_id) === Number(a.id))?.t);
    let reservado = new Decimal(0), emitido = new Decimal(0), liquidado = new Decimal(0), sinEv = new Decimal(0);
    const devoluciones: DevolucionFila[] = dv.filter(x => Number(x.anticipo_id) === Number(a.id)).map(x => {
      const monto = d(x.monto), hist = hs.filter(h => Number(h.devolucion_id) === Number(x.id)).map(h => ({ estado: String(h.estado), fecha: String(h.f) }));
      const { tratamiento: t, reconstruible } = clasificarDevolucionDetalle({ estado: String(x.estado), fecha: String(x.fecha), tieneEvento: x.evento_id != null, asientoFecha: x.asiento_fecha ?? null, reversoFecha: x.reverso_id != null ? (x.reverso_fecha ?? null) : null,
        conciliaciones: cn.filter(k => Number(k.desembolso_id) === Number(x.desembolso_id)).map(k => ({ desde: String(k.d), hasta: k.h == null ? null : String(k.h) })), historial: hist.length ? hist : null }, hasta);
      if (!reconstruible) limitaciones.add(`La devolución #${x.id} no tiene historial de transiciones suficiente: su estado a la fecha de corte ${hasta} NO es reconstruible con certeza (clasificada ${t}); no es información definitiva.`);
      if (t === "RESERVA") reservado = reservado.plus(monto); else if (t === "EMITIDA") emitido = emitido.plus(monto); else if (t === "LIQUIDADA") liquidado = liquidado.plus(monto); else if (t === "SIN_EVIDENCIA") sinEv = sinEv.plus(monto);
      if (t === "SIN_EVIDENCIA") alertas.push(`La devolución #${x.id} figura ${x.estado} pero no tiene asiento de emisión vigente (evento TES_DESEMBOLSO_DEVOLUCION_CLIENTE): no se descuenta del saldo contable y se muestra aparte.`);
      return { devolucionId: Number(x.id), estado: String(x.estado), fecha: String(x.fecha), monto: monto.toFixed(2), tratamiento: t, desembolsoId: x.desembolso_id == null ? null : Number(x.desembolso_id), estadoDesembolso: x.ds_estado == null ? null : String(x.ds_estado), eventoEmisionId: x.evento_id == null ? null : Number(x.evento_id), asientoEmisionId: x.asiento_id == null ? null : Number(x.asiento_id) };
    });
    const contable = d(a.monto).minus(aplicado).minus(migrado).minus(emitido).minus(liquidado);
    return { anticipoId: Number(a.id), clienteId: Number(a.cliente_id), cliente: a.cliente == null ? null : String(a.cliente), fecha: String(a.fecha), referencia: String(a.referencia), moneda: a.moneda == null ? "SIN_MONEDA" : String(a.moneda),
      anticipado: d(a.monto).toFixed(2), aplicado: aplicado.toFixed(2), aplicadoMigrado: migrado.toFixed(2), reservadoPendiente: reservado.toFixed(2), devueltoEmitido: emitido.toFixed(2), devueltoLiquidado: liquidado.toFixed(2), devolucionesSinEvidencia: sinEv.toFixed(2),
      saldo: contable.toFixed(2), disponibleOperativo: contable.minus(reservado).minus(sinEv).toFixed(2), aplicaciones, devoluciones };
  });
  alertas.push(...limitaciones);
  const mapa = new Map<string, ClienteAnticipos>();   // por cliente Y moneda: no se mezclan monedas
  for (const f of filas) { const k = `${f.clienteId}|${f.moneda}`, x = mapa.get(k) ?? { clienteId: f.clienteId, cliente: f.cliente, moneda: f.moneda, anticipado: "0.00", aplicado: "0.00", saldo: "0.00", devuelto: "0.00", disponibleOperativo: "0.00" };
    mapa.set(k, { ...x, anticipado: d(x.anticipado).plus(f.anticipado).toFixed(2), aplicado: d(x.aplicado).plus(f.aplicado).plus(f.aplicadoMigrado).toFixed(2), saldo: d(x.saldo).plus(f.saldo).toFixed(2),
      devuelto: d(x.devuelto).plus(f.devueltoEmitido).plus(f.devueltoLiquidado).toFixed(2), disponibleOperativo: d(x.disponibleOperativo).plus(f.disponibleOperativo).toFixed(2) }); }
  const gtq = filas.filter(f => f.moneda === "GTQ"), auxiliar = gtq.reduce((t, f) => t.plus(f.saldo), new Decimal(0));
  const aviso = "Saldo contable = anticipado − aplicado a facturas − aplicado a documentos migrados − devoluciones EMITIDAS/LIQUIDADAS (descontadas UNA vez, en la emisión; la liquidación bancaria no vuelve a reducir Anticipos). Las reservas pendientes solo reducen lo disponible, no el Mayor. Solo concilia contra el Mayor en GTQ y sin filtro de cliente; cualquier diferencia se muestra tal cual y NO se ajusta. Con corte, la evidencia es la fecha del asiento de emisión/reverso y la de reversión registrada.";
  const base = { corte: hasta ?? null, filas, porCliente: [...mapa.values()], auxiliarSaldo: auxiliar.toFixed(2), alertas, aviso };
  if (clienteId) return { ...base, mayorAnticipos: null, diferencia: null, estado: "SOLO_GTQ_CONCILIABLE" };
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='ANTICIPOS' AND activa=1", [empresaId, e]);
  if (cta.length !== 1) return { ...base, mayorAnticipos: null, diferencia: null, estado: "SIN_CUENTA_ANTICIPOS" };
  const [m] = await c.query<RowDataPacket[]>(
    "SELECT COALESCE(SUM(d.haber-d.debe),0) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id AND a.estado='Registrado' WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND (? IS NULL OR a.fecha<=?)",
    [empresaId, e, Number(cta[0].cuenta_id), hasta ?? null, hasta ?? null]);
  const mayor = d(m[0].s), dif = auxiliar.minus(mayor);
  return { ...base, mayorAnticipos: mayor.toFixed(2), diferencia: dif.toFixed(2), estado: !dif.isZero() ? "DIFERENCIA" : filas.some(f => f.devolucionesSinEvidencia !== "0.00") ? "SIN_EVIDENCIA_CONTABLE" : "CONCILIADO" };   // una devolución sin asiento no puede cerrar como CONCILIADO
});

const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvReporteAnticipos = (r: ReporteAnticipos) => ["# Anticipos de clientes (laboratorio)", `# Corte: ${r.corte ?? "hoy"} · estado: ${r.estado}`,
  "anticipo,cliente_id,cliente,fecha,referencia,moneda,anticipado,aplicado_facturas,aplicado_migrados,reservado_pendiente,devuelto_emitido,devuelto_liquidado,devoluciones_sin_evidencia,saldo_contable,disponible_operativo",
  ...r.filas.map(f => [f.anticipoId, f.clienteId, f.cliente ?? "", f.fecha, f.referencia, f.moneda, f.anticipado, f.aplicado, f.aplicadoMigrado, f.reservadoPendiente, f.devueltoEmitido, f.devueltoLiquidado, f.devolucionesSinEvidencia, f.saldo, f.disponibleOperativo].map(v => celda(String(v))).join(",")),
  "# devoluciones: anticipo,devolucion,estado,tratamiento,monto,desembolso,evento_emision,asiento_emision",
  ...r.filas.flatMap(f => f.devoluciones.map(x => [f.anticipoId, x.devolucionId, x.estado, x.tratamiento, x.monto, x.desembolsoId ?? "", x.eventoEmisionId ?? "", x.asientoEmisionId ?? ""].map(v => celda(String(v))).join(","))),
  ...r.alertas.map(a => `# ALERTA: ${a.replace(/[\r\n]+/g, " ")}`),
  `AUXILIAR GTQ,,,,,,,,,,,,,${r.auxiliarSaldo}`, `MAYOR ANTICIPOS,,,,,,,,,,,,,${r.mayorAnticipos ?? ""}`, `DIFERENCIA,,,,,,,,,,,,,${r.diferencia ?? ""}`].join("\n");
