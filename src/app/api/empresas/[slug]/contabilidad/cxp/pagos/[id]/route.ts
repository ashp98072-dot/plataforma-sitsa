import { protegerSaturacion } from "@/lib/saturacion-http";
import { obtenerPagoHttp } from "@/lib/contabilidad/cxp/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) { const { slug, id } = await ctx.params; return obtenerPagoHttp(req, slug, id); }

export const GET = protegerSaturacion(GET_b10);
