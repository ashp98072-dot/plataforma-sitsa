/**
 * Reportes de CxP del laboratorio (MIL-ACEL-12 §4): cartera, anticipos, notas de crédito, pagos realizados, programación y conciliación contable.
 * Antigüedad y estado de cuenta ya existen (antiguedad.ts / estado-cuenta.ts) y NO se duplican. Filtros: entidad (ámbito), proveedor, período y moneda.
 *  - SALDO ACTUAL = lo vigente hoy. SALDO AL CORTE (histórico acreditado) = documentos con fecha ≤ corte menos movimientos con fecha ≤ corte que NO estuvieran reversados a esa fecha
 *    (cada movimiento guarda su fecha y su instante de reverso). Un reverso posterior al corte no cambia el histórico.
 *  - Los importes se calculan con decimales exactos y nunca se suman monedas distintas: los totales van por moneda. Sin tasas ni conversiones.
 */
import Decimal from "decimal.js";
import ExcelJS from "exceljs";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";

export const TIPOS_REPORTE_CXP = ["cartera", "anticipos", "notas-credito", "pagos", "programacion", "pagos-pendientes", "conciliacion"] as const;
export type TipoReporteCxp = (typeof TIPOS_REPORTE_CXP)[number];
export type FiltrosReporteCxp = { proveedorId?: unknown; desde?: unknown; hasta?: unknown; corte?: unknown; moneda?: unknown };
export type ReporteCxp = { tipo: TipoReporteCxp; titulo: string; columnas: string[]; filas: string[][]; totales: { moneda: string; concepto: string; total: string }[]; notas: string[]; generadoPara: { entidadId: number } };

const fechaOpc = (v: unknown, n: string) => { if (v == null || v === "") return null; if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErrorOperaciones(`${n} inválida (AAAA-MM-DD).`, "FECHA_INVALIDA", 400); return v; };
const idOpc = (v: unknown) => { if (v == null || v === "") return null; const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones("Proveedor inválido.", "CAMPO_INVALIDO", 400); return x; };
const monOpc = (v: unknown) => { if (v == null || v === "") return null; if (v !== "GTQ" && v !== "USD") throw new ErrorOperaciones("Moneda inválida.", "CAMPO_INVALIDO", 400); return v as string; };
const d2 = (v: unknown) => new Decimal(String(v ?? 0)).toFixed(2);
const doc = (s: unknown, n: unknown) => `${s ? `${s}-` : ""}${n}`;
const sumaPorMoneda = (filas: { moneda: string; v: Decimal }[], concepto: string) => { const m = new Map<string, Decimal>(); for (const f of filas) m.set(f.moneda, (m.get(f.moneda) ?? new Decimal(0)).plus(f.v)); return [...m].map(([moneda, t]) => ({ moneda, concepto, total: t.toFixed(2) })); };
async function tablaExiste(c: PoolConnection, t: string) { const [r] = await c.query<RowDataPacket[]>("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?", [t]); return Number(r[0].n) > 0; }

/** Desembolsos a proveedores emitidos (EMITIDO/LIQUIDADO) con evento contable vigente y sin pago de CxP aplicado. */
async function desembolsosPendientesDeAplicar(c: PoolConnection, empresaId: number, ent: number, hasta: string | null, prov: number | null) {
  const [r] = await c.query<RowDataPacket[]>(`SELECT d.id, d.numero_voucher voucher, d.beneficiario_ref proveedor, d.beneficiario_nombre beneficiario, DATE_FORMAT(d.fecha_documento,'%Y-%m-%d') fecha, d.monto, d.moneda, d.estado, d.referencia_pago referencia, d.asiento_id asiento
    FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.beneficiario_tipo='PROVEEDOR' AND d.cxp_pago_id IS NULL AND d.estado IN ('EMITIDO','LIQUIDADO')${hasta ? " AND d.fecha_documento<=?" : ""}${prov ? " AND d.beneficiario_ref=?" : ""} ORDER BY d.fecha_documento, d.id`,
    [empresaId, ent, ...(hasta ? [hasta] : []), ...(prov ? [prov] : [])]);
  return r;
}

