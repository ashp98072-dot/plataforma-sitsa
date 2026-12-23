/**
 * Pago a proveedor con Tesorería REAL (MIL-ACEL-11 §4). CxP NO duplica cheques, vouchers ni desembolsos: el dinero y su contabilidad
 * (Dr Proveedores / Cr Tránsito al emitir; Tránsito / Bancos al liquidar) los registra Tesorería. Este escritor solo APLICA un desembolso
 * ya EMITIDO/LIQUIDADO a facturas con obligación contabilizada, dejando `tes_desembolsos.cxp_pago_id` ⇄ `cxp_pagos`. No crea asientos:
 * un hecho económico = un evento (el de Tesorería).
 *  - Parcial o total: cada aplicación ≤ saldo; la suma de aplicaciones DEBE igualar el monto del desembolso (sin remanente sin política).
 *  - Solo GTQ; sin retención (ISR > 0 ya está bloqueado en la obligación).
 *  - Orden de bloqueos: facturas (id asc) → empresa → entidad → B1 → desembolso → atribución de la obligación.
 *  - Reversa: anular el desembolso en Tesorería reversa el pago vinculado en el mismo acto; el pago vinculado no se reversa por separado.
 */
import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { registrarAuditoriaTx } from "@/lib/auditoria";
import { type AmbitoContable } from "@/lib/contabilidad/ambito";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { ErrorOperaciones } from "@/lib/contabilidad/operaciones/operaciones";
import { obligacionDeFacturaTx } from "@/lib/contabilidad/operaciones/vinculos-compra";
import { obtenerAplicado } from "./aplicaciones";
import { anticiposAplicadosLab } from "./anticipos-saldo-lab";
import { calcularSaldo } from "./saldo";
import { validarPago } from "./pagos";

const idv = (v: unknown, n: string) => { const x = Number(v); if (!Number.isSafeInteger(x) || x < 1) throw new ErrorOperaciones(`${n} inválido.`, "CAMPO_INVALIDO", 400); return x; };

export async function pagarFacturasConDesembolsoCxp(empresaId: number, ambito: AmbitoContable, d: { desembolsoId: unknown; aplicaciones: unknown; claveIdempotencia: unknown; observaciones?: unknown }) {
  // Normaliza (sin tocar la BD) antes de abrir la transacción; el cuerpo transaccional vive en la variante Tx (reutilizable en la conexión del llamador).
  idv(d.desembolsoId, "Desembolso"); validarPago({ proveedorId: 1, fechaPago: "2000-01-01", medioPago: "", referencia: "", observaciones: d.observaciones, claveIdempotencia: d.claveIdempotencia, aplicaciones: d.aplicaciones });
  return conTx(c => pagarFacturasConDesembolsoCxpTx(c, empresaId, ambito, d));
}

