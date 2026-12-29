import { protegerSaturacion } from "@/lib/saturacion-http";
import { integridadCxpHttp } from "@/lib/contabilidad/cxp/http-integridad";

async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return integridadCxpHttp(req, (await ctx.params).slug);
}

export const GET = protegerSaturacion(GET_b10);
