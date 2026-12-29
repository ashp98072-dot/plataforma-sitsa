import { protegerSaturacion } from "@/lib/saturacion-http";
import { importarCombustibleHttp } from "@/lib/flota/combustible-importaciones-http";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return importarCombustibleHttp(req, (await ctx.params).slug, false); }

export const POST = protegerSaturacion(POST_b10);
