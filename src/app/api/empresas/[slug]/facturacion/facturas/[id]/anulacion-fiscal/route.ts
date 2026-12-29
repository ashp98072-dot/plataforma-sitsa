import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { solicitarAnulacionFactura } from "@/lib/facturacion/anulacion-fiscal-solicitada";
import { servicioAnulacionFiscal } from "@/lib/facturacion/servicio-anulacion-fiscal";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * Solicitud de anulación de una factura CERTIFICADA (laboratorio, pendiente de homologación fiscal): solicitud → anulación fiscal simulada → anulación local + reverso contable.
 * Respuesta incierta ⇒ 202 PENDIENTE_CONFIRMACION (no se revierte nada). Mismo permiso que la anulación normal (facturacion:anular). Motivo obligatorio (5–500).
 */
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "anular");
  if (guard.error) return guard.error;
  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  const servicio = servicioAnulacionFiscal();
  if (!servicio) return NextResponse.json({ error: "La anulación fiscal no está disponible en este entorno." }, { status: 503 });
  const cuerpo = (await req.json().catch(() => null)) as { motivo?: unknown } | null;
  const motivo = typeof cuerpo?.motivo === "string" ? cuerpo.motivo : "";
  const r = await solicitarAnulacionFactura({ empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username }, facturaId, motivo, servicio);
  if (r.estado === "RECHAZADA") return NextResponse.json({ error: r.error }, { status: r.status });
  if (r.estado === "PENDIENTE_CONFIRMACION") return NextResponse.json({ estado: r.estado, mensaje: r.mensaje }, { status: 202 });
  return NextResponse.json({ estado: r.estado, reanudada: r.reanudada, contabilizacion: r.contabilizacion ?? null, mensaje: "Factura anulada: la anulación fiscal fue confirmada y se registró el reverso contable (si aplica)." });
}

export const POST = protegerSaturacion(POST_b10);
