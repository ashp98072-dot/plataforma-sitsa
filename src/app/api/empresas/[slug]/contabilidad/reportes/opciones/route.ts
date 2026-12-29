import { protegerSaturacion } from "@/lib/saturacion-http";
import { opcionesHttp } from "@/lib/contabilidad/reportes/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return opcionesHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
