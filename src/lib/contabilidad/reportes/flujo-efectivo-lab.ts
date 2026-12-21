/**
 * G14 (MIL-CONSOL-11, SOLO laboratorio): PROYECCIÓN DE FLUJO DE EFECTIVO, informativa y de solo lectura (no genera asientos, cobros ni desembolsos).
 * Reutiliza lo que ya existe, sin duplicarlo:
 *  - Disponibilidad bancaria acreditada (G13): saldo del último extracto por cuenta; sin extracto NO se inventa un saldo (la cuenta se lista aparte).
 *  - Cobros esperados: saldo actual de la cartera CxC (ya neto de cobros efectuados y reversiones) clasificado por vencimiento ACREDITADO (cxc_vencimiento_lab).
 *  - Obligaciones: saldo actual CxP (ya neto de pagos registrados) por fecha de vencimiento de la factura; la parte con pago PROGRAMADO AUTORIZADO sin ejecutar
 *    se ubica en la fecha programada y solo el resto en el vencimiento: una factura y su programación NUNCA se cuentan dos veces.
 *  - Tránsitos y cheques: depósitos en tránsito (entrada), cheques pendientes, egresos en tránsito y compromisos autorizados (salidas) se muestran en el primer período
 *    y NO se restan del saldo inicial (que es el saldo bancario acreditado bruto): así no se cuentan dos veces.
 *  - Sin vencimiento acreditado: se separan y NO entran en el saldo proyectado. Vencidos/atrasados: columna aparte, fuera del saldo proyectado base.
 *  - Una moneda por bloque: nunca se mezclan monedas sin valoración acreditada (CxP sin moneda registrada = bloque SIN_MONEDA, sin saldo bancario).
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import type { AmbitoContable } from "@/lib/contabilidad/ambito";
import { conTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { listarAntiguedadCxpParaExportar } from "@/lib/contabilidad/cxp/antiguedad";
import { listarAntiguedadParaExportar } from "@/lib/facturacion/antiguedad-cxc";
import { disponibilidadBancaria } from "@/lib/tesoreria/disponibilidad";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";

export type Granularidad = "SEMANA" | "MES";
export type DetalleFlujo = { origen: "CXC" | "CXP" | "PROGRAMADO"; documentoId: number; contraparte: string; fecha: string | null; monto: string; periodo: string };
type Tot = { entradasCxc: Decimal; depositosEnTransito: Decimal; salidasCxp: Decimal; pagosProgramados: Decimal; chequesPendientes: Decimal; egresosEnTransito: Decimal; compromisosAutorizados: Decimal };
const vacio = (): Tot => ({ entradasCxc: new Decimal(0), depositosEnTransito: new Decimal(0), salidasCxp: new Decimal(0), pagosProgramados: new Decimal(0), chequesPendientes: new Decimal(0), egresosEnTransito: new Decimal(0), compromisosAutorizados: new Decimal(0) });
const entra = (t: Tot) => t.entradasCxc.plus(t.depositosEnTransito), sale = (t: Tot) => t.salidasCxp.plus(t.pagosProgramados).plus(t.chequesPendientes).plus(t.egresosEnTransito).plus(t.compromisosAutorizados);
const f2 = (d: Decimal) => d.toFixed(2);
const fmt = (t: Tot) => ({ entradasCxc: f2(t.entradasCxc), depositosEnTransito: f2(t.depositosEnTransito), salidasCxp: f2(t.salidasCxp), pagosProgramados: f2(t.pagosProgramados), chequesPendientes: f2(t.chequesPendientes), egresosEnTransito: f2(t.egresosEnTransito), compromisosAutorizados: f2(t.compromisosAutorizados), entradas: f2(entra(t)), salidas: f2(sale(t)), neto: f2(entra(t).minus(sale(t))) });
const isoMas = (iso: string, dias: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guatemala" }).format(new Date());

export function construirPeriodos(corte: string, g: Granularidad, n: number) {
  const ps: { indice: number; desde: string; hasta: string; etiqueta: string }[] = [];
  if (g === "SEMANA") for (let i = 0; i < n; i++) ps.push({ indice: i, desde: isoMas(corte, i * 7), hasta: isoMas(corte, i * 7 + 6), etiqueta: `Semana ${i + 1}` });
  else {
    let desde = corte;
    for (let i = 0; i < n; i++) {
      const d = new Date(`${desde}T12:00:00Z`), y = d.getUTCFullYear(), m = d.getUTCMonth();
      const fin = new Date(Date.UTC(y, m + 1, 0, 12)).toISOString().slice(0, 10);
      ps.push({ indice: i, desde, hasta: fin, etiqueta: `${desde.slice(0, 7)}${i === 0 && desde !== `${desde.slice(0, 7)}-01` ? " (resto)" : ""}` });
      desde = isoMas(fin, 1);
    }
  }
  return ps;
}

export async function proyeccionFlujoLab(empresaId: number, ambito: AmbitoContable, o: { corte?: string; granularidad?: string; periodos?: number } = {}) {
  const corte = o.corte ?? hoy(); if (!/^\d{4}-\d{2}-\d{2}$/.test(corte) || Number.isNaN(Date.parse(`${corte}T12:00:00Z`))) throw new ErrorOperaciones("Fecha de corte inválida (AAAA-MM-DD).", "CAMPO_INVALIDO", 400);
  const gran = (o.granularidad ?? "SEMANA") as Granularidad; if (gran !== "SEMANA" && gran !== "MES") throw new ErrorOperaciones("Granularidad inválida (SEMANA o MES).", "CAMPO_INVALIDO", 400);
  const n = o.periodos ?? (gran === "SEMANA" ? 8 : 6), max = gran === "SEMANA" ? 26 : 12;
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new ErrorOperaciones(`Períodos inválidos (1–${max}).`, "CAMPO_INVALIDO", 400);
  await conTx(async c => {
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorOperaciones("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    if (!(await esLaboratorioTx(c))) throw new ErrorOperaciones("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
  });
  const periodos = construirPeriodos(corte, gran, n), fin = periodos[periodos.length - 1].hasta;
  const pool = getPool(), E = ambito.entidadId;
  type Bloque = { moneda: string; atrasado: Tot; posterior: Tot; porPeriodo: Tot[]; sinVenc: { cxc: { documentoId: number; contraparte: string; saldo: string }[]; cxp: { documentoId: number; contraparte: string; saldo: string }[] }; detalle: DetalleFlujo[]; saldoInicial: Decimal | null; cuentasSinExtracto: { banco: string; alias: string }[]; cuentasConExtracto: number };
  const bloques = new Map<string, Bloque>();
  const blq = (m: string) => { let x = bloques.get(m); if (!x) { x = { moneda: m, atrasado: vacio(), posterior: vacio(), porPeriodo: periodos.map(vacio), sinVenc: { cxc: [], cxp: [] }, detalle: [], saldoInicial: null, cuentasSinExtracto: [], cuentasConExtracto: 0 }; bloques.set(m, x); } return x; };
  const ubicar = (b: Bloque, fecha: string, campo: keyof Tot, monto: Decimal, origen: DetalleFlujo["origen"], id: number, contraparte: string) => {
    if (monto.lte(0)) return;
    let etiqueta: string, tot: Tot;
    if (fecha < corte) { tot = b.atrasado; etiqueta = "ATRASADO"; }
    else if (fecha > fin) { tot = b.posterior; etiqueta = "POSTERIOR"; }
    else { const p = periodos.find(x => fecha >= x.desde && fecha <= x.hasta)!; tot = b.porPeriodo[p.indice]; etiqueta = p.etiqueta; }
    tot[campo] = tot[campo].plus(monto);
    if (b.detalle.length < 2000) b.detalle.push({ origen, documentoId: id, contraparte, fecha, monto: f2(monto), periodo: etiqueta });
  };
  // 1. Disponibilidad bancaria acreditada y partidas de Tesorería (G13)
  const disp = await disponibilidadBancaria({ empresaId, entidadId: E });
  for (const r of disp.filas) {
    const b = blq(r.moneda);
    if (r.estado === "CON_EXTRACTO") { b.saldoInicial = (b.saldoInicial ?? new Decimal(0)).plus(r.saldoBancarioAcreditado ?? "0"); b.cuentasConExtracto++; } else b.cuentasSinExtracto.push({ banco: r.banco, alias: r.alias });
    const t0 = b.porPeriodo[0];
    t0.depositosEnTransito = t0.depositosEnTransito.plus(r.ingresosEnTransito); t0.chequesPendientes = t0.chequesPendientes.plus(r.chequesPendientes);
    t0.egresosEnTransito = t0.egresosEnTransito.plus(r.egresosEnTransito); t0.compromisosAutorizados = t0.compromisosAutorizados.plus(r.compromisosAutorizados);
  }
  // 2. Cobros esperados: cartera CxC por vencimiento acreditado
  const cxc = await listarAntiguedadParaExportar(empresaId, { entidad: E, entidadesPermitidas: [E] } as never, corte);
  if (!cxc.ok) throw new ErrorOperaciones(cxc.error, "ACOTAR_FILTRO", 400);
  const venc = new Map<number, string>();
  const ids = cxc.filas.map(x => x.facturaId);
  for (let i = 0; i < ids.length; i += 500) {
    const [rows] = await pool.query<RowDataPacket[]>("SELECT v.factura_id, DATE_FORMAT(v.fecha_vencimiento,'%Y-%m-%d') fecha FROM cxc_vencimiento_lab v JOIN (SELECT factura_id, MAX(id) id FROM cxc_vencimiento_lab WHERE empresa_id=? AND entidad_id=? AND factura_id IN (?) GROUP BY factura_id) u ON u.id=v.id", [empresaId, E, ids.slice(i, i + 500)]).catch(() => [[]] as unknown as [RowDataPacket[]]);
    for (const r of rows) venc.set(Number(r.factura_id), String(r.fecha));
  }
  for (const f of cxc.filas) {
    const saldo = new Decimal(f.saldoPendiente); if (saldo.lte(0)) continue;
    const b = blq(f.moneda), v = venc.get(f.facturaId);
    if (!v) b.sinVenc.cxc.push({ documentoId: f.facturaId, contraparte: f.cliente, saldo: f2(saldo) }); else ubicar(b, v, "entradasCxc", saldo, "CXC", f.facturaId, f.cliente);
  }
  // 3. Obligaciones CxP y pagos programados (sin duplicar)
  const [monedasFac] = await pool.query<RowDataPacket[]>("SELECT factura_id, moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, E]).catch(() => [[]] as unknown as [RowDataPacket[]]);
  const monedaDe = new Map(monedasFac.map(r => [Number(r.factura_id), String(r.moneda)]));
  const [lineas] = await pool.query<RowDataPacket[]>("SELECT l.factura_id, l.monto, DATE_FORMAT(p.fecha_programada,'%Y-%m-%d') fecha, p.id prog FROM cxp_programacion_linea_lab l JOIN cxp_programacion_lab p ON p.empresa_id=l.empresa_id AND p.entidad_id=l.entidad_id AND p.id=l.programacion_id WHERE l.empresa_id=? AND l.entidad_id=? AND l.pago_id IS NULL AND p.estado='AUTORIZADA' ORDER BY p.fecha_programada, p.id", [empresaId, E]).catch(() => [[]] as unknown as [RowDataPacket[]]);
  const progPorFactura = new Map<number, { fecha: string; monto: Decimal }[]>();
  for (const l of lineas) { const k = Number(l.factura_id); (progPorFactura.get(k) ?? progPorFactura.set(k, []).get(k)!).push({ fecha: String(l.fecha), monto: new Decimal(String(l.monto)) }); }
  const vistas = new Set<number>();
  for (const mon of ["GTQ", "USD", "SIN_MONEDA"] as const) {
    const cxp = await listarAntiguedadCxpParaExportar(empresaId, E, { moneda: mon } as never, corte);
    if (!cxp.ok) throw new ErrorOperaciones(cxp.error, "ACOTAR_FILTRO", 400);
    for (const f of cxp.filas) {
      if (vistas.has(f.facturaId)) continue; vistas.add(f.facturaId);
      let saldo = new Decimal(f.saldo); if (saldo.lte(0)) continue;
      const b = blq(mon === "SIN_MONEDA" ? (monedaDe.get(f.facturaId) ?? "SIN_MONEDA") : mon);
      for (const p of progPorFactura.get(f.facturaId) ?? []) { const m = Decimal.min(saldo, p.monto); if (m.lte(0)) continue; ubicar(b, p.fecha, "pagosProgramados", m, "PROGRAMADO", f.facturaId, f.proveedor); saldo = saldo.minus(m); }
      if (saldo.lte(0)) continue;
      if (!f.fechaVencimiento) b.sinVenc.cxp.push({ documentoId: f.facturaId, contraparte: f.proveedor, saldo: f2(saldo) }); else ubicar(b, f.fechaVencimiento, "salidasCxp", saldo, "CXP", f.facturaId, f.proveedor);
    }
  }
  // 4. Saldos proyectados por moneda (acumulado desde el saldo bancario acreditado; sin extracto no hay saldo proyectado)
  const monedas = [...bloques.values()].sort((a, b) => a.moneda.localeCompare(b.moneda)).map(b => {
    let acum = b.saldoInicial, acumConAtr = b.saldoInicial === null ? null : b.saldoInicial.plus(entra(b.atrasado)).minus(sale(b.atrasado));
    const filas = b.porPeriodo.map((t, i) => {
      acum = acum === null ? null : acum.plus(entra(t)).minus(sale(t)); acumConAtr = acumConAtr === null ? null : acumConAtr.plus(entra(t)).minus(sale(t));
      return { ...periodos[i], ...fmt(t), saldoProyectado: acum === null ? null : f2(acum), saldoProyectadoConAtrasados: acumConAtr === null ? null : f2(acumConAtr) };
    });
    const tot = b.porPeriodo.reduce((a, t) => { for (const k of Object.keys(a) as (keyof Tot)[]) a[k] = a[k].plus(t[k]); return a; }, vacio());
    return {
      moneda: b.moneda, saldoInicialAcreditado: b.saldoInicial === null ? null : f2(b.saldoInicial), cuentasConExtracto: b.cuentasConExtracto, cuentasSinExtracto: b.cuentasSinExtracto,
      periodos: filas, atrasado: fmt(b.atrasado), posterior: fmt(b.posterior), totalHorizonte: fmt(tot),
      sinVencimientoAcreditado: { cxc: { documentos: b.sinVenc.cxc.length, saldo: f2(b.sinVenc.cxc.reduce((s, x) => s.plus(x.saldo), new Decimal(0))), detalle: b.sinVenc.cxc.slice(0, 500) }, cxp: { documentos: b.sinVenc.cxp.length, saldo: f2(b.sinVenc.cxp.reduce((s, x) => s.plus(x.saldo), new Decimal(0))), detalle: b.sinVenc.cxp.slice(0, 500) } },
      detalle: b.detalle,
    };
  });
  return {
    empresaId, entidadId: E, corte, granularidad: gran, periodos, monedas,
    advertencia: "Proyección informativa de laboratorio: no genera asientos, cobros ni desembolsos. Usa saldos ACTUALES de cartera y obligaciones (no históricos), vencimientos acreditados y pagos programados autorizados. Los documentos sin vencimiento y los atrasados no entran en el saldo proyectado base. No mezcla monedas ni sustituye la política de Tesorería.",
  };
}
export type ProyeccionFlujo = Awaited<ReturnType<typeof proyeccionFlujoLab>>;

export async function proyeccionFlujoAExcel(p: ProyeccionFlujo): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const libro = new ExcelJS.Workbook();
  for (const m of p.monedas) {
    const h = libro.addWorksheet(`Flujo ${m.moneda}`.slice(0, 31));
    h.addRow([`Proyección de flujo de efectivo (laboratorio) — moneda ${m.moneda}`]).font = { bold: true };
    h.addRow([`Empresa ${p.empresaId} · Entidad ${p.entidadId} · Corte ${p.corte} · ${p.granularidad}`]); h.addRow([p.advertencia]);
    h.addRow([`Saldo bancario acreditado inicial: ${m.saldoInicialAcreditado ?? "SIN EXTRACTO (no se proyecta saldo)"}`]);
    h.addRow([]);
    const cab = h.addRow(["Período", "Desde", "Hasta", "Cobros CxC", "Depósitos en tránsito", "Pagos CxP", "Pagos programados", "Cheques pendientes", "Egresos en tránsito", "Compromisos autorizados", "Entradas", "Salidas", "Neto", "Saldo proyectado", "Saldo con atrasados"]); cab.font = { bold: true };
    const num = (v: string | null) => (v === null ? "—" : Number(v));
    h.addRow(["Atrasado", "", `< ${p.corte}`, num(m.atrasado.entradasCxc), num(m.atrasado.depositosEnTransito), num(m.atrasado.salidasCxp), num(m.atrasado.pagosProgramados), num(m.atrasado.chequesPendientes), num(m.atrasado.egresosEnTransito), num(m.atrasado.compromisosAutorizados), num(m.atrasado.entradas), num(m.atrasado.salidas), num(m.atrasado.neto), "—", "—"]);
    for (const f of m.periodos) h.addRow([f.etiqueta, f.desde, f.hasta, num(f.entradasCxc), num(f.depositosEnTransito), num(f.salidasCxp), num(f.pagosProgramados), num(f.chequesPendientes), num(f.egresosEnTransito), num(f.compromisosAutorizados), num(f.entradas), num(f.salidas), num(f.neto), num(f.saldoProyectado), num(f.saldoProyectadoConAtrasados)]);
    h.addRow(["Posterior al horizonte", "", `> ${p.periodos[p.periodos.length - 1].hasta}`, num(m.posterior.entradasCxc), num(m.posterior.depositosEnTransito), num(m.posterior.salidasCxp), num(m.posterior.pagosProgramados), num(m.posterior.chequesPendientes), num(m.posterior.egresosEnTransito), num(m.posterior.compromisosAutorizados), num(m.posterior.entradas), num(m.posterior.salidas), num(m.posterior.neto), "—", "—"]);
    h.addRow([]); h.addRow([`SIN VENCIMIENTO ACREDITADO — CxC: ${m.sinVencimientoAcreditado.cxc.documentos} documentos, saldo ${m.sinVencimientoAcreditado.cxc.saldo}; CxP: ${m.sinVencimientoAcreditado.cxp.documentos} documentos, saldo ${m.sinVencimientoAcreditado.cxp.saldo} (fuera del saldo proyectado)`]);
    if (m.cuentasSinExtracto.length) h.addRow([`Cuentas sin extracto (sin saldo acreditado): ${m.cuentasSinExtracto.map(c => `${c.banco} ${c.alias}`).join(", ")}`]);
    h.columns = [{ width: 24 }, { width: 12 }, { width: 14 }, ...Array.from({ length: 12 }, () => ({ width: 18 }))];
    for (const r of h.getRows(7, h.rowCount - 6) ?? []) for (let i = 4; i <= 15; i++) if (typeof r.getCell(i).value === "number") r.getCell(i).numFmt = "#,##0.00";
    const d = libro.addWorksheet(`Detalle ${m.moneda}`.slice(0, 31)); d.addRow(["Origen", "Documento", "Contraparte", "Fecha", "Período", "Monto"]).font = { bold: true };
    for (const x of m.detalle) d.addRow([x.origen, x.documentoId, x.contraparte, x.fecha, x.periodo, Number(x.monto)]);
    d.columns = [{ width: 14 }, { width: 14 }, { width: 36 }, { width: 14 }, { width: 18 }, { width: 16 }];
  }
  if (!p.monedas.length) libro.addWorksheet("Flujo").addRow(["Sin cuentas bancarias, cartera ni obligaciones para proyectar."]);
  return Buffer.from(await libro.xlsx.writeBuffer());
}
