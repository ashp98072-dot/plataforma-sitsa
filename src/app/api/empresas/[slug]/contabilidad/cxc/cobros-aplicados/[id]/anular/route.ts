import { protegerSaturacion } from "@/lib/saturacion-http";
import { anularCobroAplicadoHttp } from "@/lib/contabilidad/cxc/cobros-http";
async function POST_b10(req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) { const p = await ctx.params; return anularCobroAplicadoHttp(req, p.slug, p.id); }

export const POST = protegerSaturacion(POST_b10);
