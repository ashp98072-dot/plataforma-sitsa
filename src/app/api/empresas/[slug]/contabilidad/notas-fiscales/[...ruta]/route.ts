import { notasFiscalesHttp } from "@/lib/facturacion/http-notas";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return notasFiscalesHttp(req, slug, ruta); };
export { h as GET, h as POST };
