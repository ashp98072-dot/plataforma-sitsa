import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarConfirmacionesCliente, listarPagosCliente, resumenCliente } from "@/lib/facturacion/cuentas-por-cobrar";
import { filtrosDesdeParams } from "@/lib/facturacion/cuentas-por-cobrar-shared";
import { AccesoFiscalB1, conConsultaFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";
import { filtroEntidadFiscal } from "@/lib/facturacion/filtro-entidad-fiscal";

type Ctx = { params: Promise<{ slug: string; clienteId: string }> };

/**
 * M-2a — vista por cliente: resumen POR ENTIDAD + pagos + confirmaciones bancarias (atributo informativo). SOLO LECTURA.
 * Las facturas del cliente se piden a la lista general con `clienteId`.
 */
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug, clienteId: raw } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;
  const clienteId = Number(raw);
  if (!Number.isInteger(clienteId) || clienteId <= 0) return NextResponse.json({ error: "Cliente inválido." }, { status: 400 });
  const params = new URL(req.url).searchParams;
  const entidad = filtroEntidadFiscal(params);
  if (!entidad.ok) return NextResponse.json({ error: "Entidad inválida o sin autorización fiscal." }, { status: entidad.status });
  const f = filtrosDesdeParams(params, "historial");
  try {
  return await conConsultaFiscalB1({ empresaId: guard.empresa.id, usuarioId: guard.session.id, entidadId: entidad.entidadId }, async ids => {
  const resumen = await resumenCliente(guard.empresa.id, clienteId, f.entidad, ids);
  if (!resumen) return NextResponse.json({ error: "Cliente no encontrado." }, { status: 404 });
  const [pagos, confirmaciones] = await Promise.all([
    listarPagosCliente(guard.empresa.id, clienteId, { entidad: f.entidad, entidadesPermitidas: ids, page: f.page, pageSize: f.pageSize }),
    listarConfirmacionesCliente(guard.empresa.id, clienteId, { entidad: f.entidad, entidadesPermitidas: ids, page: f.page, pageSize: f.pageSize }),
  ]);
  return NextResponse.json({ resumen, pagos, confirmaciones }, { headers: { "Cache-Control": "private, no-store" } });
  });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: e.message, codigo: "SIN_AUTORIZACION_FISCAL" }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar el cliente." }, { status: 503 });
  }
}

export const GET = protegerSaturacion(GET_b10);
