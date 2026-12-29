import { protegerSaturacion } from "@/lib/saturacion-http";
import { desembolsoDesdeProgramacionHttp } from "@/lib/tesoreria/http";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return desembolsoDesdeProgramacionHttp(req, (await ctx.params).slug); }

export const POST = protegerSaturacion(POST_b10);
