import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes } from "./errores";
import type { AmbitoTes } from "./nucleo";

/**
 * MIL-CONSOL-03 G13 — DISPONIBILIDAD BANCARIA (SOLO LECTURA, laboratorio). Un renglón por cuenta bancaria (banco · empresa · entidad · moneda) que SEPARA, sin mezclarlos:
 *   saldo contable (Mayor de la cuenta contable de la cuenta bancaria) · saldo bancario ACREDITADO (último extracto importado; sin extracto NO se inventa ni se sustituye por el contable) ·
 *   ingresos en tránsito (G04, aún sin respaldo del banco) · egresos en tránsito (transferencias emitidas sin liquidar) · cheques pendientes (emitidos/entregados sin cobrar) ·
 *   compromisos autorizados (desembolsos AUTORIZADOS aún no emitidos) · diferencia de conciliación (saldo bancario − saldo contable al corte, explicada por líneas del extracto sin conciliar; el residuo se muestra).
 * La DISPONIBILIDAD ESTIMADA solo existe cuando hay saldo bancario acreditado: = saldo bancario − cheques pendientes − egresos en tránsito − compromisos autorizados. Los ingresos en tránsito NO suman (no están acreditados).
 * El saldo contable NUNCA se presenta como disponibilidad real. Si varias cuentas bancarias comparten la misma cuenta contable, el saldo contable no es atribuible y se marca COMPARTIDA.
 */
export type RenglonDisponibilidad = {
  cuentaBancariaId: number; empresaId: number; entidadId: number; banco: string; alias: string; moneda: string; cuentaContableId: number;
  saldoContable: string; saldoContableAlCorte: string | null; contableCompartido: boolean;
  extracto: { id: number; periodoHasta: string; saldoFinal: string } | null; saldoBancarioAcreditado: string | null;
  ingresosEnTransito: string; egresosEnTransito: string; chequesPendientes: string; compromisosAutorizados: string; movimientosPropiosPorConciliar: string;
  diferenciaConciliacion: string | null; lineasSinConciliar: string | null; residuoSinExplicar: string | null;
  disponibilidadEstimada: string | null; estado: "CON_EXTRACTO" | "SIN_EXTRACTO";
};
export type ReporteDisponibilidad = { empresaId: number; entidadId: number; filas: RenglonDisponibilidad[]; totales: { moneda: string; saldoContable: string; saldoBancarioAcreditado: string | null; ingresosEnTransito: string; egresosEnTransito: string; chequesPendientes: string; compromisosAutorizados: string; disponibilidadEstimada: string | null; cuentasSinExtracto: number }[];
  advertencia: string };
const c = (v: unknown) => Math.round(Number(v ?? 0) * 100);
const d = (n: number) => `${n < 0 ? "-" : ""}${Math.floor(Math.abs(n) / 100)}.${String(Math.abs(n) % 100).padStart(2, "0")}`;