export async function generarReporteCxp(empresaId: number, ambito: AmbitoContable, tipo: unknown, f: FiltrosReporteCxp = {}): Promise<ReporteCxp> {
  if (!TIPOS_REPORTE_CXP.includes(tipo as TipoReporteCxp)) throw new ErrorOperaciones("Tipo de reporte inválido.", "CAMPO_INVALIDO", 400);
  const t = tipo as TipoReporteCxp, prov = idOpc(f.proveedorId), desde = fechaOpc(f.desde, "Desde"), hasta = fechaOpc(f.hasta, "Hasta"), corte = fechaOpc(f.corte, "Corte"), moneda = monOpc(f.moneda);
  if (desde && hasta && desde > hasta) throw new ErrorOperaciones("El período es inválido: «desde» posterior a «hasta».", "FECHA_INVALIDA", 400);
  const ent = ambito.entidadId;
  return conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ent, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    const base = { tipo: t, generadoPara: { entidadId: ent } };
    const pf = (alias: string, col = "proveedor_id") => (prov ? ` AND ${alias}.${col}=${prov}` : "");
    const per = (col: string) => `${desde ? ` AND ${col}>='${desde}'` : ""}${hasta ? ` AND ${col}<='${hasta}'` : ""}`;
    const tieneNotas = await tablaExiste(c, "cxp_nota_credito_lab"), tieneAnt = await tablaExiste(c, "cxp_anticipo_lab"), tieneProg = await tablaExiste(c, "cxp_programacion_lab");

    if (t === "cartera") {
      const [fs] = await c.query<RowDataPacket[]>(`SELECT f.id, f.proveedor_id, f.serie, f.numero, f.total_neto_pagar, DATE_FORMAT(f.fecha_documento,'%Y-%m-%d') fecha, DATE_FORMAT(f.fecha_vencimiento,'%Y-%m-%d') vence, f.estado_admin, COALESCE(m.moneda,'SIN_MONEDA') moneda
        FROM cxp_facturas f LEFT JOIN cxp_factura_moneda_lab m ON m.empresa_id=f.empresa_id AND m.entidad_id=f.entidad_id AND m.factura_id=f.id
        WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin='REGISTRADA'${pf("f")}${per("f.fecha_documento")} ORDER BY f.proveedor_id, f.id`, [empresaId, ent]);
      const ids = fs.map(x => Number(x.id)); const mov = new Map<number, { pagos: Decimal; ant: Decimal; nc: Decimal; pagosC: Decimal; antC: Decimal; ncC: Decimal }>();
      for (const id of ids) mov.set(id, { pagos: new Decimal(0), ant: new Decimal(0), nc: new Decimal(0), pagosC: new Decimal(0), antC: new Decimal(0), ncC: new Decimal(0) });
      if (ids.length) {
        const inn = ids.map(() => "?").join(",");
        const acum = (rows: RowDataPacket[], k: "pagos" | "ant" | "nc") => { for (const r of rows) { const m = mov.get(Number(r.factura_id))!; const v = new Decimal(String(r.monto)); if (!r.reversado_hoy) m[k] = m[k].plus(v); if (corte && String(r.fecha) <= corte && !(r.reversado_dia && String(r.reversado_dia) <= corte)) m[`${k}C` as "pagosC"] = m[`${k}C` as "pagosC"].plus(v); } };
        const [pg] = await c.query<RowDataPacket[]>(`SELECT a.factura_id, a.monto, DATE_FORMAT(p.fecha_pago,'%Y-%m-%d') fecha, p.estado='REVERSADO' reversado_hoy, DATE_FORMAT(p.reversado_en,'%Y-%m-%d') reversado_dia FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.pago_id WHERE a.empresa_id=? AND a.entidad_id=? AND a.factura_id IN (${inn})`, [empresaId, ent, ...ids]); acum(pg, "pagos");
        if (tieneAnt) { const [an] = await c.query<RowDataPacket[]>(`SELECT factura_id, monto, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, reversado_en IS NOT NULL reversado_hoy, DATE_FORMAT(reversado_en,'%Y-%m-%d') reversado_dia FROM cxp_anticipo_aplicacion_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${inn})`, [empresaId, ent, ...ids]); acum(an, "ant"); }
        if (tieneNotas) { const [nc] = await c.query<RowDataPacket[]>(`SELECT factura_id, monto, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, reversado_en IS NOT NULL reversado_hoy, DATE_FORMAT(reversado_en,'%Y-%m-%d') reversado_dia FROM cxp_nota_credito_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (${inn})`, [empresaId, ent, ...ids]); acum(nc, "nc"); }
      }
      const filas = fs.map(x => { const m = mov.get(Number(x.id))!; const total = new Decimal(String(x.total_neto_pagar)); const actual = total.minus(m.pagos).minus(m.ant).minus(m.nc);
        const alCorte = corte ? (String(x.fecha) <= corte ? total.minus(m.pagosC).minus(m.antC).minus(m.ncC) : new Decimal(0)) : null;
        return { x, m, total, actual, alCorte, moneda: String(x.moneda) }; }).filter(r => (!moneda || r.moneda === moneda) && (r.actual.gt(0) || (r.alCorte && r.alCorte.gt(0))));
      return { ...base, titulo: "Cartera de proveedores", columnas: ["Proveedor", "Documento", "Fecha", "Vencimiento", "Moneda", "Total", "Pagos", "Anticipos", "Notas de crédito", "Saldo actual", corte ? `Saldo al corte ${corte}` : "Saldo al corte"],
        filas: filas.map(r => [String(r.x.proveedor_id), doc(r.x.serie, r.x.numero), String(r.x.fecha), r.x.vence ? String(r.x.vence) : "Sin vencimiento", r.moneda, r.total.toFixed(2), r.m.pagos.toFixed(2), r.m.ant.toFixed(2), r.m.nc.toFixed(2), r.actual.toFixed(2), r.alCorte ? r.alCorte.toFixed(2) : "—"]),
        totales: [...sumaPorMoneda(filas.map(r => ({ moneda: r.moneda, v: r.actual })), "Saldo actual"), ...(corte ? sumaPorMoneda(filas.map(r => ({ moneda: r.moneda, v: r.alCorte ?? new Decimal(0) })), `Saldo al corte ${corte}`) : [])],
        notas: ["Saldo actual: lo vigente hoy. Saldo al corte: histórico acreditado con la fecha de cada movimiento; un reverso posterior al corte no lo modifica.", "Sin vencimiento: el documento no trae fecha de vencimiento; no se inventa ninguna. No se mezclan monedas ni se convierten."] };
    }
    if (t === "anticipos") {
      if (!tieneAnt) return { ...base, titulo: "Anticipos a proveedores", columnas: [], filas: [], totales: [], notas: ["La base no tiene el laboratorio de anticipos."] };
      const [rs] = await c.query<RowDataPacket[]>(`SELECT a.id, a.proveedor_id, DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha, a.monto, a.moneda, a.referencia,
        COALESCE((SELECT SUM(x.monto) FROM cxp_anticipo_aplicacion_lab x WHERE x.empresa_id=a.empresa_id AND x.entidad_id=a.entidad_id AND x.anticipo_id=a.id AND x.reversado_en IS NULL),0) aplicado,
        COALESCE((SELECT SUM(d.monto) FROM cxp_anticipo_devolucion_lab d WHERE d.empresa_id=a.empresa_id AND d.entidad_id=a.entidad_id AND d.anticipo_id=a.id AND d.reversado_en IS NULL),0) devuelto
        FROM cxp_anticipo_lab a WHERE a.empresa_id=? AND a.entidad_id=?${pf("a")}${per("a.fecha")}${moneda ? ` AND a.moneda='${moneda}'` : ""} ORDER BY a.id`, [empresaId, ent]).catch(async () => [[]] as unknown as [RowDataPacket[]]);
      const filas = rs.map(r => ({ r, disp: new Decimal(String(r.monto)).minus(String(r.aplicado)).minus(String(r.devuelto)) }));
      return { ...base, titulo: "Anticipos a proveedores", columnas: ["Anticipo", "Proveedor", "Fecha", "Moneda", "Monto", "Aplicado", "Devuelto", "Disponible", "Referencia"],
        filas: filas.map(({ r, disp }) => [String(r.id), String(r.proveedor_id), String(r.fecha), String(r.moneda), d2(r.monto), d2(r.aplicado), d2(r.devuelto), disp.toFixed(2), String(r.referencia)]),
        totales: sumaPorMoneda(filas.map(({ r, disp }) => ({ moneda: String(r.moneda), v: disp })), "Disponible"), notas: ["Disponible = monto − aplicaciones vigentes − devoluciones vigentes."] };
    }
    if (t === "notas-credito") {
      if (!tieneNotas) return { ...base, titulo: "Notas de crédito de proveedores", columnas: [], filas: [], totales: [], notas: ["La base no tiene el laboratorio de notas de crédito."] };
      const [rs] = await c.query<RowDataPacket[]>(`SELECT n.id, n.proveedor_id, n.factura_id, DATE_FORMAT(n.fecha,'%Y-%m-%d') fecha, n.monto, n.moneda, n.serie, n.numero, n.motivo, n.reversado_en IS NOT NULL reversada FROM cxp_nota_credito_lab n WHERE n.empresa_id=? AND n.entidad_id=?${pf("n")}${per("n.fecha")}${moneda ? ` AND n.moneda='${moneda}'` : ""} ORDER BY n.id`, [empresaId, ent]);
      return { ...base, titulo: "Notas de crédito de proveedores", columnas: ["Nota", "Documento", "Proveedor", "Factura", "Fecha", "Moneda", "Monto", "Estado", "Motivo"],
        filas: rs.map(r => [String(r.id), doc(r.serie, r.numero), String(r.proveedor_id), String(r.factura_id), String(r.fecha), String(r.moneda), d2(r.monto), r.reversada ? "REVERSADA" : "VIGENTE", String(r.motivo)]),
        totales: sumaPorMoneda(rs.filter(r => !r.reversada).map(r => ({ moneda: String(r.moneda), v: new Decimal(String(r.monto)) })), "Notas vigentes"), notas: ["Las notas reversadas se listan pero no suman."] };
    }
    if (t === "pagos") {
      const tes = await tablaExiste(c, "tes_desembolsos");
      const [rs] = await c.query<RowDataPacket[]>(`SELECT p.id, p.proveedor_id, DATE_FORMAT(p.fecha_pago,'%Y-%m-%d') fecha, p.monto_total, p.medio_pago, p.referencia, p.estado${tes ? ", d.id desembolso_id, d.numero_voucher voucher" : ", NULL desembolso_id, NULL voucher"}
        FROM cxp_pagos p ${tes ? "LEFT JOIN tes_desembolsos d ON d.empresa_id=p.empresa_id AND d.entidad_id=p.entidad_id AND d.cxp_pago_id=p.id" : ""} WHERE p.empresa_id=? AND p.entidad_id=?${pf("p")}${per("p.fecha_pago")} ORDER BY p.id`, [empresaId, ent]);
      return { ...base, titulo: "Pagos realizados", columnas: ["Pago", "Proveedor", "Fecha", "Monto", "Medio", "Referencia", "Estado", "Desembolso Tesorería", "Voucher"],
        filas: rs.map(r => [String(r.id), String(r.proveedor_id), String(r.fecha), d2(r.monto_total), String(r.medio_pago), String(r.referencia), String(r.estado), r.desembolso_id ? String(r.desembolso_id) : "—", r.voucher ? String(r.voucher) : "—"]),
        totales: [{ moneda: "GTQ", concepto: "Pagos vigentes", total: rs.filter(r => r.estado === "REGISTRADO").reduce((s, r) => s.plus(String(r.monto_total)), new Decimal(0)).toFixed(2) }], notas: ["Los pagos de CxP son siempre en quetzales; la ejecución y el voucher son de Tesorería."] };
    }
    if (t === "pagos-pendientes") {
      // Desembolsos de Tesorería a proveedores YA emitidos que aún no se aplicaron a facturas. Presentación separada: no es anticipo ni saldo a favor por política; el Mayor no se ajusta.
      if (!(await tablaExiste(c, "tes_desembolsos"))) return { ...base, titulo: "Pagos pendientes de aplicación", columnas: [], filas: [], totales: [], notas: ["La base no tiene Tesorería de laboratorio."] };
      const pend = await desembolsosPendientesDeAplicar(c, empresaId, ent, hasta, prov);
      return { ...base, titulo: "Pagos pendientes de aplicación", columnas: ["Desembolso", "Voucher", "Proveedor", "Beneficiario", "Fecha", "Monto", "Moneda", "Estado", "Referencia de pago", "Asiento"],
        filas: pend.map(r => [String(r.id), r.voucher ? String(r.voucher) : "—", r.proveedor ? String(r.proveedor) : "—", String(r.beneficiario), String(r.fecha), d2(r.monto), String(r.moneda), String(r.estado), r.referencia ? String(r.referencia) : "—", r.asiento ? String(r.asiento) : "—"]),
        totales: sumaPorMoneda(pend.map(r => ({ moneda: String(r.moneda), v: new Decimal(String(r.monto)) })), "Pagos emitidos pendientes de aplicar"),
        notas: ["Son desembolsos emitidos (EMITIDO o LIQUIDADO) a proveedores sin factura aplicada. Reducen el Mayor de Proveedores pero no el auxiliar de CxP; aparecen como partida conciliatoria explícita.", "No se ajusta el Mayor ni se reclasifica: tratarlos como anticipo, saldo a favor u otra cuenta es una decisión contable pendiente.", "No se suman monedas distintas."] };
    }
    if (t === "programacion") {
      if (!tieneProg) return { ...base, titulo: "Programación de pagos", columnas: [], filas: [], totales: [], notas: ["La base no tiene el laboratorio de programación."] };
      const [rs] = await c.query<RowDataPacket[]>(`SELECT p.id, p.referencia, DATE_FORMAT(p.fecha_programada,'%Y-%m-%d') fecha, p.estado, l.proveedor_id, l.factura_id, l.monto, l.pago_id FROM cxp_programacion_lab p JOIN cxp_programacion_linea_lab l ON l.empresa_id=p.empresa_id AND l.entidad_id=p.entidad_id AND l.programacion_id=p.id
        WHERE p.empresa_id=? AND p.entidad_id=?${pf("l")}${per("p.fecha_programada")} ORDER BY p.id, l.factura_id`, [empresaId, ent]);
      return { ...base, titulo: "Programación de pagos", columnas: ["Programación", "Referencia", "Fecha programada", "Estado", "Proveedor", "Factura", "Monto", "Pago vinculado"],
        filas: rs.map(r => [String(r.id), String(r.referencia), String(r.fecha), String(r.estado), String(r.proveedor_id), String(r.factura_id), d2(r.monto), r.pago_id ? String(r.pago_id) : "—"]),
        totales: [{ moneda: "GTQ", concepto: "Previsto vigente (sin pago, no cancelado)", total: rs.filter(r => r.estado !== "CANCELADA" && !r.pago_id).reduce((s, r) => s.plus(String(r.monto)), new Decimal(0)).toFixed(2) }],
        notas: ["Es una previsión: no crea movimientos bancarios ni asientos; la ejecución corresponde a Tesorería."] };
    }
    // conciliación contable: subledger de CxP vs Mayor de la cuenta con rol PROVEEDORES
    const [cu] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='PROVEEDORES' LIMIT 1", [empresaId, ent]);
    if (!cu.length) return { ...base, titulo: "Conciliación contable de CxP", columnas: [], filas: [], totales: [], notas: ["No hay cuenta asignada al rol PROVEEDORES: asígnala en Configuración para conciliar."] };
    const [my] = await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(d.haber),0)-COALESCE(SUM(d.debe),0) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND a.estado='Registrado'${hasta ? ` AND a.fecha<='${hasta}'` : ""}`, [empresaId, ent, cu[0].cuenta_id]);
    const mayor = new Decimal(String(my[0].s));
    const [sl] = await c.query<RowDataPacket[]>(`SELECT f.id, f.total_neto_pagar,
      COALESCE((SELECT SUM(a.monto) FROM cxp_pago_aplicaciones a JOIN cxp_pagos p ON p.empresa_id=a.empresa_id AND p.entidad_id=a.entidad_id AND p.id=a.pago_id WHERE a.empresa_id=f.empresa_id AND a.entidad_id=f.entidad_id AND a.factura_id=f.id AND p.estado='REGISTRADO'),0) pagado,
      ${tieneAnt ? "COALESCE((SELECT SUM(x.monto) FROM cxp_anticipo_aplicacion_lab x WHERE x.empresa_id=f.empresa_id AND x.entidad_id=f.entidad_id AND x.factura_id=f.id AND x.reversado_en IS NULL),0)" : "0"} anticipos,
      ${tieneNotas ? "COALESCE((SELECT SUM(n.monto) FROM cxp_nota_credito_lab n WHERE n.empresa_id=f.empresa_id AND n.entidad_id=f.entidad_id AND n.factura_id=f.id AND n.reversado_en IS NULL),0)" : "0"} notas
      FROM cxp_facturas f JOIN cxp_factura_moneda_lab m ON m.empresa_id=f.empresa_id AND m.entidad_id=f.entidad_id AND m.factura_id=f.id AND m.moneda='GTQ'
      WHERE f.empresa_id=? AND f.entidad_id=? AND f.estado_admin='REGISTRADA'${hasta ? ` AND f.fecha_documento<='${hasta}'` : ""}`, [empresaId, ent]);
    // el subledger incluye solo facturas con obligación VIGENTE (evento no reversado); sin ella la factura no está en el Mayor
    const conObl = new Set<number>();
    for (const r of sl) { const o = await obligacionDeFacturaTx(c, empresaId, Number(r.id), false); if (o?.vigente && o.entidadId === ent) conObl.add(Number(r.id)); }
    const sub = sl.filter(r => conObl.has(Number(r.id)));
    const subTotal = sub.reduce((s, r) => s.plus(String(r.total_neto_pagar)).minus(String(r.pagado)).minus(String(r.anticipos)).minus(String(r.notas)), new Decimal(0));
    const anticiposAplicados = sub.reduce((s, r) => s.plus(String(r.anticipos)), new Decimal(0));
    const devol = tieneAnt && (await tablaExiste(c, "cxp_anticipo_devolucion_lab")) ? new Decimal(String((await c.query<RowDataPacket[]>(`SELECT COALESCE(SUM(monto),0) t FROM cxp_anticipo_devolucion_lab WHERE empresa_id=? AND entidad_id=? AND reversado_en IS NULL${hasta ? ` AND fecha<='${hasta}'` : ""}`, [empresaId, ent]))[0][0].t)) : new Decimal(0);
    // desembolsos emitidos a proveedores sin aplicar: reducen el Mayor (Dr Proveedores) sin reducir el auxiliar → partida conciliatoria NEGATIVA
    const pendientes = (await tablaExiste(c, "tes_desembolsos")) ? (await desembolsosPendientesDeAplicar(c, empresaId, ent, hasta, null)).filter(r => String(r.moneda) === "GTQ").reduce((a, r) => a.plus(String(r.monto)), new Decimal(0)) : new Decimal(0);
    const explicado = anticiposAplicados.plus(devol).minus(pendientes), diferencia = mayor.minus(subTotal), sinExplicar = diferencia.minus(explicado);
    return { ...base, titulo: "Conciliación contable de CxP", columnas: ["Concepto", "Importe (GTQ)"], filas: [
      ["Mayor de Proveedores (haber − debe)", mayor.toFixed(2)], ["Subledger CxP (facturas con obligación contabilizada)", subTotal.toFixed(2)], ["Diferencia Mayor − subledger", diferencia.toFixed(2)],
      ["Partida conciliatoria: anticipos aplicados a facturas (sin asiento propio; política pendiente)", anticiposAplicados.toFixed(2)], ["Partida conciliatoria: devoluciones de anticipo vigentes (créditos del Mayor sin documento CxP)", devol.toFixed(2)], ["Partida conciliatoria: pagos emitidos pendientes de aplicación (débitos del Mayor sin factura aplicada; ver reporte «pagos-pendientes»)", pendientes.negated().toFixed(2)], ["Diferencia SIN explicar", sinExplicar.toFixed(2)]],
      totales: [{ moneda: "GTQ", concepto: "Diferencia sin explicar", total: sinExplicar.toFixed(2) }],
      notas: ["Una diferencia sin explicar distinta de cero exige revisión: puede haber una partida manual en la cuenta o una factura sin obligación.", "Solo facturas en quetzales; las demás monedas no se concilian (sin tasa aprobada)."] };
  });
}

export async function reporteCxpAExcel(r: ReporteCxp): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(r.titulo.slice(0, 31));
  ws.addRow([r.titulo]); ws.addRow([`Entidad ${r.generadoPara.entidadId} · laboratorio con datos sintéticos`]); ws.addRow([]);
  ws.addRow(r.columnas).font = { bold: true };
  const importe = /^-?\d{1,12}\.\d{2}$/;
  for (const f of r.filas) { const row = ws.addRow(f.map((v, i) => (importe.test(v) && /Total|Pagos|Anticipos|Notas|Saldo|Monto|Aplicado|Devuelto|Disponible|Importe/i.test(r.columnas[i] ?? "") ? Number(v) : v))); row.eachCell(cell => { if (typeof cell.value === "number") cell.numFmt = "#,##0.00"; }); }
  ws.addRow([]); for (const t of r.totales) ws.addRow([`${t.concepto} (${t.moneda})`, Number(t.total)]).getCell(2).numFmt = "#,##0.00";
  ws.addRow([]); for (const n of r.notas) ws.addRow([n]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
