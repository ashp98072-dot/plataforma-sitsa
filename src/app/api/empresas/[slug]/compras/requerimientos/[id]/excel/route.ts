import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoExportar } from "@/lib/compras/requerimiento-exportaciones-api";
export const runtime = "nodejs";
async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await ctx.params;
  return requerimientoExportar(slug, id, "excel");
}

export const GET = protegerSaturacion(GET_b10);
