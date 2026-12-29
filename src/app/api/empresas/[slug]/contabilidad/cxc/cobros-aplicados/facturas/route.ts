import { protegerSaturacion } from "@/lib/saturacion-http";
import { facturasPendientesHttp } from "@/lib/contabilidad/cxc/cobros-http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return facturasPendientesHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
