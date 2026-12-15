import { operacionesHttp } from "@/lib/contabilidad/operaciones/http";
type Ctx = { params: Promise<{ slug: string; ruta: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const { slug, ruta } = await ctx.params; return operacionesHttp(req, slug, ruta); };
export { h as GET, h as POST, h as PUT };
