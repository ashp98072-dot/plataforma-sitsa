import { centrosHttp } from "@/lib/contabilidad/centros-costo/http";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return centrosHttp(req, slug, ruta); };
export { h as GET, h as POST, h as PUT };
