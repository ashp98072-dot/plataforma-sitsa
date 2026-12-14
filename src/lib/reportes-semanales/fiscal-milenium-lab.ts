import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { bloquearEstadoReportesFiscalTx, ErrorEstadoReportes } from "@/lib/contabilidad/estado-reportes-fiscal";
import { conTransaccionFiscal, ErrorTransaccionFiscal } from "@/lib/contabilidad/fiscal-transaccion";
import type { AccionPuerto, ProveedorFiscalTx } from "./fiscal-tx";
import { DenegacionFiscal } from "./protocolo-viajes";

/**
 * ADAPTADOR DE LABORATORIO (rama de integración Reportes ↔ Milenium; NO se conecta a `resolverProveedorFiscal` ni a producción): traduce el puerto transaccional de Reportes a las primitivas YA publicadas
 * por Codex (`conTransaccionFiscal`, `autorizarFiscalB1Tx`, `bloquearEstadoReportesFiscalTx` y la atribución `tms_planes_viaje.entidad_fiscal_id`). No decide nada propio: no es otro proveedor fiscal ni otro helper
 * transaccional. `conTransaccion` DELEGA en el helper compartido (una conexión, sin anidar); las consultas del cuerpo usan la conexión restringida que el helper entrega.
 */
export const adaptadorMileniumLab: ProveedorFiscalTx = {
  integrado: true,
  async conTransaccion(s, fn) {
    try {
      return await conTransaccionFiscal(
        { empresaId: s.empresaId, usuarioId: s.usuarioId, entidadId: s.entidadId, accion: s.accion, viajes: s.viajes, cabeceras: s.reporteId === undefined ? [] : [{ tipo: "reporte", id: s.reporteId }], permitirSinEntidad: true },
        async (ctx) => fn(ctx.conexion as PoolConnection),
      );
    } catch (e) {
      if (e instanceof ErrorEstadoReportes) throw new DenegacionFiscal(e.message, true);
      if (e instanceof ErrorTransaccionFiscal && e.codigo === "NO_AUTORIZADO") throw new DenegacionFiscal(e.message);
      throw e;
    }
  },
  async autorizadoTx(c: PoolConnection, empresaId, entidadId, usuarioId, accion: AccionPuerto = "gestion") {
    return (await autorizarFiscalB1Tx(c, { empresaId, usuarioId, entidadId, accion })).permitido;
  },
  async entidadAcreditadaTx(c: PoolConnection, empresaId, entidadId) {
    const [r] = await c.query<RowDataPacket[]>("SELECT activa FROM cont_entidades WHERE empresa_id = ? AND id = ? LOCK IN SHARE MODE", [empresaId, entidadId]);
    return r.length === 1 && Number(r[0].activa) === 1;
  },
  async estadoModuloTx(c: PoolConnection, empresaId) {
    try { return (await bloquearEstadoReportesFiscalTx(c, empresaId)).estado; } catch (e) { if (e instanceof ErrorEstadoReportes) return "NO_VERIFICABLE"; throw e; }
  },
  async atribucionViajesTx(c: PoolConnection, empresaId, planIds) {
    const out = new Map(planIds.map((p) => [p, null] as [number, number | null]));
    if (planIds.length === 0) return out;
    const [r] = await c.query<RowDataPacket[]>(`SELECT id, entidad_fiscal_id FROM tms_planes_viaje WHERE empresa_id = ? AND id IN (${planIds.map(() => "?").join(",")})`, [empresaId, ...planIds]);
    for (const x of r) out.set(Number(x.id), x.entidad_fiscal_id == null ? null : Number(x.entidad_fiscal_id));
    return out;
  },
};
