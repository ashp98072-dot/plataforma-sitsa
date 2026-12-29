import { protegerSaturacion } from "@/lib/saturacion-http";
import { clientesCobroHttp } from "@/lib/contabilidad/cxc/cobros-http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return clientesCobroHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
