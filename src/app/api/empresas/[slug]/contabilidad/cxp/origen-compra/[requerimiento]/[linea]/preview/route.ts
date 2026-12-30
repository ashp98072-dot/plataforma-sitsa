import { previsualizarOrigenCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string; requerimiento: string; linea: string }> };
export async function POST(req: Request, ctx: Ctx) {
  const { slug, requerimiento, linea } = await ctx.params;
  return previsualizarOrigenCompraHttp(req, slug, requerimiento, linea);
}
