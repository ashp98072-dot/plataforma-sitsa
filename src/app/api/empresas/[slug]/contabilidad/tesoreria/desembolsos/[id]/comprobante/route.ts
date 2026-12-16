import { comprobanteEgresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return comprobanteEgresoHttp(req, p.slug, p.id); }
