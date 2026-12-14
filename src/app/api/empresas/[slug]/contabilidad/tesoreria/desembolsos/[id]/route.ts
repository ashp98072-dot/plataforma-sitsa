import { obtenerDesembolsoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return obtenerDesembolsoHttp(req, p.slug, p.id); }
