import { protegerSaturacion } from "@/lib/saturacion-http";
import { previsualizarFacturaHttp } from "@/lib/contabilidad/cxp/http";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return previsualizarFacturaHttp(req, (await ctx.params).slug); }

export const POST = protegerSaturacion(POST_b10);
