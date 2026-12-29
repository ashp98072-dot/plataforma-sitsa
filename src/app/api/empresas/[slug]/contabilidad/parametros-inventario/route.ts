import { protegerSaturacion } from "@/lib/saturacion-http";
import { inventarioParametrosGet } from "@/lib/contabilidad/parametros-http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return inventarioParametrosGet(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
