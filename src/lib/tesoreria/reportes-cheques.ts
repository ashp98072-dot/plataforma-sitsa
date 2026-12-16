import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { hoyLocal } from "@/lib/rrhh/dates";
import { libroMayor } from "@/lib/contabilidad/reportes/reportes";
import { resolverCuentaPorRol } from "@/lib/contabilidad/cuentas-rol";
import { ErrorTes } from "./errores";
import { TIPO_EMITIDO } from "./contabilizacion";
import { listarCheques, type Cheque } from "./cheques";
import type { AmbitoTes } from "./nucleo";

/**
 * Reportes de cheques y control de correlativos (MIL-ACEL-15, laboratorio). Solo LEEN: reutilizan `listarCheques` y las tablas de chequeras y números; no inventan políticas ni formatos de bancos.
 *  - Pendientes: cheques EMITIDOS (sin entregar) y ENTREGADOS (sin cobrar) con su antigüedad respecto de la fecha de corte y la marca «vencido» solo si el propio cheque tiene fecha de vencimiento.
 *  - Control de correlativos: por chequera, cada número del rango está disponible, consumido o anulado; el reporte CUADRA cuando la suma es el rango completo y no hay huecos (un número anterior al siguiente sin registro).
 */
export type FilaPendiente = Cheque & { cuenta: number; diasDesdeCheque: number; vencido: boolean };
export type ReportePendientes = { corte: string; filas: FilaPendiente[]; porEstado: Record<"EMITIDO" | "ENTREGADO", { cantidad: number; total: string }>; aviso: string };
const dias = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000);
const centavos = (m: string) => { const [e, f = ""] = m.split("."); return BigInt(e) * BigInt(100) + BigInt((f + "00").slice(0, 2)); };
const dec = (c: bigint) => `${c / BigInt(100)}.${String(c % BigInt(100)).padStart(2, "0")}`;
const AVISO = "Reporte de laboratorio: refleja estados de Tesorería; no sustituye el libro de bancos aprobado por Contabilidad.";

export async function chequesPendientes(a: AmbitoTes, f: { cuentaBancariaId?: number; corte?: string } = {}): Promise<ReportePendientes> {
  const corte = f.corte ?? hoyLocal();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(corte)) throw new ErrorTes("Fecha de corte inválida.", 400, "CAMPO_INVALIDO");
  const base = { cuentaBancariaId: f.cuentaBancariaId, limite: 500 };
  const [em, en] = [await listarCheques(a, { ...base, estado: "EMITIDO" }), await listarCheques(a, { ...base, estado: "ENTREGADO" })];
  const filas = [...em, ...en].filter(c => c.fechaCheque <= corte).sort((x, y) => x.fechaCheque.localeCompare(y.fechaCheque) || x.numero - y.numero)
    .map(c => ({ ...c, cuenta: c.cuentaBancariaId, diasDesdeCheque: dias(c.fechaCheque, corte), vencido: c.fechaVence != null && c.fechaVence < corte }));
  const suma = (e: "EMITIDO" | "ENTREGADO") => { const s = filas.filter(c => c.estado === e); return { cantidad: s.length, total: dec(s.reduce((t, c) => t + centavos(c.monto), BigInt(0))) }; };
  return { corte, filas, porEstado: { EMITIDO: suma("EMITIDO"), ENTREGADO: suma("ENTREGADO") }, aviso: AVISO };
}

export type FilaCorrelativo = { chequeraId: number; cuentaBancariaId: number; serie: string; numeroInicial: number; numeroFinal: number; siguiente: number; estado: string; total: number; consumidos: number; anulados: number; disponibles: number; huecos: number; cuadra: boolean };
export async function controlCorrelativos(a: AmbitoTes, f: { cuentaBancariaId?: number } = {}): Promise<{ filas: FilaCorrelativo[]; cuadra: boolean; aviso: string }> {
  const p: unknown[] = [a.empresaId, a.entidadId]; let w = "";
  if (f.cuentaBancariaId) { w = " AND c.cuenta_bancaria_id=?"; p.push(f.cuentaBancariaId); }
  const [r] = await getPool().query<RowDataPacket[]>(
    `SELECT c.id, c.cuenta_bancaria_id, c.serie, c.numero_inicial, c.numero_final, c.siguiente_numero, c.estado,
            COALESCE(SUM(n.estado='CONSUMIDO'),0) consumidos, COALESCE(SUM(n.estado='ANULADO'),0) anulados, COUNT(n.id) registrados
       FROM tes_chequeras c LEFT JOIN tes_cheque_numeros n ON n.empresa_id=c.empresa_id AND n.entidad_id=c.entidad_id AND n.chequera_id=c.id
      WHERE c.empresa_id=? AND c.entidad_id=?${w} GROUP BY c.id ORDER BY c.cuenta_bancaria_id, c.serie, c.numero_inicial`, p);
  const filas = r.map(x => {
    const ini = Number(x.numero_inicial), fin = Number(x.numero_final), sig = Number(x.siguiente_numero);
    const total = fin - ini + 1, usados = sig - ini, disponibles = fin - sig + 1, registrados = Number(x.registrados);
    return { chequeraId: Number(x.id), cuentaBancariaId: Number(x.cuenta_bancaria_id), serie: x.serie as string, numeroInicial: ini, numeroFinal: fin, siguiente: sig, estado: x.estado as string, total,
      consumidos: Number(x.consumidos), anulados: Number(x.anulados), disponibles, huecos: usados - registrados, cuadra: registrados === usados && Number(x.consumidos) + Number(x.anulados) === usados && usados + disponibles === total };
  });
  return { filas, cuadra: filas.every(x => x.cuadra), aviso: AVISO };
}

