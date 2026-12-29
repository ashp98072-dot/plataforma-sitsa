import { protegerSaturacion } from "@/lib/saturacion-http";
import { requerimientoRrhhEstadoCambiar } from "@/lib/rrhh/requerimiento-api";
type Ctx = { params: Promise<{ slug: string; id: string }> };
async function POST_b10(req: Request, ctx: Ctx) { const { slug, id } = await ctx.params; return requerimientoRrhhEstadoCambiar(req, slug, id); }

export const POST = protegerSaturacion(POST_b10);
