import { protegerSaturacion } from "@/lib/saturacion-http";
import { bancosMayorHttp } from "@/lib/contabilidad/bancos-mayor-http";

async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string; bancoId: string }> }) {
  const { slug, bancoId } = await ctx.params;
  return bancosMayorHttp(req, slug, bancoId);
}

export const GET = protegerSaturacion(GET_b10);
