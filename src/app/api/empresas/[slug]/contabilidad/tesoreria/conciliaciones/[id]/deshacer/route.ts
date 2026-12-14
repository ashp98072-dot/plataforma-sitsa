import { deshacerConciliacionHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return deshacerConciliacionHttp(req, p.slug, p.id); }
