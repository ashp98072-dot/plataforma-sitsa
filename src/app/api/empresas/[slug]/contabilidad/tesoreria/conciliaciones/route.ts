import { conciliarManualHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return conciliarManualHttp(req, p.slug); }
