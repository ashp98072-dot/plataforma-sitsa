import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantRrhh } from "@/lib/tenant";
import { listarCatalogoSupervisores } from "@/lib/rrhh/supervisores-catalogo";

type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const guard = await requireTenantRrhh(slug, "empleados", "ver");
  if (guard.error) return guard.error;
  const empleados = await listarCatalogoSupervisores(guard.empresa.id);
  return NextResponse.json({ empleados }, { headers: { "Cache-Control": "private, no-store" } });
}

export const GET = protegerSaturacion(GET_b10);
