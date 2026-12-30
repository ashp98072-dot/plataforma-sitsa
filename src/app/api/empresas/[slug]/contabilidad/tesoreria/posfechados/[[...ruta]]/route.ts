import { posfechadosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; ruta?: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const p = await ctx.params; return posfechadosHttp(req, p.slug, p.ruta ?? []); };
export { h as GET, h as POST, h as PUT };
