import { origenCompraHttp } from "@/lib/contabilidad/cxp/origen-compra-http";
type Ctx = { params: Promise<{ slug: string; requerimiento: string; linea: string }> };
export async function GET(req: Request, ctx: Ctx) {
  const { slug, requerimiento, linea } = await ctx.params;
  return origenCompraHttp(req, slug, requerimiento, linea);
}