export async function disponibilidadBancaria(a: AmbitoTes, f: { banco?: string; moneda?: string; cuentaBancariaId?: number } = {}): Promise<ReporteDisponibilidad> {
  if (f.moneda && !/^[A-Z]{3}$/.test(f.moneda)) throw new ErrorTes("Moneda inválida.", 400, "CAMPO_INVALIDO");
  const w = ["b.empresa_id=?", "b.entidad_id=?", "b.activa=1"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.banco) { w.push("b.banco=?"); p.push(f.banco); } if (f.moneda) { w.push("b.moneda=?"); p.push(f.moneda); } if (f.cuentaBancariaId) { w.push("b.id=?"); p.push(f.cuentaBancariaId); }
  const pool = getPool(), q = async (sql: string, par: unknown[]) => (await pool.query<RowDataPacket[]>(sql, par))[0];
  const cuentas = await q(`SELECT b.id, b.banco, b.alias, b.moneda, b.cuenta_id FROM cont_cuentas_bancarias b WHERE ${w.join(" AND ")} ORDER BY b.banco, b.id`, p);
  const compartidas = new Map<number, number>(); for (const x of await q("SELECT cuenta_id, COUNT(*) n FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND activa=1 GROUP BY cuenta_id", [a.empresaId, a.entidadId])) compartidas.set(Number(x.cuenta_id), Number(x.n));
  const filas: RenglonDisponibilidad[] = [];
  for (const cb of cuentas) {
    const id = Number(cb.id), cuentaContable = Number(cb.cuenta_id);
    const [{ s }] = await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s FROM cont_asiento_detalle d JOIN cont_asientos x ON x.id=d.asiento_id AND x.empresa_id=d.empresa_id AND x.entidad_id=d.entidad_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND x.estado='Registrado'", [a.empresaId, a.entidadId, cuentaContable]) as [{ s: unknown }];
    const ext = (await q("SELECT id, DATE_FORMAT(periodo_hasta,'%Y-%m-%d') hasta, saldo_final FROM tes_extractos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? ORDER BY periodo_hasta DESC, id DESC LIMIT 1", [a.empresaId, a.entidadId, id]))[0];
    const [{ t }] = await q("SELECT COALESCE(SUM(monto),0) t FROM tes_transitos_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado IN ('RECIBIDO','PREPARADO','CONFIRMADO')", [a.empresaId, a.entidadId, id]).catch(() => [{ t: 0 }]) as [{ t: unknown }];
    const [{ e }] = await q("SELECT COALESCE(SUM(monto),0) e FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND instrumento='TRANSFERENCIA' AND estado='EMITIDO'", [a.empresaId, a.entidadId, id]) as [{ e: unknown }];
    const [{ ch }] = await q("SELECT COALESCE(SUM(d.monto),0) ch FROM tes_cheques k JOIN tes_desembolsos d ON d.empresa_id=k.empresa_id AND d.entidad_id=k.entidad_id AND d.id=k.desembolso_id WHERE k.empresa_id=? AND k.entidad_id=? AND k.cuenta_bancaria_id=? AND k.estado IN ('EMITIDO','ENTREGADO') AND d.estado='EMITIDO'", [a.empresaId, a.entidadId, id]) as [{ ch: unknown }];
    const [{ co }] = await q("SELECT COALESCE(SUM(monto),0) co FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='AUTORIZADO'", [a.empresaId, a.entidadId, id]) as [{ co: unknown }];
    const [{ pr }] = await q(`SELECT COALESCE(SUM(CASE WHEN t.cuenta_destino_id=? THEN t.monto ELSE 0 END),0) - COALESCE(SUM(CASE WHEN t.cuenta_origen_id=? THEN t.monto ELSE 0 END),0) pr FROM tes_transferencias_lab t
        WHERE t.empresa_id=? AND t.entidad_id=? AND t.estado='EJECUTADA' AND ((t.cuenta_destino_id=? AND t.linea_destino_id IS NULL) OR (t.cuenta_origen_id=? AND t.linea_origen_id IS NULL))`, [id, id, a.empresaId, a.entidadId, id, id]).catch(() => [{ pr: 0 }]) as [{ pr: unknown }];
    let contableCorte: number | null = null, sinConciliar: number | null = null;
    if (ext) {
      const [{ s2 }] = await q("SELECT COALESCE(SUM(d.debe-d.haber),0) s2 FROM cont_asiento_detalle d JOIN cont_asientos x ON x.id=d.asiento_id AND x.empresa_id=d.empresa_id AND x.entidad_id=d.entidad_id WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND x.estado='Registrado' AND x.fecha<=?", [a.empresaId, a.entidadId, cuentaContable, ext.hasta]) as [{ s2: unknown }];
      contableCorte = c(s2);
      const [{ sc }] = await q("SELECT COALESCE(SUM(monto),0) sc FROM tes_extracto_lineas WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='PENDIENTE' AND fecha<=?", [a.empresaId, a.entidadId, id, ext.hasta]) as [{ sc: unknown }];
      sinConciliar = c(sc);
    }
    const compartido = (compartidas.get(cuentaContable) ?? 1) > 1, banco = ext ? c(ext.saldo_final) : null;
    const dif = banco !== null && contableCorte !== null ? banco - contableCorte : null;
    filas.push({ cuentaBancariaId: id, empresaId: a.empresaId, entidadId: a.entidadId, banco: String(cb.banco), alias: String(cb.alias), moneda: String(cb.moneda), cuentaContableId: cuentaContable,
      saldoContable: d(c(s)), saldoContableAlCorte: contableCorte === null ? null : d(contableCorte), contableCompartido: compartido,
      extracto: ext ? { id: Number(ext.id), periodoHasta: ext.hasta, saldoFinal: d(c(ext.saldo_final)) } : null, saldoBancarioAcreditado: banco === null ? null : d(banco),
      ingresosEnTransito: d(c(t)), egresosEnTransito: d(c(e)), chequesPendientes: d(c(ch)), compromisosAutorizados: d(c(co)), movimientosPropiosPorConciliar: d(c(pr)),
      diferenciaConciliacion: dif === null ? null : d(dif), lineasSinConciliar: sinConciliar === null ? null : d(sinConciliar), residuoSinExplicar: dif === null || sinConciliar === null ? null : d(dif - sinConciliar),
      disponibilidadEstimada: banco === null ? null : d(banco - c(ch) - c(e) - c(co)), estado: ext ? "CON_EXTRACTO" : "SIN_EXTRACTO" });
  }
  const monedas = [...new Set(filas.map(x => x.moneda))].sort();
  const totales = monedas.map(m => { const fs = filas.filter(x => x.moneda === m), suma = (g: (x: RenglonDisponibilidad) => string | null) => fs.reduce((s, x) => s + c(g(x)), 0), conExt = fs.filter(x => x.estado === "CON_EXTRACTO");
    return { moneda: m, saldoContable: d(suma(x => x.saldoContable)), saldoBancarioAcreditado: conExt.length ? d(conExt.reduce((s, x) => s + c(x.saldoBancarioAcreditado), 0)) : null, ingresosEnTransito: d(suma(x => x.ingresosEnTransito)), egresosEnTransito: d(suma(x => x.egresosEnTransito)),
      chequesPendientes: d(suma(x => x.chequesPendientes)), compromisosAutorizados: d(suma(x => x.compromisosAutorizados)), disponibilidadEstimada: conExt.length ? d(conExt.reduce((s, x) => s + c(x.disponibilidadEstimada), 0)) : null, cuentasSinExtracto: fs.length - conExt.length }; });
  return { empresaId: a.empresaId, entidadId: a.entidadId, filas, totales, advertencia: "El saldo contable NO es disponibilidad bancaria real. La disponibilidad estimada solo se calcula con saldo bancario acreditado por extracto; sin extracto no se inventa. Laboratorio: política contable definitiva pendiente." };
}
const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvDisponibilidad = (r: ReporteDisponibilidad) => [`# Disponibilidad bancaria (laboratorio) — ${r.advertencia}`,
  "empresa,entidad,banco,alias,moneda,estado,saldo_contable,contable_compartido,extracto_hasta,saldo_bancario_acreditado,ingresos_en_transito,egresos_en_transito,cheques_pendientes,compromisos_autorizados,movimientos_propios_por_conciliar,diferencia_conciliacion,lineas_sin_conciliar,residuo_sin_explicar,disponibilidad_estimada",
  ...r.filas.map(x => [x.empresaId, x.entidadId, x.banco, x.alias, x.moneda, x.estado, x.saldoContable, x.contableCompartido ? "SI" : "NO", x.extracto?.periodoHasta ?? "", x.saldoBancarioAcreditado ?? "", x.ingresosEnTransito, x.egresosEnTransito, x.chequesPendientes, x.compromisosAutorizados, x.movimientosPropiosPorConciliar, x.diferenciaConciliacion ?? "", x.lineasSinConciliar ?? "", x.residuoSinExplicar ?? "", x.disponibilidadEstimada ?? ""].map(v => celda(String(v))).join(",")),
  ...r.totales.map(t => ["TOTAL", "", "", "", t.moneda, `SIN_EXTRACTO=${t.cuentasSinExtracto}`, t.saldoContable, "", "", t.saldoBancarioAcreditado ?? "", t.ingresosEnTransito, t.egresosEnTransito, t.chequesPendientes, t.compromisosAutorizados, "", "", "", "", t.disponibilidadEstimada ?? ""].map(v => celda(String(v))).join(","))].join("\n");
