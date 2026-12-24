/**
 * MIL-ACEL-CIERRE-03 P0-A — RECUPERACIÓN de certificación de una factura emitida sin certificar, expuesta desde Contabilidad/Operaciones (laboratorio).
 * No crea un escritor nuevo: delega en `recuperarFacturaPendienteLab` (certificación por el servicio SIMULADO inyectado + contabilización única existente).
 * Acceso: sesión (empresa y usuario del servidor), B1 de gestión en la entidad FISCAL DE LA FACTURA; la factura debe pertenecer a la empresa y a la entidad indicada.
 * Sin servicio simulado registrado (producción o sin bandera) → 503. Las guardas FACT-2 y FEL-2A no se tocan: Facturación no importa nada de este módulo.
 */
import type { RowDataPacket } from "mysql2/promise";
import { AccesoContable, type AmbitoContable } from "@/lib/contabilidad/ambito";
import { clasificarFacturasLote } from "@/lib/contabilidad/cxc/estado-contable-factura-lab";
import { conTx, exigirGestionTx } from "@/lib/contabilidad/estados/estados";
import { autorizarFiscalB1Tx } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { esLaboratorioTx } from "@/lib/contabilidad/motor";
import { query } from "@/lib/db";
import { recuperarFacturaPendienteLab } from "@/lib/facturacion/recuperacion-certificacion-lab";
import { servicioRecuperacionCertificacion } from "@/lib/facturacion/servicio-recuperacion-certificacion";

class ErrorRecuperacion extends AccesoContable { constructor(message: string, readonly codigo: string, status = 409) { super(message, status); } }
const idv = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new ErrorRecuperacion("facturaId inválido.", "CAMPO_INVALIDO", 400); return n; };

async function pertenece(c: import("mysql2/promise").PoolConnection, empresaId: number, entidadId: number, facturaId: number) {
  const [r] = await c.query<RowDataPacket[]>("SELECT id FROM fact_facturas WHERE empresa_id=? AND entidad_id=? AND id=?", [empresaId, entidadId, facturaId]);
  if (!r[0]) throw new ErrorRecuperacion("Factura no encontrada en esta entidad.", "FACTURA_NO_ENCONTRADA", 404);
}

export async function consultarRecuperacionLab(empresaId: number, ambito: AmbitoContable, facturaIdRaw: unknown) {
  const facturaId = idv(facturaIdRaw);
  await conTx(async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorRecuperacion("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    const b = await autorizarFiscalB1Tx(c, { usuarioId: ambito.usuarioId, empresaId, entidadId: ambito.entidadId, accion: "consulta" });
    if (!b.permitido) throw new ErrorRecuperacion("El usuario no tiene autorización fiscal vigente para esta entidad.", "SIN_AUTORIZACION_FISCAL", 403);
    await pertenece(c, empresaId, ambito.entidadId, facturaId);
  });
  if (!servicioRecuperacionCertificacion()) return { facturaId, disponible: false, clase: null };
  const clase = (await clasificarFacturasLote(async (sql, p) => (await query(sql, p as never)) as never, empresaId, [facturaId])).get(facturaId) ?? null;
  return { facturaId, disponible: true, clase };
}

export async function recuperarCertificacionLab(empresaId: number, ambito: AmbitoContable, x: { facturaId?: unknown; clave?: unknown }) {
  const facturaId = idv(x.facturaId);
  const clave = typeof x.clave === "string" && /^[A-Za-z0-9._:-]{8,64}$/.test(x.clave) ? x.clave : null;
  if (!clave) throw new ErrorRecuperacion("La clave de idempotencia es obligatoria (8 a 64 caracteres).", "CLAVE_INVALIDA", 400);
  const nombre = await conTx(async c => {
    if (!(await esLaboratorioTx(c))) throw new ErrorRecuperacion("Funcionalidad de laboratorio: la base no está marcada como laboratorio.", "LABORATORIO_NO_DISPONIBLE", 404);
    await exigirGestionTx(c, empresaId, ambito, "gestion");
    await pertenece(c, empresaId, ambito.entidadId, facturaId);
    const [u] = await c.query<RowDataPacket[]>("SELECT username FROM usuarios WHERE id=?", [ambito.usuarioId]);
    return String(u[0]?.username ?? `u${ambito.usuarioId}`);
  });
  const servicio = servicioRecuperacionCertificacion();
  if (!servicio) throw new ErrorRecuperacion("La recuperación de certificación no está disponible en este entorno.", "NO_DISPONIBLE", 503);
  return recuperarFacturaPendienteLab({ empresaId, usuarioId: ambito.usuarioId, usuario: nombre }, facturaId, servicio, clave);
}
