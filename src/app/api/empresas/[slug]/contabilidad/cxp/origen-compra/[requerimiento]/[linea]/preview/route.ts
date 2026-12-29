import { protegerSaturacion } from "@/lib/saturacion-http";
import { previsualizarOrigenCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string; requerimiento: string; linea: string }> };
async function POST_b10(req: Request, ctx: Ctx) {
  const { slug, requerimiento, linea } = await ctx.params;
  return previsualizarOrigenCompraHttp(req, slug, requerimiento, linea);
}

export const POST = protegerSaturacion(POST_b10);
