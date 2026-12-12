import { NextResponse } from "next/server";
import { requireTenantFacturacion } from "@/lib/tenant";

type Ctx = { params: Promise<{ slug: string }> };

/** Cerrada hasta que el viaje tenga una entidad fiscal verificable. */
export async function GET(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantFacturacion(slug, "ver");
  if (guard.error) return guard.error;

  // La pertenencia a la empresa no acredita la entidad fiscal del viaje.
  return NextResponse.json(
    { error: "La consulta de viajes facturables requiere atribución y autorización fiscal por entidad." },
    { status: 503, headers: { "Cache-Control": "private, no-store" } },
  );
}
