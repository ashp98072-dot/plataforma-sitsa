import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarBitacoraCxpHttp } from "@/lib/contabilidad/cxp/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return listarBitacoraCxpHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
