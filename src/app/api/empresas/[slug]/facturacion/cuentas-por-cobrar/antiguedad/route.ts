import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { ErrorAntiguedad, listarAntiguedadCxc } from "@/lib/facturacion/antiguedad-cxc";
import { filtrosAntiguedadDesdeParams } from "@/lib/facturacion/antiguedad-cxc-shared";
import { listarEntidadesEmisoras } from "@/lib/facturacion/contexto-factura";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * MIL-CXC-ANT-01 — Antigüedad de saldos (desde emisión, NO morosidad). SOLO LECTURA.
 * Permiso: `facturacion:ver`; la empresa sale de la sesión, nunca de la query string.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  const parsed = filtrosAntiguedadDesdeParams(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, codigo: "FILTRO_INVALIDO" }, { status: 400 });
  const filtros = parsed.filtros;
  try {
    if (filtros.entidad === "sin") throw new AccesoFiscalB1();
    const [resultado, entidades] = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: filtros.entidad }, async (ids) => {
      const [datos, todas] = await Promise.all([listarAntiguedadCxc(guard.empresa.id, { ...filtros, entidadesPermitidas: ids }), listarEntidadesEmisoras(guard.empresa.id)]);
      return [datos, todas.filter(e => ids.includes(e.id))] as const;
    });
    return NextResponse.json({ ...resultado, entidades }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 });
    if (e instanceof ErrorAntiguedad) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status });
    console.error("[cxc-antiguedad]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return NextResponse.json({ error: "No se pudo generar el reporte. Intenta nuevamente." }, { status: 500 });
  }
}

export const GET = protegerSaturacion(GET_b10);
