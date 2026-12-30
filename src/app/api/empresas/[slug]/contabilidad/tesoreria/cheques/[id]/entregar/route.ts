import { entregarChequeHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return entregarChequeHttp(req, p.slug, p.id); }
