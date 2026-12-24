/**
 * MIL-ACEL-CIERRE-04 P0-C (Q03) — SOLO laboratorio: conciliación del módulo REAL de combustible (flota_cb2_consumos / flota_cb2_facturas) contra CxP.
 *  - Lee los consumos identificados (vehículo, vale, galones, precio, monto) y la factura asociada del módulo de combustible; NO escribe en ellos ni genera asientos.
 *  - La factura de combustible se enlaza con la factura de CxP por (empresa, entidad, proveedor, serie_norm, numero_norm): la misma identidad documental que usa CxP.
 *  - El saldo pendiente NO se recalcula con una fórmula paralela: se toma de `obtenerEstadoCuentaCxp` (cálculo canónico del escritor/lector de CxP: pagos REGISTRADOS,
 *    anticipos, notas de crédito y anulación), por lo que refleja pagos parciales/totales, notas de crédito y facturas anuladas tal como las ve Cuentas por Pagar.
 *  - Aislamiento: consumos por empresa; la factura de CxP se busca solo en la entidad del ámbito (otra entidad = SIN_FACTURA_CXP).
 */
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import Decimal from "decimal.js";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTx } from "@/lib/contabilidad/estados/estados";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { obtenerEstadoCuentaCxp } from "@/lib/contabilidad/cxp/estado-cuenta";
import type { FilaEstadoCuenta } from "@/lib/contabilidad/cxp/estado-cuenta-shared";

export class ErrorCombReal extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const err = (m: string, c: string, s = 409) => new ErrorCombReal(m, c, s);
const D = (v: unknown) => new Decimal(String(v ?? "0"));
const MAX_FACTURAS = 1000;

export type FiltrosCombReal = { proveedorId?: number; desde?: string; hasta?: string; page?: number; pageSize?: number };
const fechaOk = (v: unknown) => { if (v == null || v === "") return undefined; const s = String(v); const t = new Date(`${s}T00:00:00Z`).getTime(); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) throw err("Fecha inválida (AAAA-MM-DD).", "CAMPO_INVALIDO", 400); return s; };
const enteroOpc = (v: unknown, campo: string) => { if (v == null || v === "") return undefined; const n = Number(v); if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) throw err(`${campo} inválido.`, "CAMPO_INVALIDO", 400); return n; };

export function normalizarFiltrosCombReal(x: Record<string, unknown>): FiltrosCombReal {
  const pageSize = Math.min(Math.max(1, Number(x.pageSize ?? 200) || 200), 500), page = Math.max(1, Number(x.page ?? 1) || 1);
  return { proveedorId: enteroOpc(x.proveedorId, "proveedorId"), desde: fechaOk(x.desde), hasta: fechaOk(x.hasta), page, pageSize };
}

