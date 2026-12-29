import { protegerSaturacion } from "@/lib/saturacion-http";
import { exportarAntiguedadCxpHttp } from "@/lib/contabilidad/cxp/http-antiguedad";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return exportarAntiguedadCxpHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
