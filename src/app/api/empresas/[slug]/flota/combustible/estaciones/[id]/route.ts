import { protegerSaturacion } from "@/lib/saturacion-http";
import { estacionGuardar } from "@/lib/flota/combustible-estaciones-http";
async function PATCH_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await ctx.params;
  return estacionGuardar(req, slug, Number(id));
}

export const PATCH = protegerSaturacion(PATCH_b10);
