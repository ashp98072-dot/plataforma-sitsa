/**
 * MIL-CONSOL-03 F (B08) — AUXILIARES vs MAYOR (SOLO LECTURA, B1 consulta, aislado por empresa y entidad). No ajusta ni oculta nada: toda diferencia se muestra con su explicación y el RESIDUO.
 *  - proveedoresVsMayor: auxiliar de CxP (la MISMA antigüedad de saldos de CxP, sin cálculo paralelo) vs saldo ACREEDOR del Mayor en el rol PROVEEDORES. Explica la diferencia con (1) facturas con saldo SIN obligación contabilizada
 *    y (2) desembolsos emitidos/liquidados a proveedores SIN pago de CxP vinculado (bajan el Mayor pero no el auxiliar; son los «cheques sin origen acreditado» de H11). El resto es residuo.
 *  - bancosVsMayor: libro de bancos (auxiliar bancario de Tesorería, por cuenta) vs movimiento del Mayor en los roles BANCOS + TRANSITO_BANCARIO del período. Separa lo que el libro respalda con asiento, lo que el libro no tiene
 *    asiento (auxiliar sin Mayor) y lo que el Mayor tiene sin libro (tránsitos G04, movimientos G06/G08, liquidaciones, otros), con trazabilidad al asiento. El resto es residuo.
 * Reportes de laboratorio: la política contable definitiva sigue pendiente.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";
import { listarAntiguedadCxp } from "@/lib/contabilidad/cxp/antiguedad";
import { clasificarPagosCxpTx, type ClasificacionPagosCxp } from "@/lib/contabilidad/cxp/pagos-clasificacion-lab";
import { libroBancos } from "@/lib/tesoreria/libro-bancos";

const d = (v: unknown) => new Decimal(String(v ?? 0));
const fechaOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export type ProveedorAux = { proveedorId: number; proveedor: string; facturas: number; saldo: string; saldoSinObligacion: string };
export type FacturaAux = { facturaId: number; proveedorId: number; documento: string; saldo: string; obligacionAsientoId: number | null };
/** `efectoMayor` = débito REAL del desembolso sobre el rol PROVEEDORES en su asiento Registrado (lo único que baja el Mayor); sin asiento vale 0 y el desembolso NO explica diferencia alguna (es un incidente que se muestra aparte). */
export type DesembolsoSinPago = { desembolsoId: number; voucher: string | null; proveedor: string; monto: string; asientoId: number | null; efectoMayor: string; clase: "CON_ASIENTO" | "SIN_ASIENTO" | "ASIENTO_DISTINTO_DEL_IMPORTE" };
export const FORMULA_PROVEEDORES_MAYOR = "diferencia = auxiliar CxP − Mayor Proveedores; residuo = diferencia − facturas sin obligación − desembolsos sin pago CxP (efecto real en el Mayor) + pagos administrativos sin asiento + devoluciones de anticipo sin asiento original";
/** UAT-01 — la aritmética del reporte, pura y verificable: nada se ajusta; cualquier diferencia que no sea un componente queda en el residuo. */
export function conciliarProveedoresMayor(i: { auxiliar: Decimal.Value; mayor: Decimal.Value; facturasSinObligacion: Decimal.Value; desembolsosSinPagoEfecto: Decimal.Value; pagosAdministrativos: Decimal.Value; devolucionesAnticipo: Decimal.Value }) {
  const dif = d(i.auxiliar).minus(d(i.mayor));
  const residuo = dif.minus(d(i.facturasSinObligacion)).minus(d(i.desembolsosSinPagoEfecto)).plus(d(i.pagosAdministrativos)).plus(d(i.devolucionesAnticipo));
  return { diferencia: dif, residuo };
}
export type ReporteProveedoresMayor = { empresaId: number; entidadId: number; moneda: "GTQ"; auxiliarCxp: string; mayorProveedores: string | null; diferencia: string | null;
  /** UAT-01: TODOS los componentes que explican la diferencia (cada uno con su signo en `formula`) más los que se muestran sin explicar nada (`desembolsosSinPagoSinAsiento`, `pagosVinculadosInconsistentes`). */
  explicacion: { facturasSinObligacion: string; desembolsosSinPagoCxp: string; pagosAdministrativosSinAsiento: string; devolucionesAnticipoSinAsientoOriginal: string; desembolsosSinPagoSinAsiento: string; pagosVinculadosInconsistentes: string };
  /** UAT-01: la fórmula aplicada, en texto, para que quien lee la pantalla o el CSV pueda reproducir el residuo. */
  formula: string;
  /** CIERRE-07 P0-B: clasificación persistida de los pagos de CxP; un pago administrativo sin asiento se EXPLICA pero es un incidente de integridad (nunca «sano»). */
  pagos: ClasificacionPagosCxp; alertaIntegridad: boolean; alertas: string[]; residuoNoExplicado: string | null; estado: "CONCILIADO" | "DIFERENCIA_EXPLICADA" | "RESIDUO_NO_EXPLICADO" | "SIN_CUENTA_PROVEEDORES";
  porProveedor: ProveedorAux[]; facturas: FacturaAux[]; desembolsosSinPago: DesembolsoSinPago[]; aviso: string };

