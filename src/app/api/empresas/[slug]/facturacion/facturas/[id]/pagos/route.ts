import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantFacturacion } from "@/lib/tenant";
import { listarPagos, registrarPago } from "@/lib/facturacion/facturas";
import { conFacturaFiscalConsulta } from "@/lib/facturacion/factura-autorizacion-fiscal";
import { AccesoFiscalB1 } from "@/lib/contabilidad/autorizacion-fiscal-b1";

type Ctx = { params: Promise<{ slug: string; id: string }> };
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const schema = z.object({
  fechaPago: z.string().regex(FECHA_RE),
  monto: z.number().positive(),
  referencia: z.string().trim().max(120).optional().nullable(),
  medioPago: z.string().trim().max(40).optional().nullable(),
  observaciones: z.string().trim().max(2000).optional().nullable(),
});

function idValido(id: string): number | null {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;

  const facturaId = idValido(id);
  if (!facturaId) return NextResponse.json({ error: "ID inválido." }, { status: 400 });

  try {
  const pagos = await conFacturaFiscalConsulta({ empresaId: guard.empresa.id, usuarioId: guard.session.id, facturaId }, () => listarPagos(guard.empresa.id, facturaId));
  return NextResponse.json({ pagos }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof AccesoFiscalB1) return NextResponse.json({ error: "Factura no disponible." }, { status: 403 });
    return NextResponse.json({ error: "No se pudo consultar los pagos." }, { status: 503 });
  }
}

/** Solo contra factura Emitida. Rechaza sobrepago (monto > saldo). facturacion:crear. */
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "pagos");
  if (guard.error) return guard.error;

  const facturaId = idValido(id);
  if (!facturaId) return NextResponse.json({ error: "ID inválido." }, { status: 400 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos de pago inválidos." }, { status: 400 });
  }
  const d = parsed.data;

  const resultado = await registrarPago(
    { empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username },
    facturaId,
    {
      fechaPago: d.fechaPago,
      monto: d.monto,
      referencia: d.referencia ?? null,
      medioPago: d.medioPago ?? null,
      observaciones: d.observaciones ?? null,
    },
  );
  if (!resultado.ok) {
    return NextResponse.json({ error: resultado.error }, { status: resultado.status });
  }
  return NextResponse.json({ mensaje: "Pago registrado." }, { status: 201 });
}

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