const prep = async (c: PoolConnection, e: number, a: AmbitoContable) => {
  const r = await autorizarFiscalB1Tx(c, { usuarioId: a.usuarioId, empresaId: e, entidadId: a.entidadId, accion: "consulta" });
  if (!r.permitido) throw err("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
  if (!(await esLaboratorioTx(c))) throw err("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
};

/** Filas del estado de cuenta canónico de CxP por proveedor (todas las monedas, incluidas pagadas y anuladas), indexadas por factura. */
async function saldosCanonicos(empresaId: number, entidadId: number, proveedores: number[]): Promise<Map<number, FilaEstadoCuenta>> {
  const m = new Map<number, FilaEstadoCuenta>();
  for (const proveedorId of proveedores) for (const moneda of ["SIN_MONEDA", "GTQ", "USD"] as const) {
    for (let page = 1; page <= 50; page++) {
      const r = await obtenerEstadoCuentaCxp(empresaId, entidadId, { proveedorId, incluirPagadas: true, incluirAnuladas: true, moneda, page, pageSize: 500 }, { verPagos: false, verFiscal: false });
      for (const f of r.filas) m.set(f.facturaId, f);
      if (page * r.pageSize >= r.totalReal) break;
    }
  }
  return m;
}

export async function conciliarCombustibleReal(empresaId: number, ambito: AmbitoContable, f: FiltrosCombReal) {
  return conTx(async c => {
    await prep(c, empresaId, ambito);
    const [cf] = await c.query<RowDataPacket[]>("SELECT CAST(tol_importe AS CHAR) ti FROM cont_comb_config_lab WHERE empresa_id=? AND entidad_id=?", [empresaId, ambito.entidadId]);
    const tol = D(cf[0]?.ti ?? "0");
    const w = ["k.empresa_id=?"], p: (string | number)[] = [empresaId];
    if (f.proveedorId) { w.push("k.proveedor_id=?"); p.push(f.proveedorId); }
    if (f.desde) { w.push("k.fecha_consumo>=?"); p.push(f.desde); }
    if (f.hasta) { w.push("k.fecha_consumo<=?"); p.push(f.hasta); }
    const donde = w.join(" AND "), page = f.page ?? 1, pageSize = f.pageSize ?? 200;
    const [tot] = await c.query<RowDataPacket[]>(`SELECT COUNT(*) n FROM flota_cb2_consumos k WHERE ${donde}`, p);
    const [cs] = await c.query<RowDataPacket[]>(`SELECT k.id, k.proveedor_id, k.vehiculo_id, k.factura_id, k.estado_factura, DATE_FORMAT(k.fecha_consumo,'%Y-%m-%d') fecha, k.numero_vale, k.vale_norm,
        CAST(k.galones AS CHAR) galones, CAST(k.precio AS CHAR) precio, CAST(k.monto AS CHAR) monto, k.moneda, v.placa
      FROM flota_cb2_consumos k LEFT JOIN flota_vehiculos v ON v.id=k.vehiculo_id WHERE ${donde} ORDER BY k.id DESC LIMIT ? OFFSET ?`, [...p, pageSize, (page - 1) * pageSize]);
    const [dups] = await c.query<RowDataPacket[]>(`SELECT k.proveedor_id, k.vale_norm, GROUP_CONCAT(k.id ORDER BY k.id) ids FROM flota_cb2_consumos k WHERE ${donde} GROUP BY k.proveedor_id, k.vale_norm HAVING COUNT(*)>1`, p);
    const dupDe = new Map<number, number[]>();
    for (const d of dups) { const ids = String(d.ids).split(",").map(Number); for (const i of ids) dupDe.set(i, ids.filter(o => o !== i)); }
    // Facturas de combustible del filtro, con su identidad documental y el agregado de sus consumos
    const [fs] = await c.query<RowDataPacket[]>(`SELECT cf.id, cf.proveedor_id, cf.serie, cf.numero, cf.serie_norm, cf.numero_norm, cf.moneda, CAST(cf.total_documental AS CHAR) total_doc,
        COUNT(k.id) n_consumos, CAST(SUM(k.monto) AS CHAR) suma_monto, CAST(SUM(k.galones) AS CHAR) suma_galones
      FROM flota_cb2_consumos k JOIN flota_cb2_facturas cf ON cf.empresa_id=k.empresa_id AND cf.proveedor_id=k.proveedor_id AND cf.id=k.factura_id
      WHERE ${donde} GROUP BY cf.id ORDER BY cf.id LIMIT ${MAX_FACTURAS + 1}`, p);
    const advertencias: string[] = [];
    if (fs.length > MAX_FACTURAS) { fs.pop(); advertencias.push(`Se muestran las primeras ${MAX_FACTURAS} facturas del filtro; acote por proveedor o fechas.`); }
    const cxpPor = new Map<string, number>();
    if (fs.length) {
      const [cx] = await c.query<RowDataPacket[]>(`SELECT id, proveedor_id, serie_norm, numero_norm FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND proveedor_id IN (${[...new Set(fs.map(x => Number(x.proveedor_id)))].map(() => "?").join(",")})`,
        [empresaId, ambito.entidadId, ...new Set(fs.map(x => Number(x.proveedor_id)))]);
      for (const x of cx) cxpPor.set(`${x.proveedor_id}|${x.serie_norm}|${x.numero_norm}`, Number(x.id));
    }
    const idsCxp = [...new Set(fs.map(x => cxpPor.get(`${x.proveedor_id}|${x.serie_norm}|${x.numero_norm}`)).filter((v): v is number => v != null))];
    const contab = new Set<number>();
    if (idsCxp.length) {
      const [ev] = await c.query<RowDataPacket[]>(`SELECT DISTINCT e.origen_id FROM cont_eventos e WHERE e.empresa_id=? AND e.entidad_id=? AND e.origen_tipo='CXP_FACTURA' AND e.tipo_evento LIKE 'CXP_OBLIGACION%' AND e.reverso_de_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM cont_eventos r WHERE r.empresa_id=e.empresa_id AND r.entidad_id=e.entidad_id AND r.reverso_de_id=e.id) AND e.origen_id IN (${idsCxp.map(() => "?").join(",")})`, [empresaId, ambito.entidadId, ...idsCxp]);
      for (const x of ev) contab.add(Number(x.origen_id));
    }
    const saldos = idsCxp.length ? await saldosCanonicos(empresaId, ambito.entidadId, [...new Set(fs.filter(x => idsCxp.includes(cxpPor.get(`${x.proveedor_id}|${x.serie_norm}|${x.numero_norm}`) ?? -1)).map(x => Number(x.proveedor_id)))]) : new Map<number, FilaEstadoCuenta>();
    const facturas = fs.map(x => {
      const cxpId = cxpPor.get(`${x.proveedor_id}|${x.serie_norm}|${x.numero_norm}`) ?? null, s = cxpId != null ? saldos.get(cxpId) ?? null : null;
      const suma = D(x.suma_monto), docCb = x.total_doc == null ? null : D(x.total_doc);
      let estado: string, dif = "0.00";
      if (cxpId == null || !s) estado = "SIN_FACTURA_CXP";
      else if (s.estado === "ANULADA") estado = "FACTURA_ANULADA_EN_CXP";
      else {
        const d = suma.minus(D(s.totalDocumento)); dif = d.toFixed(2);
        estado = d.abs().gt(tol) ? (d.isNeg() ? "FACTURA_MAYOR_QUE_CONSUMOS" : "CONSUMOS_MAYORES_QUE_FACTURA") : docCb && docCb.minus(D(s.totalDocumento)).abs().gt(tol) ? "DIFERENCIA_DOCUMENTAL" : "CONCILIADA";
      }
      return {
        facturaCombustibleId: Number(x.id), proveedorId: Number(x.proveedor_id), documento: `${x.serie}${x.serie ? "-" : ""}${x.numero}`, moneda: String(x.moneda), consumos: Number(x.n_consumos),
        galones: D(x.suma_galones).toFixed(3), importeConsumos: suma.toFixed(2), totalCombustible: docCb ? docCb.toFixed(2) : null, facturaCxpId: cxpId, estado, diferencia: dif,
        totalCxp: s ? s.totalDocumento : null, pagado: s ? s.pagado : null, notaCredito: s ? s.notaCreditoAplicada : null, anticipo: s ? s.anticipoAplicado : null,
        saldoPendiente: s ? s.saldo : null, estadoCxp: s ? s.estadoFinanciero : null, anuladaEnCxp: s ? s.estado === "ANULADA" : false, contabilizadaEnCxp: cxpId != null && contab.has(cxpId),
      };
    });
    const consumos = cs.map(k => {
      const g = D(k.galones), pr = D(k.precio), m = D(k.monto), calc = g.times(pr).toDecimalPlaces(2), difCalc = m.minus(calc);
      const estado = k.factura_id == null ? "PENDIENTE_FACTURA" : (facturas.find(x => x.facturaCombustibleId === Number(k.factura_id))?.estado ?? "FACTURADO");
      return {
        id: Number(k.id), proveedorId: Number(k.proveedor_id), vehiculoId: Number(k.vehiculo_id), placa: k.placa == null ? null : String(k.placa), vale: String(k.numero_vale), fecha: String(k.fecha),
        galones: g.toFixed(3), precio: pr.toFixed(6), monto: m.toFixed(2), moneda: String(k.moneda), facturaCombustibleId: k.factura_id == null ? null : Number(k.factura_id), estado,
        diferenciaCantidad: difCalc.abs().gt(tol), difGalonesPorPrecio: difCalc.toFixed(2), posibleDuplicadoDe: dupDe.get(Number(k.id)) ?? [],
      };
    });
    const cuenta = (fn: (x: (typeof facturas)[number]) => boolean) => facturas.filter(fn).length;
    return {
      aviso: "Laboratorio: lee el módulo de combustible (consumos y facturas) y CxP; la conciliación NO genera asientos. El saldo proviene del cálculo canónico de Cuentas por Pagar.",
      tolerancia: tol.toFixed(2), page, pageSize, totalConsumos: Number(tot[0].n), advertencias, consumos, facturas,
      resumen: {
        pendientesFactura: consumos.filter(k => k.estado === "PENDIENTE_FACTURA").length, conciliadas: cuenta(x => x.estado === "CONCILIADA"), conDiferencia: cuenta(x => /DIFERENCIA|MAYOR/.test(x.estado)),
        sinFacturaCxp: cuenta(x => x.estado === "SIN_FACTURA_CXP"), anuladasEnCxp: cuenta(x => x.estado === "FACTURA_ANULADA_EN_CXP"), duplicados: consumos.filter(k => k.posibleDuplicadoDe.length > 0).length,
        diferenciasCantidad: consumos.filter(k => k.diferenciaCantidad).length, saldoPendienteTotal: facturas.reduce((a, x) => a.plus(x.estadoCxp && !x.anuladaEnCxp ? D(x.saldoPendiente) : 0), new Decimal(0)).toFixed(2),
      },
    };
  });
}

const cel = (v: unknown) => { const s = v == null ? "" : String(v); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
const csvCampo = (v: unknown) => { const s = cel(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function csvCombustibleReal(r: Awaited<ReturnType<typeof conciliarCombustibleReal>>): string {
  const cab = ["Factura combustible", "Documento", "Proveedor", "Consumos", "Galones", "Importe consumos", "Total combustible", "Factura CxP", "Total CxP", "Pagado", "Nota de crédito", "Saldo pendiente", "Estado CxP", "Estado conciliación", "Diferencia", "Contabilizada en CxP"];
  const filas = r.facturas.map(x => [x.facturaCombustibleId, x.documento, x.proveedorId, x.consumos, x.galones, x.importeConsumos, x.totalCombustible, x.facturaCxpId, x.totalCxp, x.pagado, x.notaCredito, x.saldoPendiente, x.estadoCxp, x.estado, x.diferencia, x.contabilizadaEnCxp ? "Sí" : "No"]);
  return `\uFEFF${[cab, ...filas].map(l => l.map(csvCampo).join(",")).join("\r\n")}\r\n`;
}
export async function xlsxCombustibleReal(r: Awaited<ReturnType<typeof conciliarCombustibleReal>>): Promise<Buffer> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(), h1 = wb.addWorksheet("Facturas"), h2 = wb.addWorksheet("Consumos");
  h1.addRow(["Factura combustible", "Documento", "Proveedor", "Consumos", "Galones", "Importe consumos", "Total combustible", "Factura CxP", "Total CxP", "Pagado", "Nota de crédito", "Saldo pendiente", "Estado CxP", "Estado conciliación", "Diferencia", "Contabilizada en CxP"]);
  for (const x of r.facturas) h1.addRow([x.facturaCombustibleId, cel(x.documento), x.proveedorId, x.consumos, x.galones, x.importeConsumos, x.totalCombustible, x.facturaCxpId, x.totalCxp, x.pagado, x.notaCredito, x.saldoPendiente, x.estadoCxp, x.estado, x.diferencia, x.contabilizadaEnCxp ? "Sí" : "No"]);
  h2.addRow(["Consumo", "Vale", "Fecha", "Placa", "Galones", "Precio", "Monto", "Factura combustible", "Estado", "Diferencia cantidad", "Duplicado de"]);
  for (const k of r.consumos) h2.addRow([k.id, cel(k.vale), k.fecha, cel(k.placa), k.galones, k.precio, k.monto, k.facturaCombustibleId, k.estado, k.diferenciaCantidad ? "Sí" : "No", k.posibleDuplicadoDe.join(" ")]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
