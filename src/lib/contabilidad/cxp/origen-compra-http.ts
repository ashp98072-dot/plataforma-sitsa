import { NextResponse } from "next/server";
import { requireTenantCxp } from "@/lib/tenant";
import { requireComprasRequerimientos } from "@/lib/compras/acceso";

const json = (value: unknown, status: number) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
export async function origenCompraHttp(_req: Request, slug: string, _requerimiento: string, _linea: string) {
  const cxp = await requireTenantCxp(slug, "cxp_facturas", "ver", "Sin permiso para ver facturas de proveedores.");
  if (cxp.error) return cxp.error;
  const compras = await requireComprasRequerimientos(slug, "ver");
  if (compras.error) return compras.error;
  if (cxp.empresa.id !== compras.empresa.id || cxp.session.id !== compras.session.id) return json({ error: "Acceso denegado." }, 403);
  return json({ error: "Preparación no disponible: falta aprobar la autorización individual por entidad.", codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" }, 503);
}
