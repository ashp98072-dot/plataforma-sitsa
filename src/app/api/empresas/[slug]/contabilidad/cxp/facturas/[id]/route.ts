import { protegerSaturacion } from "@/lib/saturacion-http";
import { obtenerFacturaHttp } from "@/lib/contabilidad/cxp/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) { const { slug, id } = await ctx.params; return obtenerFacturaHttp(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
