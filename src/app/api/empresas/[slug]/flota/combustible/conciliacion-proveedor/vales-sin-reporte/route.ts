import { protegerSaturacion } from "@/lib/saturacion-http";
import { valesSinReporteHttp } from "@/lib/flota/combustible-c2c-http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { const { slug } = await ctx.params; return valesSinReporteHttp(req, slug); }

export const GET = protegerSaturacion(GET_b10);
