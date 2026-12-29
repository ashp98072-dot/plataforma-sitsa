import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { generarPdfFacturaDemo } from "@/lib/facturacion/factura-demo-pdf";
import { conFacturaFiscalConsulta } from "@/lib/facturacion/factura-autorizacion-fiscal";
import { AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * PDF DEMO (NO FISCAL) de una factura de Facturación, para validar el formato visual. Solo lectura: mismo permiso que
 * ver una factura (`facturacion:ver`). La empresa sale SIEMPRE del guard (nunca del cliente) y la factura se busca con
 * ese empresa_id: la de otra empresa responde 404. Disponible para Borrador y Emitida; una Anulada o una anterior al
 * desglose por línea responde 409 con el motivo. Ver src/lib/facturacion/factura-demo-pdf.ts.
 */
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;

  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  try {
  const resultado = await conFacturaFiscalConsulta({ empresaId: guard.empresa.id, usuarioId: guard.session.id, facturaId }, () => generarPdfFacturaDemo(
    { id: guard.empresa.id, nombre: guard.empresa.nombre, logoUrl: guard.empresa.logoUrl },
    facturaId,
  ));
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: resultado.status });
  }
  return new NextResponse(new Uint8Array(resultado.buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${resultado.nombreArchivo}"`,
      "Cache-Control": "private, no-store",
    },
  });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Factura no disponible." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo generar el documento." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
