import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { autorizarFiscalB1Tx, type AccionFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import type { ProveedorFiscalTx } from "./fiscal-tx";

/**
 * ADAPTADOR DE LABORATORIO (rama de integración Reportes ↔ Milenium; NO se conecta a `resolverProveedorFiscal` ni a producción): traduce el puerto transaccional de Reportes a las
 * primitivas YA publicadas por Codex (`autorizarFiscalB1Tx` y la atribución `tms_planes_viaje.entidad_fiscal_id`). No decide nada propio: no es otro proveedor fiscal ni otro helper
 * transaccional. Las consultas se ejecutan en la conexión del llamador, con los viajes ya bloqueados por el protocolo común.
 */
export function adaptadorMileniumLab(accion: AccionFiscalB1): ProveedorFiscalTx {
  return {
    integrado: true,
    async autorizadoTx(c: PoolConnection, empresaId, entidadId, usuarioId) {
      return (await autorizarFiscalB1Tx(c, { empresaId, usuarioId, entidadId, accion })).permitido;
    },
    async entidadAcreditadaTx(c: PoolConnection, empresaId, entidadId) {
      const [r] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_entidades WHERE empresa_id = ? AND id = ? LOCK IN SHARE MODE", [empresaId, entidadId]);
      return r.length === 1 && Number(r[0].activa) === 1;
    },
    async atribucionViajesTx(c: PoolConnection, empresaId, planIds) {
      const out = new Map(planIds.map((p) => [p, null] as [number, number | null]));
      if (planIds.length === 0) return out;
      const [r] = await c.query<RowDataPacket[]>(`SELECT id, entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id = ? AND id IN (${planIds.map(() => "?").join(",")})`, [empresaId, ...planIds]);
      for (const x of r) out.set(Number(x.id), x.entidad_fiscal_id == null ? null : Number(x.entidad_fiscal_id));
      return out;
    },
  };
}
