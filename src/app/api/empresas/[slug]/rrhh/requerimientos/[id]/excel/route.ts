import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoRrhhExportar } from "@/lib/rrhh/requerimiento-exportaciones-api";
export const runtime = "nodejs";
async function GET_b10(_req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await ctx.params;
  return requerimientoRrhhExportar(slug, id, "excel");
}

export const GET = protegerSaturacion(GET_b10);