const celda = (v: string | number | null) => { const t = String(v ?? ""); const s = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export function csvPendientes(r: ReportePendientes): string {
  const f = [`# ${r.aviso}`, `# reporte=cheques-pendientes corte=${r.corte}`, "cuenta,serie,numero,estado,fecha_cheque,fecha_vence,dias,vencido,beneficiario,moneda,monto,voucher"];
  for (const c of r.filas) f.push([c.cuenta, c.serie, c.numero, c.estado, c.fechaCheque, c.fechaVence, c.diasDesdeCheque, c.vencido ? "SI" : "NO", c.beneficiario, c.moneda, c.monto, c.voucher].map(celda).join(","));
  f.push(["TOTAL", "", "", `emitidos=${r.porEstado.EMITIDO.cantidad}`, "", "", "", "", `entregados=${r.porEstado.ENTREGADO.cantidad}`, "", "", ""].map(celda).join(","));
  return f.join("\n") + "\n";
}
export function csvCorrelativos(r: Awaited<ReturnType<typeof controlCorrelativos>>): string {
  const f = [`# ${r.aviso}`, "# reporte=control-correlativos", "cuenta,chequera,serie,inicial,final,siguiente,estado,total,consumidos,anulados,disponibles,huecos,cuadra"];
  for (const x of r.filas) f.push([x.cuentaBancariaId, x.chequeraId, x.serie, x.numeroInicial, x.numeroFinal, x.siguiente, x.estado, x.total, x.consumidos, x.anulados, x.disponibles, x.huecos, x.cuadra ? "SI" : "NO"].map(celda).join(","));
  return f.join("\n") + "\n";
}

/**
 * Conciliación del auxiliar de tránsito bancario: el Mayor de la cuenta con rol TRANSITO_BANCARIO (cheques y transferencias emitidos que el banco aún no refleja) debe igualar el auxiliar de Tesorería
 * (desembolsos EMITIDOS sin liquidar). Reutiliza `libroMayor`; no calcula saldos propios. Sin cuenta configurada para el rol, informa «sin configurar» en lugar de inventar una.
 */
export type ConciliacionTransito = { configurado: boolean; mayor: string | null; auxiliar: string; diferencia: string | null; cuadra: boolean | null; desembolsos: number; sinContabilizar: { cantidad: number; total: string }; aviso: string };
export async function conciliacionTransito(a: AmbitoTes): Promise<ConciliacionTransito> {
  // Auxiliar = emitidos CON evento contable vigente (los que el Mayor debe reflejar); los emitidos sin evento (política que no contabilizaba) se informan aparte, nunca se mezclan.
  const [aux] = await getPool().query<RowDataPacket[]>(`SELECT COUNT(*) n, COALESCE(SUM(d.monto),0) total,
      COALESCE(SUM(CASE WHEN ev.id IS NULL THEN 1 ELSE 0 END),0) sin_n, COALESCE(SUM(CASE WHEN ev.id IS NULL THEN d.monto ELSE 0 END),0) sin_total
    FROM tes_desembolsos d LEFT JOIN cont_eventos ev ON ev.empresa_id=d.empresa_id AND ev.entidad_id=d.entidad_id AND ev.tipo_evento=? AND ev.origen_tipo='TES_DESEMBOLSO' AND ev.origen_id=d.id AND ev.reverso_de_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=ev.empresa_id AND r.entidad_id=ev.entidad_id AND r.reverso_de_id=ev.id)
    WHERE d.empresa_id=? AND d.entidad_id=? AND d.estado='EMITIDO' AND d.moneda='GTQ'`, [TIPO_EMITIDO, a.empresaId, a.entidadId]);
  const dos = (v: unknown) => { const t = String(v); return t.includes(".") ? t : `${t}.00`; };
  const sinContabilizar = { cantidad: Number(aux[0].sin_n), total: dos(aux[0].sin_total) };
  const auxiliar = dec(centavos(dos(aux[0].total)) - centavos(sinContabilizar.total));
  let cuentaId: number;
  try { cuentaId = (await resolverCuentaPorRol({ empresaId: a.empresaId, entidadId: a.entidadId, rol: "TRANSITO_BANCARIO" })).id; }
  catch { return { configurado: false, mayor: null, auxiliar, diferencia: null, cuadra: null, desembolsos: Number(aux[0].n) - sinContabilizar.cantidad, sinContabilizar, aviso: "Sin cuenta configurada para TRANSITO_BANCARIO: no hay Mayor que conciliar." }; }
  const m = await libroMayor(a.empresaId, a.entidadId, cuentaId, {});
  const firmado = (v: string) => (v.startsWith("-") ? -centavos(v.slice(1)) : centavos(v));
  const mayorC = -firmado(m.totales.saldoFinal), dif = centavos(auxiliar) - mayorC;
  const mayor = mayorC < BigInt(0) ? `-${dec(-mayorC)}` : dec(mayorC);
  return { configurado: true, mayor, auxiliar, diferencia: dec(dif < BigInt(0) ? -dif : dif), cuadra: dif === BigInt(0), desembolsos: Number(aux[0].n) - sinContabilizar.cantidad, sinContabilizar, aviso: "Auxiliar de Tesorería (emitidos sin liquidar, GTQ) contra el Mayor de TRANSITO_BANCARIO (saldo acreedor). Reporte de laboratorio." };
}