export const proveedoresVsMayor = (empresaId: number, ambito: AmbitoContable): Promise<ReporteProveedoresMayor> => lector(empresaId, ambito, async c => {
  const e = ambito.entidadId;
  const filas: Awaited<ReturnType<typeof listarAntiguedadCxp>>["filas"] = [];
  for (let page = 1; page < 200; page++) { const r = await listarAntiguedadCxp(empresaId, e, { moneda: "GTQ", page, pageSize: 500 }); filas.push(...r.filas); if (!r.filas.length || filas.length >= r.totalReal) break; }
  const [ob] = await c.query<RowDataPacket[]>("SELECT ev.origen_id factura_id, ev.asiento_id FROM cont_eventos ev WHERE ev.empresa_id=? AND ev.entidad_id=? AND ev.origen_tipo='CXP_FACTURA' AND ev.tipo_evento IN ('CXP_OBLIGACION','CXP_OBLIGACION_DIRECTA','CXP_OBLIGACION_RET','CXP_OBLIGACION_DIRECTA_RET') AND ev.reverso_de_id IS NULL AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=ev.empresa_id AND r.entidad_id=ev.entidad_id AND r.reverso_de_id=ev.id)", [empresaId, e]);
  const asiento = new Map(ob.map(x => [Number(x.factura_id), Number(x.asiento_id)]));
  const facturas: FacturaAux[] = filas.map(f => ({ facturaId: f.facturaId, proveedorId: f.proveedorId, documento: `${f.serie ? `${f.serie}-` : ""}${f.numero}`, saldo: d(f.saldo).toFixed(2), obligacionAsientoId: asiento.get(f.facturaId) ?? null }));
  const porMapa = new Map<number, ProveedorAux>();
  for (const f of filas) { const x = porMapa.get(f.proveedorId) ?? { proveedorId: f.proveedorId, proveedor: f.proveedor, facturas: 0, saldo: "0.00", saldoSinObligacion: "0.00" }; const sin = asiento.has(f.facturaId) ? d(0) : d(f.saldo);
    porMapa.set(f.proveedorId, { ...x, facturas: x.facturas + 1, saldo: d(x.saldo).plus(f.saldo).toFixed(2), saldoSinObligacion: d(x.saldoSinObligacion).plus(sin).toFixed(2) }); }
  const auxiliar = filas.reduce((t, f) => t.plus(f.saldo), new Decimal(0)), sinObl = facturas.filter(f => f.obligacionAsientoId == null).reduce((t, f) => t.plus(f.saldo), new Decimal(0));
  const aviso = "Auxiliar = antigüedad de saldos de CxP en GTQ. Mayor = saldo acreedor del rol PROVEEDORES. La diferencia se explica solo con lo comprobable; el residuo NO se ajusta ni se oculta (laboratorio).";
  const pagos = await clasificarPagosCxpTx(c, empresaId, e, asiento), admin = d(pagos.administrativoSobreObligacion);
  const alertas = [
    ...pagos.pagos.filter(p => p.clase === "PAGO_ADMINISTRATIVO_SIN_CONTABILIZACION").map(p => `Pago CxP ${p.pagoId} (Q${p.monto}) registrado SIN desembolso de Tesorería ni asiento: pago administrativo sin contabilización (incidente de integridad aunque la diferencia se explique).`),
    ...pagos.pagos.filter(p => p.clase === "PAGO_VINCULADO_INCONSISTENTE").map(p => `Pago CxP ${p.pagoId} (Q${p.monto}) con desembolso vinculado inconsistente (estado, asiento o importe): diferencia real, no se explica.`),
  ];
  const base = { empresaId, entidadId: e, moneda: "GTQ" as const, auxiliarCxp: auxiliar.toFixed(2), porProveedor: [...porMapa.values()], facturas, desembolsosSinPago: [] as DesembolsoSinPago[], aviso, explicacion: { facturasSinObligacion: sinObl.toFixed(2), desembolsosSinPagoCxp: "0.00", pagosAdministrativosSinAsiento: admin.toFixed(2), devolucionesAnticipoSinAsientoOriginal: "0.00", desembolsosSinPagoSinAsiento: "0.00", pagosVinculadosInconsistentes: d(pagos.inconsistenteSobreObligacion).toFixed(2) }, formula: FORMULA_PROVEEDORES_MAYOR, pagos, alertaIntegridad: alertas.length > 0, alertas };
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='PROVEEDORES' AND activa=1", [empresaId, e]);
  if (cta.length !== 1) return { ...base, mayorProveedores: null, diferencia: null, residuoNoExplicado: null, estado: "SIN_CUENTA_PROVEEDORES" as const };
  // UAT-01: desembolsos a proveedores sin pago de CxP vinculado. Solo bajan el Mayor si tienen asiento Registrado; su efecto es el DÉBITO REAL sobre PROVEEDORES en ese asiento (no el importe nominal).
  const [ds] = await c.query<RowDataPacket[]>(`SELECT d.id, d.numero_voucher, d.beneficiario_nombre, d.monto, d.asiento_id,
      (SELECT a.id FROM cont_eventos ev JOIN cont_asientos a ON a.empresa_id=ev.empresa_id AND a.entidad_id=ev.entidad_id AND a.id=ev.asiento_id AND a.estado='Registrado'
        WHERE ev.empresa_id=d.empresa_id AND ev.entidad_id=d.entidad_id AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=d.id AND ev.tipo_evento<>'REVERSO'
          AND NOT EXISTS (SELECT 1 FROM cont_eventos rv WHERE rv.empresa_id=ev.empresa_id AND rv.entidad_id=ev.entidad_id AND rv.reverso_de_id=ev.id) ORDER BY ev.id LIMIT 1) asiento_ok
    FROM tes_desembolsos d
    WHERE d.empresa_id=? AND d.entidad_id=? AND d.beneficiario_tipo='PROVEEDOR' AND d.estado IN ('EMITIDO','LIQUIDADO') AND d.cxp_pago_id IS NULL ORDER BY d.id`, [empresaId, e]);
  const efectos = new Map<number, Decimal>();
  for (const x of ds) if (x.asiento_ok != null) { const [r] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(debe-haber),0) s FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND asiento_id=? AND cuenta_id=?", [empresaId, e, Number(x.asiento_ok), Number(cta[0].cuenta_id)]); efectos.set(Number(x.id), d(r[0].s)); }
  const desembolsosSinPago: DesembolsoSinPago[] = ds.map(x => { const monto = d(x.monto), efecto = x.asiento_ok == null ? d(0) : efectos.get(Number(x.id)) ?? d(0);
    return { desembolsoId: Number(x.id), voucher: x.numero_voucher ?? null, proveedor: String(x.beneficiario_nombre), monto: monto.toFixed(2), asientoId: x.asiento_ok != null ? Number(x.asiento_ok) : x.asiento_id == null ? null : Number(x.asiento_id), efectoMayor: efecto.toFixed(2), clase: x.asiento_ok == null ? "SIN_ASIENTO" as const : efecto.eq(monto) ? "CON_ASIENTO" as const : "ASIENTO_DISTINTO_DEL_IMPORTE" as const }; });
  const sinPago = desembolsosSinPago.reduce((t, x) => t.plus(x.efectoMayor), new Decimal(0)), sinPagoSinAsiento = desembolsosSinPago.filter(x => x.clase === "SIN_ASIENTO").reduce((t, x) => t.plus(x.monto), new Decimal(0));
  for (const x of desembolsosSinPago) {
    if (x.clase === "SIN_ASIENTO") alertas.push(`Desembolso ${x.voucher ?? `#${x.desembolsoId}`} a ${x.proveedor} (Q${x.monto}) emitido sin pago de CxP y SIN asiento: no baja el Mayor ni el auxiliar, por lo que NO explica diferencia alguna (incidente de integridad).`);
    else if (x.clase === "ASIENTO_DISTINTO_DEL_IMPORTE") alertas.push(`Desembolso ${x.voucher ?? `#${x.desembolsoId}`} a ${x.proveedor}: su asiento baja Proveedores en Q${x.efectoMayor} y no en Q${x.monto}; se explica solo lo que realmente bajó el Mayor, la diferencia de importe queda en el residuo.`);
  }
  const [m] = await c.query<RowDataPacket[]>("SELECT COALESCE(SUM(haber-debe),0) s FROM cont_asiento_detalle WHERE empresa_id=? AND entidad_id=? AND cuenta_id=?", [empresaId, e, Number(cta[0].cuenta_id)]);
  // CIERRE-07 P0-B: las devoluciones de anticipo a proveedor acreditan Proveedores (Cr) por el puerto de ingresos de Tesorería, pero el registro del anticipo en CxP no genera asiento (el Mayor no tiene el cargo original).
  // Se explican SOLO con evidencia persistida (devolución en cxp_anticipo_devolucion_lab ⇄ evento con asiento, neto de reversos) y se marcan como incidente: no es una conciliación sana.
  const devAnt = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(dt.haber-dt.debe),0) s FROM cont_asiento_detalle dt
      JOIN cont_eventos ev ON ev.empresa_id=dt.empresa_id AND ev.entidad_id=dt.entidad_id AND ev.asiento_id=dt.asiento_id AND ev.origen_tipo='CXP_DEVOLUCION_ANTICIPO'
      JOIN cxp_anticipo_devolucion_lab dv ON dv.empresa_id=ev.empresa_id AND dv.entidad_id=ev.entidad_id AND dv.id=ev.origen_id
     WHERE dt.empresa_id=? AND dt.entidad_id=? AND dt.cuenta_id=?`, [empresaId, e, Number(cta[0].cuenta_id)]).then(r => r[0], x => { if ((x as { code?: string })?.code === "ER_NO_SUCH_TABLE") return [{ s: 0 }] as RowDataPacket[]; throw x; });
  const devolAnt = d(devAnt[0].s);
  if (!devolAnt.isZero()) alertas.push(`Devoluciones de anticipo a proveedor por Q${devolAnt.toFixed(2)} acreditadas en Proveedores sin asiento del anticipo original: explicadas por evidencia, pero NO es una conciliación sana.`);
  if (pagos.pagos.some(p => p.clase === "PAGO_VINCULADO_INCONSISTENTE") && !d(pagos.inconsistenteSobreObligacion).isZero()) alertas.push(`Pagos de CxP con desembolso vinculado inconsistente por Q${d(pagos.inconsistenteSobreObligacion).toFixed(2)} sobre obligaciones contabilizadas: NO se explican (permanecen en el residuo).`);
  base.explicacion.devolucionesAnticipoSinAsientoOriginal = devolAnt.toFixed(2); base.explicacion.desembolsosSinPagoCxp = sinPago.toFixed(2); base.explicacion.desembolsosSinPagoSinAsiento = sinPagoSinAsiento.toFixed(2); base.desembolsosSinPago = desembolsosSinPago; base.alertaIntegridad = alertas.length > 0;
  const mayor = d(m[0].s), { diferencia: dif, residuo } = conciliarProveedoresMayor({ auxiliar, mayor, facturasSinObligacion: sinObl, desembolsosSinPagoEfecto: sinPago, pagosAdministrativos: admin, devolucionesAnticipo: devolAnt });
  return { ...base, mayorProveedores: mayor.toFixed(2), diferencia: dif.toFixed(2), residuoNoExplicado: residuo.toFixed(2), estado: !residuo.isZero() ? "RESIDUO_NO_EXPLICADO" as const : dif.isZero() ? "CONCILIADO" as const : "DIFERENCIA_EXPLICADA" as const };
});

export type CuentaBancoAux = { cuentaBancariaId: number; banco: string; alias: string; ingresos: string; egresos: string; neto: string; sinAsiento: string; lineas: number };
export type ReporteBancosMayor = { empresaId: number; entidadId: number; desde: string; hasta: string; moneda: "GTQ"; auxiliarNeto: string; auxiliarSinAsiento: string; mayorNeto: string | null; diferencia: string | null;
  mayorSinLibro: { categoria: string; monto: string; asientos: number }[]; mayorSinLibroTotal: string; libroConAsientoFueraDeBancos: { documento: string | null; asientoId: number; monto: string }[]; libroConAsientoFueraDeBancosTotal: string; residuoNoExplicado: string | null; estado: "CONCILIADO" | "DIFERENCIA_EXPLICADA" | "RESIDUO_NO_EXPLICADO" | "SIN_CUENTAS_BANCOS";
  alertas: string[]; porCuenta: CuentaBancoAux[]; trazabilidad: { cuentaBancariaId: number; documento: string | null; clave: string; monto: string; asientoId: number | null }[]; aviso: string };

export const bancosVsMayor = (empresaId: number, ambito: AmbitoContable, f: { desde: string; hasta: string }): Promise<ReporteBancosMayor> => lector(empresaId, ambito, async c => {
  if (!fechaOk(f.desde) || !fechaOk(f.hasta) || f.desde > f.hasta) throw new AccesoContable("Rango de fechas inválido.", 400);
  const e = ambito.entidadId, a = { empresaId, entidadId: e };
  const [cb] = await c.query<RowDataPacket[]>("SELECT id FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND activa=1 AND moneda='GTQ' ORDER BY id", [empresaId, e]);
  const porCuenta: CuentaBancoAux[] = [], traza: ReporteBancosMayor["trazabilidad"] = [], conAsiento = new Set<number>(); let sinAsiento = new Decimal(0), neto = new Decimal(0); const sinAsientoDes = new Map<number, string>(), libroAsientos: { documento: string | null; asientoId: number; monto: Decimal }[] = [];
  for (const x of cb) {
    const l = await libroBancos(a, { cuentaBancariaId: Number(x.id), desde: f.desde, hasta: f.hasta });
    let sa = new Decimal(0);
    for (const ln of l.lineas) { const monto = d(ln.debe).minus(ln.haber); traza.push({ cuentaBancariaId: Number(x.id), documento: ln.documento, clave: String(ln.clave), monto: monto.toFixed(2), asientoId: ln.asientoId }); if (ln.asientoId == null) { sa = sa.plus(monto); if (ln.origen.tipo === "DESEMBOLSO") sinAsientoDes.set(ln.origen.id, ln.documento ?? `#${ln.origen.id}`); } else { conAsiento.add(ln.asientoId); libroAsientos.push({ documento: ln.documento, asientoId: ln.asientoId, monto }); } }
    porCuenta.push({ cuentaBancariaId: Number(x.id), banco: l.banco.banco, alias: l.banco.alias, ingresos: l.totales.ingresos, egresos: l.totales.egresos, neto: l.totales.neto, sinAsiento: sa.toFixed(2), lineas: l.lineas.length });
    sinAsiento = sinAsiento.plus(sa); neto = neto.plus(l.totales.neto);
  }
  const base = { empresaId, entidadId: e, desde: f.desde, hasta: f.hasta, moneda: "GTQ" as const, auxiliarNeto: neto.toFixed(2), auxiliarSinAsiento: sinAsiento.toFixed(2), porCuenta, trazabilidad: traza,
    alertas: [] as string[], aviso: "Auxiliar = libro de bancos (ingresos − egresos acreditados por Tesorería). Mayor = movimiento de los roles BANCOS + TRANSITO_BANCARIO en el período. Lo que el Mayor tiene sin libro se clasifica por origen; el residuo NO se ajusta (laboratorio)." };
  const [roles] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol IN ('BANCOS','TRANSITO_BANCARIO') AND activa=1", [empresaId, e]);
  if (!roles.length) return { ...base, mayorNeto: null, diferencia: null, mayorSinLibro: [], mayorSinLibroTotal: "0.00", libroConAsientoFueraDeBancos: [], libroConAsientoFueraDeBancosTotal: "0.00", residuoNoExplicado: null, estado: "SIN_CUENTAS_BANCOS" as const };
  const ids = roles.map(r => Number(r.cuenta_id));
  const [mv] = await c.query<RowDataPacket[]>(`SELECT a.id asiento_id, SUM(dt.debe-dt.haber) neto, (SELECT ev.tipo_evento FROM cont_eventos ev WHERE ev.empresa_id=a.empresa_id AND ev.entidad_id=a.entidad_id AND ev.asiento_id=a.id LIMIT 1) tipo,
      (SELECT ev.origen_id FROM cont_eventos ev WHERE ev.empresa_id=a.empresa_id AND ev.entidad_id=a.entidad_id AND ev.asiento_id=a.id AND ev.origen_tipo='TES_DESEMBOLSO' LIMIT 1) origen_desembolso
      FROM cont_asientos a JOIN cont_asiento_detalle dt ON dt.asiento_id=a.id AND dt.empresa_id=a.empresa_id AND dt.entidad_id=a.entidad_id
     WHERE a.empresa_id=? AND a.entidad_id=? AND a.estado='Registrado' AND a.fecha BETWEEN ? AND ? AND dt.cuenta_id IN (${ids.map(() => "?").join(",")}) GROUP BY a.id, a.empresa_id, a.entidad_id ORDER BY a.id`, [empresaId, e, f.desde, f.hasta, ...ids]);
  let mayor = new Decimal(0); const cat = new Map<string, { monto: Decimal; asientos: number }>(); let fuera = new Decimal(0);
  for (const r of mv) { const m = d(r.neto); mayor = mayor.plus(m); if (conAsiento.has(Number(r.asiento_id))) continue;
    // UAT-03: un mismo movimiento no puede figurar a la vez como «auxiliar sin asiento» y «Mayor sin libro»: el vínculo persistido (evento con origen TES_DESEMBOLSO) lo delata; se avisa, NO se ajusta ni se oculta.
    if (r.origen_desembolso != null && sinAsientoDes.has(Number(r.origen_desembolso))) base.alertas.push(`El desembolso ${sinAsientoDes.get(Number(r.origen_desembolso))} figura SIN ASIENTO en el libro y, a la vez, su asiento #${r.asiento_id} figura como Mayor sin libro: el vínculo existe en la evidencia persistida y no fue resuelto por el libro (un residuo de cero no prueba trazabilidad).`);
    const t = String(r.tipo ?? ""), k = t.startsWith("TES_TRANSITO") ? "TRANSITOS_G04" : t.startsWith("TES_MOV_") ? "MOVIMIENTOS_G06_G08" : t === "TES_DESEMBOLSO_LIQUIDADO" ? "LIQUIDACIONES_DE_EGRESOS" : t === "REVERSO" ? "REVERSOS" : t ? "OTROS_EVENTOS" : "ASIENTOS_MANUALES";
    const x = cat.get(k) ?? { monto: new Decimal(0), asientos: 0 }; cat.set(k, { monto: x.monto.plus(m), asientos: x.asientos + 1 }); fuera = fuera.plus(m); }
  // UAT-03 P0-02: el libro acredita un asiento REAL (por relación persistida) que no mueve BANCOS ni TRÁNSITO (p. ej. emisión de fondos contra otra cuenta): no es «sin asiento» ni «Mayor sin libro»; es una diferencia explicada por evidencia y se muestra aparte (no se oculta ni se ajusta).
  const enMayor = new Set(mv.map(r => Number(r.asiento_id))), fueraBancos = libroAsientos.filter(x => !enMayor.has(x.asientoId)), fueraBancosTotal = fueraBancos.reduce((t, x) => t.plus(x.monto), new Decimal(0));
  for (const x of fueraBancos) base.alertas.push(`El movimiento ${x.documento ?? "s/n"} (${x.monto.toFixed(2)}) tiene su asiento #${x.asientoId}, pero ese asiento no mueve Bancos ni Tránsito bancario en el período: el libro de bancos lo acredita y el Mayor de Bancos no.`);
  const dif = neto.minus(mayor), residuo = dif.minus(sinAsiento).minus(fueraBancosTotal).plus(fuera);
  return { ...base, mayorNeto: mayor.toFixed(2), diferencia: dif.toFixed(2), mayorSinLibro: [...cat].map(([categoria, v]) => ({ categoria, monto: v.monto.toFixed(2), asientos: v.asientos })), mayorSinLibroTotal: fuera.toFixed(2), libroConAsientoFueraDeBancos: fueraBancos.map(x => ({ documento: x.documento, asientoId: x.asientoId, monto: x.monto.toFixed(2) })), libroConAsientoFueraDeBancosTotal: fueraBancosTotal.toFixed(2), residuoNoExplicado: residuo.toFixed(2),
    estado: !residuo.isZero() ? "RESIDUO_NO_EXPLICADO" as const : dif.isZero() ? "CONCILIADO" as const : "DIFERENCIA_EXPLICADA" as const };
});

