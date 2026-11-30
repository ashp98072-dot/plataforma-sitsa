import { NextResponse } from "next/server";
import { requireTenantCxp } from "@/lib/tenant";
import { requireComprasRequerimientos } from "@/lib/compras/acceso";
import { ambitoDesdeRequest, errorAmbito } from "@/lib/contabilidad/ambito";
import { consultarOrigenCompra } from "./origen-compra";

const json = (value: unknown, status: number) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
export async function origenCompraHttp(req: Request, slug: string, requerimiento: string, linea: string) {
  const cxp = await requireTenantCxp(slug, "cxp_facturas", "ver", "Sin permiso para ver facturas de proveedores.");
  if (cxp.error) return cxp.error;
  const compras = await requireComprasRequerimientos(slug, "ver");
  if (compras.error) return compras.error;
  if (cxp.empresa.id !== compras.empresa.id || cxp.session.id !== compras.session.id) return json({ error: "Acceso denegado." }, 403);
  const valido = (s: string) => /^[1-9]\d*$/.test(s) && Number(s) <= 2147483647;
  if (!valido(requerimiento) || !valido(linea)) return json({ error: "Origen no encontrado." }, 404);
  try {
    const ambito = ambitoDesdeRequest(req, cxp.session);
    const origen = await consultarOrigenCompra(cxp.empresa.id, ambito.entidadId, Number(requerimiento), Number(linea));
    return origen ? json({ origen }, 200) : json({ error: "Origen no encontrado." }, 404);
  } catch (e) {
    return errorAmbito(e) ?? json({ error: "No se pudo consultar el origen." }, 500);
  }
}
