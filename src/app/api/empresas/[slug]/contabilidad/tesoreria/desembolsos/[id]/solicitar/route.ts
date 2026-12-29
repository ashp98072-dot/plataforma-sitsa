import { protegerSaturacion } from "@/lib/saturacion-http";
import { solicitarDesembolsoHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return solicitarDesembolsoHttp(req, p.slug, p.id); }

export const POST = protegerSaturacion(POST_b10);