const celda = (v: string | number | null) => { const t = String(v ?? ""); const s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const csvProveedoresMayor = (r: ReporteProveedoresMayor) => ["# Proveedores (auxiliar CxP) vs Mayor (laboratorio)", "concepto,monto", `auxiliar_cxp,${r.auxiliarCxp}`, `mayor_proveedores,${r.mayorProveedores ?? ""}`, `diferencia,${r.diferencia ?? ""}`, `facturas_sin_obligacion,${r.explicacion.facturasSinObligacion}`, `desembolsos_sin_pago_cxp_efecto_mayor,${r.explicacion.desembolsosSinPagoCxp}`, `pagos_administrativos_sin_asiento,${r.explicacion.pagosAdministrativosSinAsiento}`, `devoluciones_anticipo_sin_asiento_original,${r.explicacion.devolucionesAnticipoSinAsientoOriginal}`, `desembolsos_sin_pago_y_sin_asiento_no_explican,${r.explicacion.desembolsosSinPagoSinAsiento}`, `pagos_vinculados_inconsistentes_no_explican,${r.explicacion.pagosVinculadosInconsistentes}`, `alerta_integridad,${r.alertaIntegridad ? "SI" : "NO"}`, `residuo_no_explicado,${r.residuoNoExplicado ?? ""}`, `estado,${r.estado}`, ["formula", r.formula].map(celda).join(","),
  "", "alerta", ...r.alertas.map(a => celda(a)),
  "", "desembolso_id,voucher,proveedor,monto,asiento,efecto_mayor,clase", ...r.desembolsosSinPago.map(x => [x.desembolsoId, x.voucher ?? "", x.proveedor, x.monto, x.asientoId ?? "SIN_ASIENTO", x.efectoMayor, x.clase].map(celda).join(",")),
  "", "proveedor_id,proveedor,facturas,saldo,saldo_sin_obligacion", ...r.porProveedor.map(p => [p.proveedorId, p.proveedor, p.facturas, p.saldo, p.saldoSinObligacion].map(celda).join(",")),
  "", "factura_id,documento,saldo,asiento_obligacion", ...r.facturas.map(f => [f.facturaId, f.documento, f.saldo, f.obligacionAsientoId ?? "SIN_OBLIGACION"].map(celda).join(","))].join("\n");
export const csvBancosMayor = (r: ReporteBancosMayor) => [`# Bancos (libro) vs Mayor ${r.desde}..${r.hasta} (laboratorio)`, "concepto,monto", `auxiliar_neto,${r.auxiliarNeto}`, `auxiliar_sin_asiento,${r.auxiliarSinAsiento}`, `mayor_neto,${r.mayorNeto ?? ""}`, `diferencia,${r.diferencia ?? ""}`, `mayor_sin_libro,${r.mayorSinLibroTotal}`, `residuo_no_explicado,${r.residuoNoExplicado ?? ""}`, `estado,${r.estado}`,
  "", "categoria_mayor_sin_libro,monto,asientos", ...r.mayorSinLibro.map(x => [x.categoria, x.monto, x.asientos].map(celda).join(",")),
  "", "cuenta_bancaria_id,banco,alias,ingresos,egresos,neto,sin_asiento,lineas", ...r.porCuenta.map(x => [x.cuentaBancariaId, x.banco, x.alias, x.ingresos, x.egresos, x.neto, x.sinAsiento, x.lineas].map(celda).join(",")),
  ...r.alertas.map(a => `# ALERTA: ${a.replace(/[\r\n]+/g, " ")}`), "", "cuenta_bancaria_id,documento,clave,monto,asiento", ...r.trazabilidad.map(t => [t.cuentaBancariaId, t.documento ?? "", t.clave, t.monto, t.asientoId ?? "SIN_ASIENTO"].map(celda).join(","))].join("\n");
