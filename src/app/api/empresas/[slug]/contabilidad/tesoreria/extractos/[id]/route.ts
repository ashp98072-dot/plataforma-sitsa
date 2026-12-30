import { obtenerExtractoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return obtenerExtractoHttp(req, p.slug, p.id); }
