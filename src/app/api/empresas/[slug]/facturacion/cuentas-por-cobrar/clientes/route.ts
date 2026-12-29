import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarClientesCxc } from "@/lib/facturacion/cuentas-por-cobrar";
import { filtrosDesdeParams } from "@/lib/facturacion/cuentas-por-cobrar-shared";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { filtroEntidadFiscal } from "@/lib/facturacion/filtro-entidad-fiscal";

type Ctx = { params: Promise<{ slug: string }> };

/** M-2a — índice de clientes con saldo informativo (una fila por cliente × entidad). SOLO LECTURA (`facturacion:ver`). */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  const params = new URL(req.url).searchParams;
  const entidad = filtroEntidadFiscal(params);
  if (!entidad.ok) return NextResponse.json({ error: "Entidad inválida o sin autorización fiscal." }, { status: entidad.status });
  const f = filtrosDesdeParams(params, "historial");
  try {
  const r = await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad.entidadId }, ids => listarClientesCxc(guard.empresa.id, {
    entidad: f.entidad,
    entidadesPermitidas: ids,
    textoCliente: f.textoCliente,
    page: f.page,
    pageSize: f.pageSize,
  }));
  return NextResponse.json(r, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar la cartera." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
