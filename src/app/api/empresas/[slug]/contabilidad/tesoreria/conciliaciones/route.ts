import { protegerSaturacion } from "@/lib/saturacion-http";
import { conciliarManualHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return conciliarManualHttp(req, p.slug); }

export const POST = protegerSaturacion(POST_b10);
