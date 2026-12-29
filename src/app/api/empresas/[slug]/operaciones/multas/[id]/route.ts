import { protegerSaturacion } from "@/lib/saturacion-http";
import { NextResponse } from "next/server";
import { requireTenantMultas } from "@/lib/tenant";
import { actualizarMulta, obtenerMulta } from "@/lib/multas/backend";
import { errorMultas } from "@/lib/multas/http";
import { idSchema } from "@/lib/multas/reglas";

type Ctx = { params: Promise<{ slug: string; id: string }> };
/** MULTAS-3.2 (sección 29): detalle enriquecido con descuentoRrhh — ver enriquecerConDescuentoRrhh en backend.ts. */
async function GET_b10(_req: Request, ctx: Ctx) {
  try {
    const { slug, id } = await ctx.params;
    const guard = await requireTenantMultas(slug, "ver");
    if (guard.error) return guard.error;
    return NextResponse.json({ multa: await obtenerMulta(guard.empresa.id, idSchema.parse(id)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorMultas(error); }
}
async function PATCH_b10(req: Request, ctx: Ctx) {
  try {
    const { slug, id } = await ctx.params;
    const guard = await requireTenantMultas(slug, "editar");
    if (guard.error) return guard.error;
    return NextResponse.json(await actualizarMulta({ empresaId: guard.empresa.id, usuarioId: guard.session.id,
      usuario: guard.session.username }, idSchema.parse(id), await req.json()));
  } catch (error) { return errorMultas(error); }
}

export const GET = protegerSaturacion(GET_b10);
export const PATCH = protegerSaturacion(PATCH_b10);
