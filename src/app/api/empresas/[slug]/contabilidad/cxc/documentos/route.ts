import { protegerSaturacion } from "@/lib/saturacion-http";
import { listarDocumentosHttp } from "@/lib/contabilidad/cxc/http";
async function GET_b10(req: Request, ctx: { params: Promise<{ slug: string }> }) { return listarDocumentosHttp(req, (await ctx.params).slug); }

export const GET = protegerSaturacion(GET_b10);
