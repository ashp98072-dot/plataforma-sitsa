import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";
import { regularizarContabilizacionFactura } from "@/lib/facturacion/contabilizacion";
import { MotorContableError } from "@/lib/contabilidad/motor";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * MIL-CONSOL-20 (laboratorio): regularización EXPLÍCITA de la contabilización de una factura Emitida y certificada que quedó sin asiento.
 * La empresa y el usuario salen de la sesión; la autorización fiscal B1 la exige el adaptador. No acepta cuerpo: nada del cliente es confiable.
 */
async function POST_b10(_req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "emitir");
  if (guard.error) return guard.error;
  const facturaId = Number(id);
  if (!Number.isInteger(facturaId) || facturaId <= 0) return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  try {
    const r = await regularizarContabilizacionFactura({ empresaId: guard.empresa.id, usuarioId: guard.session.id, usuario: guard.session.username }, facturaId);
    if (r.estado === "BLOQUEADA") return NextResponse.json({ error: r.mensaje, codigo: r.codigo }, { status: r.codigo === "FACTURA_INEXISTENTE" ? 404 : 409 });
    return NextResponse.json({ mensaje: r.reutilizado ? "La factura ya estaba contabilizada." : "Factura contabilizada.", eventoId: r.eventoId, asientoId: r.asientoId, reutilizado: r.reutilizado });
  } catch (e) {
    if (e instanceof MotorContableError) return NextResponse.json({ error: e.message, codigo: e.codigo }, { status: e.status });
    throw e;
  }
}

export const POST = protegerSaturacion(POST_b10);
