import { protegerSaturacion } from "@/lib/saturacion-http";
import { reporteHttp } from "@/lib/contabilidad/reportes/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return reporteHttp(req, (await ctx.params).slug, "balance"); }

export const GET = protegerSaturacion(GET_b10);
