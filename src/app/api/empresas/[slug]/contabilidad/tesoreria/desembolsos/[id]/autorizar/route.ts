import { autorizarDesembolsoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return autorizarDesembolsoHttp(req, p.slug, p.id); }
