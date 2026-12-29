import { protegerSaturacion } from "@/lib/saturacion-http";
import { guardarCombustibleHttp } from "@/lib/flota/combustible-staff-http";
async function PATCH_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await ctx.params;
  return guardarCombustibleHttp(req, slug, Number(id));
}

export const PATCH = protegerSaturacion(PATCH_b10);
