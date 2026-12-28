/**
 * MIL-ACEL-UAT-02 P0-2 — Iniciar un desembolso de Tesorería desde una LÍNEA de una programación de pagos AUTORIZADA.
 * Recupera proveedor, factura, moneda e importe del servidor (el cliente solo elige la línea, la cuenta bancaria y el instrumento) y valida empresa, entidad, proveedor, moneda, importe,
 * saldo, obligación contabilizada y autorización de la programación. Crea un desembolso en BORRADOR con `beneficiarioRef` = proveedor registrado; el resto del flujo
 * (solicitar → autorizar por otra persona → emitir → aplicar a CxP) sigue siendo el de Tesorería/CxP, sin atajos ni asientos adicionales.
 * Anti duplicidad: clave de idempotencia DETERMINISTA por (empresa, entidad, programación, factura, secuencia). Si ya existe un desembolso no anulado de esa línea se devuelve ese mismo (repetido) y no se crea otro;
 * una línea con pago de CxP vinculado no admite otro desembolso. Solo GTQ (sin política de conversión aprobada). Laboratorio.
 */
import Decimal from "decimal.js";
import type { RowDataPacket } from "mysql2/promise";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { obtenerAplicado } from "@/lib/contabilidad/cxp/aplicaciones";
import { anticiposAplicadosLab } from "@/lib/contabilidad/cxp/anticipos-saldo-lab";
import { calcularSaldo } from "@/lib/contabilidad/cxp/saldo";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { crearDesembolso, type Desembolso } from "./desembolsos";
import { ErrorTes } from "./errores";
import { conTxTes, entero, type ActorTes, type AmbitoTes } from "./nucleo";

export type DesembolsoDeProgramacion = Desembolso & { repetido: boolean; programacionId: number; facturaId: number };
const e409 = (m: string, c: string) => new ErrorTes(m, 409, c);

