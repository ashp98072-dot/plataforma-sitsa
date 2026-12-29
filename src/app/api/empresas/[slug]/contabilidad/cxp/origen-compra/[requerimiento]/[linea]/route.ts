import { protegerSaturacion } from "@/lib/saturacion-http";
import { origenCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string; requerimiento: string; linea: string }> };
async function GET_b10(req: Request, ctx: Ctx) {
  const { slug, requerimiento, linea } = await ctx.params;
  return origenCompraHttp(req, slug, requerimiento, linea);
}

export const GET = protegerSaturacion(GET_b10);
