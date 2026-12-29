import { protegerSaturacion } from "@/lib/saturacion-http";
import { reversarPagoHttp } from "@/lib/contabilidad/cxp/http";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) { const { slug, id } = await ctx.params; return reversarPagoHttp(req, slug, id); }

export const POST = protegerSaturacion(POST_b10);
