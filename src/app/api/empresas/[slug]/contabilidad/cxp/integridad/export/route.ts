import { protegerSaturacion } from "@/lib/saturacion-http";
import { exportarIntegridadCxpHttp } from "@/lib/contabilidad/cxp/http-integridad";

async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  return exportarIntegridadCxpHttp(req, (await ctx.params).slug);
}

export const GET = protegerSaturacion(GET_b10);
