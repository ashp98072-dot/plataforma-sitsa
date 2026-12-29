import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarBitacoraFactura } from "@/lib/facturacion/bitacora";
import { conFacturaFiscalConsulta } from "@/lib/facturacion/factura-autorizacion-fiscal";
import { AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Historial de UNA factura. Solo lectura. Permiso PROPIO `facturacion:ver_bitacora` (ver facturas no basta). La empresa sale de la sesión. */
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver_bitacora");
  if (guard.error) return guard.error;
  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  try {
    const eventos = await conFacturaFiscalConsulta({ empresaId: guard.empresa.id, usuarioId: guard.session.id, facturaId }, () => listarBitacoraFactura(guard.empresa.id, facturaId));
    return NextResponse.json({ eventos }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Factura no disponible." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar la bitácora." }, { status: 500 });
  }
}

export const GET = protegerSaturacion(GET_b10);
