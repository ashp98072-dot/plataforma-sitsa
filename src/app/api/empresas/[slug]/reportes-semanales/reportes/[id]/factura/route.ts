import { requireRepSem } from "@/lib/reportes-semanales/autorizacion";
import { entidadDelReporte } from "@/lib/reportes-semanales/aprobacion";
import * as h from "@/lib/reportes-semanales/http-factura";
import { resolverProveedorFiscal } from "@/lib/reportes-semanales/fiscal-tx";
import { requireTenantFacturacion } from "@/lib/tenant";
import { generarBorradorDesdeReporte, consultarFacturasDeReporte } from "@/lib/facturacion/desde-reporte";
import { getPool } from "@/lib/db";
const deps: h.DepsFactura = {
  guard: requireRepSem, pool: getPool, entidadDelReporte, fiscal: resolverProveedorFiscal, generar: generarBorradorDesdeReporte, consultar: consultarFacturasDeReporte,
  tenantFacturacion: ((slug, accion) => requireTenantFacturacion(slug, accion)) as h.TenantFacturacion,
};
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(_req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderFacturasDeReporte(slug, id, deps); }
export async function POST(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return h.responderGenerarFactura(slug, id, req, deps); }
