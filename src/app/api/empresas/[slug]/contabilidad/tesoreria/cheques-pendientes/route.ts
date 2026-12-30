import { chequesPendientesHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function GET(req: Request, ctx: Ctx) { const p = await ctx.params; return chequesPendientesHttp(req, p.slug); }
