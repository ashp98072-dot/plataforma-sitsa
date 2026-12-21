/**
 * MIL-CONSOL-02 Bloque B — Reporte de ANTICIPOS DE CLIENTES (SOLO LECTURA): por anticipo y por cliente muestra lo anticipado, lo aplicado a facturas
 * (sin las aplicaciones reversadas), el saldo disponible y la trazabilidad (anticipo → aplicaciones → facturas), y lo concilia contra el saldo
 * ACREEDOR del Mayor en la cuenta con rol ANTICIPOS. La diferencia se muestra tal cual: no se ajusta ni se oculta. Exige consulta fiscal B1; aislado por entidad.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { lector } from "@/lib/contabilidad/migracion/importador";

export type AnticipoFila = { anticipoId: number; clienteId: number; cliente: string | null; fecha: string; referencia: string; moneda: string; anticipado: string; aplicado: string; saldo: string;
  aplicaciones: { aplicacionId: number; facturaId: number; fecha: string; monto: string }[] };
export type ClienteAnticipos = { clienteId: number; cliente: string | null; anticipado: string; aplicado: string; saldo: string };
export type ReporteAnticipos = { corte: string | null; filas: AnticipoFila[]; porCliente: ClienteAnticipos[]; auxiliarSaldo: string; mayorAnticipos: string | null; diferencia: string | null;
  estado: "CONCILIADO" | "DIFERENCIA" | "SIN_CUENTA_ANTICIPOS" | "SOLO_GTQ_CONCILIABLE"; aviso: string };
const d = (v: unknown) => new Decimal(String(v ?? 0));

export const reporteAnticipos = (empresaId: number, ambito: AmbitoContable, filtros: { hasta?: string; clienteId?: number } = {}): Promise<ReporteAnticipos> => lector(empresaId, ambito, async c => {
  const { hasta, clienteId } = filtros;
  if (hasta && !(/^\d{4}-\d{2}-\d{2}$/.test(hasta) && new Date(`${hasta}T00:00:00Z`).toISOString().slice(0, 10) === hasta)) throw new AccesoContable("Fecha de corte inválida.", 400);
  const e = ambito.entidadId;
  const [an] = await c.query<RowDataPacket[]>(
    `SELECT a.id, a.cliente_id, cl.nombre cliente, DATE_FORMAT(a.fecha,'%Y-%m-%d') fecha, a.referencia, COALESCE(a.moneda,'GTQ') moneda, a.monto
       FROM fact_anticipo_lab a LEFT JOIN clientes cl ON cl.empresa_id=a.empresa_id AND cl.id=a.cliente_id
      WHERE a.empresa_id=? AND a.entidad_id=? AND (? IS NULL OR a.fecha<=?) AND (? IS NULL OR a.cliente_id=?)
        AND NOT EXISTS (SELECT 1 FROM tes_ingresos_lab i WHERE i.empresa_id=a.empresa_id AND i.entidad_id=a.entidad_id AND i.origen_tipo='CXC_ANTICIPO_CLIENTE' AND i.origen_id=a.id AND i.estado='REVERTIDO') ORDER BY a.fecha, a.id`, [empresaId, e, hasta ?? null, hasta ?? null, clienteId ?? null, clienteId ?? null]);
  const [ap] = await c.query<RowDataPacket[]>(
    `SELECT id, anticipo_id, factura_id, DATE_FORMAT(fecha,'%Y-%m-%d') fecha, monto FROM fact_anticipo_aplicacion_lab
      WHERE empresa_id=? AND entidad_id=? AND reversado_en IS NULL AND (? IS NULL OR fecha<=?) ORDER BY fecha, id`, [empresaId, e, hasta ?? null, hasta ?? null]);
  const filas: AnticipoFila[] = an.map(a => {
    const aplicaciones = ap.filter(x => Number(x.anticipo_id) === Number(a.id)).map(x => ({ aplicacionId: Number(x.id), facturaId: Number(x.factura_id), fecha: String(x.fecha), monto: d(x.monto).toFixed(2) }));
    const aplicado = aplicaciones.reduce((t, x) => t.plus(x.monto), new Decimal(0));
    return { anticipoId: Number(a.id), clienteId: Number(a.cliente_id), cliente: a.cliente == null ? null : String(a.cliente), fecha: String(a.fecha), referencia: String(a.referencia), moneda: String(a.moneda),
      anticipado: d(a.monto).toFixed(2), aplicado: aplicado.toFixed(2), saldo: d(a.monto).minus(aplicado).toFixed(2), aplicaciones };
  });
  const mapa = new Map<number, ClienteAnticipos>();
  for (const f of filas) { const x = mapa.get(f.clienteId) ?? { clienteId: f.clienteId, cliente: f.cliente, anticipado: "0.00", aplicado: "0.00", saldo: "0.00" };
    mapa.set(f.clienteId, { ...x, anticipado: d(x.anticipado).plus(f.anticipado).toFixed(2), aplicado: d(x.aplicado).plus(f.aplicado).toFixed(2), saldo: d(x.saldo).plus(f.saldo).toFixed(2) }); }
  const gtq = filas.filter(f => f.moneda === "GTQ"), auxiliar = gtq.reduce((t, f) => t.plus(f.saldo), new Decimal(0));
  const aviso = "El auxiliar solo concilia contra el Mayor en GTQ y sin filtro de cliente; cualquier diferencia se muestra tal cual y NO se ajusta.";
  const base = { corte: hasta ?? null, filas, porCliente: [...mapa.values()], auxiliarSaldo: auxiliar.toFixed(2), aviso };
  if (clienteId) return { ...base, mayorAnticipos: null, diferencia: null, estado: "SOLO_GTQ_CONCILIABLE" };
  const [cta] = await c.query<RowDataPacket[]>("SELECT cuenta_id FROM cont_cuentas_rol WHERE empresa_id=? AND entidad_id=? AND rol='ANTICIPOS' AND activa=1", [empresaId, e]);
  if (cta.length !== 1) return { ...base, mayorAnticipos: null, diferencia: null, estado: "SIN_CUENTA_ANTICIPOS" };
  const [m] = await c.query<RowDataPacket[]>(
    "SELECT COALESCE(SUM(d.haber-d.debe),0) s FROM cont_asiento_detalle d JOIN cont_asientos a ON a.empresa_id=d.empresa_id AND a.entidad_id=d.entidad_id AND a.id=d.asiento_id AND a.estado='Registrado' WHERE d.empresa_id=? AND d.entidad_id=? AND d.cuenta_id=? AND (? IS NULL OR a.fecha<=?)",
    [empresaId, e, Number(cta[0].cuenta_id), hasta ?? null, hasta ?? null]);
  const mayor = d(m[0].s), dif = auxiliar.minus(mayor);
  return { ...base, mayorAnticipos: mayor.toFixed(2), diferencia: dif.toFixed(2), estado: dif.isZero() ? "CONCILIADO" : "DIFERENCIA" };
});

const celda = (v: string) => { const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const csvReporteAnticipos = (r: ReporteAnticipos) => ["# Anticipos de clientes (laboratorio)", `# Corte: ${r.corte ?? "hoy"} · estado: ${r.estado}`, "anticipo,cliente_id,cliente,fecha,referencia,moneda,anticipado,aplicado,saldo",
  ...r.filas.map(f => [f.anticipoId, f.clienteId, f.cliente ?? "", f.fecha, f.referencia, f.moneda, f.anticipado, f.aplicado, f.saldo].map(v => celda(String(v))).join(",")),
  `AUXILIAR GTQ,,,,,,,,${r.auxiliarSaldo}`, `MAYOR ANTICIPOS,,,,,,,,${r.mayorAnticipos ?? ""}`, `DIFERENCIA,,,,,,,,${r.diferencia ?? ""}`].join("\n");