export async function prepararDesembolsoDesdeProgramacion(a: AmbitoTes, actor: ActorTes, d: Record<string, unknown>): Promise<DesembolsoDeProgramacion> {
  const programacionId = entero(d.programacionId, "Programación"), facturaId = entero(d.facturaId, "Factura"), cuentaBancariaId = entero(d.cuentaBancariaId, "Cuenta bancaria");
  const instrumento = d.instrumento;
  if (instrumento !== "CHEQUE" && instrumento !== "TRANSFERENCIA") throw new ErrorTes("Instrumento inválido.", 400, "CAMPO_INVALIDO");
  return conTxTes(a, actor, async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorTes("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", 404, "LABORATORIO_NO_DISPONIBLE");
    const [ps] = await c.query<RowDataPacket[]>("SELECT estado, referencia, DATE_FORMAT(fecha_programada,'%Y-%m-%d') fecha FROM cxp_programacion_lab WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, programacionId]);
    if (!ps[0]) throw new ErrorTes("Programación no encontrada.", 404, "NO_ENCONTRADO");
    if (ps[0].estado !== "AUTORIZADA") throw e409("Solo una programación AUTORIZADA admite iniciar desembolsos.", "PROGRAMACION_NO_AUTORIZADA");
    const [ls] = await c.query<RowDataPacket[]>("SELECT monto, proveedor_id, pago_id FROM cxp_programacion_linea_lab WHERE empresa_id=? AND entidad_id=? AND programacion_id=? AND factura_id=? FOR UPDATE", [a.empresaId, a.entidadId, programacionId, facturaId]);
    if (!ls[0]) throw new ErrorTes("La factura no está en esta programación.", 404, "LINEA_NO_ENCONTRADA");
    if (ls[0].pago_id != null) throw e409("La línea ya tiene un pago de CxP vinculado.", "LINEA_YA_PAGADA");
    const monto = new Decimal(String(ls[0].monto)).toFixed(2), proveedorId = Number(ls[0].proveedor_id);
    const [fs] = await c.query<RowDataPacket[]>("SELECT proveedor_id, estado_admin, total_neto_pagar, serie, numero FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, facturaId]);
    if (!fs[0]) throw new ErrorTes("La factura no existe en esta entidad.", 404, "FACTURA_NO_ENCONTRADA");
    const doc = `${fs[0].serie ? `${fs[0].serie}-` : ""}${fs[0].numero}`;
    if (fs[0].estado_admin !== "REGISTRADA") throw e409(`La factura ${doc} está anulada.`, "FACTURA_ANULADA");
    if (Number(fs[0].proveedor_id) !== proveedorId) throw e409("El proveedor de la línea no coincide con el de la factura.", "PROVEEDOR_DISTINTO");
    const [pv] = await c.query<RowDataPacket[]>("SELECT nombre_comercial FROM compras_proveedores WHERE empresa_id=? AND id=?", [a.empresaId, proveedorId]);
    if (!pv[0]) throw new ErrorTes("El proveedor no está registrado en esta empresa.", 404, "PROVEEDOR_NO_ENCONTRADO");
    const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [a.empresaId, a.entidadId, facturaId]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]]; throw e; });
    if (!mo.length) throw e409(`La moneda original de ${doc} no está registrada: no se infiere. Regístrala explícitamente antes de pagar.`, "MONEDA_DESCONOCIDA");
    if (mo[0].moneda !== "GTQ") throw e409(`${doc} está en ${mo[0].moneda}: sin política de conversión aprobada.`, "MONEDA_NO_SOPORTADA");
    const ob = await obligacionDeFacturaTx(c, a.empresaId, facturaId, true);
    if (!ob?.vigente || ob.entidadId !== a.entidadId) throw e409(`La obligación de ${doc} no está contabilizada: contabilízala antes de pagarla.`, "OBLIGACION_NO_CONTABILIZADA");
    const aplicado = await obtenerAplicado(a.empresaId, a.entidadId, [facturaId], c), anticipos = await anticiposAplicadosLab(c, a.empresaId, a.entidadId, [facturaId]);
    const saldo = calcularSaldo({ totalNetoPagar: String(fs[0].total_neto_pagar) }, new Decimal(aplicado.get(facturaId) ?? "0.00").plus(anticipos.get(facturaId) ?? 0).toFixed(2));
    if (new Decimal(monto).gt(saldo)) throw e409(`El monto programado de ${doc} (Q${monto}) supera su saldo (Q${saldo}).`, "SOBREAPLICACION");
    const [cu] = await c.query<RowDataPacket[]>("SELECT moneda, activa FROM cont_cuentas_bancarias WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [a.empresaId, a.entidadId, cuentaBancariaId]);
    if (!cu[0]) throw new ErrorTes("Cuenta bancaria no encontrada.", 404, "NO_ENCONTRADO");
    if (cu[0].moneda !== "GTQ") throw e409("La cuenta bancaria no es GTQ: la factura y el desembolso deben tener la misma moneda.", "MONEDA_DISTINTA");
    // Anti duplicidad: un desembolso no anulado de esta línea se reutiliza; si todos están anulados, la siguiente secuencia.
    const prefijo = `prog-${a.empresaId}-${a.entidadId}-${programacionId}-${facturaId}-`;
    const [prev] = await c.query<RowDataPacket[]>("SELECT clave_idempotencia, estado FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia LIKE ? ORDER BY id FOR UPDATE", [a.empresaId, a.entidadId, `${prefijo}%`]);
    const vivo = prev.find(p => p.estado !== "ANULADO");
    const clave = vivo ? String(vivo.clave_idempotencia) : `${prefijo}${prev.length + 1}`;
    const r = await crearDesembolso(a, actor, {
      cuentaBancariaId, instrumento, moneda: "GTQ", monto, fechaDocumento: String(ps[0].fecha), beneficiarioTipo: "PROVEEDOR", beneficiarioRef: proveedorId, beneficiarioNombre: String(pv[0].nombre_comercial),
      concepto: `Programación ${ps[0].referencia} · factura ${doc}`, claveIdempotencia: clave,
    }, c);
    return { ...r, repetido: r.repetido, programacionId, facturaId };
  });
}

/** Proveedores registrados de la empresa para el selector de beneficiario (solo id y nombre; aislado por empresa). */
export async function listarProveedoresParaDesembolso(a: AmbitoTes, buscar: string): Promise<{ id: number; nombre: string }[]> {
  const { getPool } = await import("@/lib/db");
  const t = buscar.trim().slice(0, 80);
  const [rows] = await getPool().query<RowDataPacket[]>(`SELECT id, nombre_comercial FROM compras_proveedores WHERE empresa_id=? ${t ? "AND (nombre_comercial LIKE ? OR nit LIKE ?)" : ""} ORDER BY nombre_comercial LIMIT 100`, t ? [a.empresaId, `%${t}%`, `%${t}%`] : [a.empresaId]);
  return rows.map(r => ({ id: Number(r.id), nombre: String(r.nombre_comercial) }));
}
