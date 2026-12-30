import { deshacerConciliacionIngresoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
export async function POST(req: Request, ctx: Ctx) { const p = await ctx.params; return deshacerConciliacionIngresoHttp(req, p.slug, p.id); }
