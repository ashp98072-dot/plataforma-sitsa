import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantRrhh } from "@/lib/tenant";
import { listarCatalogoEmpleadosVacaciones } from "@/lib/rrhh/vacaciones-empleados-catalogo";

type Ctx = { params: Promise<{ slug: string }> };

async function GET_b10(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  // Vacaciones antes consultaba /empleados: conservar EXACTAMENTE su permiso.
  const guard = await requireTenantRrhh(slug, "empleados", "ver");
  if (guard.error) return guard.error;
  const empleados = await listarCatalogoEmpleadosVacaciones(guard.empresa.id);
  return NextResponse.json({ empleados }, { headers: { "Cache-Control": "private, no-store" } });
}

export const GET = protegerSaturacion(GET_b10);
