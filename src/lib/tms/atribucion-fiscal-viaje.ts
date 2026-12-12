import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { autorizarFiscalB1Tx, type AccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { conTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";

export class ErrorAtribucionFiscalViaje extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

type Solicitud = { empresaId: number; usuarioId: number; planId: number; entidadId: number; motivo: string };
const idValido = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

/** Consumidor del protocolo compartido: clasificación y auditoría en una sola transacción. */
export async function asignarEntidadFiscalViaje(s: Solicitud): Promise<void> {
  if (![s.empresaId, s.usuarioId, s.planId, s.entidadId].every(idValido) || typeof s.motivo !== "string" || !s.motivo.trim() || s.motivo.trim().length > 500) {
    throw new ErrorAtribucionFiscalViaje("Datos de atribución inválidos.", 400);
  }
  await conTransaccionFiscal({ empresaId: s.empresaId, usuarioId: s.usuarioId, accion: "gestion", viajes: [s.planId], cabeceras: [], permitirSinEntidad: true }, async ({ conexion, entidades, viajes }) => {
    const viaje = viajes[0];
    if (!entidades.includes(s.entidadId)) throw new ErrorAtribucionFiscalViaje("Sin autorización fiscal.", 403);
    if (viaje.entidadId === s.entidadId) return;
    const [vinculo] = await conexion.query<RowDataPacket[]>(`SELECT v.entidad_id FROM tms_cliente_entidad_fiscal v
      JOIN tms_clientes cl ON cl.empresa_id=v.empresa_id AND cl.id=v.cliente_id
      JOIN cont_entidades e ON e.empresa_id=v.empresa_id AND e.id=v.entidad_id AND e.activa=1
      WHERE v.empresa_id=? AND v.cliente_id=? AND v.entidad_id=? AND v.vigente=1 FOR UPDATE`, [s.empresaId, viaje.clienteId, s.entidadId]);
    if (!vinculo.length) throw new ErrorAtribucionFiscalViaje("No existe vínculo vigente del cliente con la entidad.", 409);
    const [facturas] = await conexion.query<RowDataPacket[]>("SELECT plan_id FROM fact_factura_viajes WHERE plan_id=? UNION ALL SELECT plan_id FROM fact_factura_viajes_anuladas WHERE plan_id=? LIMIT 1", [s.planId, s.planId]);
    if (facturas.length) throw new ErrorAtribucionFiscalViaje("El viaje tiene una vinculación de facturación; requiere corrección formal.", 409);
    const [reportes] = await conexion.query<RowDataPacket[]>("SELECT id FROM rep_reporte_lineas WHERE empresa_id=? AND plan_id=? AND vigente=1 LIMIT 1 FOR UPDATE", [s.empresaId, s.planId]);
    if (reportes.length) throw new ErrorAtribucionFiscalViaje("El viaje pertenece a un reporte económico; requiere resolución controlada.", 409);
    await conexion.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=? WHERE empresa_id=? AND id=?", [s.entidadId, s.empresaId, s.planId]);
    await conexion.query("INSERT INTO tms_viaje_atribucion_fiscal_historial (empresa_id,plan_id,entidad_anterior_id,entidad_nueva_id,motivo,usuario_id) VALUES(?,?,?,?,?,?)", [s.empresaId, s.planId, viaje.entidadId, s.entidadId, s.motivo.trim(), s.usuarioId]);
  });
}

/** Autoriza y bloquea el viaje; no determina por sí sola su elegibilidad comercial. */
export async function autorizarViajeFiscalTx(c: PoolConnection, s: { empresaId: number; usuarioId: number; planId: number; accion: AccionFiscalB1 }): Promise<{ entidadId: number; clienteId: number }> {
  if (![s.empresaId, s.usuarioId, s.planId].every(idValido)) throw new ErrorAtribucionFiscalViaje("Ámbito inválido.", 400);
  const permiso = await autorizarFiscalB1Tx(c, s);
  if (!permiso.permitido) throw new ErrorAtribucionFiscalViaje("Sin autorización fiscal.", 403);
  const [rows] = await c.query<RowDataPacket[]>(`SELECT p.entidad_fiscal_id,p.cliente_id FROM tms_planes_viaje p
    JOIN tms_cliente_entidad_fiscal v ON v.empresa_id=p.empresa_id AND v.cliente_id=p.cliente_id AND v.entidad_id=p.entidad_fiscal_id AND v.vigente=1
    JOIN cont_entidades e ON e.empresa_id=p.empresa_id AND e.id=p.entidad_fiscal_id AND e.activa=1
    WHERE p.empresa_id=? AND p.id=? FOR UPDATE`, [s.empresaId, s.planId]);
  const row = rows[0];
  if (!row || !permiso.entidadIds.includes(Number(row.entidad_fiscal_id))) throw new ErrorAtribucionFiscalViaje("Viaje sin atribución fiscal autorizada.", 403);
  return { entidadId: Number(row.entidad_fiscal_id), clienteId: Number(row.cliente_id) };
}

/**
 * El llamador debe mantener la transacción abierta hasta confirmar o revertir.
 * Los bloqueos fiscales preceden al bloqueo del viaje, igual que Facturación.
 * Sin las tablas de vinculación económica la operación falla cerrada.
 */
export async function asignarEntidadFiscalViajeTx(c: PoolConnection, s: Solicitud): Promise<void> {
  if (![s.empresaId, s.usuarioId, s.planId, s.entidadId].every(idValido) || typeof s.motivo !== "string" || !s.motivo.trim() || s.motivo.trim().length > 500) {
    throw new ErrorAtribucionFiscalViaje("Datos de atribución inválidos.", 400);
  }
  const permiso = await autorizarFiscalB1Tx(c, { empresaId: s.empresaId, usuarioId: s.usuarioId, accion: "gestion" });
  if (!permiso.permitido || !permiso.entidadIds.includes(s.entidadId)) throw new ErrorAtribucionFiscalViaje("Sin autorización fiscal.", 403);
  const [planes] = await c.query<RowDataPacket[]>(
    "SELECT cliente_id, entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id=? AND id=? FOR UPDATE", [s.empresaId, s.planId]);
  const plan = planes[0];
  if (!plan) throw new ErrorAtribucionFiscalViaje("Viaje no encontrado.", 404);
  const anterior = plan.entidad_fiscal_id == null ? null : Number(plan.entidad_fiscal_id);
  if (anterior != null && !permiso.entidadIds.includes(anterior)) throw new ErrorAtribucionFiscalViaje("Sin autorización fiscal.", 403);
  if (anterior === s.entidadId) return;
  const [vinculo] = await c.query<RowDataPacket[]>(`SELECT v.entidad_id FROM tms_cliente_entidad_fiscal v
    JOIN tms_clientes cl ON cl.empresa_id=v.empresa_id AND cl.id=v.cliente_id
    JOIN cont_entidades e ON e.empresa_id=v.empresa_id AND e.id=v.entidad_id AND e.activa=1
    WHERE v.empresa_id=? AND v.cliente_id=? AND v.entidad_id=? AND v.vigente=1 FOR UPDATE`,
  [s.empresaId, plan.cliente_id, s.entidadId]);
  if (!vinculo.length) throw new ErrorAtribucionFiscalViaje("No existe vínculo vigente del cliente con la entidad.", 409);
  const [facturas] = await c.query<RowDataPacket[]>(`SELECT plan_id FROM fact_factura_viajes WHERE plan_id=?
    UNION ALL SELECT plan_id FROM fact_factura_viajes_anuladas WHERE plan_id=? LIMIT 1`, [s.planId, s.planId]);
  if (facturas.length) throw new ErrorAtribucionFiscalViaje("El viaje tiene una vinculación de facturación; requiere corrección formal.", 409);
  const [reportes] = await c.query<RowDataPacket[]>("SELECT id FROM rep_reporte_lineas WHERE empresa_id=? AND plan_id=? AND vigente=1 LIMIT 1 FOR UPDATE", [s.empresaId, s.planId]);
  if (reportes.length) throw new ErrorAtribucionFiscalViaje("El viaje pertenece a un reporte económico; requiere resolución controlada.", 409);
  await c.query("UPDATE tms_planes_viaje SET entidad_fiscal_id=? WHERE empresa_id=? AND id=?", [s.entidadId, s.empresaId, s.planId]);
  await c.query(`INSERT INTO tms_viaje_atribucion_fiscal_historial
    (empresa_id,plan_id,entidad_anterior_id,entidad_nueva_id,motivo,usuario_id) VALUES(?,?,?,?,?,?)`,
  [s.empresaId, s.planId, anterior, s.entidadId, s.motivo.trim(), s.usuarioId]);
}
