import { protegerSaturacion } from "@/lib/saturacion-http";
import { importarExtractoHttp, listarExtractosHttp } from "@/lib/tesoreria/http";
type Ctx = { params: Promise<{ slug: string }> };
async function GET_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return listarExtractosHttp(req, p.slug); }
async function POST_b10(req: Request, ctx: Ctx) { const p = await ctx.params; return importarExtractoHttp(req, p.slug); }

export const GET = protegerSaturacion(GET_b10);
export const POST = protegerSaturacion(POST_b10);
