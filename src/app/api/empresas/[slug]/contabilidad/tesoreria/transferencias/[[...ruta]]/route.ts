import { transferenciasHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; ruta?: string[] }> };
const h = async (req: Request, ctx: Ctx) => { const p = await ctx.params; return transferenciasHttp(req, p.slug, p.ruta ?? []); };
export { h as GET, h as POST };
