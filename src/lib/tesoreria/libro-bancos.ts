import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { ErrorTes, ErroresTes } from "./errores";
import { conTxTes, entero, texto, type ActorTes, type AmbitoTes } from "./nucleo";
import { ORIGENES_DESEMBOLSO, ORIGENES_DESEMBOLSO_FONDOS_LAB } from "./desembolsos-origenes";
import { TIPO_EMITIDO } from "./contabilizacion";

/**
 * Libro de bancos NEUTRAL y reportes de cheques anulados (MIL-ACEL-17 C; laboratorio). Es una VISTA sobre movimientos que Tesorería ya acreditó (egresos EMITIDOS/LIQUIDADOS e ingresos REGISTRADOS):
 * no crea movimientos, no calcula saldos históricos y no conoce el TIPOTR de Milenium. La clasificación TIPOTR es CONFIGURABLE por entidad (clave de movimiento → código); sin configurar, «SIN CLASIFICAR».
 * El saldo acumulado parte de 0 salvo que el usuario DECLARE un saldo inicial, que se etiqueta como declarado (no acreditado).
 */
export const CLAVES_MOVIMIENTO = ["EGRESO_CHEQUE", "EGRESO_TRANSFERENCIA", "EGRESO_DEVOLUCION_CLIENTE", "INGRESO_CXC_COBRO", "INGRESO_CXC_ANTICIPO_CLIENTE", "INGRESO_CXP_DEVOLUCION_ANTICIPO"] as const;
export type ClaveMovimiento = (typeof CLAVES_MOVIMIENTO)[number];
const AVISO = "Libro de bancos de laboratorio: vista neutral de movimientos de Tesorería; la clasificación TIPOTR es configurable y no está homologada con Milenium.";
const SIN_CLASIFICAR = "SIN CLASIFICAR";
const centavos = (m: string) => { const neg = m.startsWith("-"), [e, f = ""] = (neg ? m.slice(1) : m).split("."); const v = BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); return neg ? -v : v; };
const dec = (c: bigint) => `${c < BigInt(0) ? "-" : ""}${(c < BigInt(0) ? -c : c) / BigInt(100)}.${String((c < BigInt(0) ? -c : c) % BigInt(100)).padStart(2, "0")}`;
const fechaOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const VACIO = [[], []] as unknown as [RowDataPacket[], never];
const tolera = async <T>(fn: () => Promise<T>, vacio: T): Promise<T> => { try { return await fn(); } catch (e) { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return vacio; throw e; } };

