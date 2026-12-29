import { protegerSaturacion } from "@/lib/saturacion-http";
import { exportarEstadoCuentaCxpHttp } from "@/lib/contabilidad/cxp/http-estado-cuenta";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return exportarEstadoCuentaCxpHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
