import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { registrarAccesoRespuesta } from "@/lib/contabilidad/acceso-log";
import { requireTenantFacturacion } from "@/lib/tenant";
import { obtenerKpisFacturacionFiscal } from "@/lib/facturacion/facturas";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * FACT-1-UI (Fase C) — KPI agregados con SQL sobre TODO el universo de la
 * empresa (nunca sobre pageSize). facturacion:ver. Nunca tms:ver.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;

  const valores = new URL(req.url).searchParams.getAll("entidad");
  if (valores.length > 1 || (valores.length === 1 && (!/^[1-9]\d*$/.test(valores[0]) || Number(valores[0]) > 2147483647))) {
    return NextResponse.json({ error: "Entidad inválida." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const entidadId = valores.length ? Number(valores[0]) : undefined;
    const kpi = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId },
      (entidades) => obtenerKpisFacturacionFiscal(guard.empresa.id, entidades));
    await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: entidadId ?? null, usuarioId: guard.session.id, modulo: "facturacion" }, 200);
    return NextResponse.json({ kpi }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) { const v = new URL(req.url).searchParams.getAll("entidad"); await registrarAccesoRespuesta(req, { empresaId: guard.empresa.id, entidadId: v.length === 1 ? Number(v[0]) : null, usuarioId: guard.session.id, modulo: "facturacion" }, 403); return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403, headers: { "Cache-Control": "private, no-store" } }); }
    return NextResponse.json({ error: "No se pudo obtener el indicador fiscal." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}

export const GET = protegerSaturacion(GET_b10);
