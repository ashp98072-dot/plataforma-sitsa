import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoEstadoCambiar } from "@/lib/compras/requerimiento-estado-api";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, id } = await ctx.params;
  return requerimientoEstadoCambiar(req, slug, id);
}

export const POST = protegerSaturacion(POST_b10);
