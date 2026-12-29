import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { ErrorAntiguedad, listarAntiguedadParaExportar } from "@/lib/facturacion/antiguedad-cxc";
import { antiguedadAExcel } from "@/lib/facturacion/antiguedad-cxc-excel";
import { filtrosAntiguedadDesdeParams } from "@/lib/facturacion/antiguedad-cxc-shared";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string }> };

/** MIL-CXC-ANT-01 — Excel del conjunto FILTRADO exacto (sin paginar). SOLO LECTURA (`facturacion:ver`). */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  // `corte` (opcional) conserva la fecha de la pantalla: solo hoy/ayer (Guatemala). No es un saldo histórico: el saldo es el actual.
  const parsed = filtrosAntiguedadDesdeParams(new URL(req.url).searchParams, { permitirCorte: true });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, codigo: "FILTRO_INVALIDO" }, { status: 400 });
  try {
    if (parsed.filtros.entidad === "sin") throw new AccesoFiscalB1();
    const r = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: parsed.filtros.entidad },
      ids => listarAntiguedadParaExportar(guard.empresa.id, { ...parsed.filtros, entidadesPermitidas: ids }, parsed.corte));
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    const buffer = await antiguedadAExcel(r.filas, r.totales, r.totalesPorMoneda, r.fechaCorte);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="cuentas-por-cobrar-antiguedad-${r.fechaCorte}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 });
    if (e instanceof ErrorAntiguedad) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status });
    console.error("[cxc-antiguedad-export]", { code: (e as { code?: string })?.code ?? "desconocido" });
    return NextResponse.json({ error: "No se pudo generar el reporte. Intenta nuevamente." }, { status: 500 });
  }
}

export const GET = protegerSaturacion(GET_b10);