/** MIL-ACEL-CIERRE-01 P0-D: mismo escritor, en la CONEXIÓN del llamador (no abre, confirma ni deshace). El dueño de la transacción bloquea las facturas (id asc) ANTES de empresa/entidad, como el protocolo de bloqueos. */
export async function pagarFacturasConDesembolsoCxpTx(c: PoolConnection, empresaId: number, ambito: AmbitoContable, d: { desembolsoId: unknown; aplicaciones: unknown; claveIdempotencia: unknown; observaciones?: unknown }) {
  const desembolsoId = idv(d.desembolsoId, "Desembolso");
  const pre = validarPago({ proveedorId: 1, fechaPago: "2000-01-01", medioPago: "", referencia: "", observaciones: d.observaciones, claveIdempotencia: d.claveIdempotencia, aplicaciones: d.aplicaciones });
  const ids = pre.aplicaciones.map(a => a.facturaId);
  {
    const [fs] = await c.query<RowDataPacket[]>(`SELECT id, proveedor_id, estado_admin, total_neto_pagar, serie, numero FROM cxp_facturas WHERE empresa_id=? AND entidad_id=? AND id IN (${ids.map(() => "?").join(",")}) ORDER BY id FOR UPDATE`, [empresaId, ambito.entidadId, ...ids]);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    if (fs.length !== ids.length) throw new ErrorOperaciones("Alguna factura no existe en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
    const [ds] = await c.query<RowDataPacket[]>("SELECT id, instrumento, numero_voucher, referencia_pago, moneda, monto, estado, beneficiario_tipo, beneficiario_ref, cxp_pago_id, DATE_FORMAT(fecha_documento,'%Y-%m-%d') fecha FROM tes_desembolsos WHERE empresa_id=? AND entidad_id=? AND id=? FOR UPDATE", [empresaId, ambito.entidadId, desembolsoId]);
    if (!ds.length) throw new ErrorOperaciones("Desembolso no encontrado en esta entidad.", "DESEMBOLSO_NO_ENCONTRADO", 404);
    const des = ds[0], proveedorId = Number(fs[0].proveedor_id);
    if (fs.some(f => Number(f.proveedor_id) !== proveedorId)) throw new ErrorOperaciones("Un pago se aplica a facturas de un solo proveedor.", "PROVEEDOR_DISTINTO");
    if (des.beneficiario_tipo !== "PROVEEDOR" || Number(des.beneficiario_ref) !== proveedorId) throw new ErrorOperaciones("El beneficiario del desembolso no es el proveedor de las facturas.", "DESEMBOLSO_OTRO_BENEFICIARIO");
    const v = validarPago({ proveedorId, fechaPago: des.fecha, medioPago: String(des.instrumento), referencia: String(des.numero_voucher ?? des.referencia_pago ?? `DES-${desembolsoId}`), observaciones: d.observaciones, claveIdempotencia: d.claveIdempotencia, aplicaciones: d.aplicaciones });
    const huella = createHash("sha256").update(JSON.stringify([v.huella, desembolsoId])).digest("hex");
    // Idempotencia: misma clave → mismo pago; otra clave sobre un desembolso ya vinculado → conflicto.
    const [previo] = await c.query<RowDataPacket[]>("SELECT id, huella FROM cxp_pagos WHERE empresa_id=? AND entidad_id=? AND clave_idempotencia=?", [empresaId, ambito.entidadId, v.clave]);
    if (previo.length) {
      if (previo[0].huella !== huella && previo[0].huella !== v.huella) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA");
      if (Number(des.cxp_pago_id) !== Number(previo[0].id)) throw new ErrorOperaciones("La clave ya se usó con otro contenido.", "CLAVE_REUTILIZADA");
      return { pagoId: Number(previo[0].id), desembolsoId, repetido: true };
    }
    if (des.cxp_pago_id != null) throw new ErrorOperaciones("El desembolso ya está aplicado a un pago de CxP.", "DESEMBOLSO_YA_VINCULADO");
    if (des.estado !== "EMITIDO" && des.estado !== "LIQUIDADO") throw new ErrorOperaciones(`El desembolso está ${des.estado}: solo se aplica un desembolso emitido (el dinero ya salió y Tesorería lo contabilizó).`, "DESEMBOLSO_NO_EMITIDO");
    if (des.moneda !== "GTQ") throw new ErrorOperaciones("Solo GTQ: no hay tasa ni política de conversión aprobadas.", "MONEDA_NO_SOPORTADA");
    if (!new Decimal(v.montoTotal).eq(String(des.monto))) throw new ErrorOperaciones(`La suma aplicada (${v.montoTotal}) debe igualar el monto del desembolso (${des.monto}): el remanente no tiene política aprobada.`, "DIFERENCIA_DESEMBOLSO");
    const aplicado = await obtenerAplicado(empresaId, ambito.entidadId, ids, c);
    const anticipos = await anticiposAplicadosLab(c, empresaId, ambito.entidadId, ids);
    for (const f of fs) {
      const doc = `${f.serie ? `${f.serie}-` : ""}${f.numero}`, fid = Number(f.id);
      if (f.estado_admin !== "REGISTRADA") throw new ErrorOperaciones(`La factura ${doc} está anulada.`, "FACTURA_ANULADA");
      const [mo] = await c.query<RowDataPacket[]>("SELECT moneda FROM cxp_factura_moneda_lab WHERE empresa_id=? AND entidad_id=? AND factura_id=?", [empresaId, ambito.entidadId, fid]).catch(e => { if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [[] as RowDataPacket[]]; throw e; });
      if (!mo.length) throw new ErrorOperaciones(`La moneda original de ${doc} no está registrada.`, "MONEDA_DESCONOCIDA");
      if (mo[0].moneda !== "GTQ") throw new ErrorOperaciones(`${doc} está en ${mo[0].moneda}: sin política de conversión.`, "MONEDA_NO_SOPORTADA");
      const ob = await obligacionDeFacturaTx(c, empresaId, fid, true);
      if (!ob?.vigente || ob.entidadId !== ambito.entidadId) throw new ErrorOperaciones(`La obligación de ${doc} no está contabilizada: contabilízala antes de pagarla.`, "OBLIGACION_NO_CONTABILIZADA");
      const monto = v.aplicaciones.find(a => a.facturaId === fid)!.monto;
      const saldo = calcularSaldo({ totalNetoPagar: String(f.total_neto_pagar) }, new Decimal(aplicado.get(fid) ?? "0.00").plus(anticipos.get(fid) ?? 0).toFixed(2));
      if (new Decimal(monto).gt(saldo)) throw new ErrorOperaciones(`El monto aplicado a ${doc} (Q${monto}) supera su saldo (Q${saldo}).`, "SOBREAPLICACION");
    }
    const [r] = await c.execute<ResultSetHeader>("INSERT INTO cxp_pagos (empresa_id, entidad_id, proveedor_id, fecha_pago, monto_total, medio_pago, referencia, observaciones, clave_idempotencia, huella, creado_por) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      [empresaId, ambito.entidadId, proveedorId, v.fechaPago, v.montoTotal, v.medioPago, v.referencia, v.observaciones, v.clave, huella, ambito.usuarioId]);
    const pagoId = Number(r.insertId);
    for (const a of v.aplicaciones) await c.execute("INSERT INTO cxp_pago_aplicaciones (empresa_id, entidad_id, pago_id, factura_id, monto) VALUES (?,?,?,?,?)", [empresaId, ambito.entidadId, pagoId, a.facturaId, a.monto]);
    await c.execute("UPDATE tes_desembolsos SET cxp_pago_id=? WHERE empresa_id=? AND entidad_id=? AND id=?", [pagoId, empresaId, ambito.entidadId, desembolsoId]);
    await c.execute("INSERT INTO tes_eventos (empresa_id, entidad_id, objeto, objeto_id, accion, estado_anterior, estado_nuevo, usuario_id, detalle) VALUES (?,?,?,?,?,?,?,?,?)", [empresaId, ambito.entidadId, "DESEMBOLSO", desembolsoId, "VINCULAR_CXP", des.estado, des.estado, ambito.usuarioId, JSON.stringify({ pagoId, facturas: ids })]);
    const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [ambito.usuarioId]);
    await registrarAuditoriaTx(c, { empresaId, usuario: String(u[0]?.username ?? ambito.usuarioId), modulo: "contabilidad", accion: "cxp_pago_con_desembolso", detalle: JSON.stringify({ entidadId: ambito.entidadId, pagoId, desembolsoId, proveedorId, montoTotal: v.montoTotal, aplicaciones: v.aplicaciones }) });
    return { pagoId, desembolsoId, repetido: false };
  }
}

export { reversarPagoVinculadoTx, desembolsoVigenteDePagoTx } from "./reversa-vinculada";   // MIL-ACEL-19: viven en un módulo mínimo (sin dependencias de CxP) para poder incorporarse por separado