// ── Clasificación TIPOTR configurable ──
export type ConfigTipotr = { clave: ClaveMovimiento; tipotr: string | null; descripcion: string | null; actualizadoPor: number; en: string };
export async function guardarTipotr(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<{ config: ConfigTipotr; reutilizado: boolean }> {
  const clave = String(d.clave ?? "") as ClaveMovimiento;
  if (!(CLAVES_MOVIMIENTO as readonly string[]).includes(clave)) throw new ErrorTes("Clave de movimiento desconocida.", 400, "CAMPO_INVALIDO");
  const tipotr = d.tipotr == null || d.tipotr === "" ? null : String(d.tipotr).trim().toUpperCase();
  if (tipotr != null && !/^[A-Z0-9_-]{1,20}$/.test(tipotr)) throw new ErrorTes("Código TIPOTR inválido (hasta 20 caracteres alfanuméricos).", 400, "CAMPO_INVALIDO");
  const descripcion = texto(d.descripcion, "Descripción", 200, false);
  return conTxTes(a, actor, async c => {
    const [v] = await c.query<RowDataPacket[]>("SELECT id, tipotr, descripcion FROM tes_tipotr_lab WHERE empresa_id=? AND entidad_id=? AND clave=? AND activa=1 FOR UPDATE", [a.empresaId, a.entidadId, clave]);
    if (v.length && (v[0].tipotr ?? null) === tipotr && (v[0].descripcion ?? null) === (descripcion ?? null)) return { config: (await leerVigentes(a, c)).find(x => x.clave === clave)!, reutilizado: true };
    if (v.length) await c.query("UPDATE tes_tipotr_lab SET activa=NULL WHERE id=?", [v[0].id]);
    await c.execute<ResultSetHeader>("INSERT INTO tes_tipotr_lab (empresa_id, entidad_id, clave, tipotr, descripcion, actualizado_por) VALUES (?,?,?,?,?,?)", [a.empresaId, a.entidadId, clave, tipotr, descripcion, actor.id]);
    return { config: (await leerVigentes(a, c)).find(x => x.clave === clave)!, reutilizado: false };
  });
}
async function leerVigentes(a: AmbitoTes, c: { query: (s: string, p: unknown[]) => Promise<unknown> } = getPool()): Promise<ConfigTipotr[]> {
  const [r] = (await c.query("SELECT clave, tipotr, descripcion, actualizado_por, DATE_FORMAT(actualizado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_tipotr_lab WHERE empresa_id=? AND entidad_id=? AND activa=1 ORDER BY clave", [a.empresaId, a.entidadId])) as [RowDataPacket[]];
  return r.map(x => ({ clave: x.clave as ClaveMovimiento, tipotr: x.tipotr ?? null, descripcion: x.descripcion ?? null, actualizadoPor: Number(x.actualizado_por), en: String(x.en) }));
}
/** Configuración vigente y su historial (los cambios no borran: la versión anterior queda inactiva). */
export async function listarTipotr(a: AmbitoTes) {
  const vigentes = await tolera(() => leerVigentes(a), [] as ConfigTipotr[]);
  const [h] = await tolera(() => getPool().query<RowDataPacket[]>("SELECT clave, tipotr, descripcion, activa IS NOT NULL vigente, actualizado_por, DATE_FORMAT(actualizado_en,'%Y-%m-%d %H:%i:%s') en FROM tes_tipotr_lab WHERE empresa_id=? AND entidad_id=? ORDER BY id", [a.empresaId, a.entidadId]), VACIO);
  return { claves: [...CLAVES_MOVIMIENTO], vigentes, historial: h.map(x => ({ clave: String(x.clave), tipotr: x.tipotr ?? null, descripcion: x.descripcion ?? null, vigente: Number(x.vigente) === 1, actualizadoPor: Number(x.actualizado_por), en: String(x.en) })) };
}

// ── Libro de bancos ──
export type LineaLibro = { fecha: string; clave: ClaveMovimiento | string; tipotr: string; documento: string | null; referencia: string | null; tercero: string | null; debe: string; haber: string; acumulado: string; estadoBanco: "CONCILIADO" | "EN_TRANSITO" | "PENDIENTE"; origen: { tipo: "DESEMBOLSO" | "INGRESO"; id: number }; asientoId: number | null };
export async function libroBancos(a: AmbitoTes, f: { cuentaBancariaId: number; desde: string; hasta: string; saldoInicialDeclarado?: string | null }) {
  const cuenta = entero(f.cuentaBancariaId, "Cuenta bancaria");
  if (!fechaOk(f.desde) || !fechaOk(f.hasta) || f.desde > f.hasta) throw new ErrorTes("Rango de fechas inválido.", 400, "CAMPO_INVALIDO");
  let inicial = BigInt(0);
  if (f.saldoInicialDeclarado != null && f.saldoInicialDeclarado !== "") { if (!/^-?\d{1,12}\.\d{2}$/.test(f.saldoInicialDeclarado)) throw new ErrorTes("Saldo inicial declarado inválido (dos decimales).", 400, "CAMPO_INVALIDO"); inicial = centavos(f.saldoInicialDeclarado); }
  const p = getPool(), w = [a.empresaId, a.entidadId, cuenta];
  const [cb] = await p.query<RowDataPacket[]>("SELECT banco, alias, moneda FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=?", w);
  if (!cb.length) throw ErroresTes.noEncontrado("Cuenta bancaria");
  const cfg = new Map((await tolera(() => leerVigentes(a), [] as ConfigTipotr[])).map(x => [x.clave as string, x.tipotr]));
  const tipotr = (clave: string) => cfg.get(clave) ?? SIN_CLASIFICAR;
  // UAT-03 P0-02: el asiento de EMISIÓN de cada desembolso se resuelve por la relación persistida (vínculo de origen → tipo de evento del contrato propietario → evento con origen TES_DESEMBOLSO), nunca por importe ni fecha.
  // Un desembolso con origen externo (p. ej. devolución de anticipo) NO usa el evento genérico de proveedores; sin vínculo se usa TES_DESEMBOLSO_EMITIDO. El reverso (reverso_de_id) no es la emisión.
  const origenes = { ...ORIGENES_DESEMBOLSO, ...ORIGENES_DESEMBOLSO_FONDOS_LAB }, hayOrigen = await tolera(async () => { await p.query("SELECT 1 FROM tes_desembolso_origen_lab LIMIT 1"); return true; }, false);
  const tipoEmision = hayOrigen
    ? `COALESCE((SELECT CASE o2.origen_tipo ${Object.entries(origenes).map(([k, v]) => `WHEN '${k}' THEN '${v.tipoEvento}'`).join(" ")} ELSE '__ORIGEN_DESCONOCIDO__' END FROM tes_desembolso_origen_lab o2 WHERE o2.empresa_id=d.empresa_id AND o2.entidad_id=d.entidad_id AND o2.desembolso_id=d.id LIMIT 1), '${TIPO_EMITIDO}')`
    : `'${TIPO_EMITIDO}'`;
  const consultaEg = async (asientoExpr: string) => p.query<RowDataPacket[]>(`SELECT d.id, d.instrumento, d.numero_voucher, d.referencia_pago, d.beneficiario_nombre, d.monto, d.estado, DATE_FORMAT(d.fecha_documento,'%Y-%m-%d') fecha,
      ${asientoExpr} asiento_id,
      ${await (async () => ((await tolera(async () => { await p.query("SELECT 1 FROM tes_desembolso_origen_lab LIMIT 1"); return true; }, false)) ? "EXISTS (SELECT 1 FROM tes_desembolso_origen_lab o WHERE o.empresa_id=d.empresa_id AND o.entidad_id=d.entidad_id AND o.desembolso_id=d.id AND o.origen_tipo='CXC_DEVOLUCION_ANTICIPO')" : "0"))()} dev
    FROM tes_desembolsos d WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_bancaria_id=? AND d.estado IN ('EMITIDO','LIQUIDADO') AND d.fecha_documento BETWEEN ? AND ? ORDER BY d.fecha_documento, d.id`, [...w, f.desde, f.hasta]);
  const resolverPorEvento = `COALESCE(d.asiento_id, (SELECT ev.asiento_id FROM cont_eventos ev JOIN cont_asientos ax ON ax.empresa_id=ev.empresa_id AND ax.entidad_id=ev.entidad_id AND ax.id=ev.asiento_id AND ax.estado='Registrado'
         WHERE ev.empresa_id=d.empresa_id AND ev.entidad_id=d.entidad_id AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=d.id AND ev.reverso_de_id IS NULL AND ev.tipo_evento=${tipoEmision} ORDER BY ev.id LIMIT 1))`;   // requiere las tablas del motor contable; en esquemas de solo Tesorería se usa la columna propia
  const [eg] = await consultaEg(resolverPorEvento).catch((x: { code?: string }) => { if (x?.code === "ER_NO_SUCH_TABLE" || x?.code === "ER_BAD_FIELD_ERROR") return consultaEg("d.asiento_id"); throw x; });
  const [ig] = await tolera(() => p.query<RowDataPacket[]>(`SELECT i.id, i.origen_tipo, i.origen_id, i.referencia, i.monto, i.conciliacion, i.evento_id, DATE_FORMAT(i.fecha,'%Y-%m-%d') fecha, (SELECT e.asiento_id FROM cont_eventos e WHERE e.id=i.evento_id) asiento_id
    FROM tes_ingresos_lab i WHERE i.empresa_id=? AND i.entidad_id=? AND i.cuenta_bancaria_id=? AND i.estado='REGISTRADO' AND i.fecha BETWEEN ? AND ? ORDER BY i.fecha, i.id`, [...w, f.desde, f.hasta]), VACIO);
  const [exD] = await p.query<RowDataPacket[]>("SELECT COUNT(*) n, COALESCE(SUM(monto),0) t FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='ANULADO' AND fecha_documento BETWEEN ? AND ?", [...w, f.desde, f.hasta]);
  const [exI] = await tolera(() => p.query<RowDataPacket[]>("SELECT COUNT(*) n, COALESCE(SUM(monto),0) t FROM tes_ingresos_lab WHERE empresa_id=? AND entidad_id=? AND cuenta_bancaria_id=? AND estado='REVERTIDO' AND fecha BETWEEN ? AND ?", [...w, f.desde, f.hasta]), [[{ n: 0, t: "0" }], []] as unknown as [RowDataPacket[], never]);
  type Mov = Omit<LineaLibro, "acumulado"> & { orden: number; id: number };
  const movs: Mov[] = [
    ...ig.map(x => { const clave = `INGRESO_${x.origen_tipo}`; return { fecha: x.fecha as string, clave, tipotr: tipotr(clave), documento: `ING-${x.id}`, referencia: x.referencia ?? null, tercero: `${x.origen_tipo} #${x.origen_id}`, debe: dec(centavos(String(x.monto))), haber: "0.00", estadoBanco: (x.conciliacion === "CONCILIADO" ? "CONCILIADO" : "PENDIENTE") as LineaLibro["estadoBanco"], origen: { tipo: "INGRESO" as const, id: Number(x.id) }, asientoId: x.asiento_id == null ? null : Number(x.asiento_id), orden: 0, id: Number(x.id) }; }),
    ...eg.map(x => { const clave = Number(x.dev) === 1 ? "EGRESO_DEVOLUCION_CLIENTE" : x.instrumento === "CHEQUE" ? "EGRESO_CHEQUE" : "EGRESO_TRANSFERENCIA"; return { fecha: x.fecha as string, clave, tipotr: tipotr(clave), documento: x.numero_voucher ?? null, referencia: x.referencia_pago ?? null, tercero: x.beneficiario_nombre as string, debe: "0.00", haber: dec(centavos(String(x.monto))), estadoBanco: (x.estado === "LIQUIDADO" ? "CONCILIADO" : "EN_TRANSITO") as LineaLibro["estadoBanco"], origen: { tipo: "DESEMBOLSO" as const, id: Number(x.id) }, asientoId: x.asiento_id == null ? null : Number(x.asiento_id), orden: 1, id: Number(x.id) }; }),
  ].sort((x, y) => x.fecha.localeCompare(y.fecha) || x.orden - y.orden || x.id - y.id);
  let acum = inicial, tIng = BigInt(0), tEgr = BigInt(0), transito = BigInt(0), pend = BigInt(0);
  const lineas: LineaLibro[] = movs.map(({ orden: _o, id: _i, ...m }) => {
    const d = centavos(m.debe), h = centavos(m.haber); acum += d - h; tIng += d; tEgr += h;
    if (m.estadoBanco === "EN_TRANSITO") transito += h; if (m.origen.tipo === "INGRESO" && m.estadoBanco === "PENDIENTE") pend += d;
    return { ...m, acumulado: dec(acum) };
  });
  return {
    cuentaBancariaId: cuenta, banco: { banco: String(cb[0].banco), alias: String(cb[0].alias), moneda: String(cb[0].moneda) }, desde: f.desde, hasta: f.hasta,
    saldoInicial: { valor: dec(inicial), acreditado: false, origen: f.saldoInicialDeclarado ? "DECLARADO_POR_EL_USUARIO" : "NO_ACREDITADO (se parte de 0.00)" },
    lineas, totales: { ingresos: dec(tIng), egresos: dec(tEgr), neto: dec(tIng - tEgr), egresosEnTransito: dec(transito), ingresosPendientesDeConciliar: dec(pend) }, saldoFinalCalculado: dec(acum),
    sinClasificar: lineas.filter(l => l.tipotr === SIN_CLASIFICAR).length,
    excluidos: { desembolsosAnulados: { cantidad: Number(exD[0].n), total: dec(centavos(String(exD[0].t))) }, ingresosRevertidos: { cantidad: Number(exI[0].n), total: dec(centavos(String(exI[0].t))) } },
    aviso: AVISO,
  };
}
const celda = (v: string | number | null) => { const t = String(v ?? ""); const s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export function csvLibroBancos(r: Awaited<ReturnType<typeof libroBancos>>): string {
  const f = [`# ${r.aviso}`, `# reporte=libro-de-bancos cuenta=${r.cuentaBancariaId} desde=${r.desde} hasta=${r.hasta} saldo_inicial=${r.saldoInicial.valor} (${r.saldoInicial.origen})`, "fecha,clave,tipotr,documento,referencia,tercero,debe,haber,acumulado,estado_banco,origen,origen_id,asiento"];
  for (const l of r.lineas) f.push([l.fecha, l.clave, l.tipotr, l.documento, l.referencia, l.tercero, l.debe, l.haber, l.acumulado, l.estadoBanco, l.origen.tipo, l.origen.id, l.asientoId].map(celda).join(","));
  f.push(["TOTAL", "", "", "", "", "", r.totales.ingresos, r.totales.egresos, r.saldoFinalCalculado, "", "", "", ""].map(celda).join(","));
  return f.join("\n") + "\n";
}
export async function xlsxLibroBancos(r: Awaited<ReturnType<typeof libroBancos>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Libro de bancos");
  ws.addRow(["Libro de bancos (neutral)"]).font = { bold: true, size: 14 }; ws.addRow([r.aviso]); ws.addRow([`Cuenta ${r.banco.banco} — ${r.banco.alias} (${r.banco.moneda}) · ${r.desde} a ${r.hasta}`]); ws.addRow([`Saldo inicial: ${r.saldoInicial.valor} (${r.saldoInicial.origen})`]); ws.addRow([]);
  ws.addRow(["Fecha", "Clave", "TIPOTR", "Documento", "Referencia", "Tercero", "Debe", "Haber", "Acumulado", "Estado banco", "Origen", "Origen id", "Asiento"]).font = { bold: true };
  for (const l of r.lineas) { const row = ws.addRow([l.fecha, l.clave, l.tipotr, l.documento, l.referencia, l.tercero, Number(l.debe), Number(l.haber), Number(l.acumulado), l.estadoBanco, l.origen.tipo, l.origen.id, l.asientoId]); for (const i of [7, 8, 9]) row.getCell(i).numFmt = "#,##0.00"; }
  const t = ws.addRow(["TOTAL", "", "", "", "", "", Number(r.totales.ingresos), Number(r.totales.egresos), Number(r.saldoFinalCalculado)]); t.font = { bold: true }; for (const i of [7, 8, 9]) t.getCell(i).numFmt = "#,##0.00";
  ws.getColumn(2).width = 30; ws.getColumn(6).width = 32; return Buffer.from(await wb.xlsx.writeBuffer());
}

// ── Cheques anulados ──
export type FilaAnulado = { tipo: "CHEQUE_ANULADO" | "NUMERO_INUTILIZADO"; cuentaBancariaId: number; serie: string; numero: number; motivo: string | null; anuladoPor: number | null; anuladoEn: string | null; chequeId: number | null; voucher: string | null; beneficiario: string | null; monto: string | null; moneda: string | null; impresiones: number | null };
export async function chequesAnulados(a: AmbitoTes, f: { cuentaBancariaId?: number; desde?: string; hasta?: string } = {}) {
  for (const x of [f.desde, f.hasta]) if (x != null && !fechaOk(x)) throw new ErrorTes("Fecha inválida.", 400, "CAMPO_INVALIDO");
  const cond = ["n.empresa_id=?", "n.entidad_id=?", "n.estado='ANULADO'"], p: unknown[] = [a.empresaId, a.entidadId];
  if (f.cuentaBancariaId) { cond.push("n.cuenta_bancaria_id=?"); p.push(entero(f.cuentaBancariaId, "Cuenta bancaria")); }
  if (f.desde) { cond.push("DATE(n.anulado_en)>=?"); p.push(f.desde); } if (f.hasta) { cond.push("DATE(n.anulado_en)<=?"); p.push(f.hasta); }
  const [r] = await getPool().query<RowDataPacket[]>(`SELECT n.cuenta_bancaria_id, n.serie, n.numero, COALESCE(n.motivo, k.motivo_anulacion) motivo, COALESCE(n.anulado_por, k.anulado_por) anulado_por, DATE_FORMAT(n.anulado_en,'%Y-%m-%d %H:%i:%s') anulado_en, k.id cheque_id, k.impresiones, d.numero_voucher, d.beneficiario_nombre, d.monto, d.moneda
      FROM tes_cheque_numeros n LEFT JOIN tes_cheques k ON k.empresa_id=n.empresa_id AND k.entidad_id=n.entidad_id AND k.numero_id=n.id
      LEFT JOIN tes_desembolsos d ON d.empresa_id=k.empresa_id AND d.entidad_id=k.entidad_id AND d.id=k.desembolso_id
     WHERE ${cond.join(" AND ")} ORDER BY n.cuenta_bancaria_id, n.serie, n.numero`, p);
  const filas: FilaAnulado[] = r.map(x => ({ tipo: x.cheque_id == null ? "NUMERO_INUTILIZADO" : "CHEQUE_ANULADO", cuentaBancariaId: Number(x.cuenta_bancaria_id), serie: String(x.serie), numero: Number(x.numero), motivo: x.motivo ?? null, anuladoPor: x.anulado_por == null ? null : Number(x.anulado_por),
    anuladoEn: x.anulado_en ?? null, chequeId: x.cheque_id == null ? null : Number(x.cheque_id), voucher: x.numero_voucher ?? null, beneficiario: x.beneficiario_nombre ?? null, monto: x.monto == null ? null : dec(centavos(String(x.monto))), moneda: x.moneda ?? null, impresiones: x.impresiones == null ? null : Number(x.impresiones) }));
  const conMonto = filas.filter(x => x.monto != null);
  return { filas, totales: { cheques: filas.filter(x => x.tipo === "CHEQUE_ANULADO").length, numerosInutilizados: filas.filter(x => x.tipo === "NUMERO_INUTILIZADO").length, monto: dec(conMonto.reduce((s, x) => s + centavos(x.monto!), BigInt(0))) },
    aviso: "Reporte de laboratorio. Un número anulado nunca se reutiliza; el monto es el del documento anulado y no representa un movimiento bancario." };
}
export function csvChequesAnulados(r: Awaited<ReturnType<typeof chequesAnulados>>): string {
  const f = [`# ${r.aviso}`, "# reporte=cheques-anulados", "tipo,cuenta,serie,numero,motivo,anulado_por,anulado_en,cheque,voucher,beneficiario,moneda,monto,impresiones"];
  for (const x of r.filas) f.push([x.tipo, x.cuentaBancariaId, x.serie, x.numero, x.motivo, x.anuladoPor, x.anuladoEn, x.chequeId, x.voucher, x.beneficiario, x.moneda, x.monto, x.impresiones].map(celda).join(","));
  f.push(["TOTAL", "", "", `cheques=${r.totales.cheques}`, `inutilizados=${r.totales.numerosInutilizados}`, "", "", "", "", "", "", r.totales.monto, ""].map(celda).join(","));
  return f.join("\n") + "\n";
}
export async function xlsxChequesAnulados(r: Awaited<ReturnType<typeof chequesAnulados>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Cheques anulados");
  ws.addRow(["Cheques anulados y números inutilizados"]).font = { bold: true, size: 14 }; ws.addRow([r.aviso]); ws.addRow([]);
  ws.addRow(["Tipo", "Cuenta", "Serie", "Número", "Motivo", "Anulado por", "Anulado en", "Cheque", "Voucher", "Beneficiario", "Moneda", "Monto", "Impresiones"]).font = { bold: true };
  for (const x of r.filas) { const row = ws.addRow([x.tipo, x.cuentaBancariaId, x.serie, x.numero, x.motivo, x.anuladoPor, x.anuladoEn, x.chequeId, x.voucher, x.beneficiario, x.moneda, x.monto == null ? null : Number(x.monto), x.impresiones]); row.getCell(12).numFmt = "#,##0.00"; }
  ws.addRow(["TOTAL", "", "", "", "", "", "", "", "", "", "", Number(r.totales.monto)]).font = { bold: true }; ws.getColumn(5).width = 40; ws.getColumn(10).width = 30; return Buffer.from(await wb.xlsx.writeBuffer());
}
