import { NextResponse } from "next/server";
import { requireTenantCxp } from "@/lib/tenant";
import { requireComprasRequerimientos } from "@/lib/compras/acceso";
import { ambitoDesdeRequest, errorAmbito } from "@/lib/contabilidad/ambito";
import { consultarOrigenCompra } from "./origen-compra";
import { listarOrigenesCompra } from "./origen-compra";
import { previsualizarFactura } from "./facturas";
import { documentoNormalizado, fechaIso, importe } from "./validacion";
import { ErrorCxp } from "./errores";
import Decimal from "decimal.js";

const json = (value: unknown, status: number) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
async function acceso(slug: string): Promise<Awaited<ReturnType<typeof requireTenantCxp>>> {
  const cxp = await requireTenantCxp(slug, "cxp_facturas", "ver", "Sin permiso para ver facturas de proveedores.");
  if (cxp.error) return cxp;
  const compras = await requireComprasRequerimientos(slug, "ver");
  if (compras.error) return compras;
  if (cxp.empresa.id !== compras.empresa.id || cxp.session.id !== compras.session.id) return { error: json({ error: "Acceso denegado." }, 403) };
  // El modelo vigente no verifica asignaciones individuales por entidad. Bloqueo sin bypass.
  return { error: json({ error: "Preparación no disponible: falta aprobar la autorización individual por entidad.", codigo: "AUTORIZACION_ENTIDAD_PENDIENTE" }, 503) };
}
function error(e: unknown) {
  if (e instanceof ErrorCxp) return json({ error: e.message, codigo: e.codigo }, e.status);
  return errorAmbito(e) ?? json({ error: "No se pudo completar la consulta." }, 500);
}
export async function listarOrigenesCompraHttp(req: Request, slug: string) {
  const g = await acceso(slug); if (g.error) return g.error;
  try {
    const a = ambitoDesdeRequest(req, g.session);
    const params = new URL(req.url).searchParams;
    const q = params.get("q") ?? ""; const raw = params.get("pagina") ?? "1";
    if (params.getAll("q").length > 1 || params.getAll("pagina").length > 1 || q.length > 100 || !/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 10000) return json({ error: "Búsqueda inválida." }, 400);
    return json(await listarOrigenesCompra(g.empresa.id, a.entidadId, q, Number(raw)), 200);
  }
  catch (e) { return error(e); }
}
export async function previsualizarOrigenCompraHttp(req: Request, slug: string, requerimiento: string, linea: string) {
  const g = await acceso(slug); if (g.error) return g.error;
  if (![requerimiento, linea].every(s => /^[1-9]\d*$/.test(s) && Number(s) <= 2147483647)) return json({ error: "Origen no encontrado." }, 404);
  try {
    const a = ambitoDesdeRequest(req, g.session);
    const origen = await consultarOrigenCompra(g.empresa.id, a.entidadId, Number(requerimiento), Number(linea));
    if (!origen) return json({ error: "Origen no encontrado." }, 404);
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object" || Array.isArray(b)) return json({ error: "Datos inválidos." }, 400);
    const documento = documentoNormalizado(b.serie, b.numero);
    const fechaDocumento = fechaIso(b.fechaDocumento, "Fecha del documento");
    if (b.fechaVencimiento) { const v = fechaIso(b.fechaVencimiento, "Fecha de vencimiento"); if (v < fechaDocumento) return json({ error: "El vencimiento no puede ser anterior a la fecha del documento." }, 400); }
    const baseNeto = importe(b.baseNeto, "Base neta");
    const ivaMonto = importe(b.ivaMonto, "IVA", { permitirCero: true });
    const calculo = await previsualizarFactura(g.empresa.id, a.entidadId, { proveedorId: origen.proveedorId, serie: documento.serie, numero: documento.numero, fechaDocumento, baseNeto, ivaMonto });
    return json({ origen, calculo, diferencia: new Decimal(calculo.totalDocumento).minus(origen.totalReferencia).toFixed(2) }, 200);
  } catch (e) { return error(e); }
}
export async function origenCompraHttp(req: Request, slug: string, requerimiento: string, linea: string) {
  const cxp = await acceso(slug);
  if (cxp.error) return cxp.error;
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
