import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarParaExportar } from "@/lib/facturacion/cuentas-por-cobrar";
import { cuentasPorCobrarAExcel } from "@/lib/facturacion/cuentas-por-cobrar-excel";
import { filtrosDesdeParams } from "@/lib/facturacion/cuentas-por-cobrar-shared";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { filtroEntidadFiscal } from "@/lib/facturacion/filtro-entidad-fiscal";

type Ctx = { params: Promise<{ slug: string }> };

/** M-2a — Excel del conjunto FILTRADO exacto (sin paginar). SOLO LECTURA (`facturacion:ver`). */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  const params = new URL(req.url).searchParams;
  const entidad = filtroEntidadFiscal(params);
  if (!entidad.ok) return NextResponse.json({ error: "Entidad inválida o sin autorización fiscal." }, { status: entidad.status });
  const filtros = filtrosDesdeParams(params);
  try {
  const r = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad.entidadId },
    ids => listarParaExportar(guard.empresa.id, { ...filtros, entidadesPermitidas: ids }));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  const buffer = await cuentasPorCobrarAExcel(r.filas);
  const nombre = filtros.vista === "cartera" ? "cartera-abierta" : "historial-facturas";
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="cuentas-por-cobrar-informativa-${nombre}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 });
    return NextResponse.json({ error: "No se pudo exportar la cartera." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
